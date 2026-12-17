import type { ScalableValue } from './models';
import { getStatRangesForLevel } from './creatureStatTables';
import { fitTroopLineFormula, TROOP_DAMAGE_TIER } from './troopBenchmarks';
import {
  getAbilityDCRange,
  getFastHealingRange,
  getPersistentDamageRange,
  healingModerateAt,
  snapHealingValue,
  type HealingKind
} from './abilityBenchmarkTables';
import {
  damageToBenchmark,
  dcToBenchmark,
  formatDiceFormula,
  healingToBenchmark,
  parseDiceComponents,
  parseDiceFormulaAverage,
  persistentDamageToBenchmark,
  scaleDamage,
  scaleDC,
  scaleHealing,
  scalePersistentDamage
} from './abilityBenchmarks';
import { troopLineScale } from './troopLines';

// The three saves whose @Check DC is the creature's own ability DC (and so scales with level). Any
// other check type (medicine, athletics, a lore…) is a mundane skill DC — surfaced but left flat.
const DC_SAVES = new Set(['fortitude', 'reflex', 'will']);

/**
 * Whether a value's recommendation tracks creature level. False for conditions (no benchmark, and a
 * flat value is what GMs want — they're exposed purely so they're editable) and for mundane
 * skill-check DCs (a fixed medicine/athletics DC isn't the creature's DC). Those are surfaced with
 * their original value as the starting point and never auto-scaled.
 */
export function scalesWithLevel(sv: ScalableValue): boolean {
  if (sv.type === 'condition' || sv.type === 'distance') return false;
  if (sv.type === 'dc' && sv.checkType !== undefined && !DC_SAVES.has(sv.checkType)) return false;
  return true;
}

/**
 * Benchmark tier values per scalable-value type.
 * Damage uses the 4-benchmark strike-damage table;
 * DC and persistent use 3-benchmark tables.
 */
const DAMAGE_TIERS: readonly number[] = [0, 1 / 3, 2 / 3, 1];
const DC_TIERS: readonly number[] = [0, 0.5, 1];
const PERSISTENT_TIERS: readonly number[] = [0, 0.5, 1];
const HEALING_TIERS: readonly number[] = [0, 0.5, 1];

function getTiersForType(type: ScalableValue['type']): readonly number[] {
  if (type === 'damage') return DAMAGE_TIERS;
  if (type === 'persistent') return PERSISTENT_TIERS;
  if (type === 'healing') return HEALING_TIERS;
  return DC_TIERS;
}

/**
 * Get the effective benchmark for a scalable value.
 * Returns the override if set, otherwise the original parsed benchmark.
 * Note: this does NOT account for customValue — use `getEffectiveValue` for display text.
 */
export function getEffectiveBenchmark(sv: ScalableValue): number {
  return sv.override ?? sv.benchmark;
}

// ============================================================================
// PROPORTIONAL SCALING HELPERS
// Preserve the original dice shape and scale to a target average that trends
// smoothly up or down with level, instead of snapping to discrete tier formulas.
// ============================================================================

export interface TierAverages {
  low: number;
  mod: number;
  high: number;
  extreme?: number;
}

/**
 * Tier averages for damage (4-tier strike-damage table). The `extreme` entry is populated.
 */
export function getDamageTierAveragesForLevel(level: number, factor = 1): TierAverages {
  const range = getStatRangesForLevel(level).strikeDamage;
  return {
    low: range.low.average * factor,
    mod: range.moderate.average * factor,
    high: range.high.average * factor,
    extreme: range.extreme.average * factor
  };
}

/**
 * Tier averages for persistent damage (3-tier table). No `extreme`.
 */
export function getPersistentTierAveragesForLevel(level: number): TierAverages {
  const row = getPersistentDamageRange(level);
  return {
    low: parseDiceFormulaAverage(row.low),
    mod: parseDiceFormulaAverage(row.moderate),
    high: parseDiceFormulaAverage(row.high)
  };
}

/**
 * Tier averages for fast healing / regeneration (3-tier table). No `extreme`.
 */
function getHealingTierAveragesForLevel(level: number, kind: HealingKind = 'fast-healing'): TierAverages {
  const row = getFastHealingRange(level, kind);
  return { low: row.low, mod: row.moderate, high: row.high };
}

function getTierAveragesForLevel(type: 'damage' | 'persistent' | 'healing', level: number): TierAverages {
  if (type === 'damage') return getDamageTierAveragesForLevel(level);
  if (type === 'healing') return getHealingTierAveragesForLevel(level);
  return getPersistentTierAveragesForLevel(level);
}

/**
 * Compute a level-to-level scale factor for the given value type, using the
 * moderate tier as the reference point (the "spine" of the PF2e progression curve).
 * Returns 1 when base and target are the same level.
 */
function computeLevelScaleFactor(type: 'damage' | 'persistent' | 'healing', baseLevel: number, targetLevel: number): number {
  if (baseLevel === targetLevel) return 1;
  const baseTiers = getTierAveragesForLevel(type, baseLevel);
  const targetTiers = getTierAveragesForLevel(type, targetLevel);
  if (baseTiers.mod <= 0) return 1;
  return targetTiers.mod / baseTiers.mod;
}

/**
 * Build a dice formula that approximates a given target average, preserving the
 * preferred die face. Chooses the smallest count whose residual fits in a modest
 * flat bonus, keeping formulas like `2d10+3` rather than `1d10+8`.
 *
 * Edge cases: very small targets may produce negative bonuses (e.g. `1d10-3`),
 * which are valid PF2e formulas though visually unusual.
 */
function buildFormulaForAverage(targetAvg: number, preferDie: number): string {
  const perDie = (preferDie + 1) / 2;
  const maxBonusPerStep = Math.max(1, Math.floor(perDie) - 1);

  let count = 1;
  while (targetAvg - count * perDie > maxBonusPerStep) {
    count++;
    if (count > 50) break; // safety
  }
  const bonus = Math.round(targetAvg - count * perDie);
  return formatDiceFormula(count, preferDie, bonus);
}

/**
 * Scale a scalable value proportionally to the target level, preserving the
 * original dice shape where possible.
 *
 * For damage and persistent damage:
 *   1. Parse the original formula into {count, die, bonus} components.
 *   2. Compute a level-to-level scale factor from tier-moderate averages.
 *   3. Multiply the original's average by that factor to get a target average.
 *   4. Rebuild a formula with the original die face + a count/bonus matching the target.
 *
 * For DC: `scaleDC` already interpolates proportionally.
 *
 * Falls back to the old tier-snap scalers when the original isn't a simple `NdM[+B]`
 * shape (e.g. compound formulas) or when baseLevel is missing.
 */
export function scaleProportionally(sv: ScalableValue, level: number): string {
  // Conditions and distances are surfaced for editing only — flat, never scaled. A burst radius or
  // range is an authoring choice, not a level-derived number: PF2e keeps published areas fixed as a
  // creature's damage grows.
  if (sv.type === 'condition' || sv.type === 'distance') return sv.originalValue;

  // Save DCs are the creature's own DC and scale; mundane skill-check DCs are surfaced but flat.
  if (sv.type === 'dc') {
    return scalesWithLevel(sv) ? String(scaleDC(sv.benchmark, level)) : sv.originalValue;
  }

  // Flat healing (fast-healing / regeneration rule amounts) scales ADDITIVELY along its
  // corpus moderate line — new = old + (mod(target) − mod(base)) — preserving a spike as an
  // offset, then snaps to the published grain. Ratio scaling is wrong here: regeneration's
  // ratio-to-level collapses as level grows (docs/regeneration-analysis.html), so multiplying
  // a spike like the troll's Regeneration 20 @ L5 explodes (×2.5 → 50 at L14, the corpus
  // all-time ceiling reserved for level-16+ apex creatures).
  if (sv.type === 'healing' && /^\s*\d+\s*$/.test(sv.originalValue) && sv.baseLevel !== undefined) {
    const kind = sv.healingKind ?? 'fast-healing';
    const delta = healingModerateAt(level, kind) - healingModerateAt(sv.baseLevel, kind);
    return String(snapHealingValue(parseInt(sv.originalValue, 10) + delta, kind));
  }

  // Other flat numeric values — flat damage like @Damage[7[piercing]] /
  // @Damage[5[persistent,acid]] — have no dice to reshape. Scale the integer by the
  // level-to-level factor and keep it flat.
  if (/^\s*\d+\s*$/.test(sv.originalValue) && sv.baseLevel !== undefined) {
    const original = parseInt(sv.originalValue, 10);
    const factor = computeLevelScaleFactor(sv.type === 'persistent' ? 'persistent' : 'damage', sv.baseLevel, level);
    return String(Math.max(1, Math.round(original * factor)));
  }

  const components = parseDiceComponents(sv.originalValue);
  if (!components || sv.baseLevel === undefined) {
    if (sv.type === 'damage') return scaleDamage(sv.benchmark, level);
    if (sv.type === 'healing') return String(scaleHealing(sv.benchmark, level, sv.healingKind));
    return scalePersistentDamage(sv.benchmark, level);
  }

  const originalAverage = components.count * ((components.die + 1) / 2) + components.bonus;
  const factor = computeLevelScaleFactor(sv.type, sv.baseLevel, level);
  const targetAverage = originalAverage * factor;
  const perDie = (components.die + 1) / 2;

  // Troop lines rescale in the generators' own shapes (fitTroopLineFormula — one system with the
  // recommendation).
  if (sv.troopLine !== undefined) {
    return fitTroopLineFormula(targetAverage, components.die);
  }

  // A clean NdM original (no flat modifier — area/spell-like damage, the way PF2e notates it) stays
  // clean: pick the closest whole dice count rather than emit an insignificant ±1 residual bonus.
  // Stepwise and slightly approximate by design. Strikes (which carry a real "+mod") keep the
  // flat-bonus fit below.
  if (components.bonus === 0) {
    return formatDiceFormula(Math.max(1, Math.round(targetAverage / perDie)), components.die, 0);
  }

  return buildFormulaForAverage(targetAverage, components.die);
}

/**
 * Returns the closest tier label for a scalable value at a given level, plus
 * whether the current effective value matches that tier exactly.
 *
 * Returns `null` when the value can't be reliably classified — e.g. `customValue`
 * is set with an unparseable compound formula. When the value is proportionally
 * scaled (no override), the closest tier is returned with `exact: false`.
 */
/**
 * The tier label an on-benchmark troop attack line reads at. Derived from TROOP_DAMAGE_TIER through
 * the same scalar mapping every other tier label uses, so the two cannot drift apart.
 */
export const TROOP_TARGET_TIER: 'low' | 'moderate' | 'high' | 'extreme' =
  classifyByBenchmarkScalar('damage', TROOP_DAMAGE_TIER).label;

export function getTierInfo(
  sv: ScalableValue,
  level: number
): TierVerdict<'low' | 'moderate' | 'high' | 'extreme'> | null {
  if (sv.type === 'condition' || sv.type === 'distance') return null; // no benchmark tiers
  // For customValue we classify by matching the averaged effective value against tier averages.
  if (sv.customValue !== undefined && sv.customValue.length > 0) {
    if (sv.type === 'dc') {
      const dc = parseInt(sv.customValue, 10);
      if (Number.isNaN(dc)) return null;
      return classifyDcByValue(dc, level);
    }
    if (sv.type === 'healing') {
      const amount = parseInt(sv.customValue, 10);
      if (Number.isNaN(amount)) return null;
      return classifyHealingByValue(amount, level, sv.healingKind);
    }
    const components = parseDiceComponents(sv.customValue);
    if (!components) return null;
    const avg = components.count * ((components.die + 1) / 2) + components.bonus;
    return classifyDamageByAverage(sv.type, avg, level, troopLineScale(sv));
  }

  // Otherwise use the benchmark scalar (override or original). A scalar is clamped to the ladder by
  // construction, so this path can never be off-scale.
  const b = getEffectiveBenchmark(sv);
  return { ...classifyByBenchmarkScalar(sv.type, b), offScale: null };
}

function classifyByBenchmarkScalar(
  type: ScalableValue['type'],
  b: number
): { label: 'low' | 'moderate' | 'high' | 'extreme'; exact: boolean } {
  const epsilon = 1e-3;
  if (type === 'damage') {
    // 4 tiers: [0, 1/3, 2/3, 1]
    if (b < 1 / 6) return { label: 'low', exact: Math.abs(b) < epsilon };
    if (b < 3 / 6) return { label: 'moderate', exact: Math.abs(b - 1 / 3) < epsilon };
    if (b < 5 / 6) return { label: 'high', exact: Math.abs(b - 2 / 3) < epsilon };
    return { label: 'extreme', exact: Math.abs(b - 1) < epsilon };
  }
  if (type === 'persistent' || type === 'healing') {
    // 3 tiers: [0, 0.5, 1] → low/mod/high
    if (b < 0.25) return { label: 'low', exact: Math.abs(b) < epsilon };
    if (b < 0.75) return { label: 'moderate', exact: Math.abs(b - 0.5) < epsilon };
    return { label: 'high', exact: Math.abs(b - 1) < epsilon };
  }
  // DC: 3 tiers [0, 0.5, 1] → moderate/high/extreme
  if (b < 0.25) return { label: 'moderate', exact: Math.abs(b) < epsilon };
  if (b < 0.75) return { label: 'high', exact: Math.abs(b - 0.5) < epsilon };
  return { label: 'extreme', exact: Math.abs(b - 1) < epsilon };
}

/** A tier verdict: the nearest tier, whether the value sits exactly on it, and whether it fell off
 * either end of the ladder entirely. `offScale` is what a content audit keys on — a value below the
 * bottom tier or above the top one is not merely "low"/"extreme", it is off the published curve. */
export interface TierVerdict<L extends string> {
  label: L;
  exact: boolean;
  offScale: 'below' | 'above' | null;
}

/**
 * Nearest tier for `value` among ascending `entries`.
 *
 * A value only counts as off the ladder when it misses an end tier by more than half the spacing of
 * the tier beside it — a strict `< low` test would call most published content off-curve and bury
 * the real outliers.
 */
function nearestTier<L extends string>(
  value: number,
  entries: ReadonlyArray<{ label: L; avg: number }>
): TierVerdict<L> {
  let closest = entries[0];
  let closestDiff = Math.abs(value - closest.avg);
  for (const e of entries) {
    const d = Math.abs(value - e.avg);
    if (d < closestDiff) {
      closestDiff = d;
      closest = e;
    }
  }

  const first = entries[0];
  const last = entries[entries.length - 1];
  let offScale: 'below' | 'above' | null = null;
  if (entries.length > 1) {
    const lowGap = entries[1].avg - first.avg;
    const highGap = last.avg - entries[entries.length - 2].avg;
    if (value < first.avg - lowGap / 2) offScale = 'below';
    else if (value > last.avg + highGap / 2) offScale = 'above';
  }

  return { label: closest.label, exact: closestDiff < 0.5, offScale };
}

export function classifyDamageByAverage(
  type: 'damage' | 'persistent',
  avg: number,
  level: number,
  factor = 1
): TierVerdict<'low' | 'moderate' | 'high' | 'extreme'> {
  const tiers = type === 'damage'
    ? getDamageTierAveragesForLevel(level, factor)
    : getPersistentTierAveragesForLevel(level);
  const entries = type === 'damage'
    ? [
        { label: 'low' as const, avg: tiers.low },
        { label: 'moderate' as const, avg: tiers.mod },
        { label: 'high' as const, avg: tiers.high },
        { label: 'extreme' as const, avg: tiers.extreme! }
      ]
    : [
        { label: 'low' as const, avg: tiers.low },
        { label: 'moderate' as const, avg: tiers.mod },
        { label: 'high' as const, avg: tiers.high }
      ];
  return nearestTier(avg, entries);
}

export function classifyHealingByValue(
  amount: number,
  level: number,
  kind: HealingKind = 'fast-healing'
): TierVerdict<'low' | 'moderate' | 'high'> {
  const range = getFastHealingRange(level, kind);
  return nearestTier(amount, [
    { label: 'low' as const, avg: range.low },
    { label: 'moderate' as const, avg: range.moderate },
    { label: 'high' as const, avg: range.high }
  ]);
}

export function classifyDcByValue(
  dc: number,
  level: number
): TierVerdict<'moderate' | 'high' | 'extreme'> {
  const range = getAbilityDCRange(level);
  const entries: Array<{ label: 'moderate' | 'high' | 'extreme'; avg: number }> = [
    { label: 'moderate', avg: range.moderate },
    { label: 'high', avg: range.high },
    { label: 'extreme', avg: range.extreme }
  ];
  return nearestTier(dc, entries);
}

/**
 * The clean dice formula each benchmark tier maps to at `level`, in the value's own die face — so a
 * GM tuning a damage ability sees what Low / Moderate / High / Extreme looks like as clean NdM
 * rather than the strike table's mixed-dice formulas. Damage has 4 tiers, persistent 3; non-roll
 * types (DC / healing) return [].
 */
export function getRecommendedTierFormulas(
  sv: ScalableValue,
  level: number
): Array<{ label: 'low' | 'moderate' | 'high' | 'extreme'; formula: string }> {
  if (sv.type !== 'damage' && sv.type !== 'persistent') return [];
  const die = parseDiceComponents(sv.originalValue)?.die ?? 6;
  const perDie = (die + 1) / 2;
  const toFormula = (avg: number): string =>
    formatDiceFormula(Math.max(1, Math.round(avg / perDie)), die, 0);

  if (sv.type === 'damage') {
    const t = getDamageTierAveragesForLevel(level, troopLineScale(sv));
    // Troop lines recommend exactly what the generators write (fitTroopLineFormula — one shaping
    // system), so a freshly built line is its own recommendation and Damage on curve is a no-op on
    // an on-curve troop.
    const lineFormula = (avg: number): string =>
      sv.troopLine === undefined ? toFormula(avg) : fitTroopLineFormula(avg, die);
    return [
      { label: 'low', formula: lineFormula(t.low) },
      { label: 'moderate', formula: lineFormula(t.mod) },
      { label: 'high', formula: lineFormula(t.high) },
      { label: 'extreme', formula: lineFormula(t.extreme ?? t.high) }
    ];
  }
  const t = getPersistentTierAveragesForLevel(level);
  return [
    { label: 'low', formula: toFormula(t.low) },
    { label: 'moderate', formula: toFormula(t.mod) },
    { label: 'high', formula: toFormula(t.high) }
  ];
}

/** The clean tier formula a benchmark scalar maps to, for a roll-type value. Null for DC/healing. */
export function cleanTierFormula(sv: ScalableValue, level: number, scalar: number): string | null {
  const tiers = getRecommendedTierFormulas(sv, level);
  if (!tiers.length) return null;
  const { label } = classifyByBenchmarkScalar(sv.type, scalar);
  return (tiers.find(t => t.label === label) ?? tiers[0]).formula;
}

/**
 * The single tier recommendation that matches the value's currently-selected benchmark (the one the
 * BenchmarkButtons highlight) — what the editor shows on the "recommended" line. Null for DC/healing.
 */
export function getActiveTierFormula(
  sv: ScalableValue,
  level: number
): { label: 'low' | 'moderate' | 'high' | 'extreme'; formula: string } | null {
  const tiers = getRecommendedTierFormulas(sv, level);
  if (!tiers.length) return null;
  const { label } = classifyByBenchmarkScalar(sv.type, getDisplayBenchmark(sv, level));
  return tiers.find(t => t.label === label) ?? tiers[0];
}

/**
 * True if the scalable value has any user-set override — either an absolute
 * customValue or a tier override distinct from the originally-parsed benchmark.
 */
export function hasOverride(sv: ScalableValue): boolean {
  if (sv.customValue !== undefined && sv.customValue.length > 0) return true;
  if (sv.override !== undefined && Math.abs(sv.override - sv.benchmark) > 1e-6) return true;
  return false;
}

/**
 * Compute a benchmark scalar that reflects the CURRENT effective value — suitable
 * for driving `BenchmarkButtons`' active-tier highlight as the GM edits.
 *
 *   - If `override` is set → use it directly (explicit tier selection).
 *   - If `customValue` is set → reverse-map the custom value's average / DC back
 *     to a benchmark scalar at the current level, so typing `1d10+13` lights up
 *     `Hig` instead of staying stuck on the parse-time classification of `1d10`.
 *   - Otherwise → the stored `benchmark`.
 *
 * Returns a scalar in roughly [0, 1]; BenchmarkButtons clamps and classifies.
 */
export function getDisplayBenchmark(sv: ScalableValue, level: number): number {
  if (sv.override !== undefined) return sv.override;

  if (sv.customValue !== undefined && sv.customValue.length > 0) {
    if (sv.type === 'dc') {
      const dc = parseInt(sv.customValue, 10);
      if (Number.isNaN(dc)) return sv.benchmark;
      return dcToBenchmark(dc, level);
    }
    if (sv.type === 'healing') {
      const amount = parseInt(sv.customValue, 10);
      if (Number.isNaN(amount)) return sv.benchmark;
      return healingToBenchmark(amount, level, sv.healingKind);
    }
    const avg = parseDiceFormulaAverage(sv.customValue);
    if (avg === 0) return sv.benchmark; // unparseable formula — fall back
    if (sv.type === 'damage') return damageToBenchmark(avg, level, troopLineScale(sv));
    return persistentDamageToBenchmark(avg, level);
  }

  return sv.benchmark;
}

const TIER_EPSILON = 1e-6;

/**
 * Step a scalable value's effective benchmark by one tier.
 *
 * `+1` returns the smallest tier strictly greater than the current effective benchmark,
 * or the current benchmark if already at or above the highest tier.
 * `-1` returns the largest tier strictly less than the current effective benchmark,
 * or the current benchmark if already at or below the lowest tier.
 *
 * This "next-above / next-below" semantics avoids jumps when the current value is
 * interpolated between tiers — e.g. 0.55 `+` → high (0.67), not extreme.
 */
export function stepBenchmarkTier(sv: ScalableValue, delta: -1 | 1): number {
  const tiers = getTiersForType(sv.type);
  const current = getEffectiveBenchmark(sv);

  if (delta === 1) {
    for (const tier of tiers) {
      if (tier > current + TIER_EPSILON) return tier;
    }
    return current;
  } else {
    for (let i = tiers.length - 1; i >= 0; i--) {
      if (tiers[i] < current - TIER_EPSILON) return tiers[i];
    }
    return current;
  }
}

/**
 * True if there is no tier strictly above the current effective benchmark.
 */
export function isAtMaxTier(sv: ScalableValue): boolean {
  const tiers = getTiersForType(sv.type);
  const current = getEffectiveBenchmark(sv);
  return current >= tiers[tiers.length - 1] - TIER_EPSILON;
}

/**
 * True if there is no tier strictly below the current effective benchmark.
 */
export function isAtMinTier(sv: ScalableValue): boolean {
  const tiers = getTiersForType(sv.type);
  const current = getEffectiveBenchmark(sv);
  return current <= tiers[0] + TIER_EPSILON;
}
