import type { SpecialAbility, ScalableValue } from './models';
import { dcByLevel } from './abilityBenchmarkTables';
import { scaleDamage, scaleDC, scaleHealing, scalePersistentDamage } from './abilityBenchmarks';
import {
  cleanTierFormula,
  hasCustomValue,
  hasOverride,
  scaleProportionally,
  scalesWithLevel
} from './abilityTiers';
import {
  AT_CHECK_MACRO,
  AT_DAMAGE_MACRO,
  AT_TEMPLATE_MACRO,
  VALUE_PLACEHOLDER,
  parseAbilityDescription
} from './abilityDescriptionParser';
import { sumDiceFormulas } from './damageLabels';

// A whole @UUID content link with its {label} (tolerating one nested {placeholder}). Used to keep a
// condition's value placeholder a plain value — wrapping it in the inline <span> would break the link.
const AT_UUID_LABEL = /@UUID\[[^\]]+\]\{(?:[^{}]|\{[^}]*\})*\}/gi;

// A @Damage macro (group 1) and its {label} (group 2), tolerating one nested {placeholder}.
const AT_DAMAGE_WITH_LABEL = new RegExp(`(${AT_DAMAGE_MACRO.source})(\\{(?:[^{}]|\\{[^}]*\\})*\\})`, 'gi');

// There's no PF2e benchmark for condition values; the level-appropriate *guidance* (shown, never
// applied) nudges by 1 roughly every this-many levels from the base — a coarse, honest hint.
const CONDITION_LEVELS_PER_STEP = 5;

type OverrideResolver = (sv: ScalableValue, level: number, override: number) => string;

// Damage/persistent resolve to the same clean NdM the recommendation shows for that tier, so
// selecting a benchmark sets clean dice rather than the strike table's mixed-dice formula.
// Conditions and distances have no tier override and fall through to the recommendation.
const OVERRIDE_RESOLVERS = new Map<ScalableValue['type'], OverrideResolver>([
  ['damage', (sv, level, override) => cleanTierFormula(sv, level, override) ?? scaleDamage(override, level)],
  [
    'persistent',
    (sv, level, override) => cleanTierFormula(sv, level, override) ?? scalePersistentDamage(override, level)
  ],
  ['healing', (sv, level, override) => String(scaleHealing(override, level, sv.healingKind))],
  ['dc', (_sv, level, override) => String(scaleDC(override, level))]
]);

function conditionGuidance(sv: ScalableValue, level: number): string {
  const original = parseInt(sv.originalValue, 10) || 1;
  if (sv.baseLevel === undefined) return String(original);
  const step = Math.round((level - sv.baseLevel) / CONDITION_LEVELS_PER_STEP);
  return String(Math.max(1, original + step));
}

/**
 * The level-appropriate value a flat field *would* take if tied to level — shown as guidance beside
 * conditions and skill-check DCs (which stay flat). Conditions shift ±1 per CONDITION_LEVELS_PER_STEP
 * levels from base; a skill DC reports the Level-Based DCs table value for the level (the standard
 * task DC GMs recognise). For values that already scale this is just their recommendation.
 */
export function getLevelGuidance(sv: ScalableValue, level: number): string {
  if (sv.type === 'distance') return sv.originalValue;
  if (sv.type === 'condition') return conditionGuidance(sv, level);
  if (sv.type === 'dc' && !scalesWithLevel(sv)) return String(dcByLevel(level));
  return getScaledRecommendation(sv, level);
}

/**
 * Compute the "scaled recommendation" for a scalable value at a given level —
 * i.e. what the value should be if the user has not customised it. This is what
 * the Reset button returns to, and what the UI surfaces as a hint.
 *
 * - At `baseLevel`: returns the literal `originalValue` (preserves exact import identity).
 * - Away from `baseLevel`: uses `scaleProportionally` so the value trends smoothly up
 *   or down with level, preserving the original die shape and matching an interpolated
 *   target average. This replaces the previous tier-snap behaviour, which could
 *   produce regressions like `1d10` (avg 5.5) at level 7 → `1d8` (avg 4.5) at level 8.
 */
export function getScaledRecommendation(sv: ScalableValue, level: number): string {
  if (sv.baseLevel !== undefined && sv.baseLevel === level) {
    return sv.originalValue;
  }
  return scaleProportionally(sv, level);
}

/**
 * Compute the effective display value (dice formula or integer string) for a scalable value.
 *
 * This is the single source of truth for "what value should be shown / persisted right now?"
 * Both the HTML description renderer and the editor stepper read through this so they can't
 * drift apart.
 *
 * Precedence:
 *   1. `customValue` — absolute override, used verbatim, does not auto-scale with level
 *   2. `override`    — tier-based override (benchmark scalar), scales with level
 *   3. scaled recommendation — baseLevel-aware fallback to originalValue or benchmark-scaled
 */
export function getEffectiveValue(sv: ScalableValue, level: number): string {
  if (hasCustomValue(sv)) return sv.customValue;
  const { override } = sv;
  const resolve = OVERRIDE_RESOLVERS.get(sv.type);
  if (override === undefined || !resolve) return getScaledRecommendation(sv, level);
  return resolve(sv, level, override);
}

function indexesOf(indexList: string): string[] {
  return indexList.split('+');
}

// A fresh /g copy for each use, so none shares `lastIndex`.
function everyPlaceholder(): RegExp {
  return new RegExp(VALUE_PLACEHOLDER.source, 'g');
}

function placeholdersIn(text: string): RegExpExecArray[] {
  return [...text.matchAll(everyPlaceholder())];
}

// What a placeholder's index list ("3", or "0+1+2" for a total) renders as, or undefined when it
// names a value the ability lacks. A total of dice that no longer share a size has no single
// formula, so its terms are listed.
function placeholderText(indexList: string, scalableValues: ScalableValue[], level: number): string | undefined {
  const values = indexesOf(indexList).map((digits) => scalableValues[Number(digits)]);
  if (values.some((sv) => sv === undefined)) return undefined;
  const formulas = values.map((sv) => getEffectiveValue(sv, level));
  if (formulas.length === 1) return formulas[0];
  return sumDiceFormulas(formulas) ?? formulas.join(' + ');
}

/**
 * Render an ability description with scaled values for a given level
 */
export function renderAbilityDescription(
  template: string,
  scalableValues: ScalableValue[],
  level: number
): string {
  return template.replace(
    everyPlaceholder(),
    (placeholder, indexList: string) => placeholderText(indexList, scalableValues, level) ?? placeholder
  );
}

// A placeholder inside an @Check/@Damage/@Template macro must stay a plain value: wrapping it in
// the inline <span> corrupts the macro's brackets, so Foundry can't enrich it and the raw
// "@Check[…]" text leaks into the rendered description. Only free-text placeholders get the
// cross-highlightable tag; in-macro values stay editable via the stepper list instead.
function macroRanges(template: string): Array<[number, number]> {
  const ranges: Array<[number, number]> = [];
  for (const pattern of [AT_CHECK_MACRO, AT_DAMAGE_MACRO, AT_TEMPLATE_MACRO, AT_UUID_LABEL]) {
    const re = new RegExp(pattern.source, pattern.flags);
    let m: RegExpExecArray | null;
    while ((m = re.exec(template)) !== null) ranges.push([m.index, m.index + m[0].length]);
  }
  return ranges;
}

// A @Damage {label} placeholder that repeats its macro's own values stays plain as well: Foundry
// reads the label as text, so a <span> inside it would cut the label off its macro.
function labelRepeatRanges(template: string): Array<[number, number]> {
  const ranges: Array<[number, number]> = [];
  for (const labelled of template.matchAll(AT_DAMAGE_WITH_LABEL)) {
    const [, macro, label] = labelled;
    const own = new Set(placeholdersIn(macro).flatMap((p) => indexesOf(p[1])));
    const labelStart = labelled.index + macro.length;
    const repeats = placeholdersIn(label).filter((p) => indexesOf(p[1]).every((i) => own.has(i)));
    for (const p of repeats) ranges.push([labelStart + p.index, labelStart + p.index + p[0].length]);
  }
  return ranges;
}

function insideMacro(macros: ReadonlyArray<[number, number]>, offset: number): boolean {
  return macros.some(([start, end]) => offset >= start && offset < end);
}

function inlineClasses(sv: ScalableValue, active: boolean): string {
  return [
    'scalable-inline',
    hasOverride(sv) ? 'scalable-inline--overridden' : '',
    active ? 'scalable-inline--active' : ''
  ].filter(Boolean).join(' ');
}

/**
 * Render an ability description as HTML with each scalable value wrapped in a
 * `<span class="scalable-inline" data-scalable-index="N">…</span>` tag so the
 * editor UI can visually tag and cross-highlight values with the stepper inputs
 * rendered alongside the description.
 *
 * `activeIndex`, if provided, marks the corresponding span with `scalable-inline--active`.
 * Spans with an override-distinct benchmark are marked with `scalable-inline--overridden`.
 */
export function renderAbilityDescriptionHtml(
  template: string,
  scalableValues: ScalableValue[],
  level: number,
  activeIndex?: number
): string {
  const plain = [...macroRanges(template), ...labelRepeatRanges(template)];
  return template.replace(everyPlaceholder(), (placeholder, indexList: string, offset: number) => {
    const text = placeholderText(indexList, scalableValues, level);
    if (text === undefined) return placeholder;
    // A total names several values, so it has no one stepper to cross-highlight.
    if (insideMacro(plain, offset) || indexList.includes('+')) return text;
    const i = Number(indexList);
    const classes = inlineClasses(scalableValues[i], activeIndex === i);
    return `<span class="${classes}" data-scalable-index="${i}">${text}</span>`;
  });
}

/**
 * Process a special ability to add scaling support
 * Call this when importing a creature to enable level scaling
 */
export function processAbilityForScaling(
  ability: SpecialAbility,
  level: number
): SpecialAbility {
  const { template, scalableValues } = parseAbilityDescription(ability.description, level);

  // Only add scaling data if we found scalable values
  if (scalableValues.length === 0) {
    return ability;
  }

  return {
    ...ability,
    descriptionTemplate: template,
    scalableValues
  };
}

function hasScalableValues(
  ability: SpecialAbility
): ability is SpecialAbility & { scalableValues: ScalableValue[] } {
  return !!ability.scalableValues && ability.scalableValues.length > 0;
}

/**
 * Get the rendered description for an ability at a given level
 * If the ability has scaling data, renders with scaled values
 * Otherwise returns the original description
 */
export function getAbilityDescription(ability: SpecialAbility, level: number): string {
  const template = ability.customDescriptionTemplate ?? ability.descriptionTemplate;
  if (template && hasScalableValues(ability)) {
    return renderAbilityDescription(template, ability.scalableValues, level);
  }
  // No placeholders, but the user may have provided a freeform override text.
  return ability.customDescriptionTemplate || ability.description;
}

/**
 * Process all abilities on a creature for scaling
 */
export function processAbilitiesForScaling(
  abilities: SpecialAbility[],
  level: number
): SpecialAbility[] {
  return abilities.map(ability => processAbilityForScaling(ability, level));
}
