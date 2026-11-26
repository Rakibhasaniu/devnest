import type { Config, Menu, Poisha, Promotions } from './types';

/** Round n/d half-up using integers only (n >= 0, d > 0). No floats touch money. */
export function divRoundHalfUp(n: number, d: number): number {
  return Math.floor((2 * n + d) / (2 * d));
}

/** percent% of amount, rounded half-up to the nearest poisha. */
export function percentOf(amount: Poisha, percent: number): Poisha {
  return divRoundHalfUp(amount * percent, 100);
}

export interface UnitBreakdown {
  unitSubtotal: Poisha; // step 1
  extrasDeal: Poisha; // step 2 discount
  combo: Poisha; // step 3 discount
  unitPrice: Poisha; // after steps 1-3
}

/** Steps 1-3 for ONE unit of a configured item. */
export function priceUnit(config: Config, menu: Pick<Menu, 'product' | 'groups'>, promos: Promotions): UnitBreakdown {
  const unitsInGroup = (groupId: string) =>
    menu.groups.find((g) => g.id === groupId)?.options.reduce((s, o) => s + (config[o.id] ?? 0), 0) ?? 0;

  // Step 1
  let unitSubtotal = menu.product.basePrice;
  for (const g of menu.groups) for (const o of g.options) unitSubtotal += o.price * (config[o.id] ?? 0);

  // Step 2: P2 extras deal - floor(units / every) cheapest extra units are free
  let extrasDeal = 0;
  const dealGroup = menu.groups.find((g) => g.id === promos.extrasDeal.groupId);
  if (dealGroup && promos.extrasDeal.every > 0) {
    const unitPrices: number[] = [];
    for (const o of dealGroup.options) for (let i = 0; i < (config[o.id] ?? 0); i++) unitPrices.push(o.price);
    unitPrices.sort((a, b) => a - b);
    const free = Math.floor(unitPrices.length / promos.extrasDeal.every);
    extrasDeal = unitPrices.slice(0, free).reduce((s, p) => s + p, 0);
  }
  const afterStep2 = unitSubtotal - extrasDeal;

  // Step 3: P1 combo - percent off the step-2 amount when every condition holds
  const comboApplies = promos.combo.conditions.every((c) => unitsInGroup(c.groupId) >= c.minUnits);
  const combo = comboApplies ? percentOf(afterStep2, promos.combo.percent) : 0;

  return { unitSubtotal, extrasDeal, combo, unitPrice: afterStep2 - combo };
}

export interface CartLineInput {
  qty: number;
  options: Config;
}
export interface CartInput {
  lines: CartLineInput[];
  couponCode?: string | null;
}

export interface PricedLine extends UnitBreakdown {
  qty: number;
  options: Config;
  lineTotal: Poisha;
}

export type CouponStatus =
  | { entered: null }
  | { entered: string; valid: boolean; applied: boolean; reason: string };

export interface CartBreakdown {
  lines: PricedLine[];
  subtotal: Poisha;
  /** Every cart discount that was eligible, with its amount. */
  candidates: { id: string; label: string; amount: Poisha }[];
  /** The single discount applied (largest; tie -> tieBreak order), or null. */
  discount: { id: string; label: string; amount: Poisha } | null;
  coupon: CouponStatus;
  discountedSubtotal: Poisha;
  vat: Poisha;
  /** discounted subtotal + VAT, before rounding to whole BDT */
  payableExact: Poisha;
  /** rounded half-up to whole BDT, still expressed in poisha (multiple of 100) */
  payable: Poisha;
  pricedAt: string;
}

/** Seconds since local midnight of `epochMs` in an IANA time zone. */
export function localSecondsOfDay(epochMs: number, timeZone: string): number {
  const parts = new Intl.DateTimeFormat('en-GB', {
    timeZone,
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
    hourCycle: 'h23',
  }).formatToParts(new Date(epochMs));
  const get = (t: string) => Number(parts.find((p) => p.type === t)?.value ?? 0);
  return get('hour') * 3600 + get('minute') * 60 + get('second');
}

function hhmmToSeconds(hhmm: string): number {
  const [h = 0, m = 0] = hhmm.split(':').map(Number);
  return h * 3600 + m * 60;
}

/**
 * Pure pricing engine shared by the mock server, the UI and the tests.
 * Order: 1 unit subtotal, 2 extras deal, 3 combo, 4 lines, 5 one cart discount, 6 VAT + rounding.
 */
export function priceCart(
  cart: CartInput,
  menu: Pick<Menu, 'product' | 'groups'>,
  promos: Promotions,
  serverTime: number,
): CartBreakdown {
  const lines: PricedLine[] = cart.lines.map((l) => {
    const unit = priceUnit(l.options, menu, promos);
    return { ...unit, qty: l.qty, options: l.options, lineTotal: unit.unitPrice * l.qty };
  });
  const subtotal = lines.reduce((s, l) => s + l.lineTotal, 0);

  const entered = cart.couponCode?.trim() ? cart.couponCode.trim().toUpperCase() : null;
  let coupon: CouponStatus = { entered: null };
  const candidates: CartBreakdown['candidates'] = [];

  for (const d of promos.cartDiscounts) {
    if (d.type === 'threshold') {
      if (subtotal >= d.minSubtotal) candidates.push({ id: d.id, label: d.label, amount: Math.min(d.amount, subtotal) });
    } else if (entered !== null && entered === d.code.toUpperCase()) {
      const secs = localSecondsOfDay(serverTime, d.timeZone);
      const limit = hhmmToSeconds(d.validBefore);
      if (secs < limit) {
        candidates.push({ id: d.id, label: d.label, amount: Math.min(percentOf(subtotal, d.percent), d.cap) });
        coupon = { entered, valid: true, applied: false, reason: '' };
      } else {
        coupon = { entered, valid: false, applied: false, reason: `${d.code} is only valid before ${d.validBefore} (${d.timeZone})` };
      }
    }
  }
  if (entered !== null && coupon.entered === null) {
    coupon = { entered, valid: false, applied: false, reason: `Unknown coupon code ${entered}` };
  }

  const rank = (id: string) => {
    const i = promos.tieBreak.indexOf(id);
    return i === -1 ? Number.MAX_SAFE_INTEGER : i;
  };
  const discount =
    [...candidates].sort((a, b) => b.amount - a.amount || rank(a.id) - rank(b.id))[0] ?? null;

  if (coupon.entered !== null && coupon.valid) {
    const won = discount !== null && promos.cartDiscounts.find((d) => d.id === discount.id)?.type === 'coupon';
    coupon = won
      ? { ...coupon, applied: true, reason: 'Applied' }
      : { ...coupon, applied: false, reason: `Valid, but ${discount?.id ?? 'another discount'} gives a larger discount` };
  }

  const discountedSubtotal = subtotal - (discount?.amount ?? 0);
  const vat = percentOf(discountedSubtotal, promos.vatPercent);
  const payableExact = discountedSubtotal + vat;
  const payable = divRoundHalfUp(payableExact, 100) * 100;

  return {
    lines,
    subtotal,
    candidates,
    discount,
    coupon,
    discountedSubtotal,
    vat,
    payableExact,
    payable,
    pricedAt: new Date(serverTime).toISOString(),
  };
}

/** 165950 -> "1,659.50" */
export function formatBDT(p: Poisha): string {
  const sign = p < 0 ? '-' : '';
  const abs = Math.abs(p);
  const taka = Math.floor(abs / 100).toLocaleString('en-US');
  return `${sign}${taka}.${String(abs % 100).padStart(2, '0')}`;
}
