import { test, expect, MODULE_ID } from './fixtures/foundry-clients';
import { deleteActors } from './fixtures/creature-ui';

const ORC_RAIDING_PARTY = 'Compendium.pf2e.battlecry-bestiary.Actor.pC7oMxW93OArImq9';

test.describe('normalizeTroopExport API', () => {
  const trash: string[] = [];

  test.afterEach(async ({ gmPage }) => {
    await deleteActors(gmPage, trash.splice(0));
  });

  // A consumer commits the normalized document and re-imports it into worlds; the commit only
  // stays byte-stable if a re-import exported and normalized again reproduces it exactly.
  test('a normalized troop survives import, export and normalization unchanged', async ({ gmPage }) => {
    const result = await gmPage.evaluate(
      async ({ uuid, mod }) => {
        const api = (window as any).game.modules.get(mod).api;
        // `world` is the one flag scope every world accepts, standing in for a consumer module.
        const normalize = (raw: any) =>
          api.normalizeTroopExport(raw, {
            slug: 'orc-raiding-party',
            mirrorBenchmarkScopes: ['world'],
            consumerFlags: {
              world: { slug: 'orc-raiding-party', troopSize: api.troopSizeLabel(raw.system.traits.size.value) }
            }
          });

        const importedId = await api.importCreatureFromCompendium(uuid);
        const first = normalize(await api.exportActorSource(importedId));
        const reimportedId = await api.importActorFromSource(first);
        const second = normalize(await api.exportActorSource(reimportedId));
        return { ids: [importedId, reimportedId], first, second, firstJson: JSON.stringify(first), secondJson: JSON.stringify(second) };
      },
      { uuid: ORC_RAIDING_PARTY, mod: MODULE_ID }
    );
    trash.push(...result.ids);

    expect(result.first.flags.world.creatureData).toEqual({ slug: 'orc-raiding-party', troopSize: 'gargantuan' });
    expect(result.first.flags[MODULE_ID].creatureData).toMatchObject({ createdAt: 0, updatedAt: 0 });
    expect(result.second).toEqual(result.first);
    expect(result.secondJson).toBe(result.firstJson);
  });
});
