// PF2e keeps a fast-healing/regeneration amount on a FastHealing rule element and in the item name,
// not in the description. These pure helpers read/write that shape so the Foundry-coupled services
// can stay thin.

/** The fields of a PF2e FastHealing rule element this module reads/writes. */
export interface FastHealingRuleData {
  key: string;
  type?: 'fast-healing' | 'regeneration';
  value: number | string;
  deactivatedBy?: string[];
  [extra: string]: unknown;
}

export type RuleLike = Record<string, unknown>;

function finiteNumberOrNull(value: unknown): number | null {
  return typeof value === 'number' && Number.isFinite(value) ? value : null;
}

function stringEntries(list: unknown): string[] {
  return Array.isArray(list) ? list.filter((t): t is string => typeof t === 'string') : [];
}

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
  return {
    kind: rule.type === 'regeneration' ? 'regeneration' : 'fast-healing',
    value: finiteNumberOrNull(rule.value),
    deactivatedBy: stringEntries(rule.deactivatedBy)
  };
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

/**
 * Compose the display name for a fast-healing/regeneration ability, swapping the amount in.
 * Replaces the first run of digits in the existing name (preserving any localized suffix such as
 * "(Deactivated by Fire or Electricity)"); appends the value when the name carries no number.
 */
export function composeFastHealingName(currentName: string, value: number | string): string {
  if (/\d+/.test(currentName)) return currentName.replace(/\d+/, String(value));
  return `${currentName.trim()} ${value}`;
}
