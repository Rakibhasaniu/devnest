import type { Menu } from '../domain/types';
import type { StoredOrder } from '../server/shopServer';
import * as stats from './stats';

export interface ToolContext {
  orders: StoredOrder[];
  menu: Menu;
}

const dateParam = {
  type: 'OBJECT',
  properties: { date: { type: 'STRING', description: 'Local date YYYY-MM-DD in Asia/Dhaka. Omit for all orders.' } },
};
const noParams = { type: 'OBJECT', properties: {} };

export const functionDeclarations = [
  { name: 'countOrders', description: 'Number of orders, optionally on one local date.', parameters: dateParam },
  { name: 'totalRevenue', description: 'Revenue = sum of payable (VAT included, whole BDT), optionally on one date.', parameters: dateParam },
  { name: 'bestSellingOption', description: 'Option with the most units sold (line qty x option qty), with ties.', parameters: noParams },
  { name: 'revenueByPaymentMethod', description: 'Revenue per payment method (card, bkash, cash).', parameters: noParams },
  { name: 'averageOrderValue', description: 'Average payable per order.', parameters: noParams },
  { name: 'couponUsage', description: 'Coupons entered vs applied, with reasons for coupons that were not applied.', parameters: noParams },
  {
    name: 'ordersOnDate',
    description: 'List orders on a local date (YYYY-MM-DD, Asia/Dhaka).',
    parameters: { type: 'OBJECT', properties: { date: { type: 'STRING' } }, required: ['date'] },
  },
  {
    name: 'explainUnavailable',
    description: 'Call this when the question cannot be answered from the order data (e.g. customers, profit, stock history).',
    parameters: { type: 'OBJECT', properties: { topic: { type: 'STRING' } }, required: ['topic'] },
  },
];

export const AVAILABLE_FIELDS = ['id', 'createdAt', 'paymentMethod', 'lines (qty, options, prices)', 'coupon (code, applied, reason)', 'totals (subtotal, discount, vat, payable)'];

type Args = Record<string, unknown>;
const str = (v: unknown) => (typeof v === 'string' && v ? v : undefined);

export function runTool(name: string, args: Args, ctx: ToolContext): unknown {
  const { orders, menu } = ctx;
  switch (name) {
    case 'countOrders':
      return stats.countOrders(orders, { date: str(args.date) });
    case 'totalRevenue':
      return stats.totalRevenue(orders, { date: str(args.date) });
    case 'bestSellingOption':
      return stats.bestSellingOption(orders, menu);
    case 'revenueByPaymentMethod':
      return stats.revenueByPaymentMethod(orders);
    case 'averageOrderValue':
      return stats.averageOrderValue(orders);
    case 'couponUsage':
      return stats.couponUsage(orders);
    case 'ordersOnDate':
      return stats.ordersOnDate(orders, { date: str(args.date) ?? '' });
    case 'explainUnavailable':
      return { available: false, topic: str(args.topic) ?? 'unknown', availableFields: AVAILABLE_FIELDS };
    default:
      return { error: `Unknown tool ${name}` };
  }
}
