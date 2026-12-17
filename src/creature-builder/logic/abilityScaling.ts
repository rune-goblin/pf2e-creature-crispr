// Importers and logic/index.ts (which ReignMaker vendors) keep this path; the code lives in the
// modules below.

export {
  ABILITY_BENCHMARK_VALUES,
  dcByLevel,
  getAbilityBenchmarkLabel,
  getAbilityDCRange,
  getFastHealingRange,
  getPersistentDamageRange,
  getSpellAttackRange,
  type HealingKind
} from './abilityBenchmarkTables';
export {
  damageToBenchmark,
  dcToBenchmark,
  formatDiceFormula,
  getPersistentBenchmarkLabel,
  healingToBenchmark,
  parseDiceComponents,
  parseDiceFormulaAverage,
  persistentDamageToBenchmark,
  scaleDamage,
  scaleDC,
  scaleHealing,
  scalePersistentDamage,
  scaleSpellAttack,
  spellAttackToBenchmark
} from './abilityBenchmarks';
export { evalLevelExpression } from './levelExpression';
export { backfillTroopLines, troopLineScale } from './troopLines';
export {
  classifyDamageByAverage,
  classifyDcByValue,
  classifyHealingByValue,
  getActiveTierFormula,
  getDamageTierAveragesForLevel,
  getDisplayBenchmark,
  getEffectiveBenchmark,
  getPersistentTierAveragesForLevel,
  getRecommendedTierFormulas,
  getTierInfo,
  hasOverride,
  isAtMaxTier,
  isAtMinTier,
  scaleProportionally,
  scalesWithLevel,
  stepBenchmarkTier,
  TROOP_TARGET_TIER,
  type TierAverages,
  type TierVerdict
} from './abilityTiers';
export {
  parseAbilityDescription,
  parseAbilityDescriptionWithReport,
  type InlineReason,
  type InlineReportEntry,
  type ParsedAbility,
  type ParsedAbilityReport
} from './abilityDescriptionParser';
export {
  getAbilityDescription,
  getEffectiveValue,
  getLevelGuidance,
  getScaledRecommendation,
  processAbilitiesForScaling,
  processAbilityForScaling,
  renderAbilityDescription,
  renderAbilityDescriptionHtml
} from './abilityRendering';
export {
  buildFastHealingRule,
  composeFastHealingName,
  readFastHealingRule,
  setFastHealingRuleValue,
  type FastHealingRuleData
} from './abilityRules';
export { applyDamageDiceRules, linkDamageDiceRules } from './damageDiceRules';
