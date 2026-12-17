import { formatDiceFormula, parseDiceComponents } from './abilityBenchmarks';
import { statesRate } from './damageRates';

/** One value of a @Damage macro, as the macro's {label} may restate it. */
export interface LabelInstance {
  /** The value's index in `scalableValues`, which is also its placeholder number. */
  index: number;
  formula: string;
  /** Its place among the macro's instances, counting the ones a label cannot restate. */
  position: number;
}

export interface RestatableInstances {
  /** The instances written as a literal formula. A level-derived count is left out: a label beside
   *  one states its rate ("1d6 damage per level"), which only looks like the count at some levels. */
  restatable: readonly LabelInstance[];
  /** Whether `restatable` holds every instance of the macro, so a label can total them. */
  whole: boolean;
}

/** Label text [start, end) that follows the values at `indexes`: one value, or the total of several. */
export interface LabelEdit {
  start: number;
  end: number;
  indexes: number[];
}

// A dice formula with an optional flat bonus, or a bare integer that is no DC. The bonus stops short
// of a second dice term, so "2d6+1d4" reads as two formulas.
const LABEL_FORMULA = /\b\d+d\d+(?:\s*[+-]\s*\d+(?![\dd]))?|(?<!\bDC\s*)\b\d+\b/gi;

const normalise = (formula: string): string => formula.replace(/[\s()]+/g, '').toLowerCase();

const isDice = (token: RegExpExecArray): boolean => /d/i.test(token[0]);

function editAt(token: RegExpExecArray, instances: readonly LabelInstance[]): LabelEdit {
  return {
    start: token.index,
    end: token.index + token[0].length,
    indexes: instances.map((instance) => instance.index)
  };
}

type Dice = NonNullable<ReturnType<typeof parseDiceComponents>>;

/** The one NdM±B that totals `formulas`, or null unless each is dice of the same size. */
export function sumDiceFormulas(formulas: readonly string[]): string | null {
  const dice = formulas.map(parseDiceComponents).filter((d): d is Dice => d !== null);
  if (dice.length === 0 || dice.length !== formulas.length) return null;
  const { die } = dice[0];
  if (dice.some((d) => d.die !== die)) return null;
  const count = dice.reduce((sum, d) => sum + d.count, 0);
  const bonus = dice.reduce((sum, d) => sum + d.bonus, 0);
  return formatDiceFormula(count, die, bonus);
}

const restates = (token: RegExpExecArray, instance: LabelInstance): boolean =>
  normalise(instance.formula) === normalise(token[0]);

type Pairs = Map<RegExpExecArray, LabelInstance>;

function pairsInPlace(tokens: RegExpExecArray[], instances: readonly LabelInstance[]): Pairs {
  const pairs: Pairs = new Map();
  for (const instance of instances) {
    const token = tokens.at(instance.position);
    if (token && restates(token, instance)) pairs.set(token, instance);
  }
  return pairs;
}

// A label lists its formulas in the macro's order, so a formula first takes the instance in its own
// place: "2d8 slashing and 2d8 bleed" beside 2d10 and 2d8 restates the second. A formula left over
// takes the first instance it equals that no other formula took.
function restatedEdits(tokens: RegExpExecArray[], instances: readonly LabelInstance[]): LabelEdit[] {
  const pairs = pairsInPlace(tokens, instances);
  const taken = new Set(pairs.values());
  const unused = instances.filter((instance) => !taken.has(instance));
  for (const token of tokens.filter((candidate) => !pairs.has(candidate))) {
    const at = unused.findIndex((instance) => restates(token, instance));
    if (at >= 0) pairs.set(token, unused.splice(at, 1)[0]);
  }
  return [...pairs]
    .map(([token, instance]) => editAt(token, [instance]))
    .sort((a, b) => a.start - b.start);
}

function totalEdit(tokens: RegExpExecArray[], instances: readonly LabelInstance[]): LabelEdit[] {
  const [token, ...others] = tokens.filter(isDice);
  if (!token || others.length > 0) return [];
  const total = sumDiceFormulas(instances.map((instance) => instance.formula));
  if (total === null || total !== normalise(token[0])) return [];
  return [editAt(token, instances)];
}

/**
 * Where a @Damage macro's {label} restates the macro's values. A formula equal to one instance
 * follows that instance ("2d6 fire damage"); a label whose only dice formula totals every instance
 * follows them all ("10d8 damage" beside five 2d8 instances). Any other formula stays as written,
 * and so does one the label counts per level or rank ("1d6 damage per level" beside a static 1d6).
 */
export function labelEdits(label: string, { restatable, whole }: RestatableInstances): LabelEdit[] {
  const tokens = [...label.matchAll(LABEL_FORMULA)];
  const restated = restatedEdits(tokens, restatable);
  const edits = restated.length > 0 || !whole ? restated : totalEdit(tokens, restatable);
  return edits.filter((edit) => !statesRate(label.slice(edit.end)));
}
