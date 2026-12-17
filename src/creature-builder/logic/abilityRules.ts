import type { ScalableValue } from './models';
import { parseDiceComponents } from './abilityBenchmarks';
import { getEffectiveValue } from './abilityRendering';

// ============================================================================
// FAST HEALING / REGENERATION RULE-ELEMENT HELPERS
// The healing amount lives on a PF2e FastHealing rule element + the item name,
// not in the description. These pure helpers read/write that shape so the
// Foundry-coupled services can stay thin.
// ============================================================================

/** The fields of a PF2e FastHealing rule element this module reads/writes. */
export interface FastHealingRuleData {
  key: string;
  type?: 'fast-healing' | 'regeneration';
  value: number | string;
  deactivatedBy?: string[];
  [extra: string]: unknown;
}

type RuleLike = Record<string, unknown>;

/**
 * Find the FastHealing rule in an item's `system.rules` and return its kind, numeric value, and
 * deactivation types. `value` is null when the rule's amount is a formula/expression (e.g.
 * `@item.system.badge.value * 3`) — those self-scale in Foundry and must be left untouched.
 */
export function readFastHealingRule(
  rules: readonly RuleLike[] | undefined
): { kind: 'fast-healing' | 'regeneration'; value: number | null; deactivatedBy: string[] } | null {
  if (!Array.isArray(rules)) return null;
  const rule = rules.find((r) => r && r.key === 'FastHealing') as FastHealingRuleData | undefined;
  if (!rule) return null;
  const kind = rule.type === 'regeneration' ? 'regeneration' : 'fast-healing';
  const value = typeof rule.value === 'number' && Number.isFinite(rule.value) ? rule.value : null;
  const deactivatedBy = Array.isArray(rule.deactivatedBy)
    ? rule.deactivatedBy.filter((t): t is string => typeof t === 'string')
    : [];
  return { kind, value, deactivatedBy };
}

/** Build a fresh FastHealing rule element for a new item. */
export function buildFastHealingRule(
  kind: 'fast-healing' | 'regeneration',
  value: number,
  deactivatedBy?: string[]
): FastHealingRuleData {
  const rule: FastHealingRuleData = { key: 'FastHealing', type: kind, value };
  if (kind === 'regeneration') rule.deactivatedBy = deactivatedBy ?? [];
  return rule;
}

/**
 * Return a copy of `rules` with the FastHealing rule's `value` replaced. If no FastHealing rule is
 * present, appends one built from `kind`/`deactivatedBy` so a creature that gained the ability in the
 * editor still gets a working rule.
 */
export function setFastHealingRuleValue(
  rules: readonly RuleLike[] | undefined,
  value: number,
  kind: 'fast-healing' | 'regeneration',
  deactivatedBy?: string[]
): RuleLike[] {
  const list = Array.isArray(rules) ? rules.map((r) => ({ ...r })) : [];
  const existing = list.find((r) => r.key === 'FastHealing');
  if (existing) {
    existing.value = value;
    return list;
  }
  list.push(buildFastHealingRule(kind, value, deactivatedBy) as RuleLike);
  return list;
}

function literalDamageDice(rule: RuleLike | undefined): string | null {
  if (!rule || rule.key !== 'DamageDice') return null;
  const count = typeof rule.diceNumber === 'string' && /^\d+$/.test(rule.diceNumber)
    ? parseInt(rule.diceNumber, 10)
    : rule.diceNumber;
  if (typeof count !== 'number' || !Number.isInteger(count) || count < 1) return null;
  if (typeof rule.dieSize !== 'string' || !/^d\d+$/.test(rule.dieSize)) return null;
  return `${count}${rule.dieSize}`;
}

/**
 * Link each DamageDice rule that grants a literal NdM (no formula, no weapon-die default) to the
 * first damage/persistent value whose original dice it repeats. Only unlinked rules are matched,
 * and only against `originalValue`, so a rule a rescale already rewrote keeps its stored link.
 * Returns new value objects where a link was added; the input is not mutated.
 */
export function linkDamageDiceRules(
  scalableValues: readonly ScalableValue[],
  rules: readonly RuleLike[] | undefined
): ScalableValue[] {
  const values = scalableValues.map((sv) => ({ ...sv }));
  if (!Array.isArray(rules)) return values;
  const linked = new Set(values.flatMap((sv) => sv.damageDiceRules ?? []));
  rules.forEach((rule, index) => {
    if (linked.has(index)) return;
    const dice = literalDamageDice(rule);
    if (!dice) return;
    const sv = values.find(
      (v) => (v.type === 'damage' || v.type === 'persistent') && v.originalValue.replace(/\s+/g, '') === dice
    );
    if (sv) sv.damageDiceRules = [...(sv.damageDiceRules ?? []), index];
  });
  return values;
}

/**
 * Return a copy of `rules` with every linked DamageDice rule carrying its value's dice at `level`,
 * or null when nothing changes. A value whose effective formula carries a flat bonus has no
 * DamageDice equivalent and leaves its rules alone.
 */
export function applyDamageDiceRules(
  rules: readonly RuleLike[] | undefined,
  scalableValues: readonly ScalableValue[],
  level: number
): RuleLike[] | null {
  if (!Array.isArray(rules)) return null;
  const list = rules.map((r) => ({ ...r }));
  let changed = false;
  for (const sv of scalableValues) {
    if (!sv.damageDiceRules?.length) continue;
    const dice = parseDiceComponents(getEffectiveValue(sv, level));
    if (!dice || dice.bonus !== 0) continue;
    const dieSize = `d${dice.die}`;
    for (const index of sv.damageDiceRules) {
      const rule = list[index];
      if (!literalDamageDice(rule)) continue;
      if (Number(rule.diceNumber) === dice.count && rule.dieSize === dieSize) continue;
      rule.diceNumber = dice.count;
      rule.dieSize = dieSize;
      changed = true;
    }
  }
  return changed ? list : null;
}

/**
 * Compose the display name for a fast-healing/regeneration ability, swapping the amount in.
 * Replaces the first run of digits in the existing name (preserving any localized suffix such as
 * "(Deactivated by Fire or Electricity)"); appends the value when the name carries no number.
 */
export function composeFastHealingName(currentName: string, value: number | string): string {
  if (/\d+/.test(currentName)) return currentName.replace(/\d+/, String(value));
  return `${currentName.trim()} ${value}`;
}
