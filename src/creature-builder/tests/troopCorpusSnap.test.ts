import { describe, it, expect } from 'vitest';
import { auditAbility } from '@/creature-builder/logic/abilityAudit';
import { snapTroopDamageToBenchmark } from '@/creature-builder/logic/customAbility';
import { parseAbilityDescription, renderAbilityDescription, TROOP_TARGET_TIER } from '@/creature-builder/logic/abilityScaling';
import corpus from './fixtures/troop-attack-corpus.json';

// ReignMaker's 63 shipped [Battle]/[Salvo] actions, as authored: published statblocks and generated
// troops, with the shapes the generated sweeps in abilityAudit.test.ts never produce.
describe('Damage on curve over an authored troop corpus', () => {
  it('leaves no judged line off the troop tier once snapped', () => {
    const stillOff: string[] = [];
    for (const { troop, level, name, description } of corpus) {
      const parsed = parseAbilityDescription(description, level);
      const snapped = snapTroopDamageToBenchmark({
        id: troop,
        name,
        description,
        descriptionTemplate: parsed.template,
        scalableValues: parsed.scalableValues,
        actionType: 'action',
        traits: []
      });
      if (!snapped) continue;
      const rendered = renderAbilityDescription(snapped.descriptionTemplate!, snapped.scalableValues!, level);
      for (const row of auditAbility(rendered, level).damage) {
        if (row.judged && row.verdict && (row.verdict.label !== TROOP_TARGET_TIER || row.verdict.offScale))
          stillOff.push(`${troop}/${name}: line ${row.troopLine} ${row.formula} ${row.verdict.label}`);
      }
    }
    expect(corpus).toHaveLength(63);
    expect(stillOff).toEqual([]);
  });
});
