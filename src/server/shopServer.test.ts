import { ShopServer, memoryStorage, type KeyValueStorage, type SeedFile } from './shopServer';
import { menu, seed, A, B, C } from '../test/fixture';

const START = Date.parse('2026-11-26T03:00:00Z'); // 09:00 Asia/Dhaka

function setup(storage: KeyValueStorage = memoryStorage()) {
  const clock = { t: START };
  const server = new ShopServer({ menu, seed: seed as SeedFile, now: () => clock.t, storage });
  return { server, clock, storage };
}

const initialEgg = menu.ingredients.find((i) => i.id === 'egg')!.stock!;

describe('ShopServer', () => {
  it('TC-13: three adds with the same idempotency key -> one item, stock reduced once', () => {
    const { server } = setup();
    const r1 = server.addItem({ idempotencyKey: 'k1', config: A, qty: 1 });
    const r2 = server.addItem({ idempotencyKey: 'k1', config: A, qty: 1 });
    const r3 = server.addItem({ idempotencyKey: 'k1', config: A, qty: 1 });
    expect(r1.ok && r2.ok && r3.ok).toBe(true);
    if (r1.ok && r3.ok) expect(r3.data.id).toBe(r1.data.id);
    expect(server.getCart().items).toHaveLength(1);
    expect(server.getStock().remaining.egg).toBe(initialEgg - 2);
  });

  it('TC-14: a reserve that fails half-way commits nothing and returns 500', () => {
    const { server } = setup();
    const before = server.getStock().remaining;
    server.faults.failNextReserve = true;
    const r = server.addItem({ idempotencyKey: 'k1', config: B, qty: 1 });
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.status).toBe(500);
    expect(server.getStock().remaining).toEqual(before);
    expect(server.getCart().items).toHaveLength(0);
    // the fault fires once; a retry with the same key now succeeds
    expect(server.addItem({ idempotencyKey: 'k1', config: B, qty: 1 }).ok).toBe(true);
  });

  it('TC-15: after 5:00 of server time the reservation expires, stock is released, edit -> 410, remove works', () => {
    const { server, clock } = setup();
    const added = server.addItem({ idempotencyKey: 'k1', config: A, qty: 1 });
    if (!added.ok) throw new Error('add failed');
    expect(added.data.expiresAt).toBe(new Date(START + 5 * 60_000).toISOString());

    clock.t = START + 5 * 60_000 + 1;
    expect(server.getStock().remaining.egg).toBe(initialEgg);
    expect(server.getCart().items[0]?.status).toBe('expired');

    const edit = server.editItem(added.data.id, { config: A, qty: 2 });
    expect(edit.ok).toBe(false);
    if (!edit.ok) expect(edit.status).toBe(410);

    expect(server.removeItem(added.data.id).ok).toBe(true);
    expect(server.getCart().items).toHaveLength(0);
  });

  it('TC-16: two checkouts with the same key -> one order; cart empty; sold stock stays sold', () => {
    const { server } = setup();
    const seedCount = server.getOrders().orders.length;
    server.addItem({ idempotencyKey: 'a1', config: A, qty: 1 });
    const c1 = server.checkout({ idempotencyKey: 'pay1', paymentMethod: 'card', couponCode: null });
    const c2 = server.checkout({ idempotencyKey: 'pay1', paymentMethod: 'card', couponCode: null });
    expect(c1.ok && c2.ok).toBe(true);
    if (c1.ok && c2.ok) {
      expect(c2.data.id).toBe(c1.data.id);
      expect(c1.data.id).toBe(`ORD-${1000 + seedCount + 1}`);
      expect(c1.data.source).toBe('checkout');
    }
    expect(server.getOrders().orders).toHaveLength(seedCount + 1);
    expect(server.getCart().items).toHaveLength(0);
    expect(server.getStock().remaining.egg).toBe(initialEgg - 2);
  });

  it('TC-17: orders persist across a restart on the same storage and survive JSON round-trip', () => {
    const { server, storage } = setup();
    server.addItem({ idempotencyKey: 'a1', config: A, qty: 1 });
    server.checkout({ idempotencyKey: 'pay1', paymentMethod: 'bkash', couponCode: 'MORNING15' });
    const orders = server.getOrders().orders;

    const { server: restarted } = setup(storage);
    const again = restarted.getOrders().orders;
    expect(again).toEqual(orders);
    expect(JSON.parse(JSON.stringify(again))).toEqual(again);
    // sold stock persisted too
    expect(restarted.getStock().remaining.egg).toBe(initialEgg - 2);

    for (const o of again) {
      expect(o).toMatchObject({ moneyUnit: 'poisha', currency: menu.currency, timeZone: 'Asia/Dhaka' });
      expect(Number.isInteger(o.totals.payable)).toBe(true);
      expect(o.totals.payable % 100).toBe(0);
      for (const l of o.lines) expect(Object.keys(l).sort()).toEqual(['combo', 'extrasDeal', 'lineTotal', 'options', 'qty', 'unitPrice', 'unitSubtotal']);
    }
    const paid = again[again.length - 1]!;
    expect(paid.coupon).toEqual({ code: 'MORNING15', applied: true, reason: 'Applied' });
  });

  it('seed orders are priced but do not consume stock', () => {
    const { server } = setup();
    const orders = server.getOrders().orders;
    expect(orders.map((o) => o.id)).toEqual(seed.orders.map((o) => o.id));
    expect(orders.every((o) => o.source === 'seed' && o.totals.payable > 0)).toBe(true);
    expect(server.getStock().remaining.egg).toBe(initialEgg);
  });

  it('D1: an edit that is short -> 409 with every shortage; old reservation untouched', () => {
    const { server } = setup();
    server.addItem({ idempotencyKey: 'b', config: B, qty: 1 });
    const c = server.addItem({ idempotencyKey: 'c', config: C, qty: 2 });
    if (!c.ok) throw new Error('add C failed');
    const stockBefore = server.getStock().remaining;
    const cartBefore = server.getCart().items;

    const r = server.editItem(c.data.id, { config: C, qty: 3 });
    expect(r.ok).toBe(false);
    if (!r.ok) {
      expect(r.status).toBe(409);
      expect(r.error.shortages).toEqual([
        { ingredient: 'egg', missing: 2 },
        { ingredient: 'cheese', missing: 2 },
      ]);
      expect(r.error.message).toBe('Short: 2 egg, 2 cheese');
    }
    expect(server.getStock().remaining).toEqual(stockBefore);
    expect(server.getCart().items).toEqual(cartBefore);
  });

  it('rejects invalid configs with 400 and every violation', () => {
    const { server } = setup();
    const r = server.addItem({ idempotencyKey: 'x', config: { tofu: 1, sausage: 1 }, qty: 1 });
    expect(r.ok).toBe(false);
    if (!r.ok) {
      expect(r.status).toBe(400);
      expect(r.error.violations!.length).toBeGreaterThan(1);
    }
  });
});
