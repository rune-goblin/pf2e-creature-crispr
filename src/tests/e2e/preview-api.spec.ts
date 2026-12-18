import { test, expect, MODULE_ID } from './fixtures/foundry-clients';
import { deleteActors } from './fixtures/creature-ui';

const ORC_RAIDING_PARTY = 'Compendium.pf2e.battlecry-bestiary.Actor.pC7oMxW93OArImq9'; // level 5 troop, no strikes
const NOBLE = 'Compendium.pf2e.pathfinder-npc-core.Actor.lSRNLWRwi9Vhfy25'; // level 3, strikes with extra damage

// The preview must report exactly what the rescale writes, so each test previews a compendium actor,
// then imports and rescales it, and compares the two.
async function previewThenRescale(gmPage: import('@playwright/test').Page, uuid: string, level: number) {
  return gmPage.evaluate(
    async ({ uuid, level, mod }) => {
      const w = window as any;
      const api = w.game.modules.get(mod).api;
      const actorCount = w.game.actors.size;
      const fromUuid = await api.previewCreatureAtLevel(uuid, level);
      const fromDocument = await api.previewCreatureAtLevel(await w.fromUuid(uuid), level);
      const actorsAfterPreview = w.game.actors.size;

      const id = await api.importCreatureFromCompendium(uuid);
      await api.rescaleActorToLevel(id, level);
      const actor = w.game.actors.get(id);
      // Stored source, as the rescale wrote it: pf2e reformats damage formulas when it prepares data.
      const source = actor._source;
      const iwr = (list: any[] = []) =>
        list.map((m) => ({ type: m.type, value: m.value })).sort((a, b) => a.type.localeCompare(b.type));
      const written = {
        level: source.system.details.level.value,
        hp: source.system.attributes.hp.max,
        ac: source.system.attributes.ac.value,
        strikes: (source.items as any[])
          .filter((i) => i.type === 'melee')
          .map((i) => ({
            name: i.name,
            attackBonus: i.system.bonus.value,
            damageRolls: Object.values(i.system.damageRolls).map((r: any) => ({
              formula: r.damage,
              damageType: r.damageType,
              ...(r.category ? { category: r.category } : {})
            }))
          })),
        resistances: iwr(source.system.attributes.resistances),
        weaknesses: iwr(source.system.attributes.weaknesses)
      };
      const project = (p: any) => ({ ...p, resistances: iwr(p.resistances), weaknesses: iwr(p.weaknesses) });
      return {
        id,
        written,
        fromUuid: project(fromUuid),
        fromDocument: project(fromDocument),
        actorCount,
        actorsAfterPreview
      };
    },
    { uuid, level, mod: MODULE_ID }
  );
}

test.describe('previewCreatureAtLevel API', () => {
  const trash: string[] = [];

  test.afterEach(async ({ gmPage }) => {
    await deleteActors(gmPage, trash.splice(0));
  });

  test('a compendium troop previews the stats its rescale writes, and the preview writes nothing', async ({ gmPage }) => {
    const result = await previewThenRescale(gmPage, ORC_RAIDING_PARTY, 10);
    trash.push(result.id);

    expect(result.actorsAfterPreview).toBe(result.actorCount);
    expect(result.written.level).toBe(10);
    expect(result.fromUuid).toEqual(result.written);
    expect(result.fromDocument).toEqual(result.written);
  });

  test('a creature previews each strike\'s attack and damage rolls as its rescale writes them', async ({ gmPage }) => {
    const result = await previewThenRescale(gmPage, NOBLE, 8);
    trash.push(result.id);

    expect(result.written.strikes.length).toBeGreaterThan(0);
    expect(result.fromUuid).toEqual(result.written);
    expect(result.fromDocument).toEqual(result.written);
  });
});
