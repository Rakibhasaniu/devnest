import type { Config, Group, Rule, Violation } from './types';

function rangeText(min: number, max: number | undefined, step: number | undefined): string {
  const range = max === undefined ? `at least ${min}` : `${min}-${max}`;
  return step && step > 1 ? `${range} in steps of ${step}` : range;
}

/**
 * Pure, generic rules engine. Returns every violation (never stops at the first),
 * so the UI can list them all and keep Add to Cart disabled while any exist.
 */
export function validate(config: Config, groups: Group[], rules: Rule[]): Violation[] {
  const violations: Violation[] = [];
  const qty = (id: string) => config[id] ?? 0;
  const selected = (id: string) => qty(id) > 0;

  const optionName = new Map<string, string>();
  for (const g of groups) for (const o of g.options) optionName.set(o.id, o.name);
  const name = (id: string) => optionName.get(id) ?? id;

  for (const id of Object.keys(config)) {
    if (qty(id) > 0 && !optionName.has(id)) {
      violations.push({ code: 'unknownOption', message: `Unknown option "${id}"` });
    }
  }

  for (const group of groups) {
    // overrideLimit: an active override replaces the base max. If several are
    // active at once, the most restrictive one wins.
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

    if (override && total > override.max) {
      violations.push({
        code: 'max',
        groupId: group.id,
        ruleId: override.id,
        message: `${group.name} max is ${override.max} when ${name(override.option)} is selected (you have ${total})`,
      });
    } else {
      const outOfRange = total < group.min || (max !== undefined && total > max);
      const offStep = group.step !== undefined && group.step > 1 && total % group.step !== 0;
      if (outOfRange || offStep) {
        violations.push({
          code: offStep && !outOfRange ? 'step' : 'range',
          groupId: group.id,
          message: `${group.name} total must be ${rangeText(group.min, max, group.step)} (you have ${total})`,
        });
      }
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
