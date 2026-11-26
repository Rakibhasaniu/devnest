import { usageOf, remainingStock, shortages, formatShortages, canAddPerOption } from './stock';
import { menu, A, B, C } from '../test/fixture';

const g = menu.groups;
const ing = menu.ingredients;
const bAlloc = usageOf(B, 1, g);
const cAlloc = usageOf(C, 2, g);
const remaining = remainingStock(ing, [bAlloc, cAlloc]);

describe('shared ingredient stock', () => {
  it('TC-08: B x1 + C x2 leaves egg 0, cheese 0, croissant 1; a new egg item is blocked with reason', () => {
    expect(remaining).toMatchObject({ egg: 0, cheese: 0, croissant: 1 });
    const short = shortages(usageOf(A, 1, g), remaining);
    expect(formatShortages(short, ing)).toBe('Short: 2 egg');
  });

  it('TC-09: edit B to Omelette x3 + Fried x1 -> "Short: 1 egg" (B\'s own 6 eggs count as available)', () => {
    const edited = { ...B, omelette: 3, fried: 1 };
    expect(formatShortages(shortages(usageOf(edited, 1, g), remaining, bAlloc), ing)).toBe('Short: 1 egg');
  });

  it('TC-10: edit B to Omelette x1 + Fried x3 is allowed and leaves 1 egg', () => {
    const edited = { ...B, omelette: 1, fried: 3 };
    const need = usageOf(edited, 1, g);
    expect(shortages(need, remaining, bAlloc)).toEqual([]);
    expect(remainingStock(ing, [need, cAlloc]).egg).toBe(1);
  });

  it('TC-11: C quantity 2 -> 3 lists every shortage: "Short: 2 egg, 2 cheese"', () => {
    expect(formatShortages(shortages(usageOf(C, 3, g), remaining, cAlloc), ing)).toBe('Short: 2 egg, 2 cheese');
  });

  it('per-option "can still add" counts, 0 when out, null when unlimited', () => {
    const free = remainingStock(ing, []);
    const counts = canAddPerOption({ config: { omelette: 2 }, itemQty: 1, remaining: free, groups: g });
    expect(counts.omelette).toBe(3); // 10 eggs - 4 used by the config = 6 -> 3 omelettes
    expect(counts.fried).toBe(6);
    expect(counts.ketchup).toBeNull();
    const qty3 = canAddPerOption({ config: { omelette: 2 }, itemQty: 3, remaining: free, groups: g });
    expect(qty3.omelette).toBe(0); // 4 * 3 = 12 eggs already > 10
    const editing = canAddPerOption({ config: B, itemQty: 1, remaining, ownAllocation: bAlloc, groups: g });
    expect(editing.fried).toBe(0);
    expect(editing.croissant).toBe(1);
  });
});
