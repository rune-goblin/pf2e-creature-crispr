import { test, expect, MODULE_ID, BUILDER_ID, openBuilder } from './fixtures/foundry-clients';
import { deleteActors } from './fixtures/creature-ui';

// Level 3, with strikes, abilities and trained skills, so CRISPR's writer has every part to write.
const NOBLE = 'Compendium.pf2e.pathfinder-npc-core.Actor.lSRNLWRwi9Vhfy25';
const TARGET_ID = 'e2e-folder-target';

test.describe('a save target that leaves the writes to CRISPR', () => {
  const trash: string[] = [];
  let folderId = '';

  test.beforeEach(async ({ gmPage }) => {
    folderId = await gmPage.evaluate(
      async ({ mod, targetId }) => {
        const w = window as any;
        const folder = await w.Folder.create({ name: `__e2e_target_${Date.now()}`, type: 'Actor' });
        w.__e2eSaves = { folderCalls: [], afterSave: [] };
        w.game.modules.get(mod).api.registerSaveTarget({
          id: targetId,
          label: 'E2E Folder Target',
          folderFor: async (_creature: unknown, context: unknown) => {
            w.__e2eSaves.folderCalls.push(context);
            return folder.id;
          },
          onAfterSave: async (actorId: string, _creature: unknown, mode: string, context: unknown) => {
            w.__e2eSaves.afterSave.push({ actorId, mode, context });
          }
        });
        return folder.id as string;
      },
      { mod: MODULE_ID, targetId: TARGET_ID }
    );
  });

  test.afterEach(async ({ gmPage }) => {
    await deleteActors(gmPage, trash.splice(0));
    await gmPage.evaluate((id) => (window as any).game.folders.get(id)?.delete(), folderId);
  });

  test('a created creature lands in the target folder, keeps its owner through a rescale and stays out of the list', async ({ gmPage }) => {
    const result = await gmPage.evaluate(
      async ({ uuid, mod, targetId }) => {
        const w = window as any;
        const api = w.game.modules.get(mod).api;
        const sourceId = await api.importCreatureFromCompendium(uuid);
        const copyOf = () => {
          const creature = api.getEditableCreature(sourceId);
          delete creature.actorId;
          return creature;
        };
        const stamp = Date.now();
        const composedCreature = { ...copyOf(), name: `__e2e_composed_${stamp}` };
        const createdId = await api.saveEditableCreature(composedCreature, { saveTargetId: targetId });
        const defaultId = await api.saveEditableCreature({ ...copyOf(), name: `__e2e_default_${stamp}` }, { saveTargetId: mod });
        const snapshot = (id: string) => {
          const actor = w.game.actors.get(id);
          return {
            folder: actor.folder?.id as string | undefined,
            owner: actor.getFlag(mod, 'creatureData')?.saveTargetId as string | undefined,
            level: actor.system.details.level.value as number,
            hp: actor.system.attributes.hp.max as number,
            ac: actor.system.attributes.ac.value as number,
            items: (actor.items.contents as any[]).map((i) => `${i.type}:${i.name}`).sort()
          };
        };
        const created = snapshot(createdId);
        const viaDefault = snapshot(defaultId);
        await api.rescaleActorToLevel(createdId, 8, { saveTargetId: targetId });
        return {
          ids: [sourceId, createdId, defaultId],
          createdId,
          name: composedCreature.name as string,
          created,
          viaDefault,
          rescaled: snapshot(createdId),
          saves: structuredClone(w.__e2eSaves)
        };
      },
      { uuid: NOBLE, mod: MODULE_ID, targetId: TARGET_ID }
    );
    trash.push(...result.ids);

    expect(result.created.folder).toBe(folderId);
    expect(result.created.owner).toBe(TARGET_ID);
    expect(result.viaDefault.owner).toBeUndefined();
    const { level, hp, ac, items } = result.viaDefault;
    expect(result.created).toMatchObject({ level, hp, ac, items });
    expect(result.rescaled.folder).toBe(folderId);
    expect(result.rescaled.owner).toBe(TARGET_ID);
    expect(result.rescaled.level).toBe(8);
    expect(result.rescaled.hp).toBeGreaterThan(result.created.hp);
    expect(result.saves.folderCalls).toEqual([{ mode: 'create' }]);
    expect(result.saves.afterSave).toEqual([
      { actorId: result.createdId, mode: 'create', context: { mode: 'create' } },
      { actorId: result.createdId, mode: 'update', context: { mode: 'update' } }
    ]);

    await openBuilder(gmPage);
    const rows = gmPage.locator(`#${BUILDER_ID} .creatures-table tbody tr`);
    await expect(rows.first()).toBeVisible();
    await expect(rows.filter({ hasText: result.name })).toHaveCount(0);
  });

  test('a rescale through the target claims an imported creature and takes it out of the list', async ({ gmPage }) => {
    const result = await gmPage.evaluate(
      async ({ uuid, mod, targetId, folder }) => {
        const w = window as any;
        const api = w.game.modules.get(mod).api;
        const id = await api.importCreatureFromCompendium(uuid);
        // A consumer adopts a creature into its own folder; one left in CRISPR's folder stays listed.
        await w.game.actors.get(id).update({ name: `__e2e_claimed_${Date.now()}`, folder });
        const ownerBefore = w.game.actors.get(id).getFlag(mod, 'creatureData')?.saveTargetId;
        await api.rescaleActorToLevel(id, 5, { saveTargetId: targetId });
        const actor = w.game.actors.get(id);
        return {
          id,
          name: actor.name as string,
          ownerBefore,
          ownerAfter: actor.getFlag(mod, 'creatureData')?.saveTargetId,
          level: actor.system.details.level.value
        };
      },
      { uuid: NOBLE, mod: MODULE_ID, targetId: TARGET_ID, folder: folderId }
    );
    trash.push(result.id);

    expect(result.ownerBefore).toBeUndefined();
    expect(result.ownerAfter).toBe(TARGET_ID);
    expect(result.level).toBe(5);

    await openBuilder(gmPage);
    const rows = gmPage.locator(`#${BUILDER_ID} .creatures-table tbody tr`);
    await expect(rows.first()).toBeVisible();
    await expect(rows.filter({ hasText: result.name })).toHaveCount(0);
  });

  test('Save As in the editor clones into the target folder and names the source', async ({ gmPage }) => {
    const sourceId = await gmPage.evaluate(
      async ({ uuid, mod, targetId }) => {
        const w = window as any;
        const api = w.game.modules.get(mod).api;
        const importedId = await api.importCreatureFromCompendium(uuid);
        const creature = api.getEditableCreature(importedId);
        delete creature.actorId;
        creature.name = `__e2e_clone_source_${Date.now()}`;
        const id = await api.saveEditableCreature(creature, { saveTargetId: targetId });
        await w.game.actors.get(importedId).delete();
        w.__e2eSaves = { folderCalls: [], afterSave: [] };
        api.editCreature({ actorId: id, saveTargetId: targetId });
        return id as string;
      },
      { uuid: NOBLE, mod: MODULE_ID, targetId: TARGET_ID }
    );
    trash.push(sourceId);

    const win = gmPage.locator(`#${BUILDER_ID}`);
    await win.getByRole('button', { name: 'Save As...' }).click();
    const copyName = `__e2e_clone_copy_${Date.now()}`;
    await gmPage.locator('#save-as-name').fill(copyName);
    await gmPage.getByRole('button', { name: 'Save Copy' }).click();
    // The dialog closes once the save, onAfterSave included, has finished.
    await expect(gmPage.locator('#save-as-name')).toBeHidden();
    const result = await gmPage.evaluate(
      ({ name, mod }) => {
        const w = window as any;
        const copy = w.game.actors.getName(name);
        return {
          copyId: copy.id as string,
          folder: copy.folder?.id as string | undefined,
          owner: copy.getFlag(mod, 'creatureData')?.saveTargetId as string | undefined,
          saves: structuredClone(w.__e2eSaves)
        };
      },
      { name: copyName, mod: MODULE_ID }
    );
    trash.push(result.copyId);

    expect(result.folder).toBe(folderId);
    expect(result.owner).toBe(TARGET_ID);
    expect(result.saves.folderCalls).toEqual([{ mode: 'clone', sourceActorId: sourceId }]);
    expect(result.saves.afterSave).toEqual([
      { actorId: result.copyId, mode: 'clone', context: { mode: 'clone', sourceActorId: sourceId } }
    ]);
  });
});
