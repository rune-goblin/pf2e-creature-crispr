// The runtime API's shape, published to consumers as the package's types-only entry
// (`pf2e-creature-crispr/api`). Consumers import types from here and call the live object at
// `game.modules.get('pf2e-creature-crispr').api`; no CRISPR code enters their bundle.
import type { AbilityProvider, CreatureSaveTarget, TroopConversionOptions } from './contracts';
import type { EditableCreature } from './editableCreature';
import type { DamageModifier, TroopSize } from './models';
import type { AuditedAbility } from './abilityAudit';
import type { TierLabel } from './abilityTiers';
import type { NormalizeTroopExportOptions } from './troopExport';

export type * from './contracts';
export type * from './editableCreature';
export type * from './models';
export type * from './iwrTypes';
export type * from './abilityAudit';
export type { TierLabel, TierVerdict } from './abilityTiers';
export type { TroopAttackLine } from './troopBenchmarks';
export type { NormalizeTroopExportOptions } from './troopExport';

export interface EditCreatureOptions {
  actorId?: string; // edit this actor; omitted → start a new creature
  saveTargetId?: string; // persistence backend; omitted → CRISPR's built-in default
  abilityProviderIds?: string[]; // providers to surface in the picker; omitted → all registered, [] → none
}

export interface BestiaryEntry {
  uuid: string;
  name: string;
  level: number;
  remaster: boolean;
  traits: string[];
  source: string;
}

export interface BestiaryFilterOptions {
  search?: string;
  includeLegacy?: boolean; // include pre-remaster content (default: false)
}

export interface CreaturePreviewStrike {
  name: string;
  attackBonus: number;
  damageRolls: { formula: string; damageType: string; category?: string }[];
}

/** What a rescale to `level` would write, as previewCreatureAtLevel reports it. */
export interface CreaturePreview {
  level: number;
  hp: number;
  ac: number;
  strikes: CreaturePreviewStrike[];
  resistances: DamageModifier[];
  weaknesses: DamageModifier[];
}

/** An actor document as Foundry hands it over; typed loosely so the entry stays Foundry-free. */
export type ActorDocument = { uuid: string; type: string };

export interface CrisprApi {
  version: string;
  open: () => void;
  editCreature: (opts?: EditCreatureOptions) => void;
  registerAbilityProvider: (provider: AbilityProvider) => void;
  registerSaveTarget: (target: CreatureSaveTarget) => void;
  // Dev-time creature-library flow: search → import → convertActorToTroop (or applyTroopToActor) →
  // export (see docs/api/README.md). searchBestiary self-initializes the index, so it can be called cold.
  searchBestiary: (options?: BestiaryFilterOptions, limit?: number) => Promise<BestiaryEntry[]>;
  importCreatureFromCompendium: (uuid: string) => Promise<string>;
  // Create a CRISPR-managed world NPC from a submitted actor source (rejects non-npc), then get it
  // as an EditableCreature, mutate, and saveEditableCreature — the full external-client loop without
  // ever driving the editor UI. importCreatureFromActor marks an already-present world actor managed.
  importActorFromSource: (source: Record<string, unknown>) => Promise<string>;
  importCreatureFromActor: (actorId: string, opts?: { moveToFolder?: boolean }) => Promise<string>;
  getEditableCreature: (actorId: string, opts?: { saveTargetId?: string }) => EditableCreature;
  saveEditableCreature: (creature: EditableCreature, opts?: { saveTargetId?: string }) => Promise<string>;
  applyTroopToActor: (actorId: string, opts?: { troopSize?: TroopSize; formUp?: boolean }) => Promise<string>;
  // Fully-automated Convert to Troop: runs CRISPR's default conversion engine (level bump + size +
  // generated sweep/volley + glossary kit) headlessly, so a consumer never has to drive the editor UI.
  // The conversion options (formation size, level delta, Form Up, keep strikes, ability name overrides)
  // are the same the editor surfaces; `providerId`/`saveTargetId` pick the recipe override and save target.
  convertActorToTroop: (
    actorId: string,
    opts?: { providerId?: string; saveTargetId?: string } & TroopConversionOptions
  ) => Promise<string>;
  // Headless level rescale — the editor's level stepper without the UI. Needed because the troop
  // conversion's level bump is once-only and skips already-troop actors, so an imported published
  // troop that should sit at a different level is moved with this.
  rescaleActorToLevel: (actorId: string, level: number, opts?: { saveTargetId?: string }) => Promise<string>;
  // What rescaleActorToLevel would write, without writing: a world or compendium actor, by document or
  // UUID, so a picker can show a creature at the level it will be used at before importing it.
  previewCreatureAtLevel: (
    actor: ActorDocument | string,
    level: number,
    opts?: { saveTargetId?: string }
  ) => Promise<CreaturePreview>;
  // The scaling audit of one ability description at `level`: every damage, persistent and healing
  // line with its tier verdict, every check DC, and anything the parser cannot read.
  auditAbility: (description: string, level: number) => AuditedAbility;
  // The tier an on-benchmark troop attack line reads at.
  troopTargetTier: TierLabel;
  exportActorSource: (actorId: string) => Promise<Record<string, unknown>>;
  // exportActorSource output → a committed troop-source document: volatile state stripped,
  // timestamps zeroed, CRISPR's flag canonical, the caller's consumer flags composed in.
  normalizeTroopExport: (raw: Record<string, unknown>, opts: NormalizeTroopExportOptions) => Record<string, unknown>;
  // A pf2e size value ('lg', 'huge', …) → the troop size label CRISPR records.
  troopSizeLabel: (sizeValue: string | undefined) => string | undefined;
  exportActorSourceToFile: (actorId: string) => Promise<void>;
}
