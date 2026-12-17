import { describe, it, expect } from 'vitest';
import {
  backfillTroopLines,
  getEffectiveValue,
  parseAbilityDescription,
  renderAbilityDescription,
  renderAbilityDescriptionHtml
} from '@/creature-builder/logic/abilityScaling';
import { labelEdits, sumDiceFormulas } from '@/creature-builder/logic/damageLabels';
import { buildTroopSweep } from '@/creature-builder/logic/troopActions';
import type { CreatureStrike, ScalableValue } from '@/creature-builder/logic/models';

const PARSE_LEVEL = 5;
const RESCALED_LEVEL = 15;

const parse = (html: string) => parseAbilityDescription(html, PARSE_LEVEL);
const originals = (html: string) => parse(html).scalableValues.map((v) => `${v.type}:${v.originalValue}`);
const rescaled = (html: string) => {
  const { template, scalableValues } = parse(html);
  return renderAbilityDescription(template, scalableValues, RESCALED_LEVEL);
};

const DRAGONSTORM =
  '@Damage[2d8[acid],2d8[cold],2d8[electricity],2d8[fire],2d8[poison]|options:area-damage]{10d8 damage}';

describe('a @Damage label that restates its macro', () => {
  it('gives a label formula the placeholder of the one instance it equals', () => {
    const html = '<p>@Damage[2d6[fire]]{2d6 fire damage}</p>';
    expect(parse(html).template).toBe('<p>@Damage[{0}[fire]]{{0} fire damage}</p>');
    expect(originals(html)).toEqual(['damage:2d6']);
  });

  it('maps each formula of a multi-instance label to its own instance, flat terms included', () => {
    const html = '<p>@Damage[1d6[slashing],1[cold]]{1d6 slashing damage plus 1 cold damage}</p>';
    expect(parse(html).template).toBe(
      '<p>@Damage[{0}[slashing],{1}[cold]]{{0} slashing damage plus {1} cold damage}</p>'
    );
    expect(originals(html)).toEqual(['damage:1d6', 'damage:1']);
  });

  it('gives repeated formulas the instances in order, one each', () => {
    const html = '<p>@Damage[5d6[fire],5d6[void]]{5d6 fire damage and 5d6 void damage}</p>';
    expect(parse(html).template).toBe('<p>@Damage[{0}[fire],{1}[void]]{{0} fire damage and {1} void damage}</p>');
  });

  it('matches a label formula by value when the label writes the instances in another order', () => {
    const html = '<p>@Damage[1d6[fire],2d6[cold]]{2d6 cold and 1d6 fire}</p>';
    expect(parse(html).template).toBe('<p>@Damage[{0}[fire],{1}[cold]]{{1} cold and {0} fire}</p>');
  });

  it('pairs a formula with the instance in its own place before any other it equals', () => {
    const html = '<p>@Damage[2d10[slashing],2d8[persistent,bleed]]'
      + '{2d8 slashing damage and 2d8 persistent bleed damage}</p>';
    expect(parse(html).template).toBe(
      '<p>@Damage[{0}[slashing],{1}[persistent,bleed]]{2d8 slashing damage and {1} persistent bleed damage}</p>'
    );
  });

  it('counts an instance a label cannot restate when it finds a formula its place', () => {
    const html = '<p>@Damage[(@actor.level)d6[fire],5d6[cold]]{5d6 fire and 5d6 cold}</p>';
    expect(parse(html).template).toBe('<p>@Damage[{0}[fire],{1}[cold]]{5d6 fire and {1} cold}</p>');
  });

  it('ignores spacing, case and the instance parentheses when comparing formulas', () => {
    const html = '<p>@Damage[(1d10 + 11)[bludgeoning]]{1D10+11 bludgeoning}</p>';
    expect(parse(html).template).toBe('<p>@Damage[({0})[bludgeoning]]{{0} bludgeoning}</p>');
  });

  it('reads no value of its own from the label, persistent clauses included', () => {
    const html = '<p>@Damage[(1d10+11)[bludgeoning],1d6[bleed]]'
      + '{1d10+11 bludgeoning and 1d6 persistent bleed damage}</p>';
    expect(originals(html)).toEqual(['damage:1d10+11', 'damage:1d6']);
    expect(parse(html).template).toBe(
      '<p>@Damage[({0})[bludgeoning],{1}[bleed]]{{0} bludgeoning and {1} persistent bleed damage}</p>'
    );
  });

  it('shows the scaled instance in the label after a rescale', () => {
    const html = '<p>@Damage[2d6[fire]]{2d6 fire damage}</p>';
    const fire = getEffectiveValue(parse(html).scalableValues[0], RESCALED_LEVEL);
    expect(fire).not.toBe('2d6');
    expect(rescaled(html)).toBe(`<p>@Damage[${fire}[fire]]{${fire} fire damage}</p>`);
  });

  it('renders the description as written at the level it was parsed at', () => {
    for (const html of [
      '<p>@Damage[1d6[slashing],1[cold]]{1d6 slashing damage plus 1 cold damage}</p>',
      `<p>${DRAGONSTORM}</p>`,
      '<p>@Damage[(1d10+11)[bludgeoning],1d6[bleed]]{1d10+11 bludgeoning and 1d6 persistent bleed damage}</p>'
    ]) {
      const { template, scalableValues } = parse(html);
      expect(renderAbilityDescription(template, scalableValues, PARSE_LEVEL)).toBe(html);
    }
  });

  it('spells a restated formula the way the macro spells it', () => {
    const { template, scalableValues } = parse('<p>@Damage[(3d10+2)[fire]]{3d10 + 2 fire damage}</p>');
    expect(renderAbilityDescription(template, scalableValues, PARSE_LEVEL)).toBe(
      '<p>@Damage[(3d10+2)[fire]]{3d10+2 fire damage}</p>'
    );
  });
});

describe('a @Damage label that totals its macro', () => {
  it('gives the one label formula a placeholder naming every instance', () => {
    expect(parse(`<p>${DRAGONSTORM}</p>`).template).toBe(
      '<p>@Damage[{0}[acid],{1}[cold],{2}[electricity],{3}[fire],{4}[poison]|options:area-damage]'
      + '{{0+1+2+3+4} damage}</p>'
    );
    expect(originals(`<p>${DRAGONSTORM}</p>`)).toEqual(Array(5).fill('damage:2d8'));
  });

  it('renders the total of the scaled instances', () => {
    expect(rescaled(`<p>${DRAGONSTORM}</p>`)).toBe(
      '<p>@Damage[5d8[acid],5d8[cold],5d8[electricity],5d8[fire],5d8[poison]|options:area-damage]{25d8 damage}</p>'
    );
  });

  it('adds the flat bonuses of the instances into the total', () => {
    const html = '<p>@Damage[(2d6+3)[fire],(2d6+3)[cold]]{4d6+6 damage}</p>';
    expect(parse(html).template).toBe('<p>@Damage[({0})[fire],({1})[cold]]{{0+1} damage}</p>');
    expect(renderAbilityDescription(parse(html).template, parse(html).scalableValues, PARSE_LEVEL)).toBe(html);
  });

  it('lists the scaled formulas once they stop sharing a die size', () => {
    const { template, scalableValues } = parse('<p>@Damage[2d8[acid],2d8[cold]]{4d8 damage}</p>');
    const edited: ScalableValue[] = [{ ...scalableValues[0], customValue: '3d6' }, scalableValues[1]];
    expect(renderAbilityDescription(template, edited, PARSE_LEVEL)).toBe(
      '<p>@Damage[3d6[acid],2d8[cold]]{3d6 + 2d8 damage}</p>'
    );
  });

  it('leaves a total alone when the macro holds an instance it could not read', () => {
    const html = '<p>@Damage[2d6[fire],2d6[cold],(1d4+1d6)[acid]]{4d6 damage}</p>';
    expect(parse(html).template).toBe('<p>@Damage[{0}[fire],{1}[cold],(1d4+1d6)[acid]]{4d6 damage}</p>');
  });
});

describe('a @Damage label the macro does not explain', () => {
  it('stays as written and adds no value', () => {
    const html = '<p>@Damage[2d6[fire]]{7d4 fire damage}</p>';
    expect(parse(html).template).toBe('<p>@Damage[{0}[fire]]{7d4 fire damage}</p>');
    expect(originals(html)).toEqual(['damage:2d6']);
    expect(rescaled(html)).toContain('{7d4 fire damage}');
  });

  it('keeps the formulas no instance equals beside the ones that follow', () => {
    const html = '<p>@Damage[2d12[bludgeoning],3d12[acid]]{2d12 bludgeoning damage plus 2d12 acid damage}</p>';
    expect(parse(html).template).toBe(
      '<p>@Damage[{0}[bludgeoning],{1}[acid]]{{0} bludgeoning damage plus 2d12 acid damage}</p>'
    );
  });

  it('leaves a rate beside a level-derived count alone, even at a level where the two read alike', () => {
    const html = '<p>@Damage[(@actor.level)d6[void]]{1d6 void damage for each level}</p>';
    const { template, scalableValues } = parseAbilityDescription(html, 1);
    expect(scalableValues.map((v) => v.originalValue)).toEqual(['1d6']);
    expect(template).toBe('<p>@Damage[{0}[void]]{1d6 void damage for each level}</p>');
  });

  it('follows the instance beside a label that counts in dice, feet or heads', () => {
    const html = '<p>@Damage[1[splash]]{1 splash damage per weapon damage die}</p>';
    expect(parse(html).template).toBe('<p>@Damage[{0}[splash]]{{0} splash damage per weapon damage die}</p>');
  });

  it('leaves a formula the label counts per level or rank alone, beside a static instance too', () => {
    for (const label of ['{1d6 damage per level of the cryptid}', '{1d6 fire damage per spell rank}']) {
      const html = `<p>@Damage[1d6[fire]|options:area-damage]${label}</p>`;
      expect(parse(html).template).toBe(`<p>@Damage[{0}[fire]|options:area-damage]${label}</p>`);
      expect(rescaled(html)).toContain(label);
    }
  });

  it('follows the formulas a label states outright beside one it counts per level', () => {
    const html = '<p>@Damage[2d6[fire],1d6[cold]]{2d6 fire damage plus 1d6 cold damage per level}</p>';
    expect(parse(html).template).toBe(
      '<p>@Damage[{0}[fire],{1}[cold]]{{0} fire damage plus 1d6 cold damage per level}</p>'
    );
  });

  it('totals nothing for a label whose one formula is counted per level', () => {
    const html = '<p>@Damage[1d6[fire],1d6[cold]]{2d6 damage for every 2 levels}</p>';
    expect(parse(html).template).toBe('<p>@Damage[{0}[fire],{1}[cold]]{2d6 damage for every 2 levels}</p>');
  });

  it('leaves a number that is no flat instance alone', () => {
    const html = '<p>@Damage[2d8[bludgeoning]]{2 actions}</p>';
    expect(parse(html).template).toBe('<p>@Damage[{0}[bludgeoning]]{2 actions}</p>');
  });
});

describe('labelEdits', () => {
  const instances = (...formulas: string[]) =>
    formulas.map((formula, index) => ({ index, formula, position: index }));

  it('reads "2d6+1d4" as two formulas', () => {
    const edits = labelEdits('{2d6+1d4 damage}', { restatable: instances('2d6', '1d4'), whole: true });
    expect(edits).toEqual([
      { start: 1, end: 4, indexes: [0] },
      { start: 5, end: 8, indexes: [1] }
    ]);
  });

  it('prefers the instance in the same place, then the first one left', () => {
    const macro = { restatable: instances('2d8', '2d10', '2d8'), whole: true };
    expect(labelEdits('{2d10, 2d10, 2d8 and 2d8}', macro)).toEqual([
      { start: 7, end: 11, indexes: [1] },
      { start: 13, end: 16, indexes: [2] },
      { start: 21, end: 24, indexes: [0] }
    ]);
  });

  it('reads the number of a DC as no formula', () => {
    const macro = { restatable: instances('2d6', '20'), whole: true };
    expect(labelEdits('{DC 20: 2d6 fire and 20 cold}', macro)).toEqual([
      { start: 8, end: 11, indexes: [0] },
      { start: 21, end: 23, indexes: [1] }
    ]);
  });

  it('totals only a label with a single dice formula', () => {
    const macro = { restatable: instances('2d6', '2d6'), whole: true };
    expect(labelEdits('{4d6 damage to 2 targets}', macro)).toEqual([{ start: 1, end: 4, indexes: [0, 1] }]);
    expect(labelEdits('{4d6 damage or 4d6 healing}', macro)).toEqual([]);
  });

  it('totals nothing when the instances mix die sizes or hold a flat term', () => {
    expect(labelEdits('{4d6 damage}', { restatable: instances('2d6', '2d8'), whole: true })).toEqual([]);
    expect(labelEdits('{2d6+3 damage}', { restatable: instances('2d6', '3'), whole: true })).toEqual([]);
  });
});

describe('sumDiceFormulas', () => {
  it('adds dice of one size, bonuses included', () => {
    expect(sumDiceFormulas(['2d8', '2d8', '2d8'])).toBe('6d8');
    expect(sumDiceFormulas(['2d6+3', '1d6 - 1'])).toBe('3d6+2');
  });

  it('has no single formula for mixed sizes, flat terms or an empty list', () => {
    expect(sumDiceFormulas(['2d6', '2d8'])).toBeNull();
    expect(sumDiceFormulas(['2d6', '3'])).toBeNull();
    expect(sumDiceFormulas([])).toBeNull();
  });
});

describe('templates stored before labels followed their macro', () => {
  const stored = '<p>@Damage[{0}[acid],{1}[cold]|options:area-damage]{{2} damage} and {3} fire damage</p>';
  const values = parse('<p>@Damage[2d8[acid],2d8[cold]] 4d8 untyped damage, 1d6 fire damage</p>').scalableValues;

  it('still render every placeholder as its own value', () => {
    const [acid, cold, total, fire] = values.map((sv) => getEffectiveValue(sv, RESCALED_LEVEL));
    expect(renderAbilityDescription(stored, values, RESCALED_LEVEL)).toBe(
      `<p>@Damage[${acid}[acid],${cold}[cold]|options:area-damage]{${total} damage} and ${fire} fire damage</p>`
    );
  });

  it('still tag a label value that is a value of its own', () => {
    const html = renderAbilityDescriptionHtml(stored, values, RESCALED_LEVEL);
    expect(html).toContain('{<span class="scalable-inline" data-scalable-index="2">');
    expect(html).toContain('<span class="scalable-inline" data-scalable-index="3">');
  });
});

describe('rendering a template that repeats a placeholder', () => {
  it('fills every occurrence', () => {
    const [sv] = parse('<p>2d6 fire damage</p>').scalableValues;
    expect(renderAbilityDescription('{0} now and {0} later', [sv], PARSE_LEVEL)).toBe('2d6 now and 2d6 later');
  });

  it('leaves a placeholder that names a missing value as written', () => {
    const [sv] = parse('<p>2d6 fire damage</p>').scalableValues;
    expect(renderAbilityDescription('{0}, {4} and {0+4}', [sv], PARSE_LEVEL)).toBe('2d6, {4} and {0+4}');
    expect(renderAbilityDescriptionHtml('{4} and {0+4}', [sv], PARSE_LEVEL)).toBe('{4} and {0+4}');
  });

  it('keeps label repeats and totals plain in the HTML, and still tags free-text values', () => {
    const { template, scalableValues } = parse(`<p>${DRAGONSTORM}, then 1d6 fire damage</p>`);
    expect(renderAbilityDescriptionHtml(template, scalableValues, PARSE_LEVEL)).toBe(
      `<p>${DRAGONSTORM}, then <span class="scalable-inline" data-scalable-index="5">1d6</span> fire damage</p>`
    );
    const single = parse('<p>@Damage[2d6[fire]]{2d6 fire damage}</p>');
    expect(renderAbilityDescriptionHtml(single.template, single.scalableValues, PARSE_LEVEL)).toBe(
      '<p>@Damage[2d6[fire]]{2d6 fire damage}</p>'
    );
  });
});

describe('a troop sweep whose rider label repeats its line', () => {
  const strike: CreatureStrike = {
    name: 'Flaming Jaws',
    attackBenchmark: 0.5,
    damageBenchmark: 0.5,
    attackBonus: 0,
    damage: '1d4',
    damageType: 'piercing',
    extraDamage: [{ formula: '1d6', damageType: 'fire', category: 'persistent', baseLevel: 8 }]
  };
  const { template, scalableValues } = parseAbilityDescription(buildTroopSweep(strike, 8).description, 8);

  it('keeps every line label in step with its macro after a rescale', () => {
    const lines = [...renderAbilityDescription(template, scalableValues, 14).matchAll(
      /@Damage\[\(?([^\[\]()]+)\)?\[piercing\],([^\[\]]+)\[fire\]\|options:area-damage\]\{([^}]*)\}/g
    )];
    expect(lines).toHaveLength(3);
    for (const [, main, rider, label] of lines) {
      expect(label).toBe(`${main} piercing damage plus ${rider} fire damage`);
    }
  });

  it('backfills troop lines from the macro occurrence of a repeated placeholder', () => {
    const legacy = scalableValues.map(({ troopLine: _l, troopLineShare: _s, troopLineActions: _a, ...sv }) => sv);
    const filled = backfillTroopLines(template, legacy, 8);
    expect(filled.map((sv) => sv.troopLine)).toEqual(scalableValues.map((sv) => sv.troopLine));
    expect(filled.map((sv) => sv.troopLineShare)).toEqual(scalableValues.map((sv) => sv.troopLineShare));
  });
});
