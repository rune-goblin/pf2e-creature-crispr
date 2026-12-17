import { getStatRangesForLevel, scaleStrikeDamage } from './creatureStatTables';
import {
  getAbilityDCRange,
  getFastHealingRange,
  getPersistentDamageRange,
  getSpellAttackRange,
  interpolateAbilityValue,
  snapHealingValue,
  valueToAbilityScalar,
  type HealingKind
} from './abilityBenchmarkTables';

/**
 * Parse a dice formula and calculate its average damage
 * Handles formulas like "2d6+9", "2d6 + 9", "1d10 - 2"
 */
export function parseDiceFormulaAverage(formula: string): number {
  const components = parseDiceComponents(formula);
  if (!components) return 0;
  const avgPerDie = (components.die + 1) / 2;
  return components.count * avgPerDie + components.bonus;
}

/**
 * Parse a simple dice formula (e.g. "2d6+4", "1d10", "3d8-1") into its structural
 * components. Returns `null` if the formula isn't a simple `NdM[+B]` shape — e.g.
 * compound formulas like "1d6+1d4" or anything with multiple dice terms.
 *
 * Used by the ability editor's structured dice input to initialise its sub-fields.
 */
export function parseDiceComponents(
  formula: string
): { count: number; die: number; bonus: number } | null {
  const normalized = formula.replace(/\s+/g, '');
  const match = normalized.match(/^(\d+)d(\d+)([+-]\d+)?$/);
  if (!match) return null;
  return {
    count: parseInt(match[1], 10),
    die: parseInt(match[2], 10),
    bonus: match[3] ? parseInt(match[3], 10) : 0
  };
}

/**
 * Build a dice formula string from structural components. Omits a `+0` suffix.
 * Count is clamped to ≥1, die to valid PF2e die faces, bonus passed through.
 */
export function formatDiceFormula(count: number, die: number, bonus: number): string {
  const safeCount = Math.max(1, Math.floor(count));
  const safeDie = Math.max(2, Math.floor(die));
  const base = `${safeCount}d${safeDie}`;
  if (bonus === 0) return base;
  return bonus > 0 ? `${base}+${bonus}` : `${base}${bonus}`;
}

/**
 * Determine the benchmark scalar for a damage value at a given level
 * Uses the 4-benchmark strike damage table, scaled by `factor` (a troop attack line's share of a
 * round — see troopLineFactor; 1 for everything else).
 */
export function damageToBenchmark(avgDamage: number, level: number, factor = 1): number {
  const ranges = getStatRangesForLevel(level);
  const dmgRange = ranges.strikeDamage;

  // Find the closest benchmark based on average damage
  const benchmarks = [
    { scalar: 0, avg: dmgRange.low.average * factor },
    { scalar: 1 / 3, avg: dmgRange.moderate.average * factor },
    { scalar: 2 / 3, avg: dmgRange.high.average * factor },
    { scalar: 1, avg: dmgRange.extreme.average * factor }
  ];

  let closest = benchmarks[0];
  let closestDiff = Math.abs(avgDamage - closest.avg);

  for (const bm of benchmarks) {
    const diff = Math.abs(avgDamage - bm.avg);
    if (diff < closestDiff) {
      closestDiff = diff;
      closest = bm;
    }
  }

  // If the value is between benchmarks, interpolate
  for (let i = 0; i < benchmarks.length - 1; i++) {
    const low = benchmarks[i];
    const high = benchmarks[i + 1];
    if (avgDamage >= low.avg && avgDamage <= high.avg) {
      const t = (avgDamage - low.avg) / (high.avg - low.avg);
      return low.scalar + t * (high.scalar - low.scalar);
    }
  }

  return closest.scalar;
}

/**
 * Determine the benchmark scalar for a DC value at a given level
 * Uses the 3-benchmark ability DC table (moderate=0, high=0.5, extreme=1)
 */
export function dcToBenchmark(dc: number, level: number): number {
  const range = getAbilityDCRange(level);
  return valueToAbilityScalar(dc, range);
}

/**
 * Determine the benchmark scalar for a spell attack bonus at a given level
 * Uses the 3-benchmark spell attack table (moderate=0, high=0.5, extreme=1)
 */
export function spellAttackToBenchmark(bonus: number, level: number): number {
  const range = getSpellAttackRange(level);
  return valueToAbilityScalar(bonus, range);
}

/**
 * Calculate scaled damage formula for a benchmark at a new level
 * Preserves relative damage position by interpolating the target average
 * and adjusting the closest benchmark formula if needed
 */
export function scaleDamage(benchmark: number, newLevel: number): string {
  const ranges = getStatRangesForLevel(newLevel);
  const entry = scaleStrikeDamage(benchmark, ranges.strikeDamage);
  return entry.formula;
}

/**
 * Calculate scaled DC for a benchmark at a new level
 */
export function scaleDC(benchmark: number, newLevel: number): number {
  const range = getAbilityDCRange(newLevel);
  return Math.round(interpolateAbilityValue(benchmark, range));
}

/**
 * Calculate scaled spell attack bonus for a benchmark at a new level
 */
export function scaleSpellAttack(benchmark: number, newLevel: number): number {
  const range = getSpellAttackRange(newLevel);
  return Math.round(interpolateAbilityValue(benchmark, range));
}

/**
 * Determine the benchmark scalar for persistent damage at a given level
 * Uses a 3-benchmark system (0 = low, 0.5 = moderate, 1 = high)
 */
export function persistentDamageToBenchmark(avgDamage: number, level: number): number {
  const range = getPersistentDamageRange(level);

  // Calculate averages for each benchmark
  const lowAvg = parseDiceFormulaAverage(range.low);
  const modAvg = parseDiceFormulaAverage(range.moderate);
  const highAvg = parseDiceFormulaAverage(range.high);

  // Find which benchmark we're closest to
  if (avgDamage <= lowAvg) return 0;
  if (avgDamage >= highAvg) return 1;

  if (avgDamage <= modAvg) {
    // Between low and moderate
    const t = (avgDamage - lowAvg) / (modAvg - lowAvg);
    return t * 0.5;
  } else {
    // Between moderate and high
    const t = (avgDamage - modAvg) / (highAvg - modAvg);
    return 0.5 + t * 0.5;
  }
}

/**
 * Calculate scaled persistent damage formula for a benchmark at a new level
 */
export function scalePersistentDamage(benchmark: number, newLevel: number): string {
  const range = getPersistentDamageRange(newLevel);

  // Map scalar to benchmark: 0-0.33 = low, 0.33-0.67 = moderate, 0.67-1 = high
  if (benchmark < 0.33) return range.low;
  if (benchmark < 0.67) return range.moderate;
  return range.high;
}

/**
 * Get the benchmark label for persistent damage
 */
export function getPersistentBenchmarkLabel(scalar: number): 'low' | 'moderate' | 'high' {
  if (scalar < 0.33) return 'low';
  if (scalar < 0.67) return 'moderate';
  return 'high';
}

/**
 * Determine the benchmark scalar for a fast-healing / regeneration amount at a given level.
 * Uses a 3-benchmark system (0 = low, 0.5 = moderate, 1 = high).
 */
export function healingToBenchmark(amount: number, level: number, kind: HealingKind = 'fast-healing'): number {
  const range = getFastHealingRange(level, kind);
  if (amount <= range.low) return 0;
  if (amount >= range.high) return 1;
  if (amount <= range.moderate) {
    const t = (amount - range.low) / (range.moderate - range.low);
    return t * 0.5;
  }
  const t = (amount - range.moderate) / (range.high - range.moderate);
  return 0.5 + t * 0.5;
}

/**
 * Calculate the scaled fast-healing / regeneration amount for a benchmark at a new level.
 * Maps the scalar to the nearest tier (0-0.33 low, 0.33-0.67 moderate, 0.67-1 high).
 */
export function scaleHealing(benchmark: number, newLevel: number, kind: HealingKind = 'fast-healing'): number {
  const range = getFastHealingRange(newLevel, kind);
  const raw = benchmark < 0.33 ? range.low : benchmark < 0.67 ? range.moderate : range.high;
  return snapHealingValue(raw, kind);
}
