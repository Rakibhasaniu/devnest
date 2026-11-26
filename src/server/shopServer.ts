import type { Config, Menu, Poisha, Violation } from '../domain/types';
import { validate } from '../domain/validate';
import { priceCart, priceUnit, type CartBreakdown, type CartLineInput } from '../domain/pricing';
import { formatShortages, remainingStock, shortages, usageOf, type Allocation, type Remaining, type Shortage } from '../domain/stock';

export interface KeyValueStorage {
  getItem(key: string): string | null;
  setItem(key: string, value: string): void;
}

export function memoryStorage(): KeyValueStorage {
  const map = new Map<string, string>();
  return {
    getItem: (k) => map.get(k) ?? null,
    setItem: (k, v) => void map.set(k, v),
  };
}

export interface SeedFile {
  orders: {
    id: string;
    createdAt: string;
    paymentMethod: string;
    couponCode: string | null;
    lines: CartLineInput[];
  }[];
}

export type PaymentMethod = 'card' | 'bkash' | 'cash';
export const PAYMENT_METHODS: PaymentMethod[] = ['card', 'bkash', 'cash'];

export interface CartItem {
  id: string;
  config: Config;
  qty: number;

  allocation: Allocation;
  unitPrice: Poisha;
  reservedAt: string;
  expiresAt: string;
  status: 'active' | 'expired';
}

export interface StoredOrderLine {
  qty: number;
  options: Config;
  unitSubtotal: Poisha;
  extrasDeal: Poisha;
  combo: Poisha;
  unitPrice: Poisha;
  lineTotal: Poisha;
}

export interface StoredOrder {
  id: string;
  source: 'seed' | 'checkout';
  createdAt: string;
  timeZone: string;
  paymentMethod: PaymentMethod;
  currency: string;
  moneyUnit: 'poisha';
  lines: StoredOrderLine[];
  coupon: null | { code: string; applied: boolean; reason: string };
  totals: {
    subtotal: Poisha;
    discount: null | { id: string; label: string; amount: Poisha };
    discountedSubtotal: Poisha;
    vat: Poisha;
    payableExact: Poisha;
    payable: Poisha;
  };
}

export type ErrorStatus = 400 | 404 | 409 | 410 | 500;
export interface ApiError {
  code: string;
  message: string;
  violations?: Violation[];
  shortages?: Shortage[];

  cart?: { items: CartItem[]; version: number };
}
export type Result<T> =

  | { ok: true; data: T; version: number; serverTime: string }
  | { ok: false; status: ErrorStatus; error: ApiError; serverTime: string };

export interface ShopServerOptions {
  menu: Menu;
  seed: SeedFile;

  now: () => number;
  storage?: KeyValueStorage;
  faults?: { failNextReserve?: boolean };
  reservationMs?: number;
  maxItemQty?: number;
  timeZone?: string;
}

interface PersistedState {
  version: 1;
  orders: StoredOrder[];

  sold: Allocation;

  checkoutKeys: Record<string, string>;

  cart: PersistedCart;

  cartVersion: number;
}

interface PersistedCart {
  items: CartItem[];

  addKeys: Record<string, string>;
  nextItemNo: number;
}

const emptyCart = (): PersistedCart => ({ items: [], addKeys: {}, nextItemNo: 1 });

function isCart(c: unknown): c is PersistedCart {
  const cart = c as Partial<PersistedCart> | null | undefined;
  return (
    !!cart &&
    Array.isArray(cart.items) &&
    typeof cart.addKeys === 'object' &&
    cart.addKeys !== null &&
    typeof cart.nextItemNo === 'number'
  );
}

export interface VersionCheck {
  expectedVersion?: number;
}

export const STORAGE_KEY = 'smart-order-builder/v1';

export class ShopServer {
  readonly menu: Menu;

  readonly faults: { failNextReserve?: boolean };
  private readonly now: () => number;
  private readonly storage: KeyValueStorage;
  private readonly reservationMs: number;
  private readonly maxItemQty: number;
  private readonly timeZone: string;
  private readonly seed: SeedFile;

  private state: PersistedState;

  constructor(opts: ShopServerOptions) {
    this.menu = opts.menu;
    this.now = opts.now;
    this.storage = opts.storage ?? memoryStorage();
    this.faults = opts.faults ?? {};
    this.reservationMs = opts.reservationMs ?? 5 * 60_000;
    this.maxItemQty = opts.maxItemQty ?? 3;
    this.timeZone = opts.timeZone ?? 'Asia/Dhaka';

    this.seed = opts.seed;
    this.state = this.load();
  }

  private load(): PersistedState {
    const raw = this.storage.getItem(STORAGE_KEY);
    if (raw) {
      try {
        const parsed = JSON.parse(raw) as Partial<PersistedState>;
        if (
          parsed.version === 1 &&
          Array.isArray(parsed.orders) &&
          typeof parsed.sold === 'object' && parsed.sold !== null &&
          typeof parsed.checkoutKeys === 'object' && parsed.checkoutKeys !== null
        ) {

          return {
            ...(parsed as PersistedState),
            cart: isCart(parsed.cart) ? parsed.cart : emptyCart(),
            cartVersion: typeof parsed.cartVersion === 'number' ? parsed.cartVersion : 0,
          };
        }
      } catch {

      }
    }
    const fresh: PersistedState = {
      version: 1,
      orders: this.seed.orders.map((o) => this.seedToOrder(o)),
      sold: {},
      checkoutKeys: {},
      cart: emptyCart(),
      cartVersion: 0,
    };
    this.storage.setItem(STORAGE_KEY, JSON.stringify(fresh));
    return fresh;
  }

  getMenu() {
    return { menu: this.menu, serverTime: this.iso() };
  }

  getStock(): { remaining: Remaining; serverTime: string } {
    this.sweep();
    return { remaining: this.remaining(), serverTime: this.iso() };
  }

  getCart(): { items: CartItem[]; version: number; serverTime: string } {
    this.sweep();
    return { ...this.cartSnapshot(), serverTime: this.iso() };
  }

  getOrders(): { orders: StoredOrder[]; serverTime: string } {
    this.state = this.load();
    return { orders: this.state.orders, serverTime: this.iso() };
  }

  price(req: { lines: CartLineInput[]; couponCode?: string | null }): { breakdown: CartBreakdown; serverTime: string } {
    const breakdown = priceCart({ lines: req.lines, couponCode: req.couponCode }, this.menu, this.menu.promotions, this.now());
    return { breakdown, serverTime: this.iso() };
  }

  addItem(req: { idempotencyKey: string; config: Config; qty: number } & VersionCheck): Result<CartItem> {
    this.sweep();

    const existingId = this.state.cart.addKeys[req.idempotencyKey];
    if (existingId) {
      const existing = this.state.cart.items.find((i) => i.id === existingId);
      if (existing && existing.status === 'active') return this.ok({ ...existing });

      return this.fail(410, 'KEY_ALREADY_USED', 'This add was already completed and that item is no longer active.');
    }
    const stale = this.versionConflict(req.expectedVersion);
    if (stale) return stale;

    const invalid = this.checkConfig(req.config, req.qty);
    if (invalid) return invalid;

    const need = usageOf(req.config, req.qty, this.menu.groups);
    const short = shortages(need, this.remaining());
    if (short.length > 0) return this.conflict(short);

    const reserved = this.reserve(need, {});
    if (!reserved) return this.reserveFailed();

    const cart = this.state.cart;
    const item = this.makeItem(`item-${cart.nextItemNo}`, req.config, req.qty, need);
    this.commitCart({
      items: [...cart.items, item],
      addKeys: { ...cart.addKeys, [req.idempotencyKey]: item.id },
      nextItemNo: cart.nextItemNo + 1,
    });
    return this.ok({ ...item });
  }

  editItem(id: string, req: { config: Config; qty: number } & VersionCheck): Result<CartItem> {
    this.sweep();
    const stale = this.versionConflict(req.expectedVersion);
    if (stale) return stale;
    const old = this.state.cart.items.find((i) => i.id === id);
    if (!old) return this.fail(404, 'NOT_FOUND', `Cart item ${id} not found`);
    if (old.status === 'expired') {
      return this.fail(410, 'RESERVATION_EXPIRED', 'Reservation expired, stock released.');
    }

    const invalid = this.checkConfig(req.config, req.qty);
    if (invalid) return invalid;

    const need = usageOf(req.config, req.qty, this.menu.groups);
    const short = shortages(need, this.remaining(), old.allocation);

    if (short.length > 0) return this.conflict(short);

    const reserved = this.reserve(need, old.allocation);
    if (!reserved) return this.reserveFailed();

    const updated = { ...this.makeItem(old.id, req.config, req.qty, need), reservedAt: old.reservedAt, expiresAt: old.expiresAt };
    this.commitCart({ ...this.state.cart, items: this.state.cart.items.map((i) => (i.id === id ? updated : i)) });
    return this.ok({ ...updated });
  }

  removeItem(id: string, req: VersionCheck = {}): Result<{ id: string }> {
    this.sweep();
    const stale = this.versionConflict(req.expectedVersion);
    if (stale) return stale;
    const items = this.state.cart.items;
    if (!items.some((i) => i.id === id)) return this.fail(404, 'NOT_FOUND', `Cart item ${id} not found`);
    this.commitCart({ ...this.state.cart, items: items.filter((i) => i.id !== id) });
    return this.ok({ id });
  }

  checkout(req: { idempotencyKey: string; paymentMethod: PaymentMethod; couponCode?: string | null } & VersionCheck): Result<StoredOrder> {
    this.sweep();

    const doneId = this.state.checkoutKeys[req.idempotencyKey];
    const done = doneId ? this.state.orders.find((o) => o.id === doneId) : undefined;
    if (done) return this.ok(done);
    const stale = this.versionConflict(req.expectedVersion);
    if (stale) return stale;

    if (!PAYMENT_METHODS.includes(req.paymentMethod)) {
      return this.fail(400, 'INVALID_PAYMENT_METHOD', `Unknown payment method ${String(req.paymentMethod)}`);
    }
    const active = this.state.cart.items.filter((i) => i.status === 'active');
    if (active.length === 0) return this.fail(400, 'EMPTY_CART', 'There are no active items to pay for.');

    const createdMs = this.now();
    const breakdown = priceCart(
      { lines: active.map((i) => ({ qty: i.qty, options: i.config })), couponCode: req.couponCode },
      this.menu,
      this.menu.promotions,
      createdMs,
    );
    const order = this.toOrder(this.nextOrderId(), 'checkout', new Date(createdMs).toISOString(), req.paymentMethod, breakdown);

    const sold = { ...this.state.sold };
    for (const i of active) for (const [k, v] of Object.entries(i.allocation)) sold[k] = (sold[k] ?? 0) + v;
    this.state = {
      ...this.state,
      orders: [...this.state.orders, order],
      sold,
      checkoutKeys: { ...this.state.checkoutKeys, [req.idempotencyKey]: order.id },
      cart: { ...emptyCart(), nextItemNo: this.state.cart.nextItemNo },
      cartVersion: this.state.cartVersion + 1,
    };
    this.save();
    return this.ok(order);
  }

  private iso(): string {
    return new Date(this.now()).toISOString();
  }

  private sweep(): void {
    this.state = this.load();
    const nowMs = this.now();
    const isDue = (i: CartItem) => i.status === 'active' && Date.parse(i.expiresAt) <= nowMs;
    if (!this.state.cart.items.some(isDue)) return;

    const items = this.state.cart.items.map((i): CartItem => (isDue(i) ? { ...i, status: 'expired', allocation: {} } : i));
    this.state = { ...this.state, cart: { ...this.state.cart, items } };
    this.save();
  }

  private commitCart(cart: PersistedCart): void {
    this.state = { ...this.state, cart, cartVersion: this.state.cartVersion + 1 };
    this.save();
  }

  private cartSnapshot(): { items: CartItem[]; version: number } {
    return { items: this.state.cart.items.map((i) => ({ ...i })), version: this.state.cartVersion };
  }

  private versionConflict(expected: number | undefined): Result<never> | null {
    if (expected === undefined || expected === this.state.cartVersion) return null;
    return {
      ok: false,
      status: 409,
      error: { code: 'CART_VERSION_CONFLICT', message: 'Your cart changed in another tab — reloaded. Nothing was overwritten.', cart: this.cartSnapshot() },
      serverTime: this.iso(),
    };
  }

  private remaining(): Remaining {
    const held = this.state.cart.items.filter((i) => i.status === 'active').map((i) => i.allocation);
    return remainingStock(this.menu.ingredients, [this.state.sold, ...held]);
  }

  private reserve(need: Allocation, own: Allocation): boolean {
    try {

      const injectFault = this.faults.failNextReserve === true;
      this.faults.failNextReserve = false;
      const working: Remaining = { ...this.remaining() };
      for (const [ingredient, units] of Object.entries(need)) {
        if (!(ingredient in working)) continue;
        working[ingredient] = (working[ingredient] ?? 0) + (own[ingredient] ?? 0) - units;

        if (injectFault) throw new Error('Injected reserve fault');
        if ((working[ingredient] ?? 0) < 0) throw new Error(`Oversold ${ingredient}`);
      }
      return true;
    } catch {
      return false;
    }
  }

  private checkConfig(config: Config, qty: number): Result<never> | null {
    if (!Number.isInteger(qty) || qty < 1 || qty > this.maxItemQty) {
      return this.fail(400, 'INVALID_QTY', `Quantity must be 1-${this.maxItemQty}`);
    }
    const violations = validate(config, this.menu.groups, this.menu.rules);
    if (violations.length > 0) {
      return { ok: false, status: 400, error: { code: 'INVALID_CONFIG', message: 'Configuration is not valid', violations }, serverTime: this.iso() };
    }
    return null;
  }

  private makeItem(id: string, config: Config, qty: number, allocation: Allocation): CartItem {
    const reservedMs = this.now();
    return {
      id,
      config: { ...config },
      qty,
      allocation,
      unitPrice: priceUnit(config, this.menu, this.menu.promotions).unitPrice,
      reservedAt: new Date(reservedMs).toISOString(),
      expiresAt: new Date(reservedMs + this.reservationMs).toISOString(),
      status: 'active',
    };
  }

  private nextOrderId(): string {
    const max = this.state.orders.reduce((m, o) => Math.max(m, Number(o.id.replace(/^ORD-/, '')) || 0), 0);
    return `ORD-${max + 1}`;
  }

  private seedToOrder(o: SeedFile['orders'][number]): StoredOrder {
    const breakdown = priceCart({ lines: o.lines, couponCode: o.couponCode }, this.menu, this.menu.promotions, Date.parse(o.createdAt));
    return this.toOrder(o.id, 'seed', o.createdAt, o.paymentMethod as PaymentMethod, breakdown);
  }

  private toOrder(id: string, source: StoredOrder['source'], createdAt: string, paymentMethod: PaymentMethod, b: CartBreakdown): StoredOrder {
    return {
      id,
      source,
      createdAt,
      timeZone: this.timeZone,
      paymentMethod,
      currency: this.menu.currency,
      moneyUnit: 'poisha',
      lines: b.lines.map((l) => ({
        qty: l.qty,
        options: l.options,
        unitSubtotal: l.unitSubtotal,
        extrasDeal: l.extrasDeal,
        combo: l.combo,
        unitPrice: l.unitPrice,
        lineTotal: l.lineTotal,
      })),
      coupon: b.coupon.entered === null ? null : { code: b.coupon.entered, applied: b.coupon.applied, reason: b.coupon.reason },
      totals: {
        subtotal: b.subtotal,
        discount: b.discount,
        discountedSubtotal: b.discountedSubtotal,
        vat: b.vat,
        payableExact: b.payableExact,
        payable: b.payable,
      },
    };
  }

  private save(): void {
    this.storage.setItem(STORAGE_KEY, JSON.stringify(this.state));
  }

  private ok<T>(data: T): Result<T> {
    return { ok: true, data, version: this.state.cartVersion, serverTime: this.iso() };
  }

  private fail(status: ErrorStatus, code: string, message: string): Result<never> {
    return { ok: false, status, error: { code, message }, serverTime: this.iso() };
  }

  private conflict(list: Shortage[]): Result<never> {
    return {
      ok: false,
      status: 409,
      error: { code: 'OUT_OF_STOCK', message: formatShortages(list, this.menu.ingredients), shortages: list },
      serverTime: this.iso(),
    };
  }

  private reserveFailed(): Result<never> {
    return this.fail(500, 'RESERVE_FAILED', 'Reservation failed; nothing was reserved. Please try again.');
  }
}
