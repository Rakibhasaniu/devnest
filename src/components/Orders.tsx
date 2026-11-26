import type { StoredOrder } from '../server/shopServer';
import { bdt } from './money';

export function Orders({ orders }: { orders: StoredOrder[] }) {
  const download = () => {
    const blob = new Blob([JSON.stringify({ moneyUnit: 'poisha', orders }, null, 2)], { type: 'application/json' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = 'orders.json';
    a.click();
    URL.revokeObjectURL(url);
  };
  return (
    <section className="panel">
      <h2>Orders ({orders.length})</h2>
      <button onClick={download}>Download orders.json</button>
      <div className="table-scroll">
      <table className="orders">
        <thead>
          <tr>
            <th>Id</th>
            <th>Created</th>
            <th>Method</th>
            <th>Coupon</th>
            <th>Payable</th>
          </tr>
        </thead>
        <tbody>
          {[...orders].reverse().map((o) => (
            <tr key={o.id}>
              <td>{o.id}</td>
              <td>{new Date(o.createdAt).toLocaleString('en-GB', { timeZone: o.timeZone })}</td>
              <td>{o.paymentMethod}</td>
              <td>{o.coupon ? `${o.coupon.code} ${o.coupon.applied ? '✓' : '✗'}` : '—'}</td>
              <td>{bdt(o.totals.payable)}</td>
            </tr>
          ))}
        </tbody>
      </table>
      </div>
    </section>
  );
}
