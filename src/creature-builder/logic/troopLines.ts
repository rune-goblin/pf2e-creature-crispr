import type { ScalableValue } from './models';
import { troopLineFactor, type TroopAttackLine } from './troopBenchmarks';
import { damageToBenchmark } from './abilityBenchmarks';
import { formulaAverage } from './levelExpression';

// Published troop attacks in the two grammars the sweep/volley generators emit.
// Sweep: a "1 to N" glyph header (N = 3, or 2 for slowed troops like shamblers), then one
// glyph-numbered damage line per action count.
const SWEEP_HEADER = /<span class="action-glyph">1<\/span>\s*to\s*<span class="action-glyph">([23])<\/span>/i;
const SWEEP_GLYPH = /<span class="action-glyph">([123])<\/span>/gi;
// Volley: the burst shrinks at the troop's segment threshold. Detected structurally — two burst
// @Templates with the later one smaller — because the prose varies ("reduced to 2 segments",
// "2 or fewer segments", "8 or fewer squares") and regexing English missed 8 of 13 shipped salvos.
const SALVO_BURST = /@Template\[[^\]]*burst[^\]]*\]/gi;
// The threshold phrase, used only to label the shrunken burst's distance row.
export const SALVO_MARKER = /reduced to \d+(?: or fewer)? (?:segments?|squares?)/i;

export interface ResolvedTroopLine {
  line: TroopAttackLine;
  /** For sweep lines: the glyph's actual action count (display-only; differs on "1 to 2" sweeps). */
  actions?: 1 | 2 | 3;
}

/**
 * How much of the strike-damage ladder one scalable value is judged against: its line's share of a
 * round, narrowed again by its own share of that line when the line splits across damage types.
 *
 * This is the single place the two factors combine. Every benchmark, classification and tier
 * recommendation for a troop-line value goes through it, so a term can never be scored against the
 * whole line's budget.
 */
export function troopLineScale(sv: Pick<ScalableValue, 'troopLine' | 'troopLineShare'>): number {
  return troopLineFactor(sv.troopLine) * (sv.troopLineShare ?? 1);
}

/**
 * Stamp one troop attack line across the plain-damage values that make it up, benchmarking the
 * line's TOTAL and giving each term its share of it. A single-term line gets no share (it is 1).
 */
export function stampTroopLine(
  scalableValues: ScalableValue[],
  indexes: number[],
  resolved: ResolvedTroopLine,
  level: number
): void {
  if (!indexes.length) return;
  const averages = indexes.map((i) => formulaAverage(scalableValues[i].originalValue));
  const total = averages.reduce((sum, a) => sum + a, 0);
  if (total <= 0) return;

  indexes.forEach((i, n) => {
    const sv = scalableValues[i];
    sv.troopLine = resolved.line;
    if (resolved.actions !== undefined) sv.troopLineActions = resolved.actions;
    if (indexes.length > 1) sv.troopLineShare = averages[n] / total;
    sv.benchmark = damageToBenchmark(averages[n], level, troopLineScale(sv));
  });
}

interface SweepMark {
  index: number;
  mark: ResolvedTroopLine;
}

/** The glyph-numbered damage lines under a sweep header, in description order. */
function sweepMarks(description: string): SweepMark[] {
  const header = SWEEP_HEADER.exec(description);
  if (!header) return [];
  const topLine = Number(header[1]) as 2 | 3;
  // A "1 to 2" sweep is a slowed troop's whole round in two actions, and its published lines sit
  // one rung up the share-of-round ladder: Shambler Troop (L4) and Clockwork Shambler Horde (L9)
  // both put the 2-action line at ~1.1x the high strike column and the 1-action line at ~0.83x —
  // the 3-/2-action factors, not the 2-/1-action ones. Shift so the top glyph line is always the
  // full-round line; troopLine is a share-of-round position, not the glyph's action count.
  const shift = 3 - topLine;
  const headerEnd = header.index + header[0].length;
  const marks: SweepMark[] = [];
  const glyphs = new RegExp(SWEEP_GLYPH.source, 'gi');
  let m: RegExpExecArray | null;
  while ((m = glyphs.exec(description)) !== null) {
    if (m.index < headerEnd) continue; // the header's own two glyphs
    const glyph = Number(m[1]);
    if (glyph > topLine) continue;
    marks.push({
      index: m.index,
      mark: { line: (glyph + shift) as 1 | 2 | 3, actions: glyph as 1 | 2 | 3 }
    });
  }
  return marks;
}

function lastMarkBefore(marks: readonly SweepMark[], index: number): ResolvedTroopLine | undefined {
  let found: ResolvedTroopLine | undefined;
  for (const mark of marks) {
    if (mark.index < index) found = mark.mark;
  }
  return found;
}

// Salvo: at least two burst templates with the last strictly smaller than the first (the volley
// that shrinks at the segment threshold). Still deliberately narrow — a breath weapon has one
// burst, so nothing single-area can be misread as a salvo.
function isShrinkingSalvo(description: string): boolean {
  const bursts = [...description.matchAll(new RegExp(SALVO_BURST.source, 'gi'))]
    .map((m2) => /distance:(\d+)/i.exec(m2[0]))
    .filter((d): d is RegExpExecArray => d !== null)
    .map((d) => Number(d[1]));
  return bursts.length >= 2 && bursts[bursts.length - 1] < bursts[0];
}

/**
 * Resolve which troop attack line a damage macro at `index` belongs to, so its benchmark ladder can
 * be scaled to that line's share of a round. Returns undefined for everything that isn't one of the
 * two published troop attack grammars — the match is deliberately narrow, since misreading a
 * dragon's breath weapon as a salvo would rescale its whole ladder.
 */
export function troopAttackLineResolver(description: string): (index: number) => ResolvedTroopLine | undefined {
  const marks = sweepMarks(description);
  if (marks.length > 0) return (index) => lastMarkBefore(marks, index);
  if (isShrinkingSalvo(description)) return () => ({ line: 'salvo' });
  return () => undefined;
}

/**
 * Stamp `troopLine` onto damage values parsed before troop lines existed, re-benchmarking them on
 * the line's own ladder. Returns the same array when nothing changes.
 *
 * Stored scalable values win over re-parsing on load (they carry the user's edits), so without this
 * a troop saved earlier would keep scoring its 1-action line against the full strike ladder. Only
 * the derived `benchmark` moves; a user's `override`/`customValue` is left exactly as set.
 */
export function backfillTroopLines(
  template: string,
  scalableValues: ScalableValue[],
  level: number
): ScalableValue[] {
  const resolve = troopAttackLineResolver(template);
  const groups = new Map<string, { resolved: ResolvedTroopLine; indexes: number[] }>();

  scalableValues.forEach((sv, i) => {
    if (sv.type !== 'damage' || sv.troopLine !== undefined) return;
    const at = template.search(new RegExp(`\\{${i}\\}`));
    if (at < 0) return;
    const resolved = resolve(at);
    if (resolved === undefined) return;
    const key = String(resolved.line);
    const group = groups.get(key) ?? { resolved, indexes: [] };
    group.indexes.push(i);
    groups.set(key, group);
  });

  if (groups.size === 0) return scalableValues;

  // Stamping mutates, so copy first — callers hold the stored array.
  const next = scalableValues.map((sv) => ({ ...sv }));
  for (const { resolved, indexes } of groups.values()) {
    stampTroopLine(next, indexes, resolved, next[indexes[0]].baseLevel ?? level);
  }
  return next;
}
