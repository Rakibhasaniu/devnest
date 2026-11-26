import { setupWorker } from 'msw/browser';
import { createHandlers, createShopServer } from './handlers';
import type { KeyValueStorage } from './shopServer';

function localStorageAdapter(): KeyValueStorage {
  const fallback = new Map<string, string>();
  return {
    getItem: (k) => {
      try {
        return window.localStorage.getItem(k);
      } catch {
        return fallback.get(k) ?? null;
      }
    },
    setItem: (k, v) => {
      try {
        window.localStorage.setItem(k, v);
      } catch {
        fallback.set(k, v);
      }
    },
  };
}

export const shopServer = createShopServer(localStorageAdapter());
export const worker = setupWorker(...createHandlers(shopServer));

export function startMockApi() {
  return worker.start({ onUnhandledRequest: 'bypass' });
}
