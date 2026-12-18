import { test, expect, MODULE_ID } from './fixtures/foundry-clients';

// Level 5 troop; Rip Them Up is its 1-to-3-action troop attack (1d6+2 / 2d6+5 / 3d6+7).
const ORC_RAIDING_PARTY = 'Compendium.pf2e.battlecry-bestiary.Actor.pC7oMxW93OArImq9';

test.describe('auditAbility API', () => {
  test('a published troop attack audits on its troop lines at the troop target tier', async ({ gmPage }) => {
    const { audit, targetTier, abilityName } = await gmPage.evaluate(
      async ({ uuid, mod }) => {
        const w = window as any;
        const api = w.game.modules.get(mod).api;
        const actor = await w.fromUuid(uuid);
        const ability = (actor.items.contents as any[]).find((i) => i.name === 'Rip Them Up');
        return {
          abilityName: ability?.name,
          audit: ability ? api.auditAbility(ability.system.description.value, actor.level) : null,
          targetTier: api.troopTargetTier
        };
      },
      { uuid: ORC_RAIDING_PARTY, mod: MODULE_ID }
    );

    expect(abilityName, 'the Orc Raiding Party has Rip Them Up').toBeTruthy();
    const judged = audit.damage.filter((d: any) => d.judged);
    expect(judged.map((d: any) => d.troopLine)).toEqual([2, 3]);
    for (const line of judged) expect(line.verdict.label, `${abilityName} line ${line.troopLine}`).toBe(targetTier);
    expect(audit.malformed).toEqual([]);
  });
});
