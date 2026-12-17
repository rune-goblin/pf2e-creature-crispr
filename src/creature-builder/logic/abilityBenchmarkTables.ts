// ============================================================================
// ABILITY DC AND SPELL ATTACK TABLES
// From PF2e Building Creatures rules - 3 benchmark system
// ============================================================================

interface AbilityDCRange {
  moderate: number;
  high: number;
  extreme: number;
}

interface SpellAttackRange {
  moderate: number;
  high: number;
  extreme: number;
}

type CreatureLevel = -1 | 0 | 1 | 2 | 3 | 4 | 5 | 6 | 7 | 8 | 9 | 10 | 11 | 12 | 13 | 14 | 15 | 16 | 17 | 18 | 19 | 20 | 21 | 22 | 23 | 24;

const ABILITY_DC_TABLE: Record<CreatureLevel, AbilityDCRange> = {
  [-1]: { moderate: 13, high: 16, extreme: 19 },
  [0]:  { moderate: 13, high: 16, extreme: 19 },
  [1]:  { moderate: 14, high: 17, extreme: 20 },
  [2]:  { moderate: 15, high: 18, extreme: 22 },
  [3]:  { moderate: 17, high: 20, extreme: 23 },
  [4]:  { moderate: 18, high: 21, extreme: 25 },
  [5]:  { moderate: 19, high: 22, extreme: 26 },
  [6]:  { moderate: 21, high: 24, extreme: 27 },
  [7]:  { moderate: 22, high: 25, extreme: 29 },
  [8]:  { moderate: 23, high: 26, extreme: 30 },
  [9]:  { moderate: 25, high: 28, extreme: 32 },
  [10]: { moderate: 26, high: 29, extreme: 33 },
  [11]: { moderate: 27, high: 30, extreme: 34 },
  [12]: { moderate: 29, high: 32, extreme: 36 },
  [13]: { moderate: 30, high: 33, extreme: 37 },
  [14]: { moderate: 31, high: 34, extreme: 39 },
  [15]: { moderate: 33, high: 36, extreme: 40 },
  [16]: { moderate: 34, high: 37, extreme: 41 },
  [17]: { moderate: 35, high: 38, extreme: 43 },
  [18]: { moderate: 37, high: 40, extreme: 44 },
  [19]: { moderate: 38, high: 41, extreme: 46 },
  [20]: { moderate: 39, high: 42, extreme: 47 },
  [21]: { moderate: 41, high: 44, extreme: 48 },
  [22]: { moderate: 42, high: 45, extreme: 50 },
  [23]: { moderate: 43, high: 46, extreme: 51 },
  [24]: { moderate: 45, high: 48, extreme: 52 }
};

const SPELL_ATTACK_TABLE: Record<CreatureLevel, SpellAttackRange> = {
  [-1]: { moderate: 5, high: 8, extreme: 11 },
  [0]:  { moderate: 5, high: 8, extreme: 11 },
  [1]:  { moderate: 6, high: 9, extreme: 12 },
  [2]:  { moderate: 7, high: 10, extreme: 14 },
  [3]:  { moderate: 9, high: 12, extreme: 15 },
  [4]:  { moderate: 10, high: 13, extreme: 17 },
  [5]:  { moderate: 11, high: 14, extreme: 18 },
  [6]:  { moderate: 13, high: 16, extreme: 19 },
  [7]:  { moderate: 14, high: 17, extreme: 21 },
  [8]:  { moderate: 15, high: 18, extreme: 22 },
  [9]:  { moderate: 17, high: 20, extreme: 24 },
  [10]: { moderate: 18, high: 21, extreme: 25 },
  [11]: { moderate: 19, high: 22, extreme: 26 },
  [12]: { moderate: 21, high: 24, extreme: 28 },
  [13]: { moderate: 22, high: 25, extreme: 29 },
  [14]: { moderate: 23, high: 26, extreme: 31 },
  [15]: { moderate: 25, high: 28, extreme: 32 },
  [16]: { moderate: 26, high: 29, extreme: 33 },
  [17]: { moderate: 27, high: 30, extreme: 35 },
  [18]: { moderate: 29, high: 32, extreme: 36 },
  [19]: { moderate: 30, high: 33, extreme: 38 },
  [20]: { moderate: 31, high: 34, extreme: 39 },
  [21]: { moderate: 33, high: 36, extreme: 40 },
  [22]: { moderate: 34, high: 37, extreme: 42 },
  [23]: { moderate: 35, high: 38, extreme: 43 },
  [24]: { moderate: 37, high: 40, extreme: 44 }
};

// ============================================================================
// PERSISTENT DAMAGE TABLE
// Persistent damage scales more slowly than strike damage.
// Values are dice formulas for low/moderate/high benchmarks.
// Based on analysis of PF2e monsters across levels.
// ============================================================================

interface PersistentDamageRange {
  low: string;      // Low persistent damage
  moderate: string; // Moderate persistent damage
  high: string;     // High persistent damage
}

const PERSISTENT_DAMAGE_TABLE: Record<CreatureLevel, PersistentDamageRange> = {
  [-1]: { low: '1d4', moderate: '1d4', high: '1d6' },
  [0]:  { low: '1d4', moderate: '1d4', high: '1d6' },
  [1]:  { low: '1d4', moderate: '1d6', high: '1d6' },
  [2]:  { low: '1d4', moderate: '1d6', high: '1d8' },
  [3]:  { low: '1d6', moderate: '1d6', high: '2d4' },
  [4]:  { low: '1d6', moderate: '1d8', high: '2d6' },
  [5]:  { low: '1d6', moderate: '1d8', high: '2d6' },
  [6]:  { low: '1d6', moderate: '2d4', high: '2d6' },
  [7]:  { low: '1d6', moderate: '2d6', high: '2d8' },
  [8]:  { low: '1d8', moderate: '2d6', high: '2d8' },
  [9]:  { low: '1d8', moderate: '2d6', high: '3d6' },
  [10]: { low: '2d4', moderate: '2d6', high: '3d6' },
  [11]: { low: '2d6', moderate: '2d8', high: '3d6' },
  [12]: { low: '2d6', moderate: '2d8', high: '3d8' },
  [13]: { low: '2d6', moderate: '3d6', high: '3d8' },
  [14]: { low: '2d6', moderate: '3d6', high: '4d6' },
  [15]: { low: '2d8', moderate: '3d6', high: '4d6' },
  [16]: { low: '2d8', moderate: '3d8', high: '4d6' },
  [17]: { low: '3d6', moderate: '3d8', high: '4d8' },
  [18]: { low: '3d6', moderate: '4d6', high: '4d8' },
  [19]: { low: '3d6', moderate: '4d6', high: '5d6' },
  [20]: { low: '3d8', moderate: '4d6', high: '5d6' },
  [21]: { low: '3d8', moderate: '4d8', high: '5d8' },
  [22]: { low: '4d6', moderate: '4d8', high: '5d8' },
  [23]: { low: '4d6', moderate: '5d6', high: '6d6' },
  [24]: { low: '4d8', moderate: '5d6', high: '6d6' }
};

// ============================================================================
// FAST HEALING / REGENERATION MODERATE LINES
// PF2e publishes no benchmark table for either ability, so both moderate lines
// are fitted to the published bestiary corpus (docs/regeneration-analysis.html):
//   - fast healing:  0.82 + 0.82×level — the corpus linear trend, adopted exactly
//   - regeneration:  7 → 34 across levels 0–25 (7 + 1.08×level) — regeneration
//     runs a full band above fast healing on a large flat base; the two are
//     different populations and must not share a curve.
// Low/high bracket the observed spread. 3-benchmark system (low/moderate/high).
// ============================================================================

export type HealingKind = 'fast-healing' | 'regeneration';

interface FastHealingRange {
  low: number;
  moderate: number;
  high: number;
}

// Highest regeneration ever printed (Treerazer, L25); nothing scaled should exceed it.
const REGEN_MAX = 50;

export function healingModerateAt(level: number, kind: HealingKind): number {
  const L = Math.max(-1, Math.min(25, level));
  return kind === 'regeneration' ? 7 + 1.08 * L : 0.82 + 0.82 * L;
}

/** Printed regeneration ≥ 10 is (near-)always a multiple of 5 and never exceeds REGEN_MAX. */
export function snapHealingValue(value: number, kind: HealingKind): number {
  if (kind === 'regeneration') {
    const v = Math.min(REGEN_MAX, value);
    if (v >= 10) return Math.round(v / 5) * 5;
    return Math.max(1, Math.round(v));
  }
  return Math.max(1, Math.round(value));
}

export function getFastHealingRange(level: number, kind: HealingKind = 'fast-healing'): FastHealingRange {
  const mod = healingModerateAt(level, kind);
  const moderate = Math.max(1, Math.round(mod));
  const low = Math.max(1, Math.round(0.6 * mod));
  const high = Math.max(moderate + 1, Math.round((kind === 'regeneration' ? 1.6 : 1.5) * mod));
  return { low, moderate, high: kind === 'regeneration' ? Math.min(REGEN_MAX, high) : high };
}

// ============================================================================
// BENCHMARK VALUES FOR 3-BENCHMARK SYSTEM
// ============================================================================

/** Scalar values for 3-benchmark system (moderate=0, high=0.5, extreme=1) */
export const ABILITY_BENCHMARK_VALUES = {
  moderate: 0,
  high: 0.5,
  extreme: 1
} as const;

// ============================================================================
// HELPER FUNCTIONS
// ============================================================================

export function getAbilityDCRange(level: number): AbilityDCRange {
  const clampedLevel = Math.max(-1, Math.min(24, Math.round(level))) as CreatureLevel;
  return ABILITY_DC_TABLE[clampedLevel];
}

export function getSpellAttackRange(level: number): SpellAttackRange {
  const clampedLevel = Math.max(-1, Math.min(24, Math.round(level))) as CreatureLevel;
  return SPELL_ATTACK_TABLE[clampedLevel];
}

export function getPersistentDamageRange(level: number): PersistentDamageRange {
  const clampedLevel = Math.max(-1, Math.min(24, Math.round(level))) as CreatureLevel;
  return PERSISTENT_DAMAGE_TABLE[clampedLevel];
}

/**
 * Interpolate a value in a 3-benchmark range
 * scalar: 0 = moderate, 0.5 = high, 1 = extreme
 */
export function interpolateAbilityValue(scalar: number, range: AbilityDCRange | SpellAttackRange): number {
  const s = Math.max(0, Math.min(1, scalar));

  if (s <= 0.5) {
    // Interpolate between moderate and high
    const t = s / 0.5;
    return range.moderate + t * (range.high - range.moderate);
  } else {
    // Interpolate between high and extreme
    const t = (s - 0.5) / 0.5;
    return range.high + t * (range.extreme - range.high);
  }
}

/**
 * Convert a value to a scalar in a 3-benchmark range
 * Returns: 0 = moderate, 0.5 = high, 1 = extreme
 */
export function valueToAbilityScalar(value: number, range: AbilityDCRange | SpellAttackRange): number {
  if (value <= range.moderate) return 0;
  if (value >= range.extreme) return 1;

  if (value <= range.high) {
    // Between moderate and high
    const t = (value - range.moderate) / (range.high - range.moderate);
    return t * 0.5;
  } else {
    // Between high and extreme
    const t = (value - range.high) / (range.extreme - range.high);
    return 0.5 + t * 0.5;
  }
}

/**
 * Get the benchmark label for a scalar value
 */
export function getAbilityBenchmarkLabel(scalar: number): 'moderate' | 'high' | 'extreme' {
  if (scalar < 0.25) return 'moderate';
  if (scalar < 0.75) return 'high';
  return 'extreme';
}

// Official PF2e "Level-Based DCs" table — the standard DC for a task of a given level. The skill-DC
// guidance shifts the original by this table's level-to-level delta (a fixed medicine/athletics DC
// is a level-keyed task, not a creature save), so it tracks the table GMs recognise.
const DC_BY_LEVEL: Record<number, number> = {
  0: 14, 1: 15, 2: 16, 3: 18, 4: 19, 5: 20, 6: 22, 7: 23, 8: 24, 9: 26, 10: 27, 11: 28, 12: 30,
  13: 31, 14: 32, 15: 34, 16: 35, 17: 36, 18: 38, 19: 39, 20: 40, 21: 42, 22: 44, 23: 46, 24: 48
};
export function dcByLevel(level: number): number {
  const L = Math.round(level);
  if (L <= 0) return DC_BY_LEVEL[0];
  if (L >= 24) return DC_BY_LEVEL[24] + 2 * (L - 24); // extrapolate +2/level past the table
  return DC_BY_LEVEL[L];
}
