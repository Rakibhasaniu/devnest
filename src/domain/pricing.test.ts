import { priceCart, priceUnit } from './pricing';
import { menu, A, B, C } from '../test/fixture';

const dhaka = (hms: string) => new Date(`2026-11-26T${hms}+06:00`).getTime();

describe('priceCart (integer poisha)', () => {
  it('TC-05: unit prices A = 380.00, B = 679.50, C = 490.00', () => {
    expect(priceUnit(A, menu, menu.promotions).unitPrice).toBe(38000);
    expect(priceUnit(B, menu, menu.promotions).unitPrice).toBe(67950);
    expect(priceUnit(C, menu, menu.promotions).unitPrice).toBe(49000);
  });

  const cartBC = (couponCode: string | null) => ({ lines: [{ qty: 1, options: B }, { qty: 2, options: C }], couponCode });

  it('TC-06: B x1 + C x2 at 10:59:59 -> C2 150.00 beats C1, VAT 75.48, payable 1,585', () => {
    const r = priceCart(cartBC('MORNING15'), menu, menu.promotions, dhaka('10:59:59'));
    expect(r.subtotal).toBe(165950);
    expect(r.candidates).toEqual([
      expect.objectContaining({ id: 'C1', amount: 10000 }),
      expect.objectContaining({ id: 'C2', amount: 15000 }),
    ]);
    expect(r.discount).toMatchObject({ id: 'C2', amount: 15000 });
    expect(r.vat).toBe(7548);
    expect(r.payableExact).toBe(158498);
    expect(r.payable).toBe(158500);
    expect(r.coupon).toMatchObject({ entered: 'MORNING15', applied: true });
  });

  it('TC-07: same cart at 11:00:00 -> coupon rejected, C1 100.00, VAT 77.98, payable 1,637', () => {
    const r = priceCart(cartBC('MORNING15'), menu, menu.promotions, dhaka('11:00:00'));
    expect(r.discount).toMatchObject({ id: 'C1', amount: 10000 });
    expect(r.vat).toBe(7798);
    expect(r.payable).toBe(163700);
    expect(r.coupon).toMatchObject({ entered: 'MORNING15', valid: false, applied: false });
  });

  it('tie between C1 and C2 picks C1', () => {
    // a subtotal where 15% == 100 BDT exactly is impossible above 1,200, so use a custom promo set
    const promos = { ...menu.promotions, cartDiscounts: menu.promotions.cartDiscounts.map((d) => (d.type === 'coupon' ? { ...d, cap: 10000 } : d)) };
    const r = priceCart(cartBC('morning15'), menu, promos, dhaka('09:00:00'));
    expect(r.discount?.id).toBe('C1');
    expect(r.coupon).toMatchObject({ valid: true, applied: false });
  });

  it('half-up rounding helpers', () => {
    expect(priceCart({ lines: [{ qty: 1, options: B }] }, menu, menu.promotions, dhaka('12:00:00')).payable % 100).toBe(0);
  });
});
