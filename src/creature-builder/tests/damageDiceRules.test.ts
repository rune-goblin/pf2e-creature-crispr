import { describe, it, expect } from 'vitest';
import {
  parseAbilityDescription,
  renderAbilityDescription,
  linkDamageDiceRules,
  applyDamageDiceRules
} from '@/creature-builder/logic/abilityScaling';

const sneakAttackRule = {
  key: 'DamageDice',
  category: 'precision',
  diceNumber: 1,
  dieSize: 'd6',
  selector: 'strike-damage',
  predicate: ['target:condition:off-guard']
};
const sneakAttackText =
  '<p>The noble deals an additional 1d6 precision damage to @UUID[Compendium.pf2e.conditionitems.Item.Off-Guard] creatures.</p>';

function rescale(text: string, rules: Array<Record<string, unknown>>, from: number, to: number) {
  const parsed = parseAbilityDescription(text, from);
  const values = linkDamageDiceRules(parsed.scalableValues, rules);
  return {
    values,
    text: renderAbilityDescription(parsed.template, values, to),
    rules: applyDamageDiceRules(rules, values, to)
  };
}

describe('prose precision damage', () => {
  it('parses "1d6 precision damage" as a scalable damage value', () => {
    const { scalableValues } = parseAbilityDescription(sneakAttackText, 3);
    expect(scalableValues).toEqual([expect.objectContaining({ type: 'damage', originalValue: '1d6', damageType: 'precision' })]);
  });

  it('leaves recharge timers alone', () => {
    expect(parseAbilityDescription("It can't use Breath Weapon again for 1d4 rounds.", 5).scalableValues).toEqual([]);
  });
});

describe('DamageDice rules follow their prose dice', () => {
  it('Noble Sneak Attack 3 → 16 grows rule and text together', () => {
    const out = rescale(sneakAttackText, [sneakAttackRule], 3, 16);
    expect(out.text).toContain('additional 3d6 precision damage');
    expect(out.rules?.[0]).toMatchObject({ diceNumber: 3, dieSize: 'd6', predicate: ['target:condition:off-guard'] });
  });

  it('High Roller Lucky Momentum 11 → 17 scales by the factor that took Royal Flush 16d4 → 22d4', () => {
    const rules = [
      { key: 'RollOption', domain: 'damage', option: 'lucky-momentum', toggleable: true },
      { ...sneakAttackRule, diceNumber: 4, predicate: ['lucky-momentum'] }
    ];
    const text = '<p>The high roller attempts a Strike that deals an additional 4d6 precision damage.</p>';
    const out = rescale(text, rules, 11, 17);
    expect(out.values[0].damageDiceRules).toEqual([1]);
    expect(out.text).toContain('additional 6d6 precision damage');
    expect(out.rules?.[1]).toMatchObject({ diceNumber: 6 });
    expect(out.rules?.[0]).toEqual(rules[0]);
  });

  it('assassin Sneak Attack 7 → 15 reaches 5d6', () => {
    const text = '<p>The assassin deals an additional 3d6 precision damage to off-guard creatures.</p>';
    const out = rescale(text, [{ ...sneakAttackRule, diceNumber: 3 }], 7, 15);
    expect(out.rules?.[0]).toMatchObject({ diceNumber: 5 });
  });

  it('a small step 8 → 10 keeps 2d6 and reports no rule change', () => {
    const text = '<p>The thug deals an additional 2d6 precision damage to off-guard creatures.</p>';
    const out = rescale(text, [{ ...sneakAttackRule, diceNumber: 2 }], 8, 10);
    expect(out.text).toContain('2d6 precision');
    expect(out.rules).toBeNull();
  });

  it('a second rescale keeps the stored link after the rule has changed', () => {
    const first = rescale(sneakAttackText, [sneakAttackRule], 3, 16);
    const relinked = linkDamageDiceRules(first.values, first.rules!);
    expect(relinked[0].damageDiceRules).toEqual([0]);
    expect(applyDamageDiceRules(first.rules!, relinked, 3)?.[0]).toMatchObject({ diceNumber: 1 });
  });

  it('skips weapon-die rules, formula counts and unmatched dice', () => {
    const rules = [
      { key: 'DamageDice', diceNumber: 1, selector: 'melee-strike-damage' },
      { key: 'DamageDice', diceNumber: '@item.flags.system.rulesSelections.x', dieSize: 'd6', selector: 'strike-damage' },
      { ...sneakAttackRule, diceNumber: 2 }
    ];
    const out = rescale(sneakAttackText, rules, 3, 16);
    expect(out.values[0].damageDiceRules).toBeUndefined();
    expect(out.rules).toBeNull();
  });

  it('a custom value with a flat bonus leaves the rule alone', () => {
    const [value] = linkDamageDiceRules(parseAbilityDescription(sneakAttackText, 3).scalableValues, [sneakAttackRule]);
    expect(applyDamageDiceRules([sneakAttackRule], [{ ...value, customValue: '1d6+2' }], 16)).toBeNull();
  });
});
