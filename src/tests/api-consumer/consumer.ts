// Compiled by tsconfig.api-consumer.json: imports the package's `./api` entry by name, the way a
// consumer module does, with no Foundry types in scope.
import type {
  AbilityProvider,
  CreatureSaveTarget,
  CrisprApi,
  CustomAbilityDefinition,
  EditableCreature,
  SpecialAbility,
  TroopSize
} from 'pf2e-creature-crispr/api';

declare const api: CrisprApi;

export async function rescaleTroop(actorId: string, level: number): Promise<string> {
  const creature: EditableCreature = api.getEditableCreature(actorId);
  const size: TroopSize | undefined = creature.troopSize;
  const abilities: SpecialAbility[] = creature.specialAbilities;
  void size;
  void abilities;
  return api.rescaleActorToLevel(actorId, level);
}

export type ConsumerContracts = [AbilityProvider, CreatureSaveTarget, CustomAbilityDefinition];
