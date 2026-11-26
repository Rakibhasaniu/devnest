import { http, HttpResponse, delay } from 'msw';
import menuJson from './fixtures/menu.json';
import seedJson from './fixtures/orders.seed.json';
import type { Menu } from '../domain/types';
import type { CartLineInput } from '../domain/pricing';
import type { Config } from '../domain/types';
import { ShopServer, memoryStorage, type KeyValueStorage, type PaymentMethod, type Result, type SeedFile } from './shopServer';

export const SERVER_CLOCK_SKEW_MS = 90_000;

export function createShopServer(storage: KeyValueStorage = memoryStorage()): ShopServer {
  return new ShopServer({
    menu: menuJson as Menu,
    seed: seedJson as SeedFile,
    now: () => Date.now() + SERVER_CLOCK_SKEW_MS,
    storage,
  });
}

export interface HandlerSettings {

  latency: [number, number];

  priceLatency: [number, number];

  priceFailRate: number;
  random: () => number;
}

export const defaultSettings: HandlerSettings = {
  latency: [50, 150],
  priceLatency: [200, 1500],
  priceFailRate: 0.15,
  random: Math.random,
};

export function createHandlers(server: ShopServer, overrides: Partial<HandlerSettings> = {}) {
  const s: HandlerSettings = { ...defaultSettings, ...overrides };
  const wait = ([min, max]: [number, number]) => delay(Math.round(min + s.random() * (max - min)));

  const respond = <T>(r: Result<T>) =>
    r.ok
      ? HttpResponse.json({ data: r.data, version: r.version, serverTime: r.serverTime })
      : HttpResponse.json({ error: r.error, serverTime: r.serverTime }, { status: r.status });

  const missingVersion = () =>
    HttpResponse.json(
      { error: { code: 'VERSION_REQUIRED', message: 'expectedVersion is required' }, serverTime: server.getMenu().serverTime },
      { status: 400 },
    );
  const isVersion = (v: unknown): v is number => typeof v === 'number' && Number.isInteger(v);

  return [
    http.get('/api/menu', async () => {
      await wait(s.latency);
      return HttpResponse.json(server.getMenu());
    }),
    http.get('/api/stock', async () => {
      await wait(s.latency);
      return HttpResponse.json(server.getStock());
    }),
    http.get('/api/cart', async () => {
      await wait(s.latency);
      return HttpResponse.json(server.getCart());
    }),
    http.get('/api/orders', async () => {
      await wait(s.latency);
      return HttpResponse.json(server.getOrders());
    }),
    http.post('/api/cart/items', async ({ request }) => {
      const body = (await request.json()) as { idempotencyKey: string; config: Config; qty: number; expectedVersion?: number };
      await wait(s.latency);
      if (!isVersion(body.expectedVersion)) return missingVersion();
      return respond(server.addItem(body));
    }),
    http.put('/api/cart/items/:id', async ({ request, params }) => {
      const body = (await request.json()) as { config: Config; qty: number; expectedVersion?: number };
      await wait(s.latency);
      if (!isVersion(body.expectedVersion)) return missingVersion();
      return respond(server.editItem(String(params.id), body));
    }),
    http.delete('/api/cart/items/:id', async ({ params, request }) => {
      const raw = new URL(request.url).searchParams.get('expectedVersion');
      const expectedVersion = raw === null || raw === '' ? NaN : Number(raw);
      await wait(s.latency);
      if (!isVersion(expectedVersion)) return missingVersion();
      return respond(server.removeItem(String(params.id), { expectedVersion }));
    }),
    http.post('/api/price', async ({ request }) => {
      const body = (await request.json()) as { lines: CartLineInput[]; couponCode?: string | null };
      await wait(s.priceLatency);
      if (s.random() < s.priceFailRate) {
        return HttpResponse.json(
          { error: { code: 'PRICE_UNAVAILABLE', message: 'Pricing service unavailable, please retry.' }, serverTime: server.getMenu().serverTime },
          { status: 503 },
        );
      }
      return HttpResponse.json(server.price(body));
    }),
    http.post('/api/checkout', async ({ request }) => {
      const body = (await request.json()) as {
        idempotencyKey: string;
        paymentMethod: PaymentMethod;
        couponCode?: string | null;
        expectedVersion?: number;
      };
      await wait(s.latency);
      if (!isVersion(body.expectedVersion)) return missingVersion();
      return respond(server.checkout(body));
    }),

    http.post('/api/dev/faults', async ({ request }) => {
      const body = (await request.json()) as { failNextReserve?: boolean };
      server.faults.failNextReserve = Boolean(body.failNextReserve);
      return HttpResponse.json({ faults: { ...server.faults }, serverTime: server.getMenu().serverTime });
    }),
  ];
}
