import type { Config, Group, Ingredient } from './types';

/** ingredient id -> units */
export type Allocation = Record<string, number>;
/** ingredient id -> units still free; ingredients that are unlimited are absent */
export type Remaining = Record<string, number>;

function add(into: Allocation, from: Allocation, factor = 1): Allocation {
  for (const [k, v] of Object.entries(from)) into[k] = (into[k] ?? 0) + v * factor;
  return into;
}

/** Ingredients a configuration consumes, multiplied by the cart item quantity. */
export function usageOf(config: Config, itemQty: number, groups: Group[]): Allocation {
  const out: Allocation = {};
  for (const g of groups) {
    for (const o of g.options) {
      const q = config[o.id] ?? 0;
      if (q > 0) add(out, o.uses, q * itemQty);
    }
  }
  return out;
}

/** Stock minus every allocation (active reservations and sold stock). */
export function remainingStock(ingredients: Ingredient[], allocations: Allocation[]): Remaining {
  const out: Remaining = {};
  for (const i of ingredients) if (i.stock !== null) out[i.id] = i.stock;
  for (const a of allocations) {
    for (const [k, v] of Object.entries(a)) if (k in out) out[k] = (out[k] ?? 0) - v;
  }
  return out;
}

export interface Shortage {
  ingredient: string;
  missing: number;
}

/**
 * Every ingredient that is short for `need`. `ownAllocation` is what the item being
 * edited already holds: it counts as available to itself (net-difference rule).
 */
export function shortages(need: Allocation, remaining: Remaining, ownAllocation: Allocation = {}): Shortage[] {
  const out: Shortage[] = [];
  for (const [ingredient, units] of Object.entries(need)) {
    if (!(ingredient in remaining)) continue; // unlimited
    const available = (remaining[ingredient] ?? 0) + (ownAllocation[ingredient] ?? 0);
    if (units > available) out.push({ ingredient, missing: units - available });
  }
  return out;
}

export function formatShortages(list: Shortage[], ingredients: Ingredient[]): string {
  if (list.length === 0) return '';
  const name = (id: string) => ingredients.find((i) => i.id === id)?.name ?? id;
  return `Short: ${list.map((s) => `${s.missing} ${name(s.ingredient)}`).join(', ')}`;
}

/**
 * For every option: how many more units can be added to the configuration right now.
 * null = unlimited (option uses no stocked ingredient).
 */
export function canAddPerOption(args: {
  config: Config;
  itemQty: number;
  remaining: Remaining;
  groups: Group[];
  ownAllocation?: Allocation;
}): Record<string, number | null> {
  const { config, itemQty, remaining, groups, ownAllocation = {} } = args;
  const used = usageOf(config, itemQty, groups);
  const free: Remaining = {};
  for (const k of Object.keys(remaining)) {
    free[k] = (remaining[k] ?? 0) + (ownAllocation[k] ?? 0) - (used[k] ?? 0);
  }
  const out: Record<string, number | null> = {};
  for (const g of groups) {
    for (const o of g.options) {
      let best: number | null = null;
      for (const [k, per] of Object.entries(o.uses)) {
        if (!(k in free) || per <= 0) continue;
        const n = Math.max(0, Math.floor((free[k] ?? 0) / (per * itemQty)));
        best = best === null ? n : Math.min(best, n);
      }
      out[o.id] = best;
    }
  }
  return out;
}
