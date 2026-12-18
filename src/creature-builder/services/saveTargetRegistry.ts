import type { CreatureSaveTarget, ResolvedSaveTarget } from '../logic/contracts';
import { createCrisprWriter, defaultSaveTarget } from './defaultSaveTarget';

// Registered save targets keyed by id, seeded with CRISPR's built-in default. Consumers add their own
// (e.g. faction folders) via the public API; editCreature() selects which is active per launch. A
// holder (not a prop) so the editor core never has to know which backend persists — it asks the host.
const targets = new Map<string, ResolvedSaveTarget>([[defaultSaveTarget.id, defaultSaveTarget]]);
let activeId = defaultSaveTarget.id;

const WRITES = ['createActor', 'updateActor', 'cloneActor'] as const;

/**
 * Fill in CRISPR's writer for a target that supplies none of the writes. A target that supplies
 * some but not all would split one actor's persistence between two writers, so it is rejected.
 */
export function resolveSaveTarget(target: CreatureSaveTarget): ResolvedSaveTarget {
  const supplied = WRITES.filter((w) => typeof target[w] === 'function');
  if (supplied.length === WRITES.length) return target as ResolvedSaveTarget;
  if (supplied.length > 0) {
    throw new Error(
      `Save target "${target.id}" supplies ${supplied.join(', ')} but not ${WRITES.filter((w) => !supplied.includes(w)).join(', ')}: supply all three writes or none`
    );
  }
  const writer = createCrisprWriter(target);
  return {
    ...target,
    loadCreatureData: target.loadCreatureData ?? writer.loadCreatureData,
    exportActor: target.exportActor ?? writer.exportActor,
    createActor: writer.createActor,
    updateActor: writer.updateActor,
    cloneActor: writer.cloneActor
  };
}

export function registerSaveTarget(target: CreatureSaveTarget): void {
  targets.set(target.id, resolveSaveTarget(target));
}

export function getSaveTarget(id: string): ResolvedSaveTarget | undefined {
  return targets.get(id);
}

export function getActiveSaveTarget(): ResolvedSaveTarget {
  return targets.get(activeId) ?? defaultSaveTarget;
}

/** Select the active target by id; an unknown id falls back to the built-in default. */
export function setActiveSaveTarget(id: string): void {
  activeId = targets.has(id) ? id : defaultSaveTarget.id;
}

/** Test-support: drop consumer registrations and reselect the default. */
export function resetSaveTargets(): void {
  targets.clear();
  targets.set(defaultSaveTarget.id, defaultSaveTarget);
  activeId = defaultSaveTarget.id;
}
