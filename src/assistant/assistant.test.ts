import { ShopServer, type SeedFile } from '../server/shopServer';
import { menu, seed, A } from '../test/fixture';
import { askAssistant, NO_DATA_REPLY } from './gemini';
import * as stats from './stats';

const reply = (parts: unknown[]) => new Response(JSON.stringify({ candidates: [{ content: { role: 'model', parts } }] }), { status: 200 });
const call = (name: string, args: Record<string, unknown> = {}) => reply([{ functionCall: { name, args } }]);
const text = (t: string) => reply([{ text: t }]);

function shop() {
  return new ShopServer({ menu, seed: seed as SeedFile, now: () => Date.parse('2026-11-26T03:00:00Z') });
}

describe('sales assistant', () => {
  it('TC-18: order count reflects a new checkout without reload (same orders source)', async () => {
    const server = shop();
    const ctx = () => ({ orders: server.getOrders().orders, menu });
    const fetchFn = vi.fn().mockResolvedValueOnce(call('countOrders')).mockResolvedValueOnce(text('6 orders'));
    const before = await askAssistant('How many orders?', ctx, { apiKey: 'k', fetchFn });

    server.addItem({ idempotencyKey: 'a', config: A, qty: 1 });
    expect(server.checkout({ idempotencyKey: 'p', paymentMethod: 'cash' }).ok).toBe(true);

    fetchFn.mockResolvedValueOnce(call('countOrders')).mockResolvedValueOnce(text('7 orders'));
    const after = await askAssistant('How many orders?', ctx, { apiKey: 'k', fetchFn });

    const n = (r: typeof before) => (r.calls[0]!.result as { count: number }).count;
    expect(n(after)).toBe(n(before) + 1);
  });

  it('TC-19: the number the bot reports is exactly the stats function result, and is sent back to the model', async () => {
    const orders = shop().getOrders().orders;
    const expected = stats.totalRevenue(orders);
    const fetchFn = vi
      .fn()
      .mockResolvedValueOnce(call('totalRevenue'))
      .mockResolvedValueOnce(text(`Total revenue is ${expected.revenue.bdt} BDT.`));
    const r = await askAssistant('Total revenue?', () => ({ orders, menu }), { apiKey: 'k', fetchFn });

    expect(r.calls).toEqual([{ name: 'totalRevenue', args: {}, result: expected }]);
    expect(r.text).toContain('4,995.00');

    const body = JSON.parse(fetchFn.mock.calls[1]![1].body as string) as { contents: { parts: { functionResponse?: { response: unknown } }[] }[] };
    expect(body.contents.at(-1)!.parts[0]!.functionResponse!.response).toEqual({ result: expected });
  });

  it('TC-20: a reply without any tool call is replaced by the fixed reply (no invented names)', async () => {
    const fetchFn = vi.fn().mockResolvedValueOnce(text('Our best customer is Rahim with 12 orders.'));
    const r = await askAssistant('Who is the best customer?', () => ({ orders: [], menu }), { apiKey: 'k', fetchFn });
    expect(r.text).toBe(NO_DATA_REPLY);
    expect(r.text).not.toContain('Rahim');
    expect(r.guarded).toBe(true);
  });

  it('typed errors: missing key, invalid key, quota, network', async () => {
    const ctx = () => ({ orders: [], menu });
    await expect(askAssistant('q', ctx, { apiKey: '', fetchFn: vi.fn() })).rejects.toMatchObject({ kind: 'missing_key' });
    const err = (status: number, body: unknown) => vi.fn().mockResolvedValue(new Response(JSON.stringify(body), { status }));
    await expect(
      askAssistant('q', ctx, { apiKey: 'k', fetchFn: err(400, { error: { message: 'API key not valid', details: [{ reason: 'API_KEY_INVALID' }] } }) }),
    ).rejects.toMatchObject({ kind: 'invalid_key' });
    await expect(askAssistant('q', ctx, { apiKey: 'k', fetchFn: err(429, { error: { message: 'quota' } }) })).rejects.toMatchObject({ kind: 'quota' });
    await expect(askAssistant('q', ctx, { apiKey: 'k', fetchFn: vi.fn().mockRejectedValue(new TypeError('fail')) })).rejects.toMatchObject({
      kind: 'network',
    });
  });

  it('503: retries once, then succeeds', async () => {
    const busy = () => new Response(JSON.stringify({ error: { code: 503, message: 'high demand', status: 'UNAVAILABLE' } }), { status: 503 });
    const fetchFn = vi.fn().mockResolvedValueOnce(busy()).mockResolvedValueOnce(call('countOrders')).mockResolvedValueOnce(text('6'));
    const r = await askAssistant('How many orders?', () => ({ orders: [], menu }), { apiKey: 'k', fetchFn, retryDelayMs: 0 });
    expect(r.calls[0]!.name).toBe('countOrders');
    expect(fetchFn).toHaveBeenCalledTimes(3);
  });

  it('503 twice -> kind unavailable with a friendly message', async () => {
    const busy = () => new Response(JSON.stringify({ error: { message: 'high demand', status: 'UNAVAILABLE' } }), { status: 503 });
    const fetchFn = vi.fn().mockImplementation(async () => busy());
    await expect(askAssistant('q', () => ({ orders: [], menu }), { apiKey: 'k', fetchFn, retryDelayMs: 0 })).rejects.toMatchObject({
      kind: 'unavailable',
      message: 'Gemini is busy right now (503). Please try again in a moment.',
    });
    expect(fetchFn).toHaveBeenCalledTimes(2);
  });

  it('404 model not found -> kind model, tells the user to set VITE_GEMINI_MODEL', async () => {
    const fetchFn = vi.fn().mockResolvedValue(
      new Response(JSON.stringify({ error: { message: 'models/gemini-2.5-flash is no longer available to new users', status: 'NOT_FOUND' } }), { status: 404 }),
    );
    const err = await askAssistant('q', () => ({ orders: [], menu }), { apiKey: 'k', model: 'gemini-2.5-flash', fetchFn }).catch((e: unknown) => e);
    expect(err).toMatchObject({ kind: 'model' });
    expect((err as Error).message).toMatch(/VITE_GEMINI_MODEL/);
    expect((err as Error).message).toMatch(/gemini-3\.8-flash/);
  });
  it('falls back to the next model when one is out of quota (429) or missing (404)', async () => {
    const quota = () => new Response(JSON.stringify({ error: { message: 'quota', status: 'RESOURCE_EXHAUSTED' } }), { status: 429 });
    const missing = () => new Response(JSON.stringify({ error: { message: 'not found' } }), { status: 404 });
    const fetchFn = vi.fn().mockResolvedValueOnce(quota()).mockResolvedValueOnce(missing()).mockResolvedValueOnce(call('countOrders')).mockResolvedValueOnce(text('6 orders'));
    const r = await askAssistant('How many orders?', () => ({ orders: [], menu }), { apiKey: 'k', fetchFn, models: ['m1', 'm2', 'm3'] });
    expect(r.calls[0]!.name).toBe('countOrders');
    const urls = fetchFn.mock.calls.map((c) => c[0] as string);
    expect(urls[0]).toContain('/models/m1:');
    expect(urls[1]).toContain('/models/m2:');
    expect(urls[2]).toContain('/models/m3:');
    expect(urls[3]).toContain('/models/m3:'); // stays on the model that worked
  });

  it('reports quota only after every model is out of quota', async () => {
    const fetchFn = vi.fn().mockImplementation(async () => new Response(JSON.stringify({ error: { message: 'quota' } }), { status: 429 }));
    await expect(askAssistant('q', () => ({ orders: [], menu }), { apiKey: 'k', fetchFn, models: ['m1', 'm2'] })).rejects.toMatchObject({ kind: 'quota' });
    expect(fetchFn).toHaveBeenCalledTimes(2);
  });
});
