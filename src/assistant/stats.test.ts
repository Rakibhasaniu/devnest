import { ShopServer, type SeedFile } from '../server/shopServer';
import { menu, seed } from '../test/fixture';
import * as stats from './stats';

const orders = new ShopServer({ menu, seed: seed as SeedFile, now: () => Date.parse('2026-11-26T03:00:00Z') }).getOrders().orders;

describe('stats over seed orders', () => {
  it('payable per order', () => {
    expect(orders.map((o) => o.totals.payable / 100)).toEqual([339, 713, 1271, 578, 866, 1228]);
  });
  it('count and revenue', () => {
    expect(stats.countOrders(orders)).toEqual({ date: 'all', count: 6 });
    expect(stats.totalRevenue(orders).revenue).toEqual({ poisha: 499500, bdt: '4,995.00' });
  });
  it('filters by Asia/Dhaka date', () => {
    const n = orders.filter((o) => stats.localDate(o) === '2026-11-21').length;
    expect(stats.countOrders(orders, { date: '2026-11-21' }).count).toBe(n);
    expect(stats.ordersOnDate(orders, { date: '2026-11-21' }).orders.map((o) => o.id)).toContain('ORD-1003');
  });
  it('best-selling option is Fried with 10 units', () => {
    expect(stats.bestSellingOption(orders, menu)).toMatchObject({ units: 10, options: [{ id: 'fried', name: 'Fried', units: 10 }], tie: false });
  });
  it('revenue by payment method', () => {
    const r = stats.revenueByPaymentMethod(orders);
    expect(r.card?.bdt).toBe('2,145.00');
    expect(r.bkash?.bdt).toBe('1,579.00');
    expect(r.cash?.bdt).toBe('1,271.00');
  });
  it('average order value', () => {
    expect(stats.averageOrderValue(orders).average.poisha).toBe(83250);
  });
  it('coupon usage', () => {
    const c = stats.couponUsage(orders);
    expect(c.applied).toBe(3);
    expect(c.appliedOrders).toEqual(['ORD-1001', 'ORD-1003', 'ORD-1005']);
    expect(c.notApplied.map((n) => n.orderId)).toEqual(['ORD-1006']);
  });
});
