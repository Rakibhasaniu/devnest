import { validate } from './validate';
import { menu } from '../test/fixture';

const run = (config: Record<string, number>) => validate(config, menu.groups, menu.rules);

describe('validate (rules engine)', () => {
  it('TC-01: Scrambled x3 is blocked by the eggs step', () => {
    const v = run({ toast: 1, scrambled: 3, sausage: 1 });
    expect(v).toHaveLength(1);
    expect(v[0]).toMatchObject({ groupId: 'eggs' });
    expect(v[0]!.message).toMatch(/eggs total must be 2-6 in steps of 2/i);
  });

  it('Scrambled x1 + Fried x1 (with bread + protein) is valid', () => {
    expect(run({ toast: 1, scrambled: 1, fried: 1, sausage: 1 })).toEqual([]);
  });

  it('A, B and C from Section 9 are valid', () => {
    expect(run({ toast: 1, scrambled: 2, sausage: 1, ketchup: 1 })).toEqual([]);
    expect(run({ croissant: 1, omelette: 2, fried: 2, sausage: 1, bacon: 1, hashbrown: 1, mushroom: 1, hollandaise: 1 })).toEqual([]);
    expect(run({ paratha: 1, fried: 2, tofu: 1, cheese: 2, beans: 1, mushroom: 1, chili: 1 })).toEqual([]);
  });

  it('TC-02: Croissant + 3 extras is blocked; the override (max 2) wins over base max 4', () => {
    const v = run({ croissant: 1, fried: 2, sausage: 1, hashbrown: 1, mushroom: 1, cheese: 1 });
    expect(v).toHaveLength(1);
    expect(v[0]).toMatchObject({ groupId: 'extras', ruleId: 'R3' });
    expect(v[0]!.message).toMatch(/extras max is 2 when croissant is selected/i);
  });

  it('TC-03: Hollandaise with only Fried eggs is blocked', () => {
    const v = run({ toast: 1, fried: 2, sausage: 1, hollandaise: 1 });
    expect(v).toEqual([expect.objectContaining({ ruleId: 'R1', message: 'Hollandaise requires Scrambled or Omelette' })]);
  });

  it('TC-04: Tofu + Beef Bacon and Chili + Hollandaise list both violations', () => {
    const v = run({ toast: 1, scrambled: 2, tofu: 1, bacon: 1, chili: 1, hollandaise: 1 });
    expect(v.map((x) => x.ruleId)).toEqual(['R2', 'R4']);
    expect(v[0]!.message).toBe('Tofu cannot be combined with Beef Bacon');
    expect(v[1]!.message).toBe('Chili cannot be combined with Hollandaise');
  });

  it('reports min, maxDistinct and maxPerOption together (all violations, not the first)', () => {
    const v = run({ ketchup: 2, chili: 1, hollandaise: 1 });
    const codes = v.map((x) => x.code);
    expect(codes).toEqual(expect.arrayContaining(['range', 'maxDistinct', 'maxPerOption']));
    expect(v.filter((x) => x.groupId === 'bread')).toHaveLength(1);
    expect(v.filter((x) => x.groupId === 'protein')).toHaveLength(1);
  });

  it('works against a different menu (data-driven, no hardcoded ids)', () => {
    const groups = [{ id: 'g', name: 'Cups', min: 0, max: 5, step: 3, options: [{ id: 'x', name: 'X', price: 0, uses: {} }] }];
    expect(validate({ x: 3 }, groups, [])).toEqual([]);
    expect(validate({ x: 4 }, groups, [])[0]!.message).toMatch(/Cups total must be 0-5 in steps of 3/);
  });

  it('rejects negative and fractional quantities instead of letting them cancel out', () => {
    const v = run({ croissant: 1, paratha: -1, scrambled: 1.5, fried: 0.5, sausage: 1 });
    const bad = v.filter((x) => x.code === 'invalidQty').map((x) => x.message);
    expect(bad).toHaveLength(3);
  });

  it('an active override does not hide a step violation in the same group', () => {
    const groups = [
      { id: 'b', name: 'Base', min: 1, max: 1, options: [{ id: 'k', name: 'K', price: 0, uses: {} }] },
      { id: 'g', name: 'Cups', min: 0, max: 8, step: 2, options: [{ id: 'x', name: 'X', price: 0, uses: {} }] },
    ];
    const rules = [{ id: 'O', type: 'overrideLimit' as const, option: 'k', groupId: 'g', max: 4 }];
    const codes = validate({ k: 1, x: 5 }, groups, rules).map((x) => x.code);
    expect(codes).toEqual(expect.arrayContaining(['max', 'step']));
  });
});
