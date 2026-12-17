import { parseDiceFormulaAverage } from './abilityBenchmarks';

// ============================================================================
// DAMAGE INSTANCES
// ============================================================================

// PF2e Remaster names.
export const DAMAGE_TYPES = [
  // Physical
  'bludgeoning', 'piercing', 'slashing', 'bleed',
  // Energy
  'acid', 'cold', 'electricity', 'fire', 'force', 'sonic', 'vitality', 'void',
  // Other
  'mental', 'poison', 'spirit', 'untyped'
];

// Extracts the leading dice/flat formula of a single damage instance, but only when it's a *clean*
// value — a bare NdM[±B] or flat integer that ends at a `)`, `[`, `,`, `|`, or end. Compound sums
// like "(2d6 + 4 + (2d6[precision]))" deliberately fail (more expression follows), so we skip them
// instead of corrupting the macro. Surrounding parens and [type]/[splash]/[precision] brackets are
// matched outside the capture group so they're preserved when only group 1 is swapped for a placeholder.
const INSTANCE_FORMULA_PATTERN = /^\(?\s*(\d+d\d+(?:\s*[+-]\s*\d+)?|\d+)\s*(?=$|\)|\[|,|\|)/;

const BRACKET_DEPTH = new Map([['[', 1], ['(', 1], [']', -1], [')', -1]]);

/** Split on `delim`, but only at the top bracket/paren nesting level. */
export function splitTopLevel(s: string, delim: string): string[] {
  const parts = [''];
  let depth = 0;
  for (const c of s) {
    depth += BRACKET_DEPTH.get(c) ?? 0;
    if (c === delim && depth === 0) parts.push('');
    else parts[parts.length - 1] += c;
  }
  return parts;
}

/** Average of a dice formula or a flat integer ("7" → 7, "2d6+4" → 11). */
export function formulaAverage(formula: string): number {
  return /^\s*\d+\s*$/.test(formula) ? parseInt(formula, 10) : parseDiceFormulaAverage(formula);
}

interface DamageInstance {
  formula: string;        // the exact substring to swap for a placeholder (e.g. "2d10+10", "7")
  damageType?: string;
  persistent: boolean;
  healing: boolean;       // @Damage[N[healing]] is self-healing, not damage
}

function bracketLabels(instance: string): string[] {
  return [...instance.matchAll(/\[([^\]]+)\]/g)].flatMap((group) =>
    group[1].split(',').map((label) => label.trim().toLowerCase())
  );
}

function instanceFlags(instance: string): Pick<DamageInstance, 'persistent' | 'healing' | 'damageType'> {
  const labels = bracketLabels(instance);
  return {
    persistent: labels.includes('persistent'),
    healing: labels.includes('healing'),
    damageType: labels.find((label) => DAMAGE_TYPES.includes(label))
  };
}

/**
 * Tokenise a single damage instance (already comma-split) into its scalable leading formula plus
 * type/persistent flags. Returns null when the instance isn't a clean dice/flat value — compound
 * sums and precision/splash arithmetic — so the caller leaves it untouched rather than mangle it.
 */
export function extractDamageInstance(instance: string): DamageInstance | null {
  const m = instance.match(INSTANCE_FORMULA_PATTERN);
  if (!m) return null;
  return { formula: m[1], ...instanceFlags(instance) };
}

// ============================================================================
// LEVEL-EXPRESSION EVALUATOR
// PF2e writes many @Damage dice counts as level-derived expressions —
// floor(1 + @actor.level/2)d6, ceil(@actor.level/2)d4, (@actor.level)d6. Foundry resolves these
// against the actor at render time, but the editor has no actor (so @actor.level reads 0 →
// floor(1) → 1d6) and the count never surfaces as an editable value. We instead evaluate the
// count at the creature's base level into a concrete NdM. This is a small total arithmetic
// evaluator: it returns null on anything it doesn't recognise (other @-variables, resolve(),
// unknown functions), so unhandled forms fall back to being left verbatim — the prior behaviour.
// ============================================================================

type ExprToken =
  | { t: 'num'; v: number }
  | { t: 'level' }
  | { t: 'ident'; v: string }
  | { t: 'sym'; v: string };

type TokenOf<K extends ExprToken['t']> = Extract<ExprToken, { t: K }>;

const LEVEL_VARIABLE = '@actor.level';
const NUMBER_CHAR = /[0-9.]/;
const LETTER = /[a-zA-Z]/;
const SYMBOLS = '+-*/(),';

interface Lexeme {
  end: number;
  token?: ExprToken;
}

function runEnd(expr: string, start: number, charClass: RegExp): number {
  let end = start + 1;
  while (end < expr.length && charClass.test(expr[end])) end++;
  return end;
}

function lexNumber(expr: string, start: number): Lexeme | null {
  const end = runEnd(expr, start, NUMBER_CHAR);
  const v = Number(expr.slice(start, end));
  return Number.isFinite(v) ? { end, token: { t: 'num', v } } : null;
}

function lexIdent(expr: string, start: number): Lexeme {
  const end = runEnd(expr, start, LETTER);
  return { end, token: { t: 'ident', v: expr.slice(start, end).toLowerCase() } };
}

interface Lexer {
  starts: (expr: string, i: number) => boolean;
  lex: (expr: string, i: number) => Lexeme | null;
}

// Tried in order at each position. A bare `@` starts none of them: any other @-variable can't be
// resolved without Foundry.
const LEXERS: readonly Lexer[] = [
  { starts: (expr, i) => /\s/.test(expr[i]), lex: (_expr, i) => ({ end: i + 1 }) },
  {
    starts: (expr, i) => expr.startsWith(LEVEL_VARIABLE, i),
    lex: (_expr, i) => ({ end: i + LEVEL_VARIABLE.length, token: { t: 'level' } })
  },
  { starts: (expr, i) => NUMBER_CHAR.test(expr[i]), lex: lexNumber },
  { starts: (expr, i) => LETTER.test(expr[i]), lex: lexIdent },
  {
    starts: (expr, i) => SYMBOLS.includes(expr[i]),
    lex: (expr, i) => ({ end: i + 1, token: { t: 'sym', v: expr[i] } })
  }
];

function lexAt(expr: string, i: number): Lexeme | null | undefined {
  return LEXERS.find((l) => l.starts(expr, i))?.lex(expr, i);
}

function tokenizeLevelExpr(expr: string): ExprToken[] | null {
  const lexemes: Lexeme[] = [];
  for (let i = 0; i < expr.length; i = lexemes[lexemes.length - 1].end) {
    const lexeme = lexAt(expr, i);
    if (!lexeme) return null;
    lexemes.push(lexeme);
  }
  return lexemes.flatMap((lexeme) => (Object.hasOwn(lexeme, 'token') ? [lexeme.token as ExprToken] : []));
}

type LevelFn = (...args: number[]) => number;

const UNARY_FNS: Record<string, LevelFn> = {
  floor: Math.floor, ceil: Math.ceil, round: Math.round, abs: Math.abs
};
const COMPARE_FNS: Record<string, LevelFn> = {
  gte: (a, b) => (a >= b ? 1 : 0), gt: (a, b) => (a > b ? 1 : 0),
  lte: (a, b) => (a <= b ? 1 : 0), lt: (a, b) => (a < b ? 1 : 0),
  eq: (a, b) => (a === b ? 1 : 0), ne: (a, b) => (a !== b ? 1 : 0)
};
const VARIADIC_FNS: Record<string, LevelFn> = { max: Math.max, min: Math.min };
const TERNARY_FNS: Record<string, LevelFn> = { ternary: (cond, then, otherwise) => (cond ? then : otherwise) };

const FN_FAMILIES: ReadonlyArray<{ fns: Record<string, LevelFn>; accepts: (argCount: number) => boolean }> = [
  { fns: UNARY_FNS, accepts: (argCount) => argCount === 1 },
  { fns: COMPARE_FNS, accepts: (argCount) => argCount === 2 },
  { fns: VARIADIC_FNS, accepts: (argCount) => argCount > 0 },
  { fns: TERNARY_FNS, accepts: (argCount) => argCount === 3 }
];

const ADDITIVE_OPS: Record<string, LevelFn> = { '+': (a, b) => a + b, '-': (a, b) => a - b };
const MULTIPLICATIVE_OPS: Record<string, LevelFn> = { '*': (a, b) => a * b, '/': (a, b) => a / b };

const PARSE_FAIL = Symbol('parse-fail');

interface ExprCursor {
  readonly tokens: readonly ExprToken[];
  readonly level: number;
  pos: number;
}

function peekSym(cur: ExprCursor): string | undefined {
  const tk = cur.tokens[cur.pos];
  return tk?.t === 'sym' ? tk.v : undefined;
}

function expectSym(cur: ExprCursor, sym: string): void {
  if (peekSym(cur) !== sym) throw PARSE_FAIL;
  cur.pos++;
}

function takeOperator(cur: ExprCursor, ops: Record<string, LevelFn>): LevelFn | undefined {
  const sym = peekSym(cur);
  // Own keys only, so a key another module adds to Object.prototype never reads as an operator.
  if (sym === undefined || !Object.hasOwn(ops, sym)) return undefined;
  cur.pos++;
  return ops[sym];
}

function parseOperatorChain(
  cur: ExprCursor,
  ops: Record<string, LevelFn>,
  parseOperand: (cur: ExprCursor) => number
): number {
  let value = parseOperand(cur);
  for (let op = takeOperator(cur, ops); op; op = takeOperator(cur, ops)) {
    value = op(value, parseOperand(cur));
  }
  return value;
}

function parseExpr(cur: ExprCursor): number {
  return parseOperatorChain(cur, ADDITIVE_OPS, parseTerm);
}

function parseTerm(cur: ExprCursor): number {
  return parseOperatorChain(cur, MULTIPLICATIVE_OPS, parsePrimary);
}

function parseGroup(cur: ExprCursor): number {
  const value = parseExpr(cur);
  expectSym(cur, ')');
  return value;
}

function applyLevelFn(name: string, args: number[]): number {
  // Own keys only, so an Object.prototype name such as `constructor` reads as an unknown function.
  const family = FN_FAMILIES.find((f) => Object.hasOwn(f.fns, name));
  if (!family?.accepts(args.length)) throw PARSE_FAIL;
  return family.fns[name](...args);
}

function parseCall(cur: ExprCursor, fn: TokenOf<'ident'>): number {
  expectSym(cur, '(');
  const args = [parseExpr(cur)];
  while (peekSym(cur) === ',') {
    cur.pos++;
    args.push(parseExpr(cur));
  }
  expectSym(cur, ')');
  return applyLevelFn(fn.v, args);
}

const PREFIX_PARSERS: Record<string, (cur: ExprCursor) => number> = {
  '-': (cur) => -parsePrimary(cur),
  '+': parsePrimary,
  '(': parseGroup
};

function parsePrefixed(cur: ExprCursor, prefix: TokenOf<'sym'>): number {
  if (!Object.hasOwn(PREFIX_PARSERS, prefix.v)) throw PARSE_FAIL;
  return PREFIX_PARSERS[prefix.v](cur);
}

function parsePrimary(cur: ExprCursor): number {
  const tk = cur.tokens[cur.pos];
  if (!tk) throw PARSE_FAIL;
  cur.pos++;
  switch (tk.t) {
    case 'num': return tk.v;
    case 'level': return cur.level;
    case 'ident': return parseCall(cur, tk);
    case 'sym': return parsePrefixed(cur, tk);
  }
}

function exprCursor(expr: string, level: number): ExprCursor | null {
  const tokens = tokenizeLevelExpr(expr);
  return tokens && { tokens, level, pos: 0 };
}

/**
 * Evaluate a PF2e level-derived count expression at a concrete level. Supports + - * /,
 * parentheses, @actor.level, the floor/ceil/round/abs unary fns, variadic max/min, the
 * gte/gt/lte/lt/eq/ne comparators, and ternary(cond, then, else). Returns null on any token,
 * function, or arity it doesn't recognise so callers can leave the macro untouched.
 */
export function evalLevelExpression(expr: string, level: number): number | null {
  const cur = exprCursor(expr, level);
  if (!cur) return null;
  try {
    const v = parseExpr(cur);
    // Leftover tokens mean the expression is malformed.
    return cur.pos === cur.tokens.length && Number.isFinite(v) ? v : null;
  } catch (e) {
    if (e === PARSE_FAIL) return null;
    throw e;
  }
}

/** One `dM` match inside a damage instance: the text either side, and the parens `pre` leaves open. */
interface DiceSite {
  pre: string;
  post: string;
  wrapDepth: number;
}

function diceSite(m: RegExpExecArray): DiceSite {
  const pre = m.input.slice(0, m.index);
  let wrapDepth = 0;
  for (const c of pre) { if (c === '(') wrapDepth++; else if (c === ')') wrapDepth--; }
  return { pre, post: m.input.slice(m.index + m[0].length), wrapDepth };
}

// The dice must be the whole damage term — only wrap-closing parens and [type] brackets may follow.
const DICE_TERM_TAIL = /^\)*\s*(?:\[[^\]]*\]\s*)*$/;

function isLevelDiceTerm({ pre, post, wrapDepth }: DiceSite): boolean {
  return pre.includes(LEVEL_VARIABLE) && DICE_TERM_TAIL.test(post) && wrapDepth >= 0;
}

/** Index past the leading wrap parens of `pre`, or null when a non-paren precedes one of them. */
function countExprStart({ pre, wrapDepth }: DiceSite): number | null {
  let start = 0;
  for (let removed = 0; removed < wrapDepth; start++) {
    if (start >= pre.length) return null;
    if (pre[start] === '(') removed++;
    else if (!/\s/.test(pre[start])) return null;
  }
  return start;
}

/**
 * Extract a damage instance whose dice COUNT is a level-derived expression
 * (e.g. "floor(1 + @actor.level/2)d6[void]"). The count is evaluated at `level` to a concrete
 * NdM so it becomes an ordinary, editable, scalable damage value. `matchText` is the exact
 * "<countExpr>dM" substring to swap for the placeholder, leaving any wrapping parens and
 * [type] brackets in the template. Returns null for anything not of this shape.
 */
export function extractLevelDerivedDiceInstance(
  instance: string,
  level: number
): (DamageInstance & { matchText: string }) | null {
  if (!instance.includes(LEVEL_VARIABLE)) return null;
  const flags = instanceFlags(instance);

  const diceRe = /d(\d+)/g;
  let m: RegExpExecArray | null;
  while ((m = diceRe.exec(instance)) !== null) {
    const site = diceSite(m);
    if (!isLevelDiceTerm(site)) continue;

    const start = countExprStart(site);
    if (start === null) return null;
    const countExpr = site.pre.slice(start).trim();
    if (!countExpr.includes(LEVEL_VARIABLE)) continue;
    const value = evalLevelExpression(countExpr, level);
    if (value === null) continue;

    const count = Math.max(1, Math.round(value));
    return { matchText: instance.slice(start, m.index + m[0].length), formula: `${count}d${m[1]}`, ...flags };
  }
  return null;
}
