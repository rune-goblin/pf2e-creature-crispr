import type { ScalableValue } from './models';
import {
  damageToBenchmark,
  dcToBenchmark,
  healingToBenchmark,
  parseDiceFormulaAverage,
  persistentDamageToBenchmark
} from './abilityBenchmarks';
import {
  DAMAGE_TYPES,
  extractDamageInstance,
  extractLevelDerivedDiceInstance,
  formulaAverage,
  splitTopLevel
} from './levelExpression';
import {
  SALVO_MARKER,
  stampTroopLine,
  troopAttackLineResolver,
  type ResolvedTroopLine
} from './troopLines';

// Prose names a damage category where it would name a type ("an additional 1d6 precision damage").
const PROSE_DAMAGE_QUALIFIERS = [...DAMAGE_TYPES, 'precision'];

// ============================================================================
// REGEX PATTERNS
// ============================================================================

// Matches dice formulas like "2d6", "1d8+4", "3d10-2", "2d6+5 fire"
const DICE_FORMULA_PATTERN = /(\d+d\d+(?:[+-]\d+)?)\s*(?:points?\s+of\s+)?(\w+)?\s*damage/gi;

// Matches persistent damage like "1d6 persistent fire damage", "2d6 persistent poison"
const PERSISTENT_DAMAGE_PATTERN = /(\d+d\d+(?:[+-]\d+)?)\s+persistent\s+(\w+)(?:\s+damage)?/gi;

// Matches DC values like "DC 25", "DC 22 Fortitude", "basic Reflex DC 20"
const DC_PATTERN = /(?:DC\s*(\d+)|(\d+)\s*DC)\s*(?:basic\s+)?(?:Fortitude|Reflex|Will)?/gi;

// A plain "DC N" starting within this many chars of an @Check macro is the same DC already
// captured by the @Check pass — skip it to avoid a duplicate scalable value.
const CHECK_DEDUP_WINDOW = 50;

// Matches a whole @Check[...] macro; the inner segments are parsed by hand (the DC may be in any
// position and the check type may be a save, skill, or hyphenated/spaced lore — parsed inline in parseAbilityDescription).
export const AT_CHECK_MACRO = /@Check\[([^\]]+)\]/gi;

// Matches a whole @Damage[...] macro, tolerating one level of bracket nesting (the [type] / [splash]
// / [precision] sub-brackets). The PF2e @Damage grammar is recursive — parenthesised sums, nested
// precision/splash, comma-separated multi-instance, |options flags, @actor.level expressions — so we
// capture the whole macro and tokenise it in extractDamageInstance rather than match a fixed shape.
export const AT_DAMAGE_MACRO = /@Damage\[(?:[^\[\]]|\[[^\]]*\])*\]/gi;

// A whole @Template[...] macro. Group 1 is the inner segment list (type:burst|distance:10).
export const AT_TEMPLATE_MACRO = /@Template\[([^\]]+)\]/gi;

// An area effect's delivery range, e.g. "within 50 feet". Only read on descriptions that already
// carry an area @Template — elsewhere "within N feet" is usually a trigger condition, not a number
// the author is choosing.
const AREA_RANGE_PATTERN = /within\s+(\d+)\s*(?:-|\s)?f(?:ee|oo)t/gi;

/** How a @Template's area type reads in the editable-values list. */
function templateDistanceLabel(templateType: string): string {
  const type = templateType.toLowerCase();
  if (type === 'cone' || type === 'line') return `${type[0].toUpperCase()}${type.slice(1)} length`;
  return `${type[0].toUpperCase()}${type.slice(1)} radius`;
}

// PF2e conditions that carry a numeric value (the only ones worth exposing/scaling).
const VALUED_CONDITIONS = new Set([
  'clumsy', 'doomed', 'drained', 'dying', 'enfeebled', 'frightened',
  'sickened', 'slowed', 'stunned', 'stupefied', 'wounded'
]);

// A condition link with a value in its label, e.g. @UUID[…conditionitems.Item.Drained]{Drained 2}.
// Groups: 1 = slug (Drained), 2 = label name, 3 = numeric value.
const VALUED_CONDITION_LINK = /@UUID\[[^\]]*conditionitems\.Item\.([A-Za-z]+)\]\{([^}]*?)\s+(\d+)\}/gi;

/**
 * Result of parsing an ability description
 */
export interface ParsedAbility {
  template: string;           // Description with {0}, {1}, etc. placeholders
  scalableValues: ScalableValue[];
}

/** Why the parser left an inline element alone (skipped) or judged it broken (malformed). */
export type InlineReason =
  | 'self-scaling'        // carries @-expressions Foundry resolves itself — healthy, not scalable here
  | 'compound-formula'    // arithmetic the clean-instance extractor refuses to mangle
  | 'flat-check'          // a fixed flat DC is not a creature statistic
  | 'derived-dc'          // against:/defense:/dc:resolve() — the DC is computed elsewhere
  | 'external-dc'         // dc:0 sentinel for an externally-supplied DC
  | 'no-dc'               // a non-flat check with no DC source at all — a data defect
  | 'missing-payload'     // @Damage/@Check with no [...] payload, or an empty one
  | 'unclosed-bracket'    // the [...] payload never closes
  | 'unsupported-syntax'; // well-bracketed but beyond the macro grammar (e.g. double-nested brackets)

/**
 * One @Damage/@Check inline element, accounted for exactly once. An audit keys on this: `scaled`
 * values are on a curve, `skipped` ones are deliberate (with the reason), `malformed` ones are data
 * defects captured verbatim. Structured fields are provided so consumers never re-parse `text`.
 */
export interface InlineReportEntry {
  kind: 'damage' | 'check';
  /** The macro verbatim (for malformed elements: a snippet from the defect onward). */
  text: string;
  /** Offset in the original description. */
  start: number;
  disposition: 'scaled' | 'skipped' | 'malformed';
  /** Indexes into `scalableValues` extracted from this element. */
  values: number[];
  /** Damage instances inside the macro left verbatim (compound sums, @-expressions). */
  leftover: string[];
  reason?: InlineReason;
  statistic?: string;
  dc?: number;
  basic?: boolean;
}

export interface ParsedAbilityReport extends ParsedAbility {
  inlines: InlineReportEntry[];
}

/**
 * Parse an ability description and extract scalable values
 * Returns a template with placeholders and the extracted values
 */
export function parseAbilityDescription(
  description: string,
  level: number,
  inlineReport?: InlineReportEntry[]
): ParsedAbility {
  const scalableValues: ScalableValue[] = [];
  let template = description;
  let placeholderIndex = 0;

  // Each entry replaces description[start, end) with `text`; applied right-to-left at the end so
  // earlier offsets stay valid. Position-based (not content-based) so a fragment that repeats
  // elsewhere in the prose can't be substituted at the wrong occurrence.
  const replacements: Array<{ start: number; end: number; text: string }> = [];

  // Track which formulas we've already processed (to avoid double-matching persistent + regular)
  const processedFormulas = new Set<string>();

  const troopLineAt = troopAttackLineResolver(description);

  // Find PF2e @Damage macros FIRST so we preserve the macro shape in the template. Each macro may
  // hold several comma-separated damage instances (e.g. "5d6[fire],5d6[void]"); we extract a
  // scalable value per instance and substitute only its formula, leaving parens, [type]/[splash]/
  // [precision] brackets and trailing |options flags verbatim. Macros with @actor/expression markers
  // are skipped — they already rescale themselves in Foundry.
  let atDamageMatch;
  const atDamageRegex = new RegExp(AT_DAMAGE_MACRO.source, 'gi');
  while ((atDamageMatch = atDamageRegex.exec(description)) !== null) {
    const macro = atDamageMatch[0];
    const macroStart = atDamageMatch.index;
    const inner = macro.slice('@Damage['.length, -1);
    const instances = splitTopLevel(splitTopLevel(inner, '|')[0], ',');

    const account: InlineReportEntry | undefined = inlineReport && {
      kind: 'damage', text: macro, start: macroStart, disposition: 'skipped', values: [], leftover: []
    };
    if (account) inlineReport!.push(account);

    let templatedMacro = macro;
    let matched = false;
    // Every plain-damage instance in the macro is part of one troop line: published designers budget
    // the line as a whole and split it across damage types, so the line total is what sits on the
    // curve (across the 66 multi-term published lines the summed 3-action line reads 1.03x the high
    // strike column, the first term alone 0.71x). Stamped after the loop, once the total is known.
    const lineOfMacro = troopLineAt(macroStart);
    const plainIndexes: number[] = [];
    for (const instance of instances) {
      // A clean static instance replaces its own formula; a level-derived dice count
      // (floor(1 + @actor.level/2)d6) is evaluated at this level to a concrete NdM and swaps the
      // whole count expression. Anything else (compound sums, @item expressions) is left verbatim.
      const stat = extractDamageInstance(instance);
      const extracted = stat
        ? { ...stat, matchText: stat.formula }
        : extractLevelDerivedDiceInstance(instance, level);
      if (!extracted) {
        if (account && instance.trim()) account.leftover.push(instance.trim());
        continue;
      }

      const avgDamage = formulaAverage(extracted.formula);
      const plainDamage = !extracted.healing && !extracted.persistent;
      const value: ScalableValue = {
        type: extracted.healing ? 'healing' : extracted.persistent ? 'persistent' : 'damage',
        benchmark: extracted.healing
          ? healingToBenchmark(avgDamage, level)
          : extracted.persistent
            ? persistentDamageToBenchmark(avgDamage, level)
            : damageToBenchmark(avgDamage, level),
        originalValue: extracted.formula,
        baseLevel: level,
        damageType: extracted.healing ? undefined : extracted.damageType
      };

      templatedMacro = templatedMacro.replace(extracted.matchText, `{${placeholderIndex}}`);
      processedFormulas.add(extracted.formula);
      scalableValues.push(value);
      if (plainDamage) plainIndexes.push(scalableValues.length - 1);
      account?.values.push(scalableValues.length - 1);
      placeholderIndex++;
      matched = true;
    }

    if (lineOfMacro !== undefined) stampTroopLine(scalableValues, plainIndexes, lineOfMacro, level);

    if (account) {
      if (!inner.trim()) {
        account.disposition = 'malformed';
        account.reason = 'missing-payload';
      } else if (account.values.length) {
        account.disposition = 'scaled';
      } else {
        account.reason = account.leftover.some((t) => t.includes('@')) ? 'self-scaling' : 'compound-formula';
      }
    }

    if (matched) {
      replacements.push({ start: macroStart, end: macroStart + macro.length, text: templatedMacro });
    }
  }

  // Find persistent damage FIRST (before regular damage, so we don't double-match)
  let persistentMatch;
  const persistentRegex = new RegExp(PERSISTENT_DAMAGE_PATTERN.source, 'gi');
  while ((persistentMatch = persistentRegex.exec(description)) !== null) {
    const formula = persistentMatch[1];
    const damageType = persistentMatch[2]?.toLowerCase();

    // Validate it's a real damage type
    const validType = DAMAGE_TYPES.includes(damageType);
    if (!validType) continue;

    // Mark this formula as processed
    processedFormulas.add(formula);

    const avgDamage = parseDiceFormulaAverage(formula);
    const benchmark = persistentDamageToBenchmark(avgDamage, level);

    const value: ScalableValue = {
      type: 'persistent',
      benchmark,
      originalValue: formula,
      baseLevel: level,
      damageType: damageType
    };

    replacements.push({ start: persistentMatch.index, end: persistentMatch.index + formula.length, text: `{${placeholderIndex}}` });

    scalableValues.push(value);
    placeholderIndex++;
  }

  // Find regular damage formulas (skip any we already processed as persistent)
  let damageMatch;
  const damageRegex = new RegExp(DICE_FORMULA_PATTERN.source, 'gi');
  const proseLines = new Map<string, { resolved: ResolvedTroopLine; indexes: number[] }>();
  while ((damageMatch = damageRegex.exec(description)) !== null) {
    const formula = damageMatch[1];
    const damageType = damageMatch[2]?.toLowerCase();

    // Skip if we already processed this as persistent damage
    if (processedFormulas.has(formula)) continue;

    // Validate it's a real damage type or no type specified
    const validType = !damageType || PROSE_DAMAGE_QUALIFIERS.includes(damageType);
    if (!validType) continue;

    const avgDamage = parseDiceFormulaAverage(formula);
    const resolved = troopLineAt(damageMatch.index);

    const value: ScalableValue = {
      type: 'damage',
      benchmark: damageToBenchmark(avgDamage, level),
      originalValue: formula,
      baseLevel: level,
      damageType: damageType
    };

    replacements.push({ start: damageMatch.index, end: damageMatch.index + formula.length, text: `{${placeholderIndex}}` });

    scalableValues.push(value);
    if (resolved !== undefined) {
      const key = String(resolved.line);
      const group = proseLines.get(key) ?? { resolved, indexes: [] };
      group.indexes.push(scalableValues.length - 1);
      proseLines.set(key, group);
    }
    placeholderIndex++;
  }
  // Prose damage carries no macro to group by, so the line itself is the group: every bare formula
  // sitting under the same glyph is one line, exactly as the comma-separated instances of a macro are.
  for (const { resolved, indexes } of proseLines.values()) stampTroopLine(scalableValues, indexes, resolved, level);

  // Find PF2e @Check macros. Process these FIRST so we can skip them when scanning plain DC patterns.
  // The DC may sit in any |segment (@Check[reflex|basic|dc:25|options:area-effect]) and the check
  // type may be a save, skill, or hyphenated/spaced lore. Only a literal dc:N is scalable; flat
  // checks, defense:/against: targets and dc:resolve(...) auto-derive their DC and are left alone.
  const processedCheckPositions = new Set<number>();
  let checkMatch;
  const checkRegex = new RegExp(AT_CHECK_MACRO.source, 'gi');
  while ((checkMatch = checkRegex.exec(description)) !== null) {
    processedCheckPositions.add(checkMatch.index);
    const segments = checkMatch[1].split('|').map(s => s.trim());
    const checkType = segments[0].toLowerCase();
    const dcSegment = segments.find(s => /^dc:\d+$/.test(s));

    const account: InlineReportEntry | undefined = inlineReport && {
      kind: 'check', text: checkMatch[0], start: checkMatch.index,
      disposition: 'skipped', values: [], leftover: [],
      statistic: checkType,
      basic: segments.some((s) => s === 'basic' || s === 'basic:true'),
      ...(dcSegment ? { dc: parseInt(dcSegment.slice(3), 10) } : {})
    };
    if (account) inlineReport!.push(account);

    if (checkType === 'flat') {
      if (account) account.reason = 'flat-check';
      continue;
    }

    if (!dcSegment) {
      // defense:/against:/resolve() — auto-derived, nothing to scale
      if (account) {
        const derived = segments.some(
          (s) => s.startsWith('against:') || s.startsWith('defense:') || /^dc:resolve/.test(s)
        );
        if (derived) {
          account.reason = 'derived-dc';
        } else {
          account.disposition = 'malformed';
          account.reason = 'no-dc';
        }
      }
      continue;
    }
    const dcValue = parseInt(dcSegment.slice(3), 10);
    if (dcValue <= 0) {
      if (account) account.reason = 'external-dc'; // dc:0 is a sentinel for an externally-supplied DC
      continue;
    }

    const value: ScalableValue = {
      type: 'dc',
      benchmark: dcToBenchmark(dcValue, level),
      originalValue: String(dcValue),
      baseLevel: level,
      checkType
    };

    const replacementText = checkMatch[0].replace(`dc:${dcValue}`, `dc:{${placeholderIndex}}`);
    replacements.push({ start: checkMatch.index, end: checkMatch.index + checkMatch[0].length, text: replacementText });

    scalableValues.push(value);
    if (account) {
      account.disposition = 'scaled';
      account.values.push(scalableValues.length - 1);
    }
    placeholderIndex++;
  }

  // Find all plain DC values (e.g., "DC 25")
  let dcMatch;
  const dcRegex = new RegExp(DC_PATTERN.source, 'gi');
  while ((dcMatch = dcRegex.exec(description)) !== null) {
    const dcValue = parseInt(dcMatch[1] || dcMatch[2], 10);
    if (isNaN(dcValue)) continue;

    // Skip if this position was already processed as an @Check
    // This prevents double-processing of DCs that appear in @Check format
    const isWithinCheck = Array.from(processedCheckPositions).some(
      pos => dcMatch!.index >= pos && dcMatch!.index < pos + CHECK_DEDUP_WINDOW
    );
    if (isWithinCheck) continue;

    const benchmark = dcToBenchmark(dcValue, level);

    const value: ScalableValue = {
      type: 'dc',
      benchmark,
      originalValue: String(dcValue),
      baseLevel: level
    };

    // Replace only the "DC N" / "N DC" clause, leaving any trailing save name. The clause sits at
    // the match start; its length runs to the end of the digits (DC-first) or of "DC" (digits-first).
    const rawDigits = dcMatch[1] || dcMatch[2];
    const clauseLen = dcMatch[1]
      ? dcMatch[0].indexOf(rawDigits) + rawDigits.length
      : dcMatch[0].search(/dc/i) + 2;
    const clauseText = description.slice(dcMatch.index, dcMatch.index + clauseLen);
    replacements.push({
      start: dcMatch.index,
      end: dcMatch.index + clauseLen,
      text: clauseText.replace(rawDigits, `{${placeholderIndex}}`)
    });

    scalableValues.push(value);
    placeholderIndex++;
  }

  // Find @Template areas, exposing each distance so a GM can retune a burst/emanation/cone without
  // hand-editing the macro. A troop's second area is the shrunken one it drops to at its segment
  // threshold — label it by that threshold so two "Burst radius" rows can be told apart.
  const segmentThreshold = SALVO_MARKER.exec(description);
  let templateMatch;
  const templateRegex = new RegExp(AT_TEMPLATE_MACRO.source, 'gi');
  let sawAreaTemplate = false;
  while ((templateMatch = templateRegex.exec(description)) !== null) {
    sawAreaTemplate = true;
    const segments = templateMatch[1].split('|').map((s) => s.trim());
    const distanceSegment = segments.find((s) => /^distance:\d+$/.test(s));
    if (!distanceSegment) continue;
    const distance = parseInt(distanceSegment.slice('distance:'.length), 10);
    if (distance <= 0) continue;

    const typeSegment = segments.find((s) => s.startsWith('type:')) ?? segments[0];
    const areaType = typeSegment.startsWith('type:') ? typeSegment.slice('type:'.length) : typeSegment;
    const reduced = segmentThreshold !== null && templateMatch.index > segmentThreshold.index;

    const value: ScalableValue = {
      type: 'distance',
      benchmark: 0,
      originalValue: String(distance),
      baseLevel: level,
      distanceLabel: reduced
        ? `${templateDistanceLabel(areaType)} (${segmentThreshold[0].replace(/^reduced to /i, '')})`
        : templateDistanceLabel(areaType)
    };

    replacements.push({
      start: templateMatch.index,
      end: templateMatch.index + templateMatch[0].length,
      text: templateMatch[0].replace(distanceSegment, `distance:{${placeholderIndex}}`)
    });

    scalableValues.push(value);
    placeholderIndex++;
  }

  if (sawAreaTemplate) {
    let rangeMatch;
    const rangeRegex = new RegExp(AREA_RANGE_PATTERN.source, 'gi');
    while ((rangeMatch = rangeRegex.exec(description)) !== null) {
      const range = parseInt(rangeMatch[1], 10);
      if (range <= 0) continue;

      scalableValues.push({
        type: 'distance',
        benchmark: 0,
        originalValue: String(range),
        baseLevel: level,
        distanceLabel: 'Range'
      });

      replacements.push({
        start: rangeMatch.index,
        end: rangeMatch.index + rangeMatch[0].length,
        text: rangeMatch[0].replace(rangeMatch[1], `{${placeholderIndex}}`)
      });
      placeholderIndex++;
    }
  }

  // Find valued-condition links: @UUID[…conditionitems.Item.<Slug>]{<Name> <N>}. The numeric value is
  // exposed as a 'condition' scalable so it can be edited/scaled; only known valued conditions match,
  // and only the trailing number (not the link target or name) is swapped for the placeholder.
  let conditionMatch;
  const conditionRegex = new RegExp(VALUED_CONDITION_LINK.source, 'gi');
  while ((conditionMatch = conditionRegex.exec(description)) !== null) {
    const slug = conditionMatch[1];
    const labelName = conditionMatch[2].trim();
    const condValue = parseInt(conditionMatch[3], 10);
    if (!VALUED_CONDITIONS.has(slug.toLowerCase()) || isNaN(condValue)) continue;

    const value: ScalableValue = {
      type: 'condition',
      benchmark: 0,
      originalValue: String(condValue),
      baseLevel: level,
      conditionSlug: slug,
      conditionLabel: labelName
    };

    const macro = conditionMatch[0];
    const valueLen = conditionMatch[3].length;
    replacements.push({
      start: conditionMatch.index,
      end: conditionMatch.index + macro.length,
      text: macro.slice(0, macro.length - 1 - valueLen) + `{${placeholderIndex}}}`
    });

    scalableValues.push(value);
    placeholderIndex++;
  }

  // Apply right-to-left so each splice leaves earlier offsets valid.
  replacements.sort((a, b) => b.start - a.start);
  for (const r of replacements) {
    template = template.slice(0, r.start) + r.text + template.slice(r.end);
  }

  return { template, scalableValues };
}

// How much verbatim context a malformed inline's snippet carries.
const MALFORMED_SNIPPET_LENGTH = 80;

/**
 * Parse an ability description AND account for every @Damage/@Check inline element it contains —
 * scaled, deliberately skipped (with the reason), or malformed (verbatim). `parseAbilityDescription`
 * is deliberately lenient and silently leaves alone what it cannot read; an audit exists to surface
 * exactly that, so this is the entry point audits consume. Scalable values with no referencing
 * inline entry were read from bare prose (dice formulas, plain "DC N" clauses, templates,
 * conditions), not from a macro.
 */
export function parseAbilityDescriptionWithReport(description: string, level: number): ParsedAbilityReport {
  const inlines: InlineReportEntry[] = [];
  const { template, scalableValues } = parseAbilityDescription(description, level, inlines);

  // Anything the macro grammars never matched is broken syntax: diagnose it by hand-scanning the
  // brackets so the defect is reported rather than silently ignored.
  for (const token of description.matchAll(/@(Damage|Check)\b/g)) {
    const at = token.index;
    if (inlines.some((e) => at >= e.start && at < e.start + e.text.length)) continue;

    const entry: InlineReportEntry = {
      kind: token[1] === 'Damage' ? 'damage' : 'check',
      text: description.slice(at, at + MALFORMED_SNIPPET_LENGTH),
      start: at,
      disposition: 'malformed',
      values: [],
      leftover: [],
      reason: 'unsupported-syntax'
    };

    const bracket = at + token[0].length;
    if (description[bracket] !== '[') {
      entry.reason = 'missing-payload';
    } else {
      let depth = 0;
      let close = -1;
      for (let i = bracket + 1; i < description.length; i++) {
        const c = description[i];
        if (c === '[') depth++;
        else if (c === ']') {
          if (depth === 0) { close = i; break; }
          depth--;
        }
      }
      if (close === -1) entry.reason = 'unclosed-bracket';
      else if (!description.slice(bracket + 1, close).trim()) entry.reason = 'missing-payload';
      else entry.text = description.slice(at, close + 1);
    }

    inlines.push(entry);
  }

  inlines.sort((a, b) => a.start - b.start);
  return { template, scalableValues, inlines };
}
