import type { Config, Menu } from '../domain/types';
import type { CartBreakdown, CartLineInput } from '../domain/pricing';
import type { Remaining } from '../domain/stock';
import type { ApiError, CartItem, PaymentMethod, StoredOrder } from '../server/shopServer';
import { updateServerTime } from './serverClock';

export class ApiRequestError extends Error {
  constructor(
    readonly status: number,
    readonly error: ApiError,
  ) {
    super(error.message);
    this.name = 'ApiRequestError';
  }
}

async function request<T>(method: string, path: string, body?: unknown, signal?: AbortSignal): Promise<T> {
  let res: Response;
  try {
    res = await fetch(`/api${path}`, {
      method,
      headers: body === undefined ? undefined : { 'Content-Type': 'application/json' },
      body: body === undefined ? undefined : JSON.stringify(body),
      signal,
    });
  } catch (e) {
    if (e instanceof DOMException && e.name === 'AbortError') throw e;
    throw new ApiRequestError(0, { code: 'NETWORK', message: 'Network error, please retry.' });
  }
  const parsed: unknown = await res.json().catch(() => null);
  // A 200 that is not JSON (e.g. Vite's index.html before the mock worker is active) is a failure, not an empty success.
  if (parsed === null || typeof parsed !== 'object') {
    throw new ApiRequestError(res.ok ? 0 : res.status, { code: 'BAD_RESPONSE', message: 'Unexpected server response, please retry.' });
  }
  const json = parsed as { serverTime?: string; error?: ApiError };

  updateServerTime(json.serverTime);
  if (!res.ok) throw new ApiRequestError(res.status, json.error ?? { code: 'HTTP_' + res.status, message: res.statusText });
  return json as T;
}

export const isVersionConflict = (e: unknown): e is ApiRequestError =>
  e instanceof ApiRequestError && e.error.code === 'CART_VERSION_CONFLICT';

type Data<T> = { data: T; version: number; serverTime: string };

export interface Written<T> {
  data: T;
  version: number;
}
const written = <T>(r: Data<T>): Written<T> => ({ data: r.data, version: r.version });

export interface PriceRequest {
  lines: CartLineInput[];
  couponCode?: string | null;
}

export const api = {
  getMenu: () => request<{ menu: Menu; serverTime: string }>('GET', '/menu'),
  getStock: () => request<{ remaining: Remaining; serverTime: string }>('GET', '/stock'),
  getCart: () => request<{ items: CartItem[]; version: number; serverTime: string }>('GET', '/cart'),
  getOrders: () => request<{ orders: StoredOrder[]; serverTime: string }>('GET', '/orders'),

  addItem: (body: { idempotencyKey: string; config: Config; qty: number; expectedVersion: number }) =>
    request<Data<CartItem>>('POST', '/cart/items', body).then(written),
  editItem: (id: string, body: { config: Config; qty: number; expectedVersion: number }) =>
    request<Data<CartItem>>('PUT', `/cart/items/${encodeURIComponent(id)}`, body).then(written),
  removeItem: (id: string, expectedVersion: number) =>
    request<Data<{ id: string }>>('DELETE', `/cart/items/${encodeURIComponent(id)}?expectedVersion=${expectedVersion}`).then(written),
  price: (body: PriceRequest, signal?: AbortSignal) =>
    request<{ breakdown: CartBreakdown; serverTime: string }>('POST', '/price', body, signal).then((r) => r.breakdown),
  checkout: (body: { idempotencyKey: string; paymentMethod: PaymentMethod; couponCode?: string | null; expectedVersion: number }) =>
    request<Data<StoredOrder>>('POST', '/checkout', body).then(written),
  setFaults: (faults: { failNextReserve: boolean }) => request<{ faults: { failNextReserve?: boolean } }>('POST', '/dev/faults', faults),
};
