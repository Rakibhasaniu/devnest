import { fireEvent, render, screen } from '@testing-library/react';
import { menu, B, C } from '../test/fixture';
import { remainingStock, usageOf } from '../domain/stock';
import type { CartItem } from '../server/shopServer';
import { Builder } from './Builder';

vi.mock('../client/api', async (orig) => ({
  ...(await orig<typeof import('../client/api')>()),
  api: { price: vi.fn(() => new Promise(() => {})) },
}));

const g = menu.groups;
const bAlloc = usageOf(B, 1, g);
const cAlloc = usageOf(C, 2, g);

const remaining = remainingStock(menu.ingredients, [bAlloc, cAlloc]);

const far = new Date(Date.now() + 3_600_000).toISOString();
const cItem: CartItem = { id: 'item-2', config: C, qty: 2, allocation: cAlloc, unitPrice: 0, reservedAt: far, expiresAt: far, status: 'active' };

function renderBuilder(editing: CartItem | null) {
  sessionStorage.clear();
  const noop = () => {};
  render(
    <Builder
      menu={menu}
      remaining={remaining}
      editing={editing}
      cartVersion={1}
      ready
      runWrite={(p) => p.then((r) => r.data)}
      onConflict={noop}
      onDone={noop}
      onStopEditing={noop}
      refreshStock={noop}
      onReserveFailed={noop}
    />,
  );
}

describe('Builder shows WHY stock blocks', () => {
  it('TC-11: editing C, qty 2 -> 3 is allowed in the select but shows every shortage and disables Save', () => {
    renderBuilder(cItem);
    fireEvent.change(screen.getByRole('combobox'), { target: { value: '3' } });
    expect(screen.getByText('Short: 2 egg, 2 cheese')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Save' })).toBeDisabled();
  });

  it('an option at "out of stock" shows the reason for one more unit', () => {
    renderBuilder(null);
    const row = screen.getByRole('button', { name: 'add Fried' }).closest('.option') as HTMLElement;
    expect(row).toHaveTextContent('out of stock');
    expect(row).toHaveTextContent('Short: 1 egg');
    expect(screen.getByRole('button', { name: 'add Fried' })).toBeDisabled();
  });
});
