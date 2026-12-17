import { describe, it, expect } from 'vitest';
import { parseAbilityDescription, parseAbilityDescriptionWithReport } from '@/creature-builder/logic/abilityScaling';
import { VALUE_PLACEHOLDER } from '@/creature-builder/logic/abilityDescriptionParser';

const parse = (html: string) => parseAbilityDescription(html, 5);
const originals = (html: string) => parse(html).scalableValues.map((v) => `${v.type}:${v.originalValue}`);

describe('state the parser scans share', () => {
  it('numbers placeholders in scan order, wherever the values sit in the text', () => {
    const html = '<p>@UUID[Compendium.pf2e.conditionitems.Item.Frightened]{Frightened 2}, '
      + '@Template[type:burst|distance:10] within 60 feet, DC 20 Will, @Check[reflex|dc:22|basic], '
      + '2d6 fire damage, 1d4 persistent fire damage, @Damage[3d8[cold]]</p>';
    expect(originals(html)).toEqual([
      'damage:3d8', 'persistent:1d4', 'damage:2d6', 'dc:22', 'dc:20',
      'distance:10', 'distance:60', 'condition:2'
    ]);
    expect(parse(html).template).toBe(
      '<p>@UUID[Compendium.pf2e.conditionitems.Item.Frightened]{Frightened {7}}, '
      + '@Template[type:burst|distance:{5}] within {6} feet, DC {4} Will, @Check[reflex|dc:{3}|basic], '
      + '{2} fire damage, {1} persistent fire damage, @Damage[{0}[cold]]</p>'
    );
  });

  it('gives each instance of a macro the next placeholder, repeated formulas included', () => {
    const html = '<p>@Damage[2d6[fire],2d6[cold],(1d4 + 1)[bleed]]</p>';
    expect(originals(html)).toEqual(['damage:2d6', 'damage:2d6', 'damage:1d4 + 1']);
    expect(parse(html).template).toBe('<p>@Damage[{0}[fire],{1}[cold],({2})[bleed]]</p>');
  });

  it('replaces an instance formula where it stands, whatever digits the macro holds before it', () => {
    expect(parse('<p>@Damage[1d6[fire]] or @Damage[3d6[cold],(1[splash])[cold]]</p>').template).toBe(
      '<p>@Damage[{0}[fire]] or @Damage[{1}[cold],({2}[splash])[cold]]</p>'
    );
    expect(parse('<p>@Damage[(2d6+1d4)[fire],2[splash]]</p>').template).toBe(
      '<p>@Damage[(2d6+1d4)[fire],{0}[splash]]</p>'
    );
  });

  it('keeps the spacing around an instance it replaces', () => {
    expect(parse('<p>@Damage[2d6[fire], 2d6[cold] ,(2 )[bleed]|options:area-damage]</p>').template).toBe(
      '<p>@Damage[{0}[fire], {1}[cold] ,({2} )[bleed]|options:area-damage]</p>'
    );
  });

  it('points a label formula at the macro value it restates, and reads no value from the label', () => {
    const html = '<p>@Damage[2d6[fire]]{2d6 fire damage} and 2d8 cold damage</p>';
    expect(originals(html)).toEqual(['damage:2d6', 'damage:2d8']);
    expect(parse(html).template).toBe('<p>@Damage[{0}[fire]]{{0} fire damage} and {1} cold damage</p>');
  });

  it('scales prose that repeats a macro\'s formula outside the macro and its label', () => {
    const html = '<p>2d6 fire damage at first, @Damage[2d6[fire]]{2d6 fire damage} after, '
      + 'then 2d6 fire damage each round</p>';
    expect(originals(html)).toEqual(['damage:2d6', 'damage:2d6', 'damage:2d6']);
    expect(parse(html).template).toBe(
      '<p>{1} fire damage at first, @Damage[{0}[fire]]{{0} fire damage} after, then {2} fire damage each round</p>'
    );
  });

  it('claims the label of a macro whose formulas it cannot place, so its prose adds no value', () => {
    const html = '<p>@Damage[2d6[fire]]{7d4 fire damage and 1d4 persistent fire damage}</p>';
    expect(originals(html)).toEqual(['damage:2d6']);
    expect(parse(html).template).toBe('<p>@Damage[{0}[fire]]{7d4 fire damage and 1d4 persistent fire damage}</p>');
  });

  it('scales prose that repeats a persistent clause\'s formula as direct damage', () => {
    const html = '<p>1d6 persistent bleed damage, then 1d6 slashing damage and 2d4 slashing damage</p>';
    expect(originals(html)).toEqual(['persistent:1d6', 'damage:1d6', 'damage:2d4']);
    expect(parse(html).template).toBe(
      '<p>{0} persistent bleed damage, then {1} slashing damage and {2} slashing damage</p>'
    );
  });

  it('scales direct damage written before a persistent clause with the same formula', () => {
    const html = '<p>3d4 poison damage, 3d4 persistent poison damage</p>';
    expect(originals(html)).toEqual(['persistent:3d4', 'damage:3d4']);
    expect(parse(html).template).toBe('<p>{1} poison damage, {0} persistent poison damage</p>');
  });

  it('reads no value from prose that counts its damage per level or per rank', () => {
    for (const html of [
      '<p>It deals 1d6 damage per level.</p>',
      '<p>A creature takes 1d6 acid damage for every 2 levels you have.</p>',
      '<p>Raw energy deals 2d6 damage per spell rank of the surge.</p>',
      '<p>You deal 1d4 mental damage to the target per rank of the spell stolen.</p>'
    ]) {
      expect(originals(html)).toEqual([]);
      expect(parse(html).template).toBe(html);
    }
  });

  it('scales a step counted in heads, feet, squadmates or dice', () => {
    for (const [html, count] of [
      ['<p>It deals an additional 1d6 damage for every head it has beyond the first.</p>', 1],
      ['<p>The target takes 1d6 bludgeoning damage per 5 feet of prevented movement.</p>', 1],
      ['<p>plus an additional 2d6 bludgeoning and 2d6 sonic damage for every squadmate</p>', 2],
      ['<p>You deal an additional 1d4 spirit damage per damage die of the staff.</p>', 1]
    ] as const) {
      expect(originals(html)).toHaveLength(count);
    }
  });

  it('reads every formula of a list that shares one "damage"', () => {
    const html = '<p>It takes 2d6 bludgeoning, 1d8 fire and 2d6 sonic damage.</p>';
    expect(originals(html)).toEqual(['damage:2d6', 'damage:1d8', 'damage:2d6']);
    expect(parse(html).template).toBe('<p>It takes {0} bludgeoning, {1} fire and {2} sonic damage.</p>');
  });

  it('leaves a listed formula as written when the list counts per level or sits in an increase', () => {
    expect(originals('<p>It deals 1d6 fire and 1d6 cold damage per level.</p>')).toEqual([]);
    expect(originals('<p>The damage increases by 1d4 spirit and 1d4 sonic damage.</p>')).toEqual([]);
  });

  it('reads no listed formula whose word is no damage type', () => {
    expect(originals('<p>It deals 2d6 damage and 1d6 fire damage.</p>')).toEqual(['damage:2d6', 'damage:1d6']);
    expect(originals('<p>It heals 2d6 Hit Points and 1d6 fire damage.</p>')).toEqual(['damage:1d6']);
  });

  it('reads no value from the formulas of an "increases by" clause', () => {
    const html = '<p>It deals 2d4 spirit damage. At 6th level and every 2 levels thereafter, the damage '
      + 'increases by 1d4 spirit damage and 1d4 sonic damage.</p>';
    expect(originals(html)).toEqual(['damage:2d4']);
    expect(parse(html).template).toBe(html.replace('2d4', '{0}'));
  });

  it('scales damage that recurs, that an attack triggers or that a clause sets anew', () => {
    for (const html of [
      '<p>The creature takes 2d6 fire damage at the end of each of its turns.</p>',
      '<p>A creature that attacks it takes 1d6 piercing damage per attack.</p>',
      '<p>Creatures that hit it take 2d6 fire damage each time they do.</p>',
      '<p>On a critical hit the damage increases to 4d6 fire damage.</p>',
      '<p>Its reach increases by 5 feet, and it deals 2d8 slashing damage.</p>',
      '<p><strong>Stage 1</strong> 1d6 poison damage and Enfeebled 1 (1 round)</p>'
    ]) {
      expect(originals(html)).toHaveLength(1);
    }
  });

  it('reads nothing a later scan finds inside a @Damage label', () => {
    const html = '<p>@Damage[2d6[fire],20[cold]]{DC 20: 2d6 fire and 20 cold}</p>';
    expect(originals(html)).toEqual(['damage:2d6', 'damage:20']);
    expect(parse(html).template).toBe('<p>@Damage[{0}[fire],{1}[cold]]{DC 20: {0} fire and {1} cold}</p>');
  });

  it('reads no range from a @Damage label beside an area template', () => {
    const html = '<p>@Template[type:burst|distance:10] @Damage[2d6[fire]]{2d6 fire within 30 feet}, within 60 feet</p>';
    expect(originals(html)).toEqual(['damage:2d6', 'distance:10', 'distance:60']);
    expect(parse(html).template).toBe(
      '<p>@Template[type:burst|distance:{1}] @Damage[{0}[fire]]{{0} fire within 30 feet}, within {2} feet</p>'
    );
  });

  it('lets the first replacement stand when a later scan reads across it', () => {
    const html = '<p>@Check[reflex|dc:20|@Damage[2d6[fire]]]</p>';
    expect(parse(html).template).toBe('<p>@Check[reflex|dc:20|@Damage[{0}[fire]]]</p>');
  });

  it('reads a plain DC in the window after an @Check as that check\'s DC', () => {
    const html = '<p>@Check[fortitude|dc:22] (DC 22 Fortitude). Much later, after more than fifty '
      + 'characters of prose, a DC 18 Will save.</p>';
    expect(originals(html)).toEqual(['dc:22', 'dc:18']);
    expect(parse(html).template).toBe(
      '<p>@Check[fortitude|dc:{0}] (DC 22 Fortitude). Much later, after more than fifty '
      + 'characters of prose, a DC {1} Will save.</p>'
    );
  });

  it('reports the tokens inside a malformed snippet once', () => {
    const { inlines } = parseAbilityDescriptionWithReport('<p>@Damage then @Check</p>', 5);
    expect(inlines).toEqual([
      expect.objectContaining({ kind: 'damage', reason: 'missing-payload', text: '@Damage then @Check</p>' })
    ]);
  });
});

describe('VALUE_PLACEHOLDER', () => {
  it('keeps no position between uses', () => {
    expect(VALUE_PLACEHOLDER.test('{0+1}')).toBe(true);
    expect(VALUE_PLACEHOLDER.test('{0+1}')).toBe(true);
  });
});

describe('@Template distance labels', () => {
  it.each(['@Template[type:|distance:10]', '@Template[|distance:10]', '@Template[distance:10]'])(
    'labels the distance of %s, which names no area type, as an area radius',
    (macro) => {
      const { template, scalableValues } = parse(`<p>${macro}</p>`);
      expect(scalableValues.map((v) => v.distanceLabel)).toEqual(['Area radius']);
      expect(template).toBe(`<p>${macro.replace('distance:10', 'distance:{0}')}</p>`);
    }
  );
});
