import './styles.css';
import './creature-builder/styles/variables.css';
import './creature-builder/styles/form-controls.css';
import './creature-builder/styles/app-shell.css';
import { MODULE_ID } from './constants';
import { editCreature, openEditor } from './creature-builder/editorLaunch';
import {
  registerAbilityProvider,
  registerSaveTarget,
  searchBestiary,
  importCreatureFromCompendium,
  importCreatureFromActor,
  importActorFromSource,
  getEditableCreature,
  saveEditableCreature,
  applyTroopToActor,
  convertActorToTroop,
  rescaleActorToLevel,
  previewCreatureAtLevel,
  exportActorSource,
  exportActorSourceToFile
} from './creature-builder/services';
import type { CrisprApi } from './creature-builder/logic/api';
import { auditAbility } from './creature-builder/logic/abilityAudit';
import { TROOP_TARGET_TIER } from './creature-builder/logic/abilityTiers';
import { normalizeTroopExport, troopSizeLabel } from './creature-builder/logic/troopExport';

Hooks.once('init', () => {
  console.log(`${MODULE_ID} | init`);
});

Hooks.once('ready', () => {
  const module = game.modules.get(MODULE_ID);
  const version = module?.version ?? '0.0.0';
  const api: CrisprApi = {
    version,
    open: openEditor,
    editCreature,
    registerAbilityProvider,
    registerSaveTarget,
    searchBestiary,
    importCreatureFromCompendium,
    importActorFromSource,
    importCreatureFromActor,
    getEditableCreature,
    saveEditableCreature,
    applyTroopToActor,
    convertActorToTroop,
    rescaleActorToLevel,
    previewCreatureAtLevel,
    auditAbility,
    troopTargetTier: TROOP_TARGET_TIER,
    exportActorSource,
    normalizeTroopExport,
    troopSizeLabel,
    exportActorSourceToFile
  };
  // `api` is the Foundry convention for a public API, but isn't a typed field on Module.
  if (module) (module as { api?: CrisprApi }).api = api;
  console.log(`${MODULE_ID} | ready (v${version})`);
});

// GM-only launch button at the top of the Actors sidebar. The public API
// `game.modules.get(MODULE_ID).api.open()` opens the same window without it.
Hooks.on('renderActorDirectory', (...args: unknown[]) => {
  if (!game.user?.isGM) return;
  const html = args[1];
  const root = html instanceof HTMLElement ? html : (html as { 0?: HTMLElement } | undefined)?.[0];
  if (!root || root.querySelector('.creature-crispr-launch')) return;

  const button = document.createElement('button');
  button.type = 'button';
  button.className = 'creature-crispr-launch';
  button.innerHTML = '<i class="fa-solid fa-dna"></i> Creature CRISPR';
  button.addEventListener('click', () => openEditor());

  const header = root.querySelector('.directory-header') ?? root;
  header.prepend(button);
});
