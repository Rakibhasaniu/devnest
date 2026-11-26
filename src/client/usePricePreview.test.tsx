import { act, render, screen } from '@testing-library/react';
import type { CartBreakdown } from '../domain/pricing';
import { api, type PriceRequest } from './api';
import { PRICE_DEBOUNCE_MS, usePricePreview } from './usePricePreview';

vi.mock('./api', () => ({ api: { price: vi.fn() } }));
const priceMock = vi.mocked(api.price);

function deferred<T>() {
  let resolve!: (v: T) => void;
  let reject!: (e: unknown) => void;
  const promise = new Promise<T>((res, rej) => {
    resolve = res;
    reject = rej;
  });
  return { promise, resolve, reject };
}

const breakdown = (payable: number) => ({ payable }) as CartBreakdown;
const req = (toastQty: number): PriceRequest => ({ lines: [{ qty: 1, options: { toast: toastQty } }], couponCode: null });

function Preview({ request }: { request: PriceRequest | null }) {
  const p = usePricePreview(request);
  return (
    <div>
      <span data-testid="status">{p.status}</span>
      <span data-testid="payable">{p.breakdown?.payable ?? '-'}</span>
      <button onClick={p.retry}>Retry</button>
    </div>
  );
}

const flush = () => act(async () => {});

beforeEach(() => {
  vi.useFakeTimers();
  priceMock.mockReset();
});
afterEach(() => vi.useRealTimers());

describe('usePricePreview', () => {
  it('debounces: rapid changes send one request for the last config', async () => {
    priceMock.mockResolvedValue(breakdown(500));
    const { rerender } = render(<Preview request={req(1)} />);
    rerender(<Preview request={req(2)} />);
    rerender(<Preview request={req(3)} />);
    await act(async () => vi.advanceTimersByTime(PRICE_DEBOUNCE_MS));
    expect(priceMock).toHaveBeenCalledTimes(1);
    expect(priceMock.mock.calls[0]![0]).toEqual(req(3));
  });

  it('TC-12: out-of-order responses -> only the latest config price is shown', async () => {
    const first = deferred<CartBreakdown>();
    const second = deferred<CartBreakdown>();
    priceMock.mockReturnValueOnce(first.promise).mockReturnValueOnce(second.promise);

    const { rerender } = render(<Preview request={req(1)} />);
    await act(async () => vi.advanceTimersByTime(PRICE_DEBOUNCE_MS));
    rerender(<Preview request={req(2)} />);
    await act(async () => vi.advanceTimersByTime(PRICE_DEBOUNCE_MS));
    expect(priceMock).toHaveBeenCalledTimes(2);

    expect(priceMock.mock.calls[0]![1]!.aborted).toBe(true);

    second.resolve(breakdown(2000));
    await flush();
    expect(screen.getByTestId('payable')).toHaveTextContent('2000');
    first.resolve(breakdown(1000));
    await flush();
    expect(screen.getByTestId('payable')).toHaveTextContent('2000');
    expect(screen.getByTestId('status')).toHaveTextContent('ok');
  });

  it('a stale failure does not overwrite the latest result', async () => {
    const first = deferred<CartBreakdown>();
    priceMock.mockReturnValueOnce(first.promise).mockResolvedValueOnce(breakdown(3000));
    const { rerender } = render(<Preview request={req(1)} />);
    await act(async () => vi.advanceTimersByTime(PRICE_DEBOUNCE_MS));
    rerender(<Preview request={req(2)} />);
    await act(async () => vi.advanceTimersByTime(PRICE_DEBOUNCE_MS));
    first.reject(new Error('boom'));
    await flush();
    expect(screen.getByTestId('status')).toHaveTextContent('ok');
    expect(screen.getByTestId('payable')).toHaveTextContent('3000');
  });

  it('failure -> error state; retry re-requests and shows the price', async () => {
    priceMock.mockRejectedValueOnce(new Error('Pricing service unavailable')).mockResolvedValueOnce(breakdown(4200));
    render(<Preview request={req(1)} />);
    await act(async () => vi.advanceTimersByTime(PRICE_DEBOUNCE_MS));
    expect(screen.getByTestId('status')).toHaveTextContent('error');

    act(() => screen.getByText('Retry').click());
    await act(async () => vi.advanceTimersByTime(PRICE_DEBOUNCE_MS));
    expect(priceMock).toHaveBeenCalledTimes(2);
    expect(screen.getByTestId('status')).toHaveTextContent('ok');
    expect(screen.getByTestId('payable')).toHaveTextContent('4200');
  });

  it('null request -> idle, no call', async () => {
    render(<Preview request={null} />);
    await act(async () => vi.advanceTimersByTime(PRICE_DEBOUNCE_MS));
    expect(priceMock).not.toHaveBeenCalled();
    expect(screen.getByTestId('status')).toHaveTextContent('idle');
  });
});
