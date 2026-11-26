import type { Config } from '../domain/types';
import { PAYMENT_METHODS, type CartItem, type PaymentMethod } from '../server/shopServer';

export const MAX_QTY = 3;

export interface Draft {
  config: Config;
  qty: number;
  editingItemId: string | null;
  couponCode: string;
  paymentMethod: PaymentMethod | null;
}

export const DRAFT_KEY = 'smart-order-builder/draft/v1';
export const emptyDraft = (): Draft => ({ config: {}, qty: 1, editingItemId: null, couponCode: '', paymentMethod: null });

type Store = Pick<Storage, 'getItem' | 'setItem'>;

function defaultStore(): Store | null {
  try {
    return typeof window !== 'undefined' ? window.sessionStorage : null;
  } catch {
    return null;
  }
}

export function loadDraft(store: Store | null = defaultStore()): Draft {
  try {
    const raw = store?.getItem(DRAFT_KEY);
    if (!raw) return emptyDraft();
    const d = JSON.parse(raw) as Partial<Draft>;

    return {
      config: d.config && typeof d.config === 'object' ? d.config : {},
      qty: typeof d.qty === 'number' ? Math.min(MAX_QTY, Math.max(1, Math.round(d.qty))) : 1,
      editingItemId: typeof d.editingItemId === 'string' ? d.editingItemId : null,
      couponCode: typeof d.couponCode === 'string' ? d.couponCode : '',
      paymentMethod: d.paymentMethod && PAYMENT_METHODS.includes(d.paymentMethod) ? d.paymentMethod : null,
    };
  } catch {
    return emptyDraft();
  }
}

export function saveDraft(patch: Partial<Draft>, store: Store | null = defaultStore()): void {
  try {
    store?.setItem(DRAFT_KEY, JSON.stringify({ ...loadDraft(store), ...patch }));
  } catch {

  }
}

export function clearConfigDraft(store: Store | null = defaultStore()): void {
  saveDraft({ config: {}, qty: 1, editingItemId: null }, store);
}

export function resolveEditing(draft: Draft, items: CartItem[]): CartItem | null {
  if (!draft.editingItemId) return null;
  return items.find((i) => i.id === draft.editingItemId && i.status === 'active') ?? null;
}
