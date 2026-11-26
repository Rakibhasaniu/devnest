import { useCallback, useEffect, useRef, useState } from 'react';
import type { CartBreakdown } from '../domain/pricing';
import { api, type PriceRequest } from './api';

export interface PricePreview {
  status: 'idle' | 'loading' | 'ok' | 'error';
  breakdown?: CartBreakdown;
  error?: string;
  retry: () => void;
}

export const PRICE_DEBOUNCE_MS = 300;

export function usePricePreview(request: PriceRequest | null): PricePreview {
  const [state, setState] = useState<Omit<PricePreview, 'retry'>>({ status: 'idle' });
  const [attempt, setAttempt] = useState(0);
  const latestId = useRef(0);

  const key = request ? JSON.stringify(request) : null;

  useEffect(() => {
    const id = ++latestId.current;
    if (key === null) {
      setState({ status: 'idle' });
      return;
    }
    const body = JSON.parse(key) as PriceRequest;
    const controller = new AbortController();

    setState((s) => ({ status: 'loading', breakdown: s.breakdown }));

    const timer = setTimeout(() => {
      api.price(body, controller.signal).then(
        (breakdown) => {
          if (id !== latestId.current) return;
          setState({ status: 'ok', breakdown });
        },
        (e: unknown) => {
          if (id !== latestId.current || controller.signal.aborted) return;
          setState({ status: 'error', error: e instanceof Error ? e.message : 'Price unavailable' });
        },
      );
    }, PRICE_DEBOUNCE_MS);

    return () => {
      clearTimeout(timer);
      controller.abort();
    };
  }, [key, attempt]);

  const retry = useCallback(() => setAttempt((n) => n + 1), []);
  return { ...state, retry };
}
