import type { NPCPF2e } from 'foundry-pf2e';
import { getDefaultBenchmarks } from '../logic/models';
import { calculateCreatureStats } from '../logic/creatureStatTables';
import { TROOP_TRAIT } from '../logic/troop';
import type { CreatureActorData } from './types';
import type { StoredCreatureData } from '../logic/contracts';
import { ensureCreatureFolder, requireActor } from './folderManager';
import { logger } from './logger';
import { readActorStatsAndBenchmarks } from './actorStatsExtractor';
import {
  getSpeedsFromActor,
  getSensesFromActor,
  getLanguagesFromActor,
  getImmunitiesFromActor,
  getResistancesFromActor,
  getWeaknessesFromActor
} from './actorQueries';
import { addBenchmarkFlagsToMeleeItems, addBenchmarkFlagsToAbilityItems } from './strikes';
import { addBenchmarkFlagsToSpellcastingEntries } from './spells';
import { CREATURE_FLAG, CREATURE_DATA_KEY } from './constants';
import { canonicalizeItemOrder, type OrderableItemSource } from './canonicalItemOrder';

/**
 * The shared import tail: back-solve the actor's benchmarks/baseStats, stamp per-item benchmark
 * flags, and write the CRISPR data flag. Every import path (existing actor, submitted source,
 * compendium) ends here so they mark an actor CRISPR-managed identically.
 */
async function stampCrisprManaged(actor: NPCPF2e, importedFrom: string): Promise<void> {
  const level = actor.system?.details?.level?.value ?? 1;
  const { baseStats, benchmarks } = readActorStatsAndBenchmarks(actor, level);

  await addBenchmarkFlagsToMeleeItems(actor, level);
  await addBenchmarkFlagsToAbilityItems(actor, level);
  await addBenchmarkFlagsToSpellcastingEntries(actor, level);

  await actor.setFlag(CREATURE_FLAG, CREATURE_DATA_KEY, {
    benchmarks,
    baseLevel: level,
    baseStats,
    importedFrom,
    createdAt: Date.now(),
    updatedAt: Date.now()
  });
}

/**
 * Import an existing world actor: back-solve its benchmarks and mark it CRISPR-managed.
 * Membership is the `creatureData` flag, so the actor stays wherever it lives — pass
 * `moveToFolder` only for the explicit "Move to CRISPR folder" action.
 */
export async function importCreatureFromActor(
  actorId: string,
  { moveToFolder = false }: { moveToFolder?: boolean } = {}
): Promise<string> {
  const actor = game.actors?.get(actorId) as NPCPF2e | undefined;
  if (!actor) throw new Error(`Actor not found: ${actorId}`);

  if (moveToFolder) {
    const folderId = await ensureCreatureFolder();
    await actor.update({ folder: folderId });
  }
  await stampCrisprManaged(actor, actor.name ?? 'Imported');

  logger.info(`Added actor to CRISPR: ${actor.name}`);
  return actor.id;
}

/**
 * Import a submitted actor source (the API's create-from-source path): reject non-NPC sources,
 * strip any `_id` so Foundry mints a fresh one, `Actor.create`, then the same CRISPR stamping the
 * other import paths use. Resolves to the new actor id.
 */
export async function importActorFromSource(source: Record<string, unknown>): Promise<string> {
  if (source?.type !== 'npc') {
    throw new Error(`importActorFromSource: source must be an NPC (got "${String(source?.type ?? 'unknown')}")`);
  }

  const data = { ...source };
  delete data._id;

  const actor = (await Actor.create(data as any)) as NPCPF2e | null;
  if (!actor) throw new Error('importActorFromSource: Actor.create returned no actor');

  // An exported CRISPR actor carries its creature data: its benchmarks, base level and provenance
  // are canonical, and back-solving would replace them with the current level's reading.
  const carried = actor.getFlag(CREATURE_FLAG, CREATURE_DATA_KEY) as StoredCreatureData | undefined;
  if (carried) {
    await actor.setFlag(CREATURE_FLAG, CREATURE_DATA_KEY, { ...carried, createdAt: Date.now(), updatedAt: Date.now() });
  } else {
    await stampCrisprManaged(actor, actor.name ?? 'Imported');
  }

  logger.info(`Imported actor from source: ${actor.name}`);
  return actor.id;
}

/** Import a compendium NPC via Foundry's importFromCompendium (preserves embedded items). */
export async function importCreatureFromCompendium(uuid: string): Promise<string> {
  // fromUuidSync returns a broad document|index union; we read only the two locator fields.
  const indexData = fromUuidSync(uuid) as { pack?: string; _id?: string } | null;
  if (!indexData?.pack || !indexData?._id) {
    throw new Error(`Invalid compendium UUID: ${uuid}`);
  }

  const packCollection = game.packs.get(indexData.pack, { strict: true });
  const worldCollection = game.collections.get(packCollection.documentName, { strict: true });

  const folderId = await ensureCreatureFolder();

  // Force keepId: false — in v14 the default flipped to true, which silently routes to the
  // "replace existing" path when a compendium _id collides with a world doc (common for legacy
  // bestiary entries duplicated across packs), so no new creature would appear.
  const actor = (await worldCollection.importFromCompendium(
    packCollection,
    indexData._id,
    { folder: folderId },
    { renderSheet: false, keepId: false }
  )) as NPCPF2e | null;

  if (!actor) throw new Error('Failed to import actor from compendium');
  if (actor.type !== 'npc') {
    await actor.delete();
    throw new Error(`Entry is not an NPC: ${actor.type}`);
  }

  await stampCrisprManaged(actor, `${actor.name} (Compendium)`);

  logger.info(`Imported from compendium: ${actor.name}`);
  return actor.id;
}

/**
 * Assemble the benchmark/stat snapshot for an actor. Beyond benchmarks/stats, this carries every
 * non-benchmark attribute the editor holds verbatim — movement speeds, senses, languages, IWR —
 * because a consumer rebuilding from the snapshot has no other source for them. Omitting any of
 * these silently loses it on round-trip (the bug that dropped a creature's Speed to the default).
 * `timestamp` is injected so the pure assembly stays testable (no `Date.now()` inside).
 */
export function buildCreatureSnapshot(actorId: string, timestamp: number): Record<string, unknown> {
  const actor = game.actors?.get(actorId) as NPCPF2e | undefined;
  if (!actor) throw new Error(`Actor not found: ${actorId}`);

  const creatureData = actor.getFlag(CREATURE_FLAG, CREATURE_DATA_KEY) as CreatureActorData | undefined;
  const level = actor.system?.details?.level?.value ?? 1;
  const benchmarks = creatureData?.benchmarks || getDefaultBenchmarks();
  const stats = calculateCreatureStats(level, benchmarks);

  return {
    name: actor.name,
    level,
    creatureType: (actor.system?.details as { creatureType?: string }).creatureType || 'creature',
    size: actor.system?.traits?.size?.value || 'medium',
    traits: actor.system?.traits?.value || [],
    benchmarks,
    stats,
    speeds: getSpeedsFromActor(actorId),
    senses: getSensesFromActor(actorId),
    languages: getLanguagesFromActor(actorId),
    immunities: getImmunitiesFromActor(actorId),
    resistances: getResistancesFromActor(actorId),
    weaknesses: getWeaknessesFromActor(actorId),
    portraitImage: actor.img,
    tokenImage: actor.prototypeToken?.texture?.src,
    exportedAt: timestamp
  };
}

/** Export a creature's benchmark/stat snapshot to a JSON file. */
export async function exportCreatureToFile(actorId: string): Promise<void> {
  const snapshot = buildCreatureSnapshot(actorId, Date.now());
  await saveJsonToFile(JSON.stringify(snapshot, null, 2), `${slugFilename(String(snapshot.name))}.json`);
}

/**
 * Full actor source for packaging into a consumer's compendium: `system`, `items`,
 * `prototypeToken`, `img` and flags — the CRISPR flag kept, so a shipped actor stays
 * CRISPR-editable when reimported. `toObject()` yields the whole source; don't hand-assemble.
 *
 * `items` is re-emitted in canonical order. Foundry's embedded-item order is unstable across
 * builds (see `canonicalItemOrder`), and consumers commit this export as source-of-truth JSON.
 */
export async function exportActorSource(actorId: string): Promise<Record<string, unknown>> {
  const actor = requireActor(actorId);
  const source = actor.toObject() as Record<string, unknown>;

  if (Array.isArray(source.items)) {
    source.items = canonicalizeItemOrder(source.items as OrderableItemSource[]);
  }

  // A converted troop is a differentiated *copy* of a source compendium doc (import minted a fresh world
  // id + `importedFrom` provenance; conversion added the `troop` trait). Packaging it into a compendium
  // with keepId would collide with that still-present source doc, so mint a fresh id — provenance stays.
  const traits = ((actor as unknown as NPCPF2e).system?.traits?.value ?? []) as string[];
  const creatureData = actor.getFlag(CREATURE_FLAG, CREATURE_DATA_KEY) as CreatureActorData | undefined;
  if (traits.includes(TROOP_TRAIT) && creatureData?.importedFrom) {
    source._id = foundry.utils.randomID();
  }
  return source;
}

export async function exportActorSourceToFile(actorId: string): Promise<void> {
  const source = await exportActorSource(actorId);
  const jsonString = JSON.stringify(source, null, 2);
  await saveJsonToFile(jsonString, `${slugFilename(String(source.name ?? actorId))}.json`);
}

function slugFilename(name: string): string {
  return name
    .toLowerCase()
    .replace(/[^a-z0-9]/g, '-')
    .replace(/-+/g, '-')
    .replace(/^-|-$/g, '');
}

async function saveJsonToFile(jsonString: string, filename: string): Promise<void> {
  if ('showSaveFilePicker' in window) {
    try {
      const handle = await (window as any).showSaveFilePicker({
        suggestedName: filename,
        types: [{ description: 'JSON Files', accept: { 'application/json': ['.json'] } }]
      });
      const writable = await handle.createWritable();
      await writable.write(jsonString);
      await writable.close();
      return;
    } catch (err) {
      // User cancelled the picker — not an error worth surfacing.
      if ((err as { name?: string }).name === 'AbortError') return;
    }
  }

  const blob = new Blob([jsonString], { type: 'application/json' });
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  link.download = filename;
  link.click();
  URL.revokeObjectURL(url);
}
