import { clearConfigDraft, DRAFT_KEY, emptyDraft, MAX_QTY, loadDraft, resolveEditing, saveDraft } from './draft';
import type { CartItem } from '../server/shopServer';

function memStore() {
  const m = new Map<string, string>();
  return { getItem: (k: string) => m.get(k) ?? null, setItem: (k: string, v: string) => void m.set(k, v) };
}
const item = (id: string, status: CartItem['status']) => ({ id, status }) as CartItem;

describe('G3 draft persistence', () => {
  it('save -> load round-trips and merges partial updates', () => {
    const store = memStore();
    saveDraft({ config: { toast: 1 }, qty: 2 }, store);
    saveDraft({ couponCode: 'MORNING15', paymentMethod: 'bkash', editingItemId: 'item-1' }, store);
    expect(loadDraft(store)).toEqual({ config: { toast: 1 }, qty: 2, editingItemId: 'item-1', couponCode: 'MORNING15', paymentMethod: 'bkash' });
  });

  it('missing, corrupt or blocked storage gives an empty draft', () => {
    expect(loadDraft(memStore())).toEqual(emptyDraft());
    const bad = memStore();
    bad.setItem(DRAFT_KEY, '{nope');
    expect(loadDraft(bad)).toEqual(emptyDraft());
    const throwing = { getItem: () => { throw new Error('blocked'); }, setItem: () => { throw new Error('blocked'); } };
    expect(loadDraft(throwing)).toEqual(emptyDraft());
    expect(() => saveDraft({ qty: 3 }, throwing)).not.toThrow();
  });

  it('clear after a successful add keeps coupon and payment method', () => {
    const store = memStore();
    saveDraft({ config: { toast: 1 }, qty: 3, editingItemId: 'item-1', couponCode: 'X', paymentMethod: 'cash' }, store);
    clearConfigDraft(store);
    expect(loadDraft(store)).toEqual({ ...emptyDraft(), couponCode: 'X', paymentMethod: 'cash' });
  });

  it('restoring edit mode only for an item that is still active', () => {
    const d = { ...emptyDraft(), editingItemId: 'item-1' };
    expect(resolveEditing(d, [item('item-1', 'active')])?.id).toBe('item-1');
    expect(resolveEditing(d, [item('item-1', 'expired')])).toBeNull();
    expect(resolveEditing(d, [])).toBeNull();
    expect(resolveEditing(emptyDraft(), [item('item-1', 'active')])).toBeNull();
  });

  it('clamps qty to an integer 1..MAX_QTY and drops an unknown payment method', () => {
    const store = memStore();
    store.setItem(DRAFT_KEY, JSON.stringify({ qty: 99, paymentMethod: 'bitcoin' }));
    expect(loadDraft(store)).toMatchObject({ qty: MAX_QTY, paymentMethod: null });
    store.setItem(DRAFT_KEY, JSON.stringify({ qty: 0.5, paymentMethod: 'bkash' }));
    expect(loadDraft(store)).toMatchObject({ qty: 1, paymentMethod: 'bkash' });
  });
});
