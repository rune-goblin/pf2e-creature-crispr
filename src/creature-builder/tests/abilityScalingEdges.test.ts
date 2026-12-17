import { describe, it, expect } from 'vitest';
import {
  applyDamageDiceRules,
  evalLevelExpression,
  getDisplayBenchmark,
  getTierInfo,
  linkDamageDiceRules,
  scaleProportionally,
  stepBenchmarkTier
} from '@/creature-builder/logic/abilityScaling';
import type { ScalableValue } from '@/creature-builder/logic/models';

const sv = (type: ScalableValue['type'], benchmark: number, extra: Partial<ScalableValue> = {}): ScalableValue => ({
  type,
  benchmark,
  originalValue: '2d6',
  baseLevel: 5,
  ...extra
});

describe('evalLevelExpression grammar edges', () => {
  it.each([
    ['--2', 0, 2],
    ['-+-2', 0, 2],
    ['2 * -3', 0, -6],
    ['6 / 2 / 3', 0, 1],
    ['7 - 2 - 3', 0, 2],
    ['-(1 + 2)', 0, -3],
    ['+(1 + 2)', 0, 3],
    ['.5 + 1.', 0, 1.5],
    ['FLOOR(@actor.level / 2)', 7, 3],
    ['Max(1, 2, 3)', 0, 3],
    ['floor (7 / 2)', 0, 3],
    ['\tceil(\n@actor.level / 2\u00a0)', 7, 4],
    ['max(3)', 0, 3],
    ['min(4, 2, 8)', 0, 2],
    ['ternary(-1, 1, 2)', 0, 1],
    ['ternary(0, 1, 2)', 0, 2],
    ['ternary(0 / 0, 1, 2)', 0, 2]
  ])('%j at level %d → %d', (expr, level, expected) => {
    expect(evalLevelExpression(expr, level)).toBe(expected);
  });

  it.each([
    '@actor.level@actor.level',
    '@actor.levels',
    '@actor.levelfloor(1)',
    '@',
    '2(3)',
    '1.2.3',
    '.',
    '1e3',
    'd6',
    'gte(1)',
    'gte(1, 2, 3)',
    'floor()',
    'floor',
    'floor 1',
    'max(1,)',
    '* 2',
    '1)',
    '()',
    '0 / 0',
    '-1 / 0'
  ])('returns null for %j', (expr) => {
    expect(evalLevelExpression(expr, 3)).toBeNull();
  });

  it('returns null when the level itself is not finite', () => {
    expect(evalLevelExpression('@actor.level', NaN)).toBeNull();
  });

  it.each(['constructor(3)+1', 'constructor(3)', 'constructor(1, 2)'])(
    'reads the Object.prototype name in %j as an unknown function',
    (expr) => {
      expect(evalLevelExpression(expr, 3)).toBeNull();
    }
  );
});

describe('evalLevelExpression with a key added to Object.prototype', () => {
  const withPrototypeKey = <T>(key: string, value: unknown, run: () => T): T => {
    Object.defineProperty(Object.prototype, key, { value, configurable: true });
    try {
      return run();
    } finally {
      delete (Object.prototype as Record<string, unknown>)[key];
    }
  };

  it('reads "," as an argument separator', () => {
    const results = withPrototypeKey(',', (a: number, b: number) => a + b, () => [
      evalLevelExpression('max(1, 2)', 0),
      evalLevelExpression('1, 2', 0)
    ]);
    expect(results).toEqual([2, null]);
  });

  it('rejects a leading "*"', () => {
    expect(withPrototypeKey('*', () => 7, () => evalLevelExpression('*', 0))).toBeNull();
  });
});

describe('benchmark scalar ladders', () => {
  const read = (type: ScalableValue['type'], benchmark: number) => {
    const info = getTierInfo(sv(type, benchmark), 10);
    return info && [info.label, info.exact, info.offScale];
  };

  it.each([
    [-1, 'low', false],
    [0, 'low', true],
    [0.0009, 'low', true],
    [0.0011, 'low', false],
    [1 / 6 - 1e-9, 'low', false],
    [1 / 6, 'moderate', false],
    [1 / 3, 'moderate', true],
    [0.5 - 1e-9, 'moderate', false],
    [0.5, 'high', false],
    [2 / 3, 'high', true],
    [5 / 6 - 1e-9, 'high', false],
    [5 / 6, 'extreme', false],
    [0.9991, 'extreme', true],
    [1, 'extreme', true],
    [2, 'extreme', false],
    [NaN, 'extreme', false],
    [Infinity, 'extreme', false]
  ])('damage %d reads %s (exact %s)', (benchmark, label, exact) => {
    expect(read('damage', benchmark)).toEqual([label, exact, null]);
  });

  it.each([
    [-1, 'low', 'moderate', false],
    [0, 'low', 'moderate', true],
    [0.25 - 1e-9, 'low', 'moderate', false],
    [0.25, 'moderate', 'high', false],
    [0.5 - 1e-9, 'moderate', 'high', true],
    [0.5009, 'moderate', 'high', true],
    [0.5011, 'moderate', 'high', false],
    [0.75 - 1e-9, 'moderate', 'high', false],
    [0.75, 'high', 'extreme', false],
    [0.9989, 'high', 'extreme', false],
    [1, 'high', 'extreme', true],
    [NaN, 'high', 'extreme', false]
  ])('three-tier %d reads %s for amounts and %s for DCs (exact %s)', (benchmark, amountLabel, dcLabel, exact) => {
    expect(read('persistent', benchmark)).toEqual([amountLabel, exact, null]);
    expect(read('healing', benchmark)).toEqual([amountLabel, exact, null]);
    expect(read('dc', benchmark)).toEqual([dcLabel, exact, null]);
  });

  it('conditions and distances have no tier', () => {
    expect(read('condition', 0.5)).toBeNull();
    expect(read('distance', 0.5)).toBeNull();
  });

  it.each([
    ['damage', 0, 1 / 3, 0],
    ['damage', 0.4, 2 / 3, 1 / 3],
    ['damage', 1, 1, 2 / 3],
    ['persistent', 0.4, 0.5, 0],
    ['healing', 1, 1, 0.5],
    ['dc', 0, 0.5, 0]
  ] as const)('%s at %d steps up to %d and down to %d', (type, benchmark, up, down) => {
    expect(stepBenchmarkTier(sv(type, benchmark), 1)).toBe(up);
    expect(stepBenchmarkTier(sv(type, benchmark), -1)).toBe(down);
  });
});

describe('scaleProportionally branches', () => {
  it.each([
    ['a condition stays flat', sv('condition', 0, { originalValue: '2' }), '2', '2'],
    ['a distance stays flat', sv('distance', 0, { originalValue: '30' }), '30', '30'],
    ['a skill-check DC stays flat', sv('dc', 0.5, { originalValue: '25', checkType: 'athletics' }), '25', '25'],
    ['a save DC scales', sv('dc', 0.5, { originalValue: '25', checkType: 'will' }), '34', '17'],
    ['flat regeneration shifts along its moderate line', sv('healing', 0.5, { originalValue: '20', healingKind: 'regeneration' }), '30', '15'],
    ['flat fast healing shifts along its moderate line', sv('healing', 0.5, { originalValue: '5' }), '12', '2'],
    ['flat healing without a base level snaps to its tier', sv('healing', 0.5, { originalValue: '5', baseLevel: undefined }), '12', '2'],
    ['flat damage scales by the damage factor', sv('damage', 0.5, { originalValue: '7' }), '15', '3'],
    ['flat persistent damage scales by the persistent factor', sv('persistent', 0.5, { originalValue: '5' }), '12', '4'],
    ['a compound damage formula snaps to its tier', sv('damage', 1 / 3, { originalValue: '1d6+1d4' }), '3d8+15', '1d6+2'],
    ['a compound persistent formula snaps to its tier', sv('persistent', 0.5, { originalValue: '1d6+1d4' }), '3d6', '1d6'],
    ['dice without a base level snap to their tier', sv('damage', 1 / 3, { baseLevel: undefined }), '3d8+15', '1d6+2'],
    ['clean dice stay clean', sv('damage', 1 / 3), '4d6', '1d6'],
    ['dice with a bonus keep a fitted bonus', sv('damage', 1 / 3, { originalValue: '2d6+4' }), '7d6-1', '1d6+1'],
    ['a troop line takes the troop shape', sv('damage', 1 / 3, { originalValue: '2d6+4', troopLine: 3 }), '6d6+3', '1d6+1'],
    ['healing dice scale on the healing curve', sv('healing', 0.5), '5d6', '1d6']
  ])('%s', (_name, value, at14, at1) => {
    expect(scaleProportionally(value, 14)).toBe(at14);
    expect(scaleProportionally(value, 1)).toBe(at1);
  });
});

describe('custom values on the display benchmark', () => {
  it('reads a healing amount against its own curve', () => {
    expect(getDisplayBenchmark(sv('healing', 0.2, { customValue: '9' }), 10)).toBe(0.5);
  });

  it('falls back to the stored benchmark for an unparseable amount or a zero-average formula', () => {
    expect(getDisplayBenchmark(sv('healing', 0.2, { customValue: 'abc' }), 10)).toBe(0.2);
    expect(getDisplayBenchmark(sv('damage', 0.2, { customValue: '0d6' }), 10)).toBe(0.2);
    expect(getDisplayBenchmark(sv('damage', 0.2, { customValue: '' }), 10)).toBe(0.2);
  });

  it('reads a troop line against its share of the ladder', () => {
    const line = sv('damage', 0.2, { customValue: '2d6', troopLine: 1 });
    expect(getDisplayBenchmark(line, 10)).toBeCloseTo(0.6605, 4);
    expect(getTierInfo(line, 10)).toEqual({ label: 'high', exact: true, offScale: null });
  });
});

describe('DamageDice rule shapes', () => {
  const rules = [
    { key: 'DamageDice', diceNumber: '2', dieSize: 'd6' },
    { key: 'DamageDice', diceNumber: 1, dieSize: 'd6' },
    { key: 'DamageDice', dieSize: 'd6' },
    { key: 'FlatModifier', diceNumber: 1, dieSize: 'd6' },
    { key: 'DamageDice', diceNumber: '@actor.level', dieSize: 'd6' },
    { key: 'DamageDice', diceNumber: 0, dieSize: 'd6' },
    { key: 'DamageDice', diceNumber: 2, dieSize: 'd' },
    { key: 'DamageDice', diceNumber: 1.5, dieSize: 'd8' }
  ];
  const linked = (customValue: string, damageDiceRules: number[]) => [sv('damage', 1 / 3, { customValue, damageDiceRules })];

  it('rewrites literal rules only, and reads a digit-string count as literal', () => {
    const next = applyDamageDiceRules(rules, linked('4d8', [0, 1, 2, 3, 4, 5, 6, 7, 99]), 5);
    expect(next).toEqual([
      { key: 'DamageDice', diceNumber: 4, dieSize: 'd8' },
      { key: 'DamageDice', diceNumber: 4, dieSize: 'd8' },
      ...rules.slice(2)
    ]);
    expect(rules[0]).toEqual({ key: 'DamageDice', diceNumber: '2', dieSize: 'd6' });
  });

  it('reports no change for matching dice, a flat bonus, no links or no rules', () => {
    expect(applyDamageDiceRules(rules, linked('2d6', [0]), 5)).toBeNull();
    expect(applyDamageDiceRules(rules, linked('2d6+1', [0, 1]), 5)).toBeNull();
    expect(applyDamageDiceRules(rules, linked('4d8', []), 5)).toBeNull();
    expect(applyDamageDiceRules(undefined, linked('4d8', [0]), 5)).toBeNull();
  });

  it('lets the last value linked to a rule win', () => {
    const values = [...linked('4d8', [0]), ...linked('3d10', [0, 1])];
    expect(applyDamageDiceRules(rules.slice(0, 2), values, 5)).toEqual([
      { key: 'DamageDice', diceNumber: 3, dieSize: 'd10' },
      { key: 'DamageDice', diceNumber: 3, dieSize: 'd10' }
    ]);
  });

  it('links each literal rule to the first damage or persistent value repeating its dice', () => {
    const values = [
      sv('damage', 0, { originalValue: '2 d6' }),
      sv('persistent', 0, { originalValue: '1d6' }),
      sv('healing', 0, { originalValue: '1d6' })
    ];
    expect(linkDamageDiceRules(values, rules).map((v) => v.damageDiceRules)).toEqual([[0], [1], undefined]);
  });
});
