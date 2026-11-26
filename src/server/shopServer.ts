import type { Config, Menu, Poisha, Violation } from '../domain/types';
import { validate } from '../domain/validate';
import { priceCart, priceUnit, type CartBreakdown, type CartLineInput } from '../domain/pricing';
import { formatShortages, remainingStock, shortages, usageOf, type Allocation, type Remaining, type Shortage } from '../domain/stock';

// ---------- public types ----------

export interface KeyValueStorage {
  getItem(key: string): string | null;
  setItem(key: string, value: string): void;
}

/** Default storage: a plain Map. The browser passes a localStorage adapter instead. */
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
  /** ingredients this item holds; empty once expired (released) */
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
}
export type Result<T> =
  | { ok: true; data: T; serverTime: string }
  | { ok: false; status: ErrorStatus; error: ApiError; serverTime: string };

export interface ShopServerOptions {
  menu: Menu;
  seed: SeedFile;
  /** server clock in epoch ms; the only source of time inside the server */
  now: () => number;
  storage?: KeyValueStorage;
  faults?: { failNextReserve?: boolean };
  reservationMs?: number;
  maxItemQty?: number;
  timeZone?: string;
}

/** Everything that must survive a reload lives in this one object under one storage key. */
interface PersistedState {
  version: 1;
  orders: StoredOrder[];
  /** ingredients consumed by paid orders (seed orders do not consume stock) */
  sold: Allocation;
  /** checkout idempotency key -> order id */
  checkoutKeys: Record<string, string>;
}

export const STORAGE_KEY = 'smart-order-builder/v1';

// ---------- server ----------

export class ShopServer {
  readonly menu: Menu;
  /** mutable on purpose: the dev toolbar flips failNextReserve */
  readonly faults: { failNextReserve?: boolean };
  private readonly now: () => number;
  private readonly storage: KeyValueStorage;
  private readonly reservationMs: number;
  private readonly maxItemQty: number;
  private readonly timeZone: string;

  private state: PersistedState;
  /** The cart is in memory only. */
  private items: CartItem[] = [];
  /** add-item idempotency key -> cart item id */
  private addKeys = new Map<string, string>();
  private nextItemNo = 1;

  constructor(opts: ShopServerOptions) {
    this.menu = opts.menu;
    this.now = opts.now;
    this.storage = opts.storage ?? memoryStorage();
    this.faults = opts.faults ?? {};
    this.reservationMs = opts.reservationMs ?? 5 * 60_000;
    this.maxItemQty = opts.maxItemQty ?? 3;
    this.timeZone = opts.timeZone ?? 'Asia/Dhaka';

    const raw = this.storage.getItem(STORAGE_KEY);
    if (raw) {
      this.state = JSON.parse(raw) as PersistedState;
    } else {
      // First start: price the seed orders at their own createdAt.
      this.state = { version: 1, orders: opts.seed.orders.map((o) => this.seedToOrder(o)), sold: {}, checkoutKeys: {} };
      this.save();
    }
  }

  // ----- reads -----

  getMenu() {
    return { menu: this.menu, serverTime: this.iso() };
  }

  getStock(): { remaining: Remaining; serverTime: string } {
    this.sweep();
    return { remaining: this.remaining(), serverTime: this.iso() };
  }

  getCart(): { items: CartItem[]; serverTime: string } {
    this.sweep();
    return { items: this.items.map((i) => ({ ...i })), serverTime: this.iso() };
  }

  getOrders(): { orders: StoredOrder[]; serverTime: string } {
    return { orders: this.state.orders, serverTime: this.iso() };
  }

  price(req: { lines: CartLineInput[]; couponCode?: string | null }): { breakdown: CartBreakdown; serverTime: string } {
    const breakdown = priceCart({ lines: req.lines, couponCode: req.couponCode }, this.menu, this.menu.promotions, this.now());
    return { breakdown, serverTime: this.iso() };
  }

  // ----- cart writes -----

  addItem(req: { idempotencyKey: string; config: Config; qty: number }): Result<CartItem> {
    this.sweep();
    // Idempotency: a retried request (same key) gets the item created the first time
    // and must NOT reserve stock a second time.
    const existingId = this.addKeys.get(req.idempotencyKey);
    const existing = existingId ? this.items.find((i) => i.id === existingId) : undefined;
    if (existing) return this.ok({ ...existing });

    const invalid = this.checkConfig(req.config, req.qty);
    if (invalid) return invalid;

    const need = usageOf(req.config, req.qty, this.menu.groups);
    const short = shortages(need, this.remaining());
    if (short.length > 0) return this.conflict(short);

    const reserved = this.reserve(need, {});
    if (!reserved) return this.reserveFailed();

    const item = this.makeItem(`item-${this.nextItemNo++}`, req.config, req.qty, need);
    this.items = [...this.items, item];
    this.addKeys.set(req.idempotencyKey, item.id);
    return this.ok({ ...item });
  }

  editItem(id: string, req: { config: Config; qty: number }): Result<CartItem> {
    this.sweep();
    const old = this.items.find((i) => i.id === id);
    if (!old) return this.fail(404, 'NOT_FOUND', `Cart item ${id} not found`);
    if (old.status === 'expired') {
      return this.fail(410, 'RESERVATION_EXPIRED', 'Reservation expired, stock released.');
    }

    const invalid = this.checkConfig(req.config, req.qty);
    if (invalid) return invalid;

    // Net difference: the item's own allocation counts as available to itself.
    const need = usageOf(req.config, req.qty, this.menu.groups);
    const short = shortages(need, this.remaining(), old.allocation);
    // D1: reject the whole edit and leave the old reservation untouched.
    if (short.length > 0) return this.conflict(short);

    const reserved = this.reserve(need, old.allocation);
    if (!reserved) return this.reserveFailed();

    // Atomic swap: the old item is replaced in one assignment, so there is never a moment
    // where both (or neither) allocation is held. The swap starts a fresh 5-minute hold.
    const updated = this.makeItem(old.id, req.config, req.qty, need);
    this.items = this.items.map((i) => (i.id === id ? updated : i));
    return this.ok({ ...updated });
  }

  removeItem(id: string): Result<{ id: string }> {
    this.sweep();
    if (!this.items.some((i) => i.id === id)) return this.fail(404, 'NOT_FOUND', `Cart item ${id} not found`);
    this.items = this.items.filter((i) => i.id !== id);
    return this.ok({ id });
  }

  checkout(req: { idempotencyKey: string; paymentMethod: PaymentMethod; couponCode?: string | null }): Result<StoredOrder> {
    this.sweep();
    // Idempotency (D4): the same key always returns the order created the first time.
    const doneId = this.state.checkoutKeys[req.idempotencyKey];
    const done = doneId ? this.state.orders.find((o) => o.id === doneId) : undefined;
    if (done) return this.ok(done);

    if (!PAYMENT_METHODS.includes(req.paymentMethod)) {
      return this.fail(400, 'INVALID_PAYMENT_METHOD', `Unknown payment method ${String(req.paymentMethod)}`);
    }
    const active = this.items.filter((i) => i.status === 'active');
    if (active.length === 0) return this.fail(400, 'EMPTY_CART', 'There are no active items to pay for.');

    // D2: the cart discount is decided here, with SERVER time.
    const createdMs = this.now();
    const breakdown = priceCart(
      { lines: active.map((i) => ({ qty: i.qty, options: i.config })), couponCode: req.couponCode },
      this.menu,
      this.menu.promotions,
      createdMs,
    );
    const order = this.toOrder(this.nextOrderId(), 'checkout', new Date(createdMs).toISOString(), req.paymentMethod, breakdown);

    // Commit everything in one new state object: reserved -> sold, order stored, key remembered.
    const sold = { ...this.state.sold };
    for (const i of active) for (const [k, v] of Object.entries(i.allocation)) sold[k] = (sold[k] ?? 0) + v;
    this.state = {
      ...this.state,
      orders: [...this.state.orders, order],
      sold,
      checkoutKeys: { ...this.state.checkoutKeys, [req.idempotencyKey]: order.id },
    };
    this.save();
    this.items = [];
    this.addKeys.clear();
    return this.ok(order);
  }

  // ----- internals -----

  private iso(): string {
    return new Date(this.now()).toISOString();
  }

  /** Lazy expiry: called at the start of every operation. Expired items keep their place but release stock. */
  private sweep(): void {
    const nowMs = this.now();
    this.items = this.items.map((i) =>
      i.status === 'active' && Date.parse(i.expiresAt) <= nowMs ? { ...i, status: 'expired', allocation: {} } : i,
    );
  }

  private remaining(): Remaining {
    const held = this.items.filter((i) => i.status === 'active').map((i) => i.allocation);
    return remainingStock(this.menu.ingredients, [this.state.sold, ...held]);
  }

  /**
   * Reserve `need` (minus what the item already holds) on a WORKING COPY of the remaining stock.
   * Nothing is written to real state here; the caller commits by swapping the items array.
   * If anything throws half-way (TC-14 fault), the working copy is simply dropped.
   */
  private reserve(need: Allocation, own: Allocation): boolean {
    try {
      const working: Remaining = { ...this.remaining() };
      for (const [ingredient, units] of Object.entries(need)) {
        if (!(ingredient in working)) continue; // unlimited
        working[ingredient] = (working[ingredient] ?? 0) + (own[ingredient] ?? 0) - units;
        // TC-14: simulate a crash after the first ingredient was taken on the working copy.
        if (this.faults.failNextReserve) {
          this.faults.failNextReserve = false;
          throw new Error('Injected reserve fault');
        }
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
    return { ok: true, data, serverTime: this.iso() };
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
