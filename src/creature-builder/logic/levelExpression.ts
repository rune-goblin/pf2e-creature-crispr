import { parseDiceFormulaAverage } from './abilityBenchmarks';

// ============================================================================
// DAMAGE TYPES (PF2e Remaster)
// ============================================================================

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

/** Split on `delim`, but only at the top bracket/paren nesting level. */
export function splitTopLevel(s: string, delim: string): string[] {
  const out: string[] = [];
  let depth = 0;
  let cur = '';
  for (const c of s) {
    if (c === '[' || c === '(') depth++;
    else if (c === ']' || c === ')') depth--;
    if (c === delim && depth === 0) {
      out.push(cur);
      cur = '';
    } else {
      cur += c;
    }
  }
  out.push(cur);
  return out;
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

/**
 * Tokenise a single damage instance (already comma-split) into its scalable leading formula plus
 * type/persistent flags. Returns null when the instance isn't a clean dice/flat value — compound
 * sums and precision/splash arithmetic — so the caller leaves it untouched rather than mangle it.
 */
export function extractDamageInstance(instance: string): DamageInstance | null {
  const m = instance.match(INSTANCE_FORMULA_PATTERN);
  if (!m) return null;
  const tokens = [...instance.matchAll(/\[([^\]]+)\]/g)].flatMap(b =>
    b[1].split(',').map(t => t.trim().toLowerCase())
  );
  return {
    formula: m[1],
    persistent: tokens.includes('persistent'),
    healing: tokens.includes('healing'),
    damageType: tokens.find(t => DAMAGE_TYPES.includes(t))
  };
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

function tokenizeLevelExpr(expr: string): ExprToken[] | null {
  const tokens: ExprToken[] = [];
  let i = 0;
  while (i < expr.length) {
    const c = expr[i];
    if (/\s/.test(c)) { i++; continue; }
    if (expr.startsWith('@actor.level', i)) { tokens.push({ t: 'level' }); i += '@actor.level'.length; continue; }
    if (c === '@') return null; // any other @-variable can't be resolved without Foundry
    if (/[0-9.]/.test(c)) {
      let j = i + 1;
      while (j < expr.length && /[0-9.]/.test(expr[j])) j++;
      const num = Number(expr.slice(i, j));
      if (!Number.isFinite(num)) return null;
      tokens.push({ t: 'num', v: num }); i = j; continue;
    }
    if (/[a-zA-Z]/.test(c)) {
      let j = i + 1;
      while (j < expr.length && /[a-zA-Z]/.test(expr[j])) j++;
      tokens.push({ t: 'ident', v: expr.slice(i, j).toLowerCase() }); i = j; continue;
    }
    if ('+-*/(),'.includes(c)) { tokens.push({ t: 'sym', v: c }); i++; continue; }
    return null;
  }
  return tokens;
}

const UNARY_FNS: Record<string, (x: number) => number> = {
  floor: Math.floor, ceil: Math.ceil, round: Math.round, abs: Math.abs
};
const COMPARE_FNS: Record<string, (a: number, b: number) => number> = {
  gte: (a, b) => (a >= b ? 1 : 0), gt: (a, b) => (a > b ? 1 : 0),
  lte: (a, b) => (a <= b ? 1 : 0), lt: (a, b) => (a < b ? 1 : 0),
  eq: (a, b) => (a === b ? 1 : 0), ne: (a, b) => (a !== b ? 1 : 0)
};

/**
 * Evaluate a PF2e level-derived count expression at a concrete level. Supports + - * /,
 * parentheses, @actor.level, the floor/ceil/round/abs unary fns, variadic max/min, the
 * gte/gt/lte/lt/eq/ne comparators, and ternary(cond, then, else). Returns null on any token,
 * function, or arity it doesn't recognise so callers can leave the macro untouched.
 */
export function evalLevelExpression(expr: string, level: number): number | null {
  const tokens = tokenizeLevelExpr(expr);
  if (!tokens) return null;
  let pos = 0;
  const fail = Symbol('parse-fail');
  const peek = (): ExprToken | undefined => tokens[pos];
  const isSym = (tk: ExprToken | undefined, v: string): boolean => !!tk && tk.t === 'sym' && tk.v === v;

  const applyFn = (name: string, args: number[]): number => {
    if (name in UNARY_FNS) { if (args.length !== 1) throw fail; return UNARY_FNS[name](args[0]); }
    if (name in COMPARE_FNS) { if (args.length !== 2) throw fail; return COMPARE_FNS[name](args[0], args[1]); }
    if (name === 'max') { if (!args.length) throw fail; return Math.max(...args); }
    if (name === 'min') { if (!args.length) throw fail; return Math.min(...args); }
    if (name === 'ternary') { if (args.length !== 3) throw fail; return args[0] ? args[1] : args[2]; }
    throw fail;
  };
  const parsePrimary = (): number => {
    const tk = peek();
    if (!tk) throw fail;
    if (tk.t === 'num') { pos++; return tk.v; }
    if (tk.t === 'level') { pos++; return level; }
    if (isSym(tk, '-')) { pos++; return -parsePrimary(); }
    if (isSym(tk, '+')) { pos++; return parsePrimary(); }
    if (isSym(tk, '(')) {
      pos++; const v = parseExpr();
      if (!isSym(peek(), ')')) throw fail;
      pos++; return v;
    }
    if (tk.t === 'ident') {
      pos++;
      if (!isSym(peek(), '(')) throw fail;
      pos++;
      const args = [parseExpr()];
      while (isSym(peek(), ',')) { pos++; args.push(parseExpr()); }
      if (!isSym(peek(), ')')) throw fail;
      pos++;
      return applyFn(tk.v, args);
    }
    throw fail;
  };
  const parseTerm = (): number => {
    let v = parsePrimary();
    while (isSym(peek(), '*') || isSym(peek(), '/')) {
      const op = (peek() as { v: string }).v; pos++;
      const r = parsePrimary();
      v = op === '*' ? v * r : v / r;
    }
    return v;
  };
  function parseExpr(): number {
    let v = parseTerm();
    while (isSym(peek(), '+') || isSym(peek(), '-')) {
      const op = (peek() as { v: string }).v; pos++;
      const r = parseTerm();
      v = op === '+' ? v + r : v - r;
    }
    return v;
  }

  try {
    const v = parseExpr();
    if (pos !== tokens.length) return null; // trailing tokens — malformed
    return Number.isFinite(v) ? v : null;
  } catch (e) {
    if (e === fail) return null;
    throw e;
  }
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
  if (!instance.includes('@actor.level')) return null;
  const tokens = [...instance.matchAll(/\[([^\]]+)\]/g)].flatMap(b =>
    b[1].split(',').map(t => t.trim().toLowerCase())
  );

  const diceRe = /d(\d+)/g;
  let m: RegExpExecArray | null;
  while ((m = diceRe.exec(instance)) !== null) {
    const diceEnd = m.index + m[0].length;
    const pre = instance.slice(0, m.index);
    const post = instance.slice(diceEnd);
    if (!pre.includes('@actor.level')) continue;
    // The dice must be the whole damage term — only wrap-closing parens and [type] brackets may follow.
    if (!/^\)*\s*(?:\[[^\]]*\]\s*)*$/.test(post)) continue;

    // Strip the leading wrap parens (those left unclosed within `pre`) so the count alone remains.
    let depth = 0;
    for (const c of pre) { if (c === '(') depth++; else if (c === ')') depth--; }
    if (depth < 0) continue;
    let start = 0;
    for (let removed = 0; removed < depth; start++) {
      if (start >= pre.length) return null;
      if (pre[start] === '(') removed++;
      else if (!/\s/.test(pre[start])) return null; // a non-paren before the wrap → not our shape
    }

    const countExpr = pre.slice(start).trim();
    if (!countExpr.includes('@actor.level')) continue;
    const value = evalLevelExpression(countExpr, level);
    if (value === null) continue;

    const count = Math.max(1, Math.round(value));
    return {
      matchText: instance.slice(start, diceEnd),
      formula: `${count}d${m[1]}`,
      persistent: tokens.includes('persistent'),
      healing: tokens.includes('healing'),
      damageType: tokens.find(t => DAMAGE_TYPES.includes(t))
    };
  }
  return null;
}
