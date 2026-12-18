// Foundry-free contracts a consuming module implements to extend the editor (custom abilities +
// where/how creatures persist). They live in the kernel so they stay behind the purity gate and
// reach consumers (e.g. ReignMaker) through the same vendoring as the rest of logic/. Interfaces
// use opaque handles (actorId: string, the kernel creature model) — never Foundry types — so the
// implementations stay app-side while the contract stays clean.

import type { CreatureBenchmarks, CreatureStats, TroopSize } from './models';
import type { EditableCreature } from './editableCreature';
import type { TroopAttackTemplate } from './troopActions';

/** A registerable, FE-free ability definition. Shaped to map 1:1 from RM's TroopAbilityDefinition. */
export interface CustomAbilityDefinition {
  slug: string;
  name: string;
  img: string;
  group: string; // provider-defined grouping ("war-action", "army-tactic", …)
  description: string; // HTML; scalable @Damage/@Check macros parsed by the kernel
  actionType: 'action' | 'reaction' | 'free' | 'passive';
  actions?: 1 | 2 | 3;
  traits?: string[];
  referenceUuid?: string; // opaque string; resolution (fromUuid) is host-side if ever needed
  rules?: Array<Record<string, unknown>>; // PF2e rule elements stamped onto the created item (opaque to the kernel)
  /** Marks the entry as the generic form of a troop attack. `description` then documents the pattern
   *  for the picker's preview, but adding it builds the level-appropriate instance (damage lines,
   *  save DC, areas) via buildTroopAttackFromTemplate instead of inserting that prose. */
  template?: TroopAttackTemplate;
}

/** A provider's "Convert to Troop" recipe: overrides layered on CRISPR's default conversion engine.
 *  `levelDelta`/`nameSuffix`/`defaultTroopSize` override the engine defaults; `generateAbilities` is
 *  now *additive* — its output is merged (by name) alongside the engine's own sweep/volley/kit, not a
 *  replacement for them. Consumed identically by the editor (store.convertToTroop) and the headless
 *  convertActorToTroop service via applyTroopConversion. */
export interface TroopConversionRecipe {
  levelDelta?: number;
  nameSuffix?: string;
  defaultTroopSize?: TroopSize;
  generateAbilities?(creature: EditableCreature): CustomAbilityDefinition[];
}

/** Caller-supplied options for the default troop-conversion engine — FE-free, kernel-level. Distinct
 *  from a provider's recipe: these are the per-conversion choices the editor/headless entry points
 *  surface. When both carry the same field (levelDelta, troopSize), the explicit option wins. */
export interface TroopConversionOptions {
  levelDelta?: number;
  troopSize?: TroopSize;
  formUp?: boolean;
  keepStrikes?: boolean;
  sweepName?: string;
  volleyName?: string;
  /** Casters get the Troop Spellcasting passive; true seeds the Steady variant instead. Omitted on
   *  a re-conversion keeps whichever variant the troop already carries. */
  steadySpellcasting?: boolean;
}

export interface AbilityProvider {
  id: string;
  label: string;
  abilities: CustomAbilityDefinition[];
  groups?: { key: string; label: string }[];
  troopConversion?: TroopConversionRecipe;
}

/** Persisted creature blob — the flag SHAPE is shared across targets; the flag SCOPE is per-target. */
export interface StoredCreatureData {
  benchmarks: CreatureBenchmarks;
  baseLevel: number; // level at which the creature was imported/created (the import anchor; never rebased on save)
  // exact stats at baseLevel — written verbatim when level is unchanged. Cleared to undefined after a
  // benchmark edit: reload then recomputes exactly from the stored benchmarks, so absence is correct.
  baseStats?: CreatureStats;
  importedFrom?: string;
  // The consumer save target that owns the actor; absent for CRISPR's own creatures. Keeps a
  // consumer's actors out of CRISPR's creature list though they carry CRISPR's flag.
  saveTargetId?: string;
  createdAt?: number;
  updatedAt?: number;
}

export type SaveMode = 'create' | 'update' | 'clone';

export interface SaveContext {
  mode: SaveMode;
  /** The actor a clone (Save As) was copied from. */
  sourceActorId?: string;
}

/**
 * Everything Foundry/actor-specific the editor delegates. A target either supplies all three writes
 * (`createActor`, `updateActor`, `cloneActor`) and owns persistence outright, or supplies none and
 * CRISPR writes the actor, placing created and cloned actors in the folder `folderFor` returns.
 * Supplying some but not all three is rejected at registration.
 */
export interface CreatureSaveTarget {
  id: string;
  label: string;
  /** Folder id for actors CRISPR creates or clones for this target. Omitted → CRISPR's folder. */
  folderFor?(creature: EditableCreature, context: SaveContext): Promise<string>;
  loadCreatureData?(actorId: string): StoredCreatureData | undefined; // read from the target's flag scope
  createActor?(creature: EditableCreature): Promise<string>; // create in the target's folder + stamp flag
  updateActor?(actorId: string, creature: EditableCreature): Promise<void>;
  cloneActor?(sourceActorId: string, newName: string, creature: EditableCreature): Promise<string>; // Save As
  exportActor?(actorId: string): Promise<void>;
  onAfterSave?(actorId: string, creature: EditableCreature, mode: SaveMode, context: SaveContext): Promise<void>;
}

/** A registered target with its writes filled in, as CRISPR calls it. */
export type ResolvedSaveTarget = CreatureSaveTarget &
  Required<Pick<CreatureSaveTarget, 'createActor' | 'updateActor' | 'cloneActor'>>;
