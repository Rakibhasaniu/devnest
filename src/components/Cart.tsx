import { useMemo, useRef, useState } from 'react';
import type { Menu } from '../domain/types';
import { PAYMENT_METHODS, type CartItem, type PaymentMethod, type StoredOrder } from '../server/shopServer';
import { api, ApiRequestError, isVersionConflict, type Written } from '../client/api';
import { loadDraft, saveDraft } from '../client/draft';
import { usePricePreview } from '../client/usePricePreview';
import { useServerNow } from '../client/serverClock';
import { bdt, newKey, Totals } from './money';

interface Props {
  menu: Menu;
  items: CartItem[];
  editingId: string | null;
  cartVersion: number;

  writing: boolean;
  runWrite: <T>(write: Promise<Written<T>>) => Promise<T>;
  onConflict: () => void;
  onEdit: (item: CartItem) => void;
  onChanged: () => void;
  onPaid: (order: StoredOrder) => void;
}

const optionName = (menu: Menu, id: string) => menu.groups.flatMap((g) => g.options).find((o) => o.id === id)?.name ?? id;

export function Cart({ menu, items, editingId, cartVersion, writing, runWrite, onConflict, onEdit, onChanged, onPaid }: Props) {
  const now = useServerNow(1000);

  const [initialDraft] = useState(loadDraft);
  const [coupon, setCouponState] = useState(initialDraft.couponCode);
  const [method, setMethodState] = useState<PaymentMethod>(
    initialDraft.paymentMethod && PAYMENT_METHODS.includes(initialDraft.paymentMethod) ? initialDraft.paymentMethod : PAYMENT_METHODS[0]!,
  );
  const setCoupon = (v: string) => {
    setCouponState(v);
    saveDraft({ couponCode: v });
  };
  const setMethod = (v: PaymentMethod) => {
    setMethodState(v);
    saveDraft({ paymentMethod: v });
  };
  const [pending, setPending] = useState(false);
  const [message, setMessage] = useState<string | null>(null);
  const payKey = useRef<string | null>(null);

  const isExpired = (i: CartItem) => i.status === 'expired' || Date.parse(i.expiresAt) <= now;
  const active = (items ?? []).filter((i) => !isExpired(i));
  const activeKey = active.map((i) => `${i.id}:${i.qty}:${JSON.stringify(i.config)}`).join('|');

  const priceReq = useMemo(
    () => (active.length ? { lines: active.map((i) => ({ qty: i.qty, options: i.config })), couponCode: coupon.trim() || null } : null),
    [activeKey, coupon],
  );
  const preview = usePricePreview(priceReq);

  const enteredCoupon = menu.promotions.cartDiscounts.find(
    (d) => d.type === 'coupon' && d.code.toUpperCase() === coupon.trim().toUpperCase(),
  );

  const remove = async (id: string) => {
    setPending(true);
    setMessage(null);
    try {
      await runWrite(api.removeItem(id, cartVersion));
      onChanged();
    } catch (e) {
      if (isVersionConflict(e)) onConflict();
      else if (e instanceof ApiRequestError && e.status === 404) onChanged();
      else setMessage(e instanceof Error ? e.message : 'Remove failed');
    } finally {
      setPending(false);
    }
  };

  const pay = async () => {

    payKey.current ??= newKey();
    setPending(true);
    setMessage(null);
    try {
      const order = await runWrite(api.checkout({ idempotencyKey: payKey.current, paymentMethod: method, couponCode: coupon.trim() || null, expectedVersion: cartVersion }));
      payKey.current = null;
      setCoupon('');
      setMessage(`Paid ${order.id}: ${bdt(order.totals.payable)}${order.coupon ? ` (coupon: ${order.coupon.reason})` : ''}`);
      onPaid(order);
    } catch (e) {
      if (isVersionConflict(e)) {

        payKey.current = null;
        onConflict();
        return;
      }
      if (e instanceof ApiRequestError && e.status >= 400 && e.status < 500) payKey.current = null;
      setMessage(e instanceof Error ? e.message : 'Payment failed');
    } finally {
      setPending(false);
    }
  };

  return (
    <section className="panel">
      <h2>Cart</h2>
      {items.length === 0 && <p className="muted">Cart is empty.</p>}
      <ul className="cart">
        {items.map((i) => {
          const expired = isExpired(i);
          const left = Math.max(0, Date.parse(i.expiresAt) - now);
          const mm = Math.floor(left / 60000);
          const ss = String(Math.floor((left % 60000) / 1000)).padStart(2, '0');
          return (
            <li key={i.id} className={expired ? 'expired' : i.id === editingId ? 'editing' : ''}>
              <div>
                <strong>
                  {i.id} × {i.qty}
                </strong>{' '}
                {bdt(i.unitPrice)} each
                <div className="muted">
                  {Object.entries(i.config)
                    .map(([id, q]) => `${optionName(menu, id)}${q > 1 ? ` ×${q}` : ''}`)
                    .join(', ')}
                </div>
              </div>
              <div className="row">
                {expired ? <span className="badge">Expired — read-only</span> : <span className="timer">Held {mm}:{ss}</span>}
                {!expired && (
                  <button disabled={pending || writing} onClick={() => onEdit(i)}>
                    Edit
                  </button>
                )}
                <button disabled={pending || writing} onClick={() => void remove(i.id)}>
                  Remove
                </button>
              </div>
            </li>
          );
        })}
      </ul>

      <div className="row">
        <label>
          Coupon <input value={coupon} onChange={(e) => setCoupon(e.target.value)} placeholder="code" />
        </label>
        <label>
          Payment{' '}
          <select value={method} onChange={(e) => setMethod(e.target.value as PaymentMethod)}>
            {PAYMENT_METHODS.map((m) => (
              <option key={m}>{m}</option>
            ))}
          </select>
        </label>
      </div>
      {enteredCoupon?.type === 'coupon' && (
        <p className="muted">
          {enteredCoupon.code} is valid only before {enteredCoupon.validBefore} ({enteredCoupon.timeZone}). The final discount is decided by the
          server when you pay.
        </p>
      )}

      {preview.status === 'loading' && !preview.breakdown && <p className="muted">Pricing…</p>}
      {preview.status === 'error' && (
        <p className="warn">
          Price unavailable ({preview.error}) <button onClick={preview.retry}>Retry</button>
        </p>
      )}
      {preview.breakdown && priceReq && (
        <div className={preview.status === 'loading' ? 'stale' : ''} aria-busy={preview.status === 'loading'}>
          {preview.status === 'loading' && <p className="muted">Updating… (previous price)</p>}
          {preview.breakdown.coupon.entered !== null && <p className="muted">Coupon: {preview.breakdown.coupon.reason}</p>}
          <Totals b={preview.breakdown} />
        </div>
      )}

      <button className="primary" disabled={pending || writing || active.length === 0} onClick={() => void pay()}>
        {pending ? 'Paying…' : 'Pay'}
      </button>
      {message && <p className="info">{message}</p>}
    </section>
  );
}
