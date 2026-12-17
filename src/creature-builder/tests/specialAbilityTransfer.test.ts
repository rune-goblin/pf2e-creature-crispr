import { describe, it, expect } from 'vitest';
import { parseAbilityDescription, healingToBenchmark } from '@/creature-builder/logic/abilityScaling';
import { composeAbilityItemForExport, type AbilityItemData } from '@/creature-builder/services/abilityItemBuilder';
import { actionItemToSpecialAbility } from '@/creature-builder/services/actorQueries';
import type { SpecialAbility } from '@/creature-builder/logic/models';

// Stand-in for the PF2e item that `specialAbilityFromDrop` builds from a dropped payload, so the
// round-trip can be exercised without Foundry globals.
function asDroppedItem(data: AbilityItemData) {
  const item = {
    id: 'dropped',
    name: data.name,
    type: data.type,
    system: data.system,
    getFlag: (scope: string, key: string) =>
      (data.flags as Record<string, Record<string, unknown>> | undefined)?.[scope]?.[key]
  };
  return item as unknown as Parameters<typeof actionItemToSpecialAbility>[0];
}

describe('special ability drag transfer', () => {
  it('round-trips a passive with no scalable values', () => {
    const passive: SpecialAbility = {
      id: 'p1',
      name: 'Telepathy',
      description: 'Telepathy 100 feet',
      actionType: 'passive',
      traits: ['aura', 'magical', 'mental']
    };

    const data = composeAbilityItemForExport(passive, 3);
    expect(data.type).toBe('action');
    expect(data.system.actionType.value).toBe('passive');
    expect(data.system.actions.value).toBeNull();
    expect(data.system.description.value).toBe('Telepathy 100 feet');
    expect(data.flags).toBeUndefined();

    const back = actionItemToSpecialAbility(asDroppedItem(data), 3);
    expect(back.name).toBe('Telepathy');
    expect(back.actionType).toBe('passive');
    expect(back.actions).toBeUndefined();
    expect(back.traits).toEqual(['aura', 'magical', 'mental']);
  });

  it('round-trips an action with a scalable value via the benchmark flag', () => {
    const description = 'The serpentfolk deals 2d6 fire damage to the target.';
    const parsed = parseAbilityDescription(description, 5);
    expect(parsed.scalableValues.length).toBeGreaterThan(0);

    const ability: SpecialAbility = {
      id: 'a1',
      name: 'Fire Lash',
      description,
      actionType: 'action',
      actions: 2,
      traits: ['fire'],
      descriptionTemplate: parsed.template,
      scalableValues: parsed.scalableValues
    };

    const data = composeAbilityItemForExport(ability, 5);
    expect(data.system.actions.value).toBe(2);
    expect(data.system.traits.value).toEqual(['fire']);
    // The benchmark flag is stamped so the dropped item round-trips back into CRISPR.
    expect(data.flags).toBeDefined();

    const back = actionItemToSpecialAbility(asDroppedItem(data), 5);
    expect(back.name).toBe('Fire Lash');
    expect(back.actionType).toBe('action');
    expect(back.actions).toBe(2);
    expect(back.scalableValues?.length).toBe(parsed.scalableValues.length);
    expect(back.descriptionTemplate).toBe(parsed.template);
  });

  it('honours the user template override when exporting', () => {
    const description = 'Deals 1d8 cold damage.';
    const parsed = parseAbilityDescription(description, 4);

    const ability: SpecialAbility = {
      id: 'a2',
      name: 'Frost Touch',
      description,
      actionType: 'action',
      actions: 1,
      traits: [],
      descriptionTemplate: parsed.template,
      customDescriptionTemplate: 'Custom text with {0} inside.',
      scalableValues: parsed.scalableValues
    };

    const data = composeAbilityItemForExport(ability, 4);
    expect(data.system.description.value).toContain('Custom text with');
    // Reset path is preserved: the parsed template, not the override, is stored on the flag.
    const back = actionItemToSpecialAbility(asDroppedItem(data), 4);
    expect(back.customDescriptionTemplate).toBe('Custom text with {0} inside.');
    expect(back.descriptionTemplate).toBe(parsed.template);
  });

  it('exports a labelled @Damage with the label following its rescaled macro, and restores the template', () => {
    const description = '<p>@Damage[2d8[acid],2d8[cold]|options:area-damage]{4d8 damage}, then '
      + '@Damage[2d6[fire]]{2d6 fire damage}</p>';
    const parsed = parseAbilityDescription(description, 5);
    const ability: SpecialAbility = {
      id: 'a3',
      name: 'Storm Burst',
      description,
      actionType: 'action',
      actions: 2,
      traits: [],
      descriptionTemplate: parsed.template,
      scalableValues: parsed.scalableValues
    };

    const data = composeAbilityItemForExport(ability, 15);
    expect(data.system.description.value).toBe(
      '<p>@Damage[5d8[acid],5d8[cold]|options:area-damage]{10d8 damage}, then @Damage[5d6[fire]]{5d6 fire damage}</p>'
    );

    const back = actionItemToSpecialAbility(asDroppedItem(data), 15);
    expect(back.descriptionTemplate).toBe(parsed.template);
    expect(back.scalableValues).toEqual(parsed.scalableValues);
  });

  it('round-trips a regeneration ability via the FastHealing rule + name', () => {
    const regen: SpecialAbility = {
      id: 'r1',
      name: 'Regeneration 25 (Deactivated by Fire)',
      description: '<p>@Localize[PF2E.NPC.Abilities.Glossary.Regeneration]</p>',
      actionType: 'passive',
      traits: [],
      fastHealing: { kind: 'regeneration', deactivatedBy: ['fire'] },
      scalableValues: [{ type: 'healing', benchmark: healingToBenchmark(25, 14), originalValue: '25', baseLevel: 14 }]
    };

    const data = composeAbilityItemForExport(regen, 14);
    expect(data.name).toBe('Regeneration 25 (Deactivated by Fire)');
    expect(data.system.rules).toEqual([
      { key: 'FastHealing', type: 'regeneration', value: 25, deactivatedBy: ['fire'] }
    ]);

    const back = actionItemToSpecialAbility(asDroppedItem(data), 14);
    expect(back.fastHealing).toEqual({ kind: 'regeneration', deactivatedBy: ['fire'] });
    const healing = back.scalableValues?.find((v) => v.type === 'healing');
    expect(healing?.originalValue).toBe('25');
    expect(healing?.baseLevel).toBe(14);
  });

  it('bakes a level change into the regeneration amount on export (name + rule)', () => {
    const regen: SpecialAbility = {
      id: 'r2',
      name: 'Regeneration 25 (Deactivated by Fire)',
      description: '<p>@Localize[PF2E.NPC.Abilities.Glossary.Regeneration]</p>',
      actionType: 'passive',
      traits: [],
      fastHealing: { kind: 'regeneration', deactivatedBy: ['fire'] },
      scalableValues: [{ type: 'healing', benchmark: healingToBenchmark(25, 14), originalValue: '25', baseLevel: 14 }]
    };

    const data = composeAbilityItemForExport(regen, 20);
    const ruleValue = (data.system.rules![0] as { value: number }).value;
    expect(ruleValue).toBeGreaterThan(25);
    expect(data.name).toBe(`Regeneration ${ruleValue} (Deactivated by Fire)`);
  });
});
