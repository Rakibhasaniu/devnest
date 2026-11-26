import { useCallback, useEffect, useRef, useState } from 'react';
import type { Menu } from './domain/types';
import type { Remaining } from './domain/stock';
import { STORAGE_KEY, type CartItem, type StoredOrder } from './server/shopServer';
import { loadDraft, resolveEditing, saveDraft } from './client/draft';
import { api, type Written } from './client/api';
import { Builder, EXPIRED_MSG } from './components/Builder';
import { Cart } from './components/Cart';
import { Orders } from './components/Orders';
import { ChatPanel } from './components/ChatPanel';

export function App() {
  const [menu, setMenu] = useState<Menu | null>(null);
  const [remaining, setRemaining] = useState<Remaining>({});
  const [items, setItems] = useState<CartItem[]>([]);
  const [orders, setOrders] = useState<StoredOrder[]>([]);
  const [cartVersion, setCartVersion] = useState(0);

  const latestVersion = useRef(-1);
  const [cartLoaded, setCartLoaded] = useState(false);
  const [writes, setWrites] = useState(0);
  const [editing, setEditingState] = useState<CartItem | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const draftRestored = useRef(false);

  const setEditing = useCallback((item: CartItem | null) => {
    setEditingState(item);
    saveDraft({ editingItemId: item?.id ?? null });
  }, []);
  const [failNext, setFailNext] = useState(false);
  const [loadError, setLoadError] = useState<string | null>(null);

  const refreshStock = useCallback(() => void api.getStock().then((r) => r?.remaining && setRemaining(r.remaining)).catch(() => {}), []);
  const refreshCart = useCallback(() => {
    void api
      .getCart()
      .then((r) => {
        if (!r || !Array.isArray(r.items)) return; // ignore malformed responses instead of crashing the render
        if (r.version < latestVersion.current) return;
        latestVersion.current = r.version;
        setItems(r.items);
        setCartVersion(r.version);

        if (!draftRestored.current) {
          draftRestored.current = true;
          const draft = loadDraft();
          const restored = resolveEditing(draft, r.items);
          setEditing(restored);
          if (draft.editingItemId && !restored) setNotice(EXPIRED_MSG);
        }
        setCartLoaded(true);
      })
      .catch(() => {});
    refreshStock();
  }, [refreshStock]);
  const refreshOrders = useCallback(() => void api.getOrders().then((r) => setOrders(r.orders)).catch(() => {}), []);

  useEffect(() => {
    api
      .getMenu()
      .then((r) => setMenu(r.menu))
      .catch((e: Error) => setLoadError(e.message));
    refreshCart();
    refreshOrders();

    const id = setInterval(refreshCart, 10_000);

    const onStorage = (e: StorageEvent) => {
      if (e.key === STORAGE_KEY) {
        refreshCart();
        refreshOrders();
      }
    };
    window.addEventListener('storage', onStorage);
    return () => {
      clearInterval(id);
      window.removeEventListener('storage', onStorage);
    };
  }, [refreshCart, refreshOrders]);

  const runWrite = useCallback(async <T,>(write: Promise<Written<T>>): Promise<T> => {
    setWrites((n) => n + 1);
    try {
      const { data, version } = await write;
      if (version > latestVersion.current) {
        latestVersion.current = version;
        setCartVersion(version);
      }
      return data;
    } finally {
      setWrites((n) => n - 1);
    }
  }, []);

  const onConflict = useCallback(() => {
    setNotice('Your cart changed in another tab — reloaded. Nothing was overwritten.');
    refreshCart();
  }, [refreshCart]);

  const editingItem = editing
    ? (items.find((i) => i.id === editing.id) ?? { ...editing, status: 'expired' as const, allocation: {} })
    : null;

  const toggleFault = async () => {
    const next = !failNext;
    await api.setFaults({ failNextReserve: next });
    setFailNext(next);
  };

  if (loadError) return <p className="warn">Could not load menu: {loadError}</p>;
  if (!menu) return <p className="muted">Loading…</p>;

  return (
    <div className="app">
      <header>
        <h1>{menu.product.name}</h1>
        <label className="dev">
          <input type="checkbox" checked={failNext} onChange={() => void toggleFault()} /> Fail next reserve (dev)
        </label>
      </header>
      {notice && (
        <p className="warn" role="status">
          {notice} <button onClick={() => setNotice(null)}>OK</button>
        </p>
      )}
      <main className="columns">
        <Builder
          menu={menu}
          remaining={remaining}
          editing={editingItem}
          cartVersion={cartVersion}
          ready={cartLoaded}
          runWrite={runWrite}
          onConflict={onConflict}
          onDone={() => {
            setEditing(null);
            refreshCart();
          }}
          onStopEditing={() => setEditing(null)}
          refreshStock={refreshCart}
          onReserveFailed={() => setFailNext(false)}
        />
        <div className="stack">
          <Cart
            menu={menu}
            items={items}
            editingId={editing?.id ?? null}
            cartVersion={cartVersion}
            writing={writes > 0}
            runWrite={runWrite}
            onConflict={onConflict}
            onEdit={setEditing}
            onChanged={refreshCart}
            onPaid={() => {
              setEditing(null);
              refreshCart();
              refreshOrders();
            }}
          />
          <ChatPanel orders={orders} menu={menu} />
          <Orders orders={orders} />
        </div>
      </main>
    </div>
  );
}
