import { formatBDT } from '../domain/pricing';
import type { CartBreakdown } from '../domain/pricing';

export const bdt = (p: number) => `৳${formatBDT(p)}`;

export function newKey(): string {
  return typeof crypto !== 'undefined' && 'randomUUID' in crypto ? crypto.randomUUID() : `k-${Math.random().toString(36).slice(2)}`;
}

export function Totals({ b }: { b: CartBreakdown }) {
  return (
    <dl className="totals">
      <dt>Subtotal</dt>
      <dd>{bdt(b.subtotal)}</dd>
      {b.discount && (
        <>
          <dt>{b.discount.label}</dt>
          <dd>-{bdt(b.discount.amount)}</dd>
        </>
      )}
      <dt>VAT</dt>
      <dd>{bdt(b.vat)}</dd>
      <dt>Exact</dt>
      <dd>{bdt(b.payableExact)}</dd>
      <dt className="strong">Payable</dt>
      <dd className="strong">{bdt(b.payable)}</dd>
    </dl>
  );
}
