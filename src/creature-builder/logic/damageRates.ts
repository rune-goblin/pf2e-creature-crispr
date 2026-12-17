// A formula counted per level or per spell rank has its scaling built in: "1d6 damage per level",
// "1d4 fire damage for every 2 levels", "1d6 damage per rank of the spell". Scaling it again would
// compound, so it stays as written. A step counted in anything else ("for every head beyond the
// first", "per 5 feet") is a damage amount like any other and scales.
const RATE_PHRASE = String.raw`(?:per|for\s+(?:each|every))\s+(?:every\s+)?(?:\w+\s+)?(?:levels?|ranks?)\b`;

// A few plain words may sit between the formula's clause and its rate: "1d6 [fire damage] per level"
// in a label, "1d4 mental damage [to the target] per rank" in prose.
const RATE_AFTER = new RegExp(String.raw`^(?:\s+[a-z']+){0,3}?\s+${RATE_PHRASE}`, 'i');

// "damage" is optional so a listed term ("1d4 spirit and 1d4 sonic damage") counts as one.
const DAMAGE_TERM = String.raw`\d+d\d+(?:[+-]\d+)?(?:\s+[a-z]+){0,3}?(?:\s+damage)?`;

// "increases by", then any damage terms the increment already lists: both formulas of "increases by
// 1d4 spirit damage and 1d4 sonic damage" are steps.
const INCREMENT_BEFORE = new RegExp(
  String.raw`\bincreases?\b[^.;]*?\bby\s+(?:${DAMAGE_TERM}(?:\s*,)?\s+(?:(?:and|or|plus)\s+)?)*$`,
  'i'
);

/** Whether the text straight after a damage formula or clause counts it per level or per rank. */
export function statesRate(after: string): boolean {
  return RATE_AFTER.test(after);
}

/** Whether the text up to a damage formula leaves it inside an "increases by …" clause. */
export function continuesIncrement(before: string): boolean {
  return INCREMENT_BEFORE.test(before);
}
