import type { ScalableValue } from './models';
import {
  damageToBenchmark,
  dcToBenchmark,
  healingToBenchmark,
  persistentDamageToBenchmark
} from './abilityBenchmarks';
import { labelEdits, type LabelInstance } from './damageLabels';
import { continuesIncrement, statesRate } from './damageRates';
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

const LIST_SEPARATOR = String.raw`(?:\s*,\s*(?:(?:and|or|plus)\s+)?|\s+(?:and|or|plus)\s+)`;
const PROSE_FORMULA = String.raw`\d+d\d+(?:[+-]\d+)?`;

// A typed formula listed before one that ends in "damage" shares that word: the 2d6 of "2d6
// bludgeoning and 2d6 sonic damage". Group 3 holds the rest of the list, so a rate after it is read.
const LISTED_FORMULA_PATTERN = new RegExp(
  String.raw`(${PROSE_FORMULA})\s+(\w+)(?=((?:${LIST_SEPARATOR}${PROSE_FORMULA}\s+\w+)*${LIST_SEPARATOR}${PROSE_FORMULA}\s+(?:\w+\s+)?damage))`,
  'gi'
);

// Matches persistent damage like "1d6 persistent fire damage", "2d6 persistent poison"
const PERSISTENT_DAMAGE_PATTERN = /(\d+d\d+(?:[+-]\d+)?)\s+persistent\s+(\w+)(?:\s+damage)?/gi;

// Matches DC values like "DC 25", "DC 22 Fortitude", "basic Reflex DC 20"
const DC_PATTERN = /(?:DC\s*(\d+)|(\d+)\s*DC)\s*(?:basic\s+)?(?:Fortitude|Reflex|Will)?/gi;

// A plain "DC N" starting within this many chars of an @Check macro is the same DC already
// captured by the @Check pass — skip it to avoid a duplicate scalable value.
const CHECK_DEDUP_WINDOW = 50;

// Matches a whole @Check[...] macro; the inner segments are parsed by hand (the DC may be in any
// position and the check type may be a save, skill, or hyphenated/spaced lore — parsed in readCheckMacro).
export const AT_CHECK_MACRO = /@Check\[([^\]]+)\]/gi;

// An @Check segment whose DC is computed elsewhere: against:/defense: targets and dc:resolve(...).
const DERIVED_DC_SEGMENT = /^(?:against:|defense:|dc:resolve)/;

// Matches a whole @Damage[...] macro, tolerating one level of bracket nesting (the [type] / [splash]
// / [precision] sub-brackets). The PF2e @Damage grammar is recursive — parenthesised sums, nested
// precision/splash, comma-separated multi-instance, |options flags, @actor.level expressions — so we
// capture the whole macro and tokenise it in extractDamageInstance rather than match a fixed shape.
export const AT_DAMAGE_MACRO = /@Damage\[(?:[^\[\]]|\[[^\]]*\])*\]/gi;

// The {label} straight after a macro: the text Foundry shows in place of the formula.
const MACRO_LABEL = /^\{[^}]*\}/;

// `{3}` stands for one scalable value. `{0+1+2}` stands for the total of several, which a @Damage
// {label} summing its macro's instances needs. Group 1 holds the index list. No /g flag: a caller
// that wants every placeholder builds its own copy, so no `lastIndex` is shared.
export const VALUE_PLACEHOLDER = /\{(\d+(?:\+\d+)*)\}/;

function placeholderFor(indexes: readonly number[]): string {
  return `{${indexes.join('+')}}`;
}

// A whole @Template[...] macro. Group 1 is the inner segment list (type:burst|distance:10).
export const AT_TEMPLATE_MACRO = /@Template\[([^\]]+)\]/gi;

// An area effect's delivery range, e.g. "within 50 feet". Only read on descriptions that already
// carry an area @Template — elsewhere "within N feet" is usually a trigger condition, not a number
// the author is choosing.
const AREA_RANGE_PATTERN = /within\s+(\d+)\s*(?:-|\s)?f(?:ee|oo)t/gi;

/** How a @Template's area type reads in the editable-values list. */
function templateDistanceLabel(templateType: string): string {
  // PF2e rejects a template with no type; its distance still reads as a generic area's.
  const type = templateType.toLowerCase() || 'area';
  const dimension = type === 'cone' || type === 'line' ? 'length' : 'radius';
  return `${type[0].toUpperCase()}${type.slice(1)} ${dimension}`;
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

interface Span {
  start: number;
  end: number;
}

interface Replacement extends Span {
  text: string;
}

function spanOf(match: RegExpExecArray): Span {
  return { start: match.index, end: match.index + match[0].length };
}

function overlaps(a: Span, b: Span): boolean {
  return a.start < b.end && b.start < a.end;
}

type MatchVisitor = (ctx: ParseContext, match: RegExpExecArray) => void;

/**
 * The state the scans of one description share. The scans run in a fixed order and number their
 * placeholders from one counter: a value's placeholder is its index in `scalableValues`.
 */
class ParseContext {
  readonly description: string;
  readonly level: number;
  readonly troopLineAt: (index: number) => ResolvedTroopLine | undefined;
  private readonly inlineReport: InlineReportEntry[] | undefined;
  private readonly scalableValues: ScalableValue[] = [];
  // Each entry replaces description[start, end) with `text`. Offsets keep a fragment that repeats
  // elsewhere in the prose from being substituted at the wrong occurrence.
  private readonly replacements: Replacement[] = [];
  // What the earlier scans read, for every scan after them to skip. An @Damage macro claims itself
  // and its {label}; a persistent clause claims itself. Prose elsewhere that repeats one of their
  // formulas still scales. Each @Check claims its start.
  private readonly claimed = { spans: [] as Span[], checkStarts: new Set<number>() };

  constructor(description: string, level: number, inlineReport?: InlineReportEntry[]) {
    this.description = description;
    this.level = level;
    this.inlineReport = inlineReport;
    this.troopLineAt = troopAttackLineResolver(description);
  }

  // Each scan gets its own copy: the patterns are module-level /g regexes, and a shared instance
  // carries `lastIndex` from one use to the next.
  matches(pattern: RegExp): Iterable<RegExpExecArray> {
    return this.description.matchAll(new RegExp(pattern.source, 'gi'));
  }

  forEachMatch(pattern: RegExp, visit: MatchVisitor): void {
    for (const match of this.matches(pattern)) visit(this, match);
  }

  /** The matches that start outside every span an earlier scan claimed. */
  unclaimed(pattern: RegExp): RegExpExecArray[] {
    return [...this.matches(pattern)].filter((match) => !this.isClaimed(match));
  }

  forEachUnclaimed(pattern: RegExp, visit: MatchVisitor): void {
    for (const match of this.unclaimed(pattern)) visit(this, match);
  }

  /** The placeholder the next recorded value takes. */
  get placeholder(): string {
    return placeholderFor([this.scalableValues.length]);
  }

  record(value: ScalableValue): number {
    return this.scalableValues.push(value) - 1;
  }

  // Two replacements over the same text would splice into each other. The scans skip what an
  // earlier one claimed, so this guards a case they miss: the first replacement stands.
  replace(replacement: Replacement): void {
    if (this.replacements.some((earlier) => overlaps(earlier, replacement))) return;
    this.replacements.push(replacement);
  }

  replaceMatch(match: RegExpExecArray, text: string): void {
    this.replace({ ...spanOf(match), text });
  }

  claimSpan(span: Span): void {
    this.claimed.spans.push(span);
  }

  /** Whether a match starts inside a span an earlier scan read. */
  isClaimed(match: RegExpExecArray): boolean {
    const at = match.index;
    return this.claimed.spans.some((s) => at >= s.start && at < s.end);
  }

  claimCheck(match: RegExpExecArray): void {
    this.claimed.checkStarts.add(match.index);
  }

  followsCheck(match: RegExpExecArray): boolean {
    return Array.from(this.claimed.checkStarts).some(
      (start) => match.index >= start && match.index < start + CHECK_DEDUP_WINDOW
    );
  }

  /** The scans fill an entry in after filing it, so it comes back even when no report was asked for. */
  account(entry: InlineReportEntry): InlineReportEntry {
    this.inlineReport?.push(entry);
    return entry;
  }

  stampLine(indexes: number[], resolved: ResolvedTroopLine): void {
    stampTroopLine(this.scalableValues, indexes, resolved, this.level);
  }

  result(): ParsedAbility {
    // Right-to-left, so each splice leaves earlier offsets valid.
    this.replacements.sort((a, b) => b.start - a.start);
    let template = this.description;
    for (const r of this.replacements) {
      template = template.slice(0, r.start) + r.text + template.slice(r.end);
    }
    return { template, scalableValues: this.scalableValues };
  }
}

type DamageKind = 'damage' | 'persistent' | 'healing';

const BENCHMARK_BY_KIND: Record<DamageKind, (average: number, level: number) => number> = {
  damage: damageToBenchmark,
  persistent: persistentDamageToBenchmark,
  healing: healingToBenchmark
};

interface DamageRead {
  formula: string;
  damageType: string | undefined;
}

function damageValue(ctx: ParseContext, kind: DamageKind, read: DamageRead): ScalableValue {
  return {
    type: kind,
    benchmark: BENCHMARK_BY_KIND[kind](formulaAverage(read.formula), ctx.level),
    originalValue: read.formula,
    baseLevel: ctx.level,
    damageType: read.damageType
  };
}

type ExtractedInstance = NonNullable<ReturnType<typeof extractLevelDerivedDiceInstance>>;

function damageKind(instance: ExtractedInstance): DamageKind {
  if (instance.healing) return 'healing';
  return instance.persistent ? 'persistent' : 'damage';
}

interface DamageMacroDraft {
  inner: string;
  instanceCount: number;
  matched: boolean;
  plainIndexes: number[];
  restatable: LabelInstance[];
  account: InlineReportEntry;
}

/** One comma-separated instance of a macro body. */
interface MacroInstance {
  text: string;
  /** Its offset in the description. */
  start: number;
  /** Its place among the macro's instances. */
  position: number;
}

function macroInstances(match: RegExpExecArray, inner: string): MacroInstance[] {
  let start = match.index + '@Damage['.length;
  return splitTopLevel(splitTopLevel(inner, '|')[0], ',').map((text, position) => {
    const instance = { text, start, position };
    start += text.length + 1;
    return instance;
  });
}

function leaveVerbatim(draft: DamageMacroDraft, instance: string): void {
  const text = instance.trim();
  if (text) draft.account.leftover.push(text);
}

// A clean static instance replaces its own formula; a level-derived dice count
// (floor(1 + @actor.level/2)d6) is evaluated at this level to a concrete NdM and swaps the whole
// count expression. Anything else (compound sums, @item expressions) is left verbatim.
function scanDamageInstance(ctx: ParseContext, draft: DamageMacroDraft, instance: MacroInstance): void {
  const stat = extractDamageInstance(instance.text);
  const extracted = stat
    ? { ...stat, matchText: stat.formula }
    : extractLevelDerivedDiceInstance(instance.text, ctx.level);
  if (!extracted) {
    leaveVerbatim(draft, instance.text);
    return;
  }

  const kind = damageKind(extracted);
  const damageType = kind === 'healing' ? undefined : extracted.damageType;
  // Replaced at its own offset: an earlier instance of the macro may hold the same digits.
  const start = instance.start + instance.text.indexOf(extracted.matchText);
  ctx.replace({ start, end: start + extracted.matchText.length, text: ctx.placeholder });
  const index = ctx.record(damageValue(ctx, kind, { formula: extracted.formula, damageType }));
  if (stat) draft.restatable.push({ index, formula: stat.formula, position: instance.position });
  if (kind === 'damage') draft.plainIndexes.push(index);
  draft.account.values.push(index);
  draft.matched = true;
}

function settleDamageAccount({ account, inner }: DamageMacroDraft): void {
  if (!inner.trim()) {
    account.disposition = 'malformed';
    account.reason = 'missing-payload';
  } else if (account.values.length) {
    account.disposition = 'scaled';
  } else {
    account.reason = account.leftover.some((t) => t.includes('@')) ? 'self-scaling' : 'compound-formula';
  }
}

// A captured macro claims itself and its {label}, so no prose scan reads a formula inside either.
// The label is the text players see: a formula in it takes the placeholder of the value it restates,
// and so follows that value when the creature is rescaled.
function claimMacro(ctx: ParseContext, match: RegExpExecArray, draft: DamageMacroDraft): void {
  const macro = spanOf(match);
  const label = MACRO_LABEL.exec(ctx.description.slice(macro.end))?.[0] ?? '';
  const whole = draft.restatable.length === draft.instanceCount;
  ctx.claimSpan({ start: macro.start, end: macro.end + label.length });
  for (const edit of labelEdits(label, { restatable: draft.restatable, whole })) {
    ctx.replace({ start: macro.end + edit.start, end: macro.end + edit.end, text: placeholderFor(edit.indexes) });
  }
}

// @Damage macros come first so the template keeps the macro shape. Each macro may hold several
// comma-separated damage instances (e.g. "5d6[fire],5d6[void]"); we extract a scalable value per
// instance and substitute only its formula, leaving parens, [type]/[splash]/[precision] brackets
// and trailing |options flags verbatim. Macros with @actor/expression markers are skipped — they
// already rescale themselves in Foundry.
function scanDamageMacro(ctx: ParseContext, match: RegExpExecArray): void {
  const macro = match[0];
  const inner = macro.slice('@Damage['.length, -1);
  const instances = macroInstances(match, inner);
  const draft: DamageMacroDraft = {
    inner,
    instanceCount: instances.length,
    matched: false,
    plainIndexes: [],
    restatable: [],
    account: ctx.account({
      kind: 'damage', text: macro, start: match.index, disposition: 'skipped', values: [], leftover: []
    })
  };
  for (const instance of instances) scanDamageInstance(ctx, draft, instance);

  // Every plain-damage instance in the macro is part of one troop line: published designers budget
  // the line as a whole and split it across damage types, so the line total is what sits on the
  // curve (across the 66 multi-term published lines the summed 3-action line reads 1.03x the high
  // strike column, the first term alone 0.71x). Stamped once every instance is read and the total
  // is known.
  const line = ctx.troopLineAt(match.index);
  if (line !== undefined) ctx.stampLine(draft.plainIndexes, line);
  settleDamageAccount(draft);
  if (draft.matched) claimMacro(ctx, match, draft);
}

// Both prose patterns put the formula in group 1 and its damage type in group 2.
function recordProseFormula(ctx: ParseContext, match: RegExpExecArray, kind: DamageKind): number {
  const formula = match[1];
  ctx.replace({ start: match.index, end: match.index + formula.length, text: ctx.placeholder });
  return ctx.record(damageValue(ctx, kind, { formula, damageType: match[2]?.toLowerCase() }));
}

// Runs before the plain prose scan, which skips any formula inside a clause claimed here.
function scanPersistentDamage(ctx: ParseContext, match: RegExpExecArray): void {
  if (!DAMAGE_TYPES.includes(match[2]?.toLowerCase())) return;
  ctx.claimSpan(spanOf(match));
  recordProseFormula(ctx, match, 'persistent');
}

interface TroopLineGroup {
  resolved: ResolvedTroopLine;
  indexes: number[];
}

type TroopLineGroups = Map<string, TroopLineGroup>;

function joinTroopLine(lines: TroopLineGroups, resolved: ResolvedTroopLine, index: number): void {
  const key = String(resolved.line);
  const group = lines.get(key) ?? { resolved, indexes: [] };
  group.indexes.push(index);
  lines.set(key, group);
}

// "1d6 damage per level" and "the damage increases by 1d4 spirit damage" state a step whose scaling
// the text builds in. Scaling it again would compound, so the formula stays as written.
function statesStep(ctx: ParseContext, match: RegExpExecArray): boolean {
  const { start, end } = spanOf(match);
  const clauseEnd = end + (match[3]?.length ?? 0);
  return statesRate(ctx.description.slice(clauseEnd)) || continuesIncrement(ctx.description.slice(0, start));
}

function scanProseFormula(ctx: ParseContext, lines: TroopLineGroups, match: RegExpExecArray): void {
  const damageType = match[2]?.toLowerCase();
  if (ctx.isClaimed(match)) return;
  if (damageType && !PROSE_DAMAGE_QUALIFIERS.includes(damageType)) return;
  if (statesStep(ctx, match)) return;

  const index = recordProseFormula(ctx, match, 'damage');
  const resolved = ctx.troopLineAt(match.index);
  if (resolved !== undefined) joinTroopLine(lines, resolved, index);
}

function scanProseDamage(ctx: ParseContext): void {
  const lines: TroopLineGroups = new Map();
  const found = [...ctx.matches(DICE_FORMULA_PATTERN), ...ctx.matches(LISTED_FORMULA_PATTERN)];
  found.sort((a, b) => a.index - b.index);
  for (const match of found) scanProseFormula(ctx, lines, match);
  // Prose damage carries no macro to group by, so the line itself is the group: every bare formula
  // sitting under the same glyph is one line, exactly as the comma-separated instances of a macro are.
  for (const { resolved, indexes } of lines.values()) ctx.stampLine(indexes, resolved);
}

interface CheckMacro {
  statistic: string;
  segments: string[];
  /** The literal dc:N, the only DC form that scales. */
  dc: number | undefined;
}

function macroSegments(match: RegExpExecArray): string[] {
  return match[1].split('|').map((s) => s.trim());
}

function readCheckMacro(match: RegExpExecArray): CheckMacro {
  const segments = macroSegments(match);
  const dcSegment = segments.find((s) => /^dc:\d+$/.test(s));
  return {
    statistic: segments[0].toLowerCase(),
    segments,
    dc: dcSegment ? parseInt(dcSegment.slice(3), 10) : undefined
  };
}

function checkAccount(match: RegExpExecArray, check: CheckMacro): InlineReportEntry {
  return {
    kind: 'check', text: match[0], start: match.index,
    disposition: 'skipped', values: [], leftover: [],
    statistic: check.statistic,
    basic: check.segments.some((s) => s === 'basic' || s === 'basic:true'),
    ...(check.dc === undefined ? {} : { dc: check.dc })
  };
}

function missingDcReason(check: CheckMacro): InlineReason {
  return check.segments.some((s) => DERIVED_DC_SEGMENT.test(s)) ? 'derived-dc' : 'no-dc';
}

function skipCheck(account: InlineReportEntry, reason: InlineReason): void {
  account.reason = reason;
  if (reason === 'no-dc') account.disposition = 'malformed';
}

function dcValue(ctx: ParseContext, dc: number): ScalableValue {
  return {
    type: 'dc',
    benchmark: dcToBenchmark(dc, ctx.level),
    originalValue: String(dc),
    baseLevel: ctx.level
  };
}

// @Check macros come before plain DCs so that scan can skip the DCs claimed here. The DC may sit
// in any |segment (@Check[reflex|basic|dc:25|options:area-effect]) and the check type may be a
// save, skill, or hyphenated/spaced lore. Only a literal dc:N is scalable; flat checks,
// defense:/against: targets and dc:resolve(...) auto-derive their DC and are left alone.
function scanCheckMacro(ctx: ParseContext, match: RegExpExecArray): void {
  ctx.claimCheck(match);
  const check = readCheckMacro(match);
  const account = ctx.account(checkAccount(match, check));
  if (check.statistic === 'flat') return skipCheck(account, 'flat-check');
  if (check.dc === undefined) return skipCheck(account, missingDcReason(check));
  // dc:0 is a sentinel for an externally-supplied DC
  if (check.dc <= 0) return skipCheck(account, 'external-dc');

  const value = { ...dcValue(ctx, check.dc), checkType: check.statistic };
  ctx.replaceMatch(match, match[0].replace(`dc:${check.dc}`, `dc:${ctx.placeholder}`));
  account.disposition = 'scaled';
  account.values.push(ctx.record(value));
}

function scanPlainDc(ctx: ParseContext, match: RegExpExecArray): void {
  const rawDigits = match[1] || match[2];
  const dc = parseInt(rawDigits, 10);
  if (ctx.followsCheck(match)) return;

  // Replace only the "DC N" / "N DC" clause, leaving any trailing save name. The clause sits at
  // the match start; its length runs to the end of the digits (DC-first) or of "DC" (digits-first).
  const clauseLen = match[1]
    ? match[0].indexOf(rawDigits) + rawDigits.length
    : match[0].search(/dc/i) + 2;
  const clauseText = ctx.description.slice(match.index, match.index + clauseLen);
  ctx.replace({
    start: match.index,
    end: match.index + clauseLen,
    text: clauseText.replace(rawDigits, ctx.placeholder)
  });
  ctx.record(dcValue(ctx, dc));
}

// As PF2e reads it: a `type:` segment, else a first segment with no key of its own.
function templateAreaType(segments: string[]): string {
  const typeSegment = segments.find((s) => s.startsWith('type:'));
  if (typeSegment !== undefined) return typeSegment.slice('type:'.length);
  return segments[0].includes(':') ? '' : segments[0];
}

// A troop's second area is the shrunken one it drops to at its segment threshold — label it by
// that threshold so two "Burst radius" rows can be told apart.
function reducedAreaSuffix(threshold: RegExpExecArray | null, match: RegExpExecArray): string {
  if (threshold === null || match.index <= threshold.index) return '';
  return ` (${threshold[0].replace(/^reduced to /i, '')})`;
}

function distanceValue(ctx: ParseContext, distance: number, distanceLabel: string): ScalableValue {
  return {
    type: 'distance',
    benchmark: 0,
    originalValue: String(distance),
    baseLevel: ctx.level,
    distanceLabel
  };
}

function scanTemplate(ctx: ParseContext, threshold: RegExpExecArray | null, match: RegExpExecArray): void {
  const segments = macroSegments(match);
  const distanceSegment = segments.find((s) => /^distance:\d+$/.test(s));
  if (!distanceSegment) return;
  const distance = parseInt(distanceSegment.slice('distance:'.length), 10);
  if (distance <= 0) return;

  const label = templateDistanceLabel(templateAreaType(segments)) + reducedAreaSuffix(threshold, match);
  ctx.replaceMatch(match, match[0].replace(distanceSegment, `distance:${ctx.placeholder}`));
  ctx.record(distanceValue(ctx, distance, label));
}

function scanAreaRange(ctx: ParseContext, match: RegExpExecArray): void {
  const range = parseInt(match[1], 10);
  if (range <= 0) return;
  ctx.replaceMatch(match, match[0].replace(match[1], ctx.placeholder));
  ctx.record(distanceValue(ctx, range, 'Range'));
}

// @Template areas expose each distance so a GM can retune a burst/emanation/cone without
// hand-editing the macro.
function scanAreaTemplates(ctx: ParseContext): void {
  const templates = ctx.unclaimed(AT_TEMPLATE_MACRO);
  if (!templates.length) return;
  const threshold = SALVO_MARKER.exec(ctx.description);
  for (const match of templates) scanTemplate(ctx, threshold, match);
  ctx.forEachUnclaimed(AREA_RANGE_PATTERN, scanAreaRange);
}

// Valued-condition links: @UUID[…conditionitems.Item.<Slug>]{<Name> <N>}. The numeric value is
// exposed as a 'condition' scalable so it can be edited/scaled; only known valued conditions match,
// and only the trailing number (not the link target or name) is swapped for the placeholder.
function scanConditionLink(ctx: ParseContext, match: RegExpExecArray): void {
  const [macro, slug, label, digits] = match;
  const value = parseInt(digits, 10);
  if (!VALUED_CONDITIONS.has(slug.toLowerCase())) return;

  ctx.replaceMatch(match, `${macro.slice(0, macro.length - 1 - digits.length)}${ctx.placeholder}}`);
  ctx.record({
    type: 'condition',
    benchmark: 0,
    originalValue: String(value),
    baseLevel: ctx.level,
    conditionSlug: slug,
    conditionLabel: label.trim()
  });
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
  const ctx = new ParseContext(description, level, inlineReport);
  // The order is load-bearing: placeholders number in scan order, and the damage scans claim what
  // every scan after them skips. A @Damage {label} is text Foundry shows as written, so a DC, an
  // area or a macro inside one belongs to no later scan.
  ctx.forEachMatch(AT_DAMAGE_MACRO, scanDamageMacro);
  ctx.forEachUnclaimed(PERSISTENT_DAMAGE_PATTERN, scanPersistentDamage);
  scanProseDamage(ctx);
  ctx.forEachUnclaimed(AT_CHECK_MACRO, scanCheckMacro);
  ctx.forEachUnclaimed(DC_PATTERN, scanPlainDc);
  scanAreaTemplates(ctx);
  ctx.forEachUnclaimed(VALUED_CONDITION_LINK, scanConditionLink);
  return ctx.result();
}

// How much verbatim context a malformed inline's snippet carries.
const MALFORMED_SNIPPET_LENGTH = 80;

const BRACKET_DEPTH_STEP: Record<string, number> = { '[': 1, ']': -1 };

/** Index of the `]` that closes the bracket at `open`, or -1. */
function closingBracket(text: string, open: number): number {
  let depth = 1;
  for (let i = open + 1; i < text.length; i++) {
    depth += BRACKET_DEPTH_STEP[text[i]] ?? 0;
    if (depth === 0) return i;
  }
  return -1;
}

function malformedInline(description: string, token: RegExpExecArray): InlineReportEntry {
  const at = token.index;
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
    return entry;
  }
  const close = closingBracket(description, bracket);
  if (close === -1) entry.reason = 'unclosed-bracket';
  else if (!description.slice(bracket + 1, close).trim()) entry.reason = 'missing-payload';
  else entry.text = description.slice(at, close + 1);
  return entry;
}

function isAccounted(inlines: InlineReportEntry[], token: RegExpExecArray): boolean {
  return inlines.some((e) => token.index >= e.start && token.index < e.start + e.text.length);
}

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
  // brackets so the defect is reported rather than silently ignored. A malformed entry's snippet
  // also accounts for the tokens inside it, so each is checked against the entries filed so far.
  for (const token of description.matchAll(/@(Damage|Check)\b/g)) {
    if (!isAccounted(inlines, token)) inlines.push(malformedInline(description, token));
  }

  inlines.sort((a, b) => a.start - b.start);
  return { template, scalableValues, inlines };
}
