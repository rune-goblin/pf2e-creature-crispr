import type { ActorPF2e, ItemPF2e, NPCPF2e } from 'foundry-pf2e';
import type { EditableCreature } from '../logic/editableCreature';
import type { CreatureSaveTarget, StoredCreatureData } from '../logic/contracts';
import { troopAdjusted } from '../logic/troop';
import { MODULE_ID } from '@/constants';
import { createCreatureActor, cloneCreatureActor, getCreatureData } from './crud';
import { updateCreature, selectSaveStats } from './sync';
import { updateMeleeItems, updateAbilityItems } from './strikes';
import { syncSkillItems, syncNativeSkills, loadedSkillSlugsFromFlag } from './skills';
import { exportCreatureToFile } from './import';

function actorLevel(actorId: string): number | undefined {
  return (game.actors?.get(actorId) as NPCPF2e | undefined)?.system?.details?.level?.value;
}

// Relies on Foundry's toObject() preserving embedded-item order: the ith source item (within a
// filter) maps to the ith clone item.
function buildItemIdMap(
  sourceActor: ActorPF2e,
  cloneActor: ActorPF2e,
  filter: (i: ItemPF2e) => boolean
): Record<string, string> {
  const sourceItems = (sourceActor.items?.contents ?? []).filter(filter);
  const cloneItems = (cloneActor.items?.contents ?? []).filter(filter);
  const map: Record<string, string> = {};
  const len = Math.min(sourceItems.length, cloneItems.length);
  for (let i = 0; i < len; i++) map[sourceItems[i].id] = cloneItems[i].id;
  return map;
}

type Writes = Required<Pick<CreatureSaveTarget, 'loadCreatureData' | 'createActor' | 'updateActor' | 'cloneActor' | 'exportActor'>>;

/**
 * CRISPR's actor writer. A consumer target that leaves the writes to CRISPR gets one bound to its
 * `folderFor` and id: created and cloned actors land in that folder, and their flag names the target.
 * Without a `folderFor`, they land in the "Creature CRISPR" folder.
 */
export function createCrisprWriter(owner: Pick<CreatureSaveTarget, 'id' | 'folderFor'> = { id: MODULE_ID }): Writes {
  const saveTargetId = owner.id === MODULE_ID ? undefined : owner.id;

  return {
    loadCreatureData(actorId: string): StoredCreatureData | undefined {
      return getCreatureData(actorId);
    },

    async createActor(creature: EditableCreature): Promise<string> {
      const folderId = await owner.folderFor?.(creature, { mode: 'create' });
      const { traits, weaknesses } = troopAdjusted(creature);
      return createCreatureActor(creature.name, creature.level, creature.benchmarks, {
        size: creature.size,
        creatureType: creature.creatureType,
        traits,
        portraitImage: creature.portraitImage,
        tokenImage: creature.tokenImage,
        strikes: creature.strikes,
        specialAbilities: creature.specialAbilities,
        immunities: creature.immunities,
        resistances: creature.resistances,
        weaknesses,
        speeds: creature.speeds,
        languages: creature.languages,
        senses: creature.senses,
        folderId,
        saveTargetId
      });
    },

    async updateActor(actorId: string, creature: EditableCreature): Promise<void> {
      await writeCreature(actorId, creature, creature.name, creature.strikes, creature.specialAbilities, saveTargetId);
    },

    async cloneActor(sourceActorId: string, newName: string, creature: EditableCreature): Promise<string> {
      const folderId = await owner.folderFor?.(creature, { mode: 'clone', sourceActorId });
      const newActorId = await cloneCreatureActor(sourceActorId, newName, { folderId, saveTargetId });

      const sourceActor = game.actors?.get(sourceActorId);
      const cloneActor = game.actors?.get(newActorId);
      if (!sourceActor || !cloneActor) throw new Error('Clone succeeded but new actor could not be resolved');

      const strikeMap = buildItemIdMap(sourceActor, cloneActor, (i) => i.type === 'melee');
      const abilityMap = buildItemIdMap(sourceActor, cloneActor, (i) => {
        if (i.type === 'action') return true;
        if (i.type === 'feat' && (i.system as { category?: string }).category === 'creature') return true;
        return false;
      });

      const remappedStrikes = creature.strikes.map((s) => (s.id && strikeMap[s.id] ? { ...s, id: strikeMap[s.id] } : s));
      const remappedAbilities = creature.specialAbilities.map((a) => (a.id && abilityMap[a.id] ? { ...a, id: abilityMap[a.id] } : a));

      await writeCreature(newActorId, creature, newName, remappedStrikes, remappedAbilities, saveTargetId);
      return newActorId;
    },

    async exportActor(actorId: string): Promise<void> {
      await exportCreatureToFile(actorId);
    }
  };
}

// The update path, shared by update and clone (a clone is written over a copy of its source). A
// consumer target's write claims the actor for that target, so an actor it adopted (a cloned
// compendium creature, say) leaves CRISPR's list; CRISPR's own writes keep the actor's owner.
async function writeCreature(
  actorId: string,
  creature: EditableCreature,
  name: string,
  strikes: EditableCreature['strikes'],
  specialAbilities: EditableCreature['specialAbilities'],
  saveTargetId: string | undefined
): Promise<void> {
  const { traits, weaknesses } = troopAdjusted(creature);
  // Read the level before updateCreature rewrites it — the strike sync must know whether this save
  // is a real level change (recompute) or a same-level edit (preserve unedited attack/damage).
  const previousLevel = actorLevel(actorId);
  const levelChanged = previousLevel !== undefined && previousLevel !== creature.level;
  // Read the pre-save flag before updateCreature overwrites it: a flagged actor loads its skills
  // from the flag, so only those slugs are eligible for deletion (lore items / native core skills
  // matched in their own slug space). Undefined => unflagged.
  const preSaveData = getCreatureData(actorId);
  const loadedSkills = preSaveData ? loadedSkillSlugsFromFlag(preSaveData) : undefined;
  await updateCreature(actorId, {
    name,
    level: creature.level,
    benchmarks: creature.benchmarks,
    baseStats: creature.baseStats,
    baseLevel: creature.baseLevel,
    size: creature.size,
    creatureType: creature.creatureType,
    traits,
    portraitImage: creature.portraitImage,
    tokenImage: creature.tokenImage,
    immunities: creature.immunities,
    resistances: creature.resistances,
    weaknesses,
    speeds: creature.speeds,
    languages: creature.languages,
    senses: creature.senses,
    saveTargetId
  });
  await updateMeleeItems(actorId, strikes, creature.level, { levelChanged });
  await updateAbilityItems(actorId, specialAbilities, creature.level);
  // Persist skills from the same stats object D1 selected (verbatim baseStats at baseLevel, else
  // recomputed) — lore skills as lore items, native core skills to _source.system.skills — so a
  // no-op save issues zero skill writes.
  const stats = selectSaveStats(creature.level, creature.benchmarks, creature.baseStats, creature.baseLevel);
  await syncSkillItems(actorId, stats.skills, loadedSkills?.lore);
  await syncNativeSkills(actorId, stats.skills, loadedSkills?.native, { previousLevel, level: creature.level });
}

// CRISPR's built-in save target: the "Creature CRISPR" flat folder + the module's own flag scope.
export const defaultSaveTarget: CreatureSaveTarget & Writes = {
  id: MODULE_ID,
  label: 'Creature CRISPR',
  ...createCrisprWriter()
};
