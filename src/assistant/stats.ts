import type { Menu, Poisha } from '../domain/types';
import { divRoundHalfUp, formatBDT } from '../domain/pricing';
import type { StoredOrder } from '../server/shopServer';

export interface Money {
  poisha: Poisha;
  bdt: string;
}
const money = (p: Poisha): Money => ({ poisha: p, bdt: formatBDT(p) });

const DEFAULT_TZ = 'Asia/Dhaka';

export function localDate(order: Pick<StoredOrder, 'createdAt' | 'timeZone'>): string {
  return new Intl.DateTimeFormat('en-CA', {
    timeZone: order.timeZone || DEFAULT_TZ,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).format(new Date(order.createdAt));
}

const onDate = (orders: StoredOrder[], date?: string) => (date ? orders.filter((o) => localDate(o) === date) : orders);
const sumPayable = (orders: StoredOrder[]) => orders.reduce((s, o) => s + o.totals.payable, 0);

export function countOrders(orders: StoredOrder[], args: { date?: string } = {}) {
  return { date: args.date ?? 'all', count: onDate(orders, args.date).length };
}

export function totalRevenue(orders: StoredOrder[], args: { date?: string } = {}) {
  const list = onDate(orders, args.date);
  return { date: args.date ?? 'all', orders: list.length, revenue: money(sumPayable(list)) };
}

export function bestSellingOption(orders: StoredOrder[], menu: Menu) {
  const units: Record<string, number> = {};
  for (const o of orders) for (const l of o.lines) for (const [id, q] of Object.entries(l.options)) units[id] = (units[id] ?? 0) + l.qty * q;
  const max = Math.max(0, ...Object.values(units));
  const nameOf = (id: string) => menu.groups.flatMap((g) => g.options).find((op) => op.id === id)?.name ?? id;
  const winners = Object.entries(units)
    .filter(([, u]) => u === max && max > 0)
    .map(([id]) => ({ id, name: nameOf(id), units: max }));
  return { units: max, options: winners, tie: winners.length > 1 };
}

export function revenueByPaymentMethod(orders: StoredOrder[]) {
  const by: Record<string, Poisha> = {};
  for (const o of orders) by[o.paymentMethod] = (by[o.paymentMethod] ?? 0) + o.totals.payable;
  return Object.fromEntries(Object.entries(by).map(([k, v]) => [k, money(v)]));
}

export function averageOrderValue(orders: StoredOrder[]) {
  const avg = orders.length === 0 ? 0 : divRoundHalfUp(sumPayable(orders), orders.length);
  return { orders: orders.length, average: money(avg) };
}

export function couponUsage(orders: StoredOrder[]) {
  const entered = orders.filter((o) => o.coupon !== null);
  const applied = entered.filter((o) => o.coupon?.applied);
  return {
    entered: entered.length,
    applied: applied.length,
    appliedOrders: applied.map((o) => o.id),
    notApplied: entered.filter((o) => !o.coupon?.applied).map((o) => ({ orderId: o.id, code: o.coupon?.code, reason: o.coupon?.reason })),
  };
}

export function ordersOnDate(orders: StoredOrder[], args: { date: string }) {
  return {
    date: args.date,
    orders: onDate(orders, args.date).map((o) => ({ id: o.id, createdAt: o.createdAt, paymentMethod: o.paymentMethod, payable: money(o.totals.payable) })),
  };
}
