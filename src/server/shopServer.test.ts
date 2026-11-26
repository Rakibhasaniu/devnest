import { ShopServer, memoryStorage, type KeyValueStorage, type SeedFile } from './shopServer';
import { menu, seed, A, B, C } from '../test/fixture';

const START = Date.parse('2026-11-26T03:00:00Z');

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

  it('review: a late duplicate add for a removed item does not bring it back', () => {
    const { server } = setup();
    const r = server.addItem({ idempotencyKey: 'k1', config: A, qty: 1 });
    if (!r.ok) throw new Error('add failed');
    server.removeItem(r.data.id);
    const late = server.addItem({ idempotencyKey: 'k1', config: A, qty: 1 });
    expect(late.ok).toBe(false);
    expect(server.getCart().items).toHaveLength(0);
    expect(server.getStock().remaining.egg).toBe(initialEgg);
  });

  it('review: saving an edit keeps the original expiry (no endless hold by re-saving)', () => {
    const { server, clock } = setup();
    const r = server.addItem({ idempotencyKey: 'k1', config: A, qty: 1 });
    if (!r.ok) throw new Error('add failed');
    clock.t = START + 4 * 60_000;
    const e = server.editItem(r.data.id, { config: A, qty: 2 });
    if (!e.ok) throw new Error('edit failed');
    expect(e.data.expiresAt).toBe(r.data.expiresAt);
  });

  it('review: corrupt or old-shape storage is reseeded instead of breaking Pay', () => {
    const storage = memoryStorage();
    storage.setItem('smart-order-builder/v1', '{"orders": "nope"');
    const { server } = setup(storage);
    expect(server.getOrders().orders).toHaveLength(6);
    server.addItem({ idempotencyKey: 'k1', config: A, qty: 1 });
    expect(server.checkout({ idempotencyKey: 'p1', paymentMethod: 'cash' }).ok).toBe(true);
  });

  it('review: two servers on one storage (two tabs) do not overwrite each other\'s orders', () => {

    const storage = memoryStorage();
    const tabA = setup(storage).server;
    const tabB = setup(storage).server;
    tabA.addItem({ idempotencyKey: 'a', config: A, qty: 1 });
    const oa = tabA.checkout({ idempotencyKey: 'pa', paymentMethod: 'card' });
    tabB.addItem({ idempotencyKey: 'b', config: A, qty: 1 });
    const ob = tabB.checkout({ idempotencyKey: 'pb', paymentMethod: 'cash' });
    if (!oa.ok || !ob.ok) throw new Error('checkout failed');
    expect(ob.data.id).not.toBe(oa.data.id);
    expect(tabA.getOrders().orders).toHaveLength(8);
    expect(tabB.getStock().remaining.egg).toBe(initialEgg - 4);
  });
});

describe('Part G: shared persisted cart', () => {
  it('G1: a new server on the same storage (refresh / 2nd tab) sees the active item and its reservation', () => {
    const { server, storage, clock } = setup();
    const r = server.addItem({ idempotencyKey: 'k1', config: A, qty: 1 });
    if (!r.ok) throw new Error('add failed');

    const reloaded = new ShopServer({ menu, seed: seed as SeedFile, now: () => clock.t, storage });
    expect(reloaded.getCart().items.map((i) => [i.id, i.status])).toEqual([[r.data.id, 'active']]);
    expect(reloaded.getStock().remaining.egg).toBe(initialEgg - 2);

    const replay = reloaded.addItem({ idempotencyKey: 'k1', config: A, qty: 1 });
    expect(replay.ok && replay.data.id).toBe(r.data.id);
    expect(reloaded.getStock().remaining.egg).toBe(initialEgg - 2);
  });

  it('G1: after a refresh past expiresAt the item is expired and its stock released', () => {
    const { server, storage, clock } = setup();
    server.addItem({ idempotencyKey: 'k1', config: A, qty: 1 });
    clock.t = START + 5 * 60_000 + 1;
    const reloaded = new ShopServer({ menu, seed: seed as SeedFile, now: () => clock.t, storage });
    expect(reloaded.getCart().items[0]?.status).toBe('expired');
    expect(reloaded.getStock().remaining.egg).toBe(initialEgg);
  });

  it('G2: every cart write bumps the version; GET cart returns it', () => {
    const { server } = setup();
    const v0 = server.getCart().version;
    const r = server.addItem({ idempotencyKey: 'k1', config: A, qty: 1, expectedVersion: v0 });
    if (!r.ok) throw new Error('add failed');
    const v1 = server.getCart().version;
    expect(v1).toBeGreaterThan(v0);
    expect(server.editItem(r.data.id, { config: A, qty: 2, expectedVersion: v1 }).ok).toBe(true);
    expect(server.getCart().version).toBeGreaterThan(v1);
  });

  it('G2: a stale expectedVersion -> 409 CART_VERSION_CONFLICT with the current cart; nothing changes', () => {
    const storage = memoryStorage();
    const tabA = setup(storage).server;
    const tabB = setup(storage).server;
    const stale = tabB.getCart().version;
    const added = tabA.addItem({ idempotencyKey: 'a', config: A, qty: 1, expectedVersion: stale });
    if (!added.ok) throw new Error('add failed');

    const before = { cart: tabB.getCart(), stock: tabB.getStock().remaining, orders: tabB.getOrders().orders.length };
    const results = [
      tabB.addItem({ idempotencyKey: 'b', config: A, qty: 1, expectedVersion: stale }),
      tabB.editItem(added.data.id, { config: A, qty: 3, expectedVersion: stale }),
      tabB.removeItem(added.data.id, { expectedVersion: stale }),
      tabB.checkout({ idempotencyKey: 'pb', paymentMethod: 'cash', expectedVersion: stale }),
    ];
    for (const r of results) {
      expect(r.ok).toBe(false);
      if (!r.ok) {
        expect(r.status).toBe(409);
        expect(r.error.code).toBe('CART_VERSION_CONFLICT');
        expect(r.error.cart).toEqual({ items: before.cart.items, version: before.cart.version });
      }
    }
    expect(tabB.getCart().items).toEqual(before.cart.items);
    expect(tabB.getCart().version).toBe(before.cart.version);
    expect(tabB.getStock().remaining).toEqual(before.stock);
    expect(tabB.getOrders().orders).toHaveLength(before.orders);
  });

  it('G2: every successful write (and an idempotent replay) returns the current cart version', () => {
    const { server } = setup();
    const add = server.addItem({ idempotencyKey: 'k1', config: A, qty: 1 });
    if (!add.ok) throw new Error('add failed');
    expect(add.version).toBe(server.getCart().version);
    const replay = server.addItem({ idempotencyKey: 'k1', config: A, qty: 1 });
    expect(replay.ok && replay.version).toBe(server.getCart().version);
    const edit = server.editItem(add.data.id, { config: A, qty: 2 });
    expect(edit.ok && edit.version).toBe(server.getCart().version);
    const add2 = server.addItem({ idempotencyKey: 'k2', config: A, qty: 1 });
    if (!add2.ok) throw new Error('add failed');
    const rm = server.removeItem(add2.data.id);
    expect(rm.ok && rm.version).toBe(server.getCart().version);
    const pay = server.checkout({ idempotencyKey: 'p1', paymentMethod: 'cash' });
    expect(pay.ok && pay.version).toBe(server.getCart().version);
  });

  it('G: a saved cart of the wrong shape is replaced by an empty cart, orders kept', () => {
    const { server, storage } = setup();
    server.addItem({ idempotencyKey: 'k1', config: A, qty: 1 });
    server.checkout({ idempotencyKey: 'p1', paymentMethod: 'cash' });
    const saved = JSON.parse(storage.getItem('smart-order-builder/v1')!) as Record<string, unknown>;
    storage.setItem('smart-order-builder/v1', JSON.stringify({ ...saved, cart: { items: 'nope', addKeys: null } }));
    const reloaded = setup(storage).server;
    expect(reloaded.getCart().items).toEqual([]);
    expect(reloaded.getOrders().orders).toHaveLength(7);
    expect(reloaded.addItem({ idempotencyKey: 'k9', config: A, qty: 1 }).ok).toBe(true);
  });

  it('G2: an expiry alone does not cause a version conflict', () => {
    const { server, clock } = setup();
    server.addItem({ idempotencyKey: 'k1', config: A, qty: 1 });
    const v = server.getCart().version;
    clock.t = START + 5 * 60_000 + 1;
    const r = server.addItem({ idempotencyKey: 'k2', config: A, qty: 1, expectedVersion: v });
    expect(r.ok).toBe(true);
    expect(server.getCart().items.map((i) => i.status)).toEqual(['expired', 'active']);
  });

  it('G2: idempotent replays return the stored result even with an old version', () => {
    const { server } = setup();
    const v0 = server.getCart().version;
    const add = server.addItem({ idempotencyKey: 'k1', config: A, qty: 1, expectedVersion: v0 });
    const replayAdd = server.addItem({ idempotencyKey: 'k1', config: A, qty: 1, expectedVersion: v0 });
    expect(replayAdd.ok && add.ok && replayAdd.data.id === add.data.id).toBe(true);

    const v1 = server.getCart().version;
    const pay = server.checkout({ idempotencyKey: 'p1', paymentMethod: 'card', expectedVersion: v1 });
    const replayPay = server.checkout({ idempotencyKey: 'p1', paymentMethod: 'card', expectedVersion: v1 });
    expect(pay.ok && replayPay.ok && replayPay.data.id === pay.data.id).toBe(true);
  });
});
