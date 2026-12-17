import type { ScalableValue } from './models';
import type { RuleLike } from './abilityRules';
import { parseDiceComponents } from './abilityBenchmarks';
import { getEffectiveValue } from './abilityRendering';

interface RuleDice {
  diceNumber: number;
  dieSize: string;
}

function isPositiveInteger(value: unknown): value is number {
  return typeof value === 'number' && Number.isInteger(value) && value >= 1;
}

function isLiteralDieSize(dieSize: unknown): dieSize is string {
  return typeof dieSize === 'string' && /^d\d+$/.test(dieSize);
}

function literalDiceCount(diceNumber: unknown): number | null {
  const count = typeof diceNumber === 'string' && /^\d+$/.test(diceNumber)
    ? parseInt(diceNumber, 10)
    : diceNumber;
  return isPositiveInteger(count) ? count : null;
}

function literalDamageDice(rule: RuleLike | undefined): string | null {
  if (!rule || rule.key !== 'DamageDice') return null;
  const count = literalDiceCount(rule.diceNumber);
  if (count === null || !isLiteralDieSize(rule.dieSize)) return null;
  return `${count}${rule.dieSize}`;
}

function isDamageValue(v: ScalableValue): boolean {
  return v.type === 'damage' || v.type === 'persistent';
}

function ruleTarget(values: ScalableValue[], rule: RuleLike | undefined): ScalableValue | undefined {
  const dice = literalDamageDice(rule);
  if (!dice) return undefined;
  return values.find((v) => isDamageValue(v) && v.originalValue.replace(/\s+/g, '') === dice);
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
    const sv = linked.has(index) ? undefined : ruleTarget(values, rule);
    if (sv) sv.damageDiceRules = [...(sv.damageDiceRules ?? []), index];
  });
  return values;
}

function isLiteralDiceRule(rule: RuleLike | undefined): rule is RuleLike {
  return literalDamageDice(rule) !== null;
}

function hasDice(rule: RuleLike, dice: RuleDice): boolean {
  return Number(rule.diceNumber) === dice.diceNumber && rule.dieSize === dice.dieSize;
}

function setRuleDice(rule: RuleLike | undefined, dice: RuleDice): boolean {
  if (!isLiteralDiceRule(rule) || hasDice(rule, dice)) return false;
  rule.diceNumber = dice.diceNumber;
  rule.dieSize = dice.dieSize;
  return true;
}

function ruleDiceAt(sv: ScalableValue, level: number): RuleDice | null {
  const dice = parseDiceComponents(getEffectiveValue(sv, level));
  return dice && dice.bonus === 0 ? { diceNumber: dice.count, dieSize: `d${dice.die}` } : null;
}

function writeLinkedRules(list: RuleLike[], sv: ScalableValue, level: number): boolean {
  if (!sv.damageDiceRules?.length) return false;
  const ruleDice = ruleDiceAt(sv, level);
  if (!ruleDice) return false;
  const writes: boolean[] = [];
  for (const index of sv.damageDiceRules) writes.push(setRuleDice(list[index], ruleDice));
  return writes.includes(true);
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
  const writes: boolean[] = [];
  for (const sv of scalableValues) writes.push(writeLinkedRules(list, sv, level));
  return writes.includes(true) ? list : null;
}
