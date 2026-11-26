/**
 * T6: computes the answers to Q1-Q8 from the pure domain engines only
 * (validate, priceUnit/priceCart, usageOf/remainingStock/shortages).
 * Run: npm run answers
 *
 * Each `expect` holds a value that was hand-checked independently from the
 * menu (Appendix A); the engine output is printed next to it.
 */
import { describe, it, expect } from 'vitest';
import { validate } from '../domain/validate';
import { priceCart, priceUnit, formatBDT, type CartInput } from '../domain/pricing';
import { usageOf, remainingStock, shortages } from '../domain/stock';
import type { Config, Group } from '../domain/types';
import { menu, seed, A, B, C } from './fixture';

const promos = menu.promotions;
const groups = menu.groups;
const bdt = (p: number) => `${formatBDT(p)} BDT`;
const dhaka = (hhmm: string) => new Date(`2026-11-26T${hhmm}:00+06:00`).getTime();
const log = (title: string, lines: string[]) => console.log([`\n=== ${title} ===`, ...lines].join('\n'));

function breakdownLines(cart: CartInput, at: number): { r: ReturnType<typeof priceCart>; out: string[] } {
  const r = priceCart(cart, menu, promos, at);
  const out = [
    ...r.lines.map((l, i) => `  line ${i + 1}: unit ${bdt(l.unitPrice)} x ${l.qty} = ${bdt(l.lineTotal)}`),
    `  subtotal            ${bdt(r.subtotal)}`,
    `  eligible discounts  ${r.candidates.map((c) => `${c.id} ${bdt(c.amount)}`).join(', ') || 'none'}`,
    `  chosen discount     ${r.discount ? `${r.discount.id} -${bdt(r.discount.amount)}` : 'none'}`,
    `  coupon              ${r.coupon.entered === null ? 'not entered' : `${r.coupon.entered}: ${r.coupon.reason}`}`,
    `  after discount      ${bdt(r.discountedSubtotal)}`,
    `  VAT 5%              ${bdt(r.vat)}`,
    `  exact               ${bdt(r.payableExact)}`,
    `  payable             ${bdt(r.payable)}`,
  ];
  return { r, out };
}

describe('ANSWERS Q1-Q8', () => {
  it('Q1: max units of C from an empty cart, and the limiting ingredient', () => {
    const empty = remainingStock(menu.ingredients, []);
    expect(validate(C, groups, menu.rules)).toEqual([]);
    let max = 0;
    let blocker = '';
    for (let n = 1; n <= 100; n++) {
      const short = shortages(usageOf(C, n, groups), empty);
      if (short.length > 0) {
        blocker = short.map((s) => `${s.ingredient} (missing ${s.missing})`).join(', ');
        break;
      }
      max = n;
    }
    const per = usageOf(C, 1, groups);
    const headroom = Object.entries(per)
      .filter(([k]) => k in empty)
      .map(([k, u]) => `${k}: ${empty[k]}/${u} = ${Math.floor(empty[k]! / u)}`);
    log('Q1', [`  per unit of C: ${JSON.stringify(per)}`, ...headroom.map((h) => `  ${h}`), `  max units of C: ${max}`, `  unit ${max + 1} blocked by: ${blocker}`]);
    expect(max).toBe(2);
    expect(blocker).toBe('cheese (missing 2)');
  });

  it('Q2: cheapest valid configuration (generic search over the option space)', () => {
    // Per group, enumerate every quantity vector that can satisfy the group on its own
    // (min, step, maxDistinct, maxPerOption, and the largest max any override could give).
    const perGroup = (g: Group): Config[] => {
      const overrideMaxes = menu.rules.flatMap((r) => (r.type === 'overrideLimit' && r.groupId === g.id ? [r.max] : []));
      const cap = g.max === undefined ? (g.maxPerOption ?? 1) * g.options.length : Math.max(g.max, ...overrideMaxes);
      const perOpt = Math.min(cap, g.maxPerOption ?? cap);
      const out: Config[] = [];
      const rec = (i: number, cur: Config, total: number) => {
        if (i === g.options.length) {
          if (validate(cur, [g], []).length === 0) out.push({ ...cur });
          return;
        }
        for (let q = 0; q <= perOpt && total + q <= cap; q++) {
          const next = { ...cur };
          if (q > 0) next[g.options[i]!.id] = q;
          rec(i + 1, next, total + q);
        }
      };
      rec(0, {}, 0);
      return out;
    };
    const choices = groups.map(perGroup);
    let best = Infinity;
    let winners: Config[] = [];
    let checked = 0;
    const walk = (gi: number, cfg: Config) => {
      if (gi === choices.length) {
        checked++;
        if (validate(cfg, groups, menu.rules).length > 0) return;
        const p = priceUnit(cfg, menu, promos).unitPrice;
        if (p < best) {
          best = p;
          winners = [cfg];
        } else if (p === best) winners.push(cfg);
        return;
      }
      for (const c of choices[gi]!) walk(gi + 1, { ...cfg, ...c });
    };
    walk(0, {});
    log('Q2', [
      `  combinations checked: ${checked}`,
      `  cheapest unit price: ${bdt(best)}`,
      ...winners.map((w) => `  config: ${JSON.stringify(w)}`),
    ]);
    expect(best).toBe(36000);
    expect(winners).toContainEqual({ toast: 1, fried: 2, tofu: 1 });
    expect(winners).toHaveLength(2); // with and without free Ketchup
  }, 60_000);

  it('Q3: A x3 with MORNING15 at 10:30 and at 11:30', () => {
    const cart = { lines: [{ qty: 3, options: A }], couponCode: 'MORNING15' };
    const at1030 = breakdownLines(cart, dhaka('10:30'));
    const at1130 = breakdownLines(cart, dhaka('11:30'));
    log('Q3', ['  -- 10:30 --', ...at1030.out, '  -- 11:30 --', ...at1130.out]);
    expect(at1030.r).toMatchObject({ subtotal: 114000, discount: { id: 'C2', amount: 15000 }, vat: 4950, payableExact: 103950, payable: 104000 });
    expect(at1130.r).toMatchObject({ subtotal: 114000, discount: null, vat: 5700, payableExact: 119700, payable: 119700 });
  });

  it('Q4: after TC-10 (B edited to Omelette x1 + Fried x3, plus C x2) at 11:30', () => {
    const editedB = { ...B, omelette: 1, fried: 3 };
    expect(validate(editedB, groups, menu.rules)).toEqual([]);
    const lines = [{ qty: 1, options: editedB }, { qty: 2, options: C }];
    const withCode = breakdownLines({ lines, couponCode: 'MORNING15' }, dhaka('11:30'));
    const without = breakdownLines({ lines, couponCode: null }, dhaka('11:30'));
    log('Q4', ['  -- MORNING15 entered --', ...withCode.out, '  -- no coupon --', ...without.out]);
    for (const x of [withCode.r, without.r]) {
      expect(x).toMatchObject({ subtotal: 162350, discount: { id: 'C1', amount: 10000 }, vat: 7618, payableExact: 159968, payable: 160000 });
    }
  });

  type SeedOrder = (typeof seed.orders)[number];
  const priced = seed.orders.map((o: SeedOrder) => ({
    o,
    r: priceCart({ lines: o.lines as CartInput['lines'], couponCode: o.couponCode }, menu, promos, new Date(o.createdAt).getTime()),
  }));

  it('Q5: payable of each seed order and total revenue', () => {
    const total = priced.reduce((s, x) => s + x.r.payable, 0);
    log('Q5', [
      ...priced.map(
        ({ o, r }) =>
          `  ${o.id} ${o.createdAt} subtotal ${bdt(r.subtotal)} discount ${r.discount ? `${r.discount.id} -${bdt(r.discount.amount)}` : 'none'} VAT ${bdt(r.vat)} payable ${bdt(r.payable)}`,
      ),
      `  TOTAL revenue ${bdt(total)}`,
    ]);
    expect(priced.map((x) => x.r.payable)).toEqual([33900, 71300, 127100, 57800, 86600, 122800]);
    expect(total).toBe(499500);
  });

  it('Q6: best-selling option in units', () => {
    const units: Record<string, number> = {};
    for (const g of groups) for (const opt of g.options) units[opt.id] = 0;
    for (const o of seed.orders) for (const l of o.lines) for (const [id, q] of Object.entries(l.options)) units[id] = (units[id] ?? 0) + l.qty * (q as number);
    const ranking = Object.entries(units).sort((a, b) => b[1] - a[1]);
    log('Q6', ranking.map(([id, n], i) => `  ${i + 1}. ${id} ${n}`));
    expect(ranking[0]).toEqual(['fried', 10]);
    expect(units).toEqual({
      toast: 3, paratha: 4, croissant: 3, fried: 10, scrambled: 8, omelette: 6, sausage: 8, bacon: 3, tofu: 3,
      hashbrown: 3, mushroom: 5, beans: 3, cheese: 6, ketchup: 2, hollandaise: 4, chili: 2,
    });
  });

  it('Q7: revenue by payment method', () => {
    const byMethod: Record<string, number> = {};
    for (const { o, r } of priced) byMethod[o.paymentMethod] = (byMethod[o.paymentMethod] ?? 0) + r.payable;
    const ranking = Object.entries(byMethod).sort((a, b) => b[1] - a[1]);
    log('Q7', ranking.map(([m, p]) => `  ${m} ${bdt(p)}`));
    expect(byMethod).toEqual({ card: 214500, bkash: 157900, cash: 127100 });
  });

  it('Q8: which seed orders actually received MORNING15', () => {
    const withCode = priced.filter((x) => x.o.couponCode);
    const got = withCode.filter((x) => x.r.discount?.id === 'C2');
    log('Q8', [
      ...withCode.map(
        ({ o, r }) =>
          `  ${o.id} ${o.createdAt} subtotal ${bdt(r.subtotal)} eligible [${r.candidates.map((c) => `${c.id} ${bdt(c.amount)}`).join(', ')}] -> ${r.discount?.id ?? 'none'}; coupon: ${r.coupon.entered === null ? '-' : r.coupon.reason}`,
      ),
      `  received MORNING15: ${got.length} (${got.map((x) => x.o.id).join(', ')})`,
    ]);
    expect(got.map((x) => x.o.id)).toEqual(['ORD-1001', 'ORD-1003', 'ORD-1005']);
    const missed = withCode.find((x) => x.o.id === 'ORD-1006')!.r;
    expect(missed.coupon).toMatchObject({ valid: false, applied: false });
    expect(missed.discount).toBeNull();
  });
});
