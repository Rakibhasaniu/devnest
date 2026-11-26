import { useEffect, useMemo, useRef, useState } from 'react';
import type { Config, Menu } from '../domain/types';
import { validate } from '../domain/validate';
import { canAddPerOption, formatShortages, shortages, usageOf, type Remaining } from '../domain/stock';
import type { CartItem } from '../server/shopServer';
import { api, ApiRequestError, isVersionConflict, type Written } from '../client/api';
import { clearConfigDraft, loadDraft, MAX_QTY, saveDraft } from '../client/draft';
import { usePricePreview } from '../client/usePricePreview';
import { useServerNow } from '../client/serverClock';
import { bdt, newKey, Totals } from './money';

export const EXPIRED_MSG = 'Reservation expired, stock released. Your changes are kept — add them as a new item?';

interface Props {
  menu: Menu;
  remaining: Remaining;
  editing: CartItem | null;

  cartVersion: number;

  ready: boolean;

  runWrite: <T>(write: Promise<Written<T>>) => Promise<T>;

  onConflict: () => void;
  onDone: () => void;
  onStopEditing: () => void;
  refreshStock: () => void;

  onReserveFailed: () => void;
}

export function Builder({ menu, remaining, editing, cartVersion, ready, runWrite, onConflict, onDone, onStopEditing, refreshStock, onReserveFailed }: Props) {

  const [initialDraft] = useState(loadDraft);
  const [config, setConfig] = useState<Config>(initialDraft.config);
  const [qty, setQty] = useState(initialDraft.qty);

  const loadedEditId = useRef(initialDraft.editingItemId);
  const [pending, setPending] = useState(false);
  const [message, setMessage] = useState<string | null>(null);
  const [serverExpired, setServerExpired] = useState(false);
  const attemptKey = useRef<string | null>(null);
  const now = useServerNow(1000);

  useEffect(() => {

    if (!editing && !ready) return;
    if ((editing?.id ?? null) === loadedEditId.current) return;
    loadedEditId.current = editing?.id ?? null;
    if (editing) {
      setConfig(editing.config);
      setQty(editing.qty);
      setMessage(null);
      setServerExpired(false);
    }
  }, [editing?.id, ready]); // eslint-disable-line react-hooks/exhaustive-deps

  useEffect(() => {
    attemptKey.current = null;
    saveDraft({ config, qty });
  }, [config, qty]);

  const expired = editing !== null && (serverExpired || editing.status === 'expired' || Date.parse(editing.expiresAt) <= now);

  const own = editing && !expired ? editing.allocation : {};

  const violations = useMemo(() => validate(config, menu.groups, menu.rules), [config, menu]);
  const canAdd = useMemo(
    () => canAddPerOption({ config, itemQty: qty, remaining, groups: menu.groups, ownAllocation: own }),
    [config, qty, remaining, menu, own],
  );

  const optionShortText = (optionId: string) =>
    formatShortages(
      shortages(usageOf({ ...config, [optionId]: (config[optionId] ?? 0) + 1 }, qty, menu.groups), remaining, own),
      menu.ingredients,
    );

  const shortText = formatShortages(shortages(usageOf(config, qty, menu.groups), remaining, own), menu.ingredients);

  const priceReq = useMemo(
    () => (violations.length === 0 ? { lines: [{ qty, options: config }], couponCode: null } : null),
    [violations, qty, config],
  );
  const preview = usePricePreview(priceReq);
  const line = preview.breakdown?.lines[0];

  const change = (optionId: string, delta: number) => {
    setMessage(null);
    setConfig((c) => {
      const next = { ...c, [optionId]: Math.max(0, (c[optionId] ?? 0) + delta) };
      if (next[optionId] === 0) delete next[optionId];
      return next;
    });
  };

  const submit = async (asNew: boolean) => {
    attemptKey.current ??= newKey();
    setPending(true);
    setMessage(null);
    try {
      if (editing && !asNew) await runWrite(api.editItem(editing.id, { config, qty, expectedVersion: cartVersion }));
      else await runWrite(api.addItem({ idempotencyKey: attemptKey.current, config, qty, expectedVersion: cartVersion }));
      attemptKey.current = null;
      clearConfigDraft();
      setConfig({});
      setQty(1);
      onDone();
    } catch (e) {
      if (isVersionConflict(e)) {

        onConflict();
      } else if (e instanceof ApiRequestError && e.status === 409) {

        setMessage(e.error.message);
        refreshStock();
      } else if (e instanceof ApiRequestError && e.error.code === 'KEY_ALREADY_USED') {

        attemptKey.current = null;
        setMessage('Please press Add to Cart again.');
      } else if (e instanceof ApiRequestError && (e.status === 410 || e.status === 404)) {

        setServerExpired(true);
        refreshStock();
      } else {
        if (e instanceof ApiRequestError && e.status === 500) onReserveFailed();
        setMessage(e instanceof Error ? e.message : 'Something went wrong');
      }
    } finally {
      setPending(false);
    }
  };

  const addAsNew = () => {
    onStopEditing();
    attemptKey.current = null;
    setServerExpired(false);
  };

  const blocked = !ready || pending || violations.length > 0 || shortText !== '';

  return (
    <section className="panel">
      <h2>{editing ? `Editing ${editing.id}` : menu.product.name}</h2>
      {menu.groups.map((g) => (
        <fieldset key={g.id} className="group">
          <legend>
            {g.name}
            <small>
              {' '}
              min {g.min}
              {g.max !== undefined && `, max ${g.max}`}
              {g.step && `, step ${g.step}`}
              {g.maxDistinct && `, up to ${g.maxDistinct} kinds`}
            </small>
          </legend>
          {g.options.map((o) => {
            const n = config[o.id] ?? 0;
            const left = canAdd[o.id];
            return (
              <div key={o.id} className="option">
                <span className="name">
                  {o.name} <small>{o.price ? `+${bdt(o.price)}` : 'free'}</small>
                </span>
                <span className="can">{left === null || left === undefined ? '' : left === 0 ? 'out of stock' : `can add ${left}`}</span>
                <button aria-label={`remove ${o.name}`} disabled={n === 0} onClick={() => change(o.id, -1)}>
                  −
                </button>
                <span className="count">{n}</span>
                <button aria-label={`add ${o.name}`} disabled={left === 0} onClick={() => change(o.id, 1)}>
                  +
                </button>
                {left === 0 && <span className="short-reason">{optionShortText(o.id)}</span>}
              </div>
            );
          })}
        </fieldset>
      ))}

      <label className="qty">
        Quantity{' '}
        <select value={qty} onChange={(e) => setQty(Number(e.target.value))}>
          {Array.from({ length: MAX_QTY }, (_, i) => i + 1).map((n) => (
            <option key={n}>{n}</option>
          ))}
        </select>
      </label>

      {violations.length > 0 && (
        <ul className="violations">
          {violations.map((v, i) => (
            <li key={i}>{v.message}</li>
          ))}
        </ul>
      )}
      {shortText && <p className="warn">{shortText}</p>}
      {message && <p className="warn">{message}</p>}

      <div className="preview">
        {preview.status === 'loading' && !preview.breakdown && <p className="muted">Pricing…</p>}
        {preview.status === 'error' && (
          <p className="warn">
            Price unavailable ({preview.error}) <button onClick={preview.retry}>Retry</button>
          </p>
        )}
        {preview.breakdown && line && priceReq && (
          <div className={preview.status === 'loading' ? 'stale' : ''} aria-busy={preview.status === 'loading'}>
            {preview.status === 'loading' && <p className="muted">Updating… (previous price)</p>}
            <dl className="totals">
              <dt>Unit subtotal</dt>
              <dd>{bdt(line.unitSubtotal)}</dd>
              {line.extrasDeal > 0 && (
                <>
                  <dt>{menu.promotions.extrasDeal.label}</dt>
                  <dd>-{bdt(line.extrasDeal)}</dd>
                </>
              )}
              {line.combo > 0 && (
                <>
                  <dt>{menu.promotions.combo.label}</dt>
                  <dd>-{bdt(line.combo)}</dd>
                </>
              )}
              <dt>Unit price</dt>
              <dd>{bdt(line.unitPrice)}</dd>
              <dt>× {line.qty}</dt>
              <dd>{bdt(line.lineTotal)}</dd>
            </dl>
            <Totals b={preview.breakdown} />
          </div>
        )}
      </div>

      {expired ? (
        <div className="warn">
          <p>{EXPIRED_MSG}</p>
          <button onClick={addAsNew}>Add as new item</button>
        </div>
      ) : (
        <div className="actions">
          <button className="primary" disabled={blocked} onClick={() => void submit(false)}>
            {pending ? 'Saving…' : editing ? 'Save' : 'Add to Cart'}
          </button>
          {editing && (
            <button disabled={pending} onClick={onStopEditing}>
              Cancel edit
            </button>
          )}
        </div>
      )}
    </section>
  );
}
