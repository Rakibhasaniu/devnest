import type { Config, Group, Rule, Violation } from './types';

function rangeText(min: number, max: number | undefined, step: number | undefined): string {
  const range = max === undefined ? `at least ${min}` : `${min}-${max}`;
  return step && step > 1 ? `${range} in steps of ${step}` : range;
}

export function validate(config: Config, groups: Group[], rules: Rule[]): Violation[] {
  const violations: Violation[] = [];

  const isValidQty = (q: number) => Number.isInteger(q) && q >= 0;
  const qty = (id: string) => {
    const q = config[id] ?? 0;
    return isValidQty(q) ? q : 0;
  };
  const selected = (id: string) => qty(id) > 0;

  const optionName = new Map<string, string>();
  for (const g of groups) for (const o of g.options) optionName.set(o.id, o.name);
  const name = (id: string) => optionName.get(id) ?? id;

  for (const [id, q] of Object.entries(config)) {
    if (!isValidQty(q)) {
      violations.push({ code: 'invalidQty', message: `${name(id)}: quantity must be a whole number of 0 or more (got ${q})` });
    } else if (q > 0 && !optionName.has(id)) {
      violations.push({ code: 'unknownOption', message: `Unknown option "${id}"` });
    }
  }

  for (const group of groups) {

    const overrides = rules.filter(
      (r): r is Extract<Rule, { type: 'overrideLimit' }> =>
        r.type === 'overrideLimit' && r.groupId === group.id && selected(r.option),
    );
    const override = overrides.reduce<(typeof overrides)[number] | undefined>(
      (best, r) => (best === undefined || r.max < best.max ? r : best),
      undefined,
    );
    const max = override ? override.max : group.max;

    const lines = group.options.map((o) => ({ option: o, qty: qty(o.id) })).filter((l) => l.qty > 0);
    const total = lines.reduce((s, l) => s + l.qty, 0);

    const overMax = max !== undefined && total > max;
    if (override && overMax) {
      violations.push({
        code: 'max',
        groupId: group.id,
        ruleId: override.id,
        message: `${group.name} max is ${override.max} when ${name(override.option)} is selected (you have ${total})`,
      });
    }
    const outOfRange = total < group.min || (overMax && !override);
    const offStep = group.step !== undefined && group.step > 1 && total % group.step !== 0;
    if (outOfRange || offStep) {
      violations.push({
        code: offStep && !outOfRange ? 'step' : 'range',
        groupId: group.id,
        message: `${group.name} total must be ${rangeText(group.min, max, group.step)} (you have ${total})`,
      });
    }

    if (group.maxDistinct !== undefined && lines.length > group.maxDistinct) {
      violations.push({
        code: 'maxDistinct',
        groupId: group.id,
        message: `${group.name}: choose at most ${group.maxDistinct} different options (you have ${lines.length})`,
      });
    }
    if (group.maxPerOption !== undefined) {
      for (const l of lines) {
        if (l.qty > group.maxPerOption) {
          violations.push({
            code: 'maxPerOption',
            groupId: group.id,
            message: `${group.name}: at most ${group.maxPerOption} of ${l.option.name} (you have ${l.qty})`,
          });
        }
      }
    }
  }

  for (const rule of rules) {
    if (rule.type === 'requires' && selected(rule.option) && !rule.anyOf.some(selected)) {
      violations.push({
        code: 'requires',
        ruleId: rule.id,
        message: `${name(rule.option)} requires ${rule.anyOf.map(name).join(' or ')}`,
      });
    }
    if (rule.type === 'excludes' && selected(rule.option)) {
      const clashes = rule.options.filter(selected);
      if (clashes.length > 0) {
        violations.push({
          code: 'excludes',
          ruleId: rule.id,
          message: `${name(rule.option)} cannot be combined with ${clashes.map(name).join(', ')}`,
        });
      }
    }
  }

  return violations;
}
