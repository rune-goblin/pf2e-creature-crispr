import type { NPCPF2e } from 'foundry-pf2e';
import type { ActorDocument, CreaturePreview } from '../logic/api';
import { selectSaveStats } from '../logic/creatureStatTables';
import type { DamageRollSource } from '../logic/strikeDamage';
import { rescaleCreatureIwr } from '../logic/troop';
import { dropPlaceholderStrikes, loadCreatureFromActor } from './editorHost';
import { defaultSaveTarget } from './defaultSaveTarget';
import { getSaveTarget } from './saveTargetRegistry';
import { strikeValuesAtLevel } from './strikes';

async function resolveNpc(actor: ActorDocument | string): Promise<NPCPF2e> {
  const doc = typeof actor === 'string' ? await fromUuid(actor) : actor;
  if (!(doc instanceof Actor) || doc.type !== 'npc') {
    throw new Error(`previewCreatureAtLevel: not an NPC actor (${typeof actor === 'string' ? actor : actor?.uuid})`);
  }
  return doc as NPCPF2e;
}

/**
 * What {@link rescaleActorToLevel} would write, computed and returned without writing. Accepts a world
 * or compendium actor (document or UUID), so a picker can preview a creature before importing it.
 */
export async function previewCreatureAtLevel(
  actorRef: ActorDocument | string,
  level: number,
  opts: { saveTargetId?: string } = {}
): Promise<CreaturePreview> {
  if (!Number.isFinite(level)) {
    throw new Error(`previewCreatureAtLevel: level must be a finite number (${level})`);
  }
  const actor = await resolveNpc(actorRef);
  const target = (opts.saveTargetId && getSaveTarget(opts.saveTargetId)) || defaultSaveTarget;
  const creature = loadCreatureFromActor(actor, target);
  dropPlaceholderStrikes(creature);

  const next = Math.max(-1, Math.min(24, Math.round(level)));
  const levelChanged = next !== creature.level;
  rescaleCreatureIwr(creature, creature.level, next);
  const stats = selectSaveStats(next, creature.benchmarks, creature.baseStats, creature.baseLevel);

  return {
    level: next,
    hp: stats.hp,
    ac: stats.ac,
    strikes: creature.strikes.map((strike) => {
      const item = actor.items.get(strike.id!);
      const existingRolls = ((item?.system as { damageRolls?: unknown })?.damageRolls ?? {}) as Record<string, DamageRollSource>;
      const { attackBonus, composed } = strikeValuesAtLevel(strike, next, existingRolls, levelChanged);
      return {
        name: strike.name,
        attackBonus: attackBonus ?? strike.attackBonus,
        damageRolls: Object.values(composed.rolls).map((roll) => ({
          // composeDamageRolls sets both on every roll it emits.
          formula: roll.damage as string,
          damageType: roll.damageType as string,
          ...(roll.category ? { category: roll.category } : {})
        }))
      };
    }),
    weaknesses: creature.weaknesses,
    resistances: creature.resistances
  };
}
