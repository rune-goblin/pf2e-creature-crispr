// The kernel's surface, and the package's `./logic` entry. Everything reachable stays Foundry-free
// (logicPurity.test.ts). A module's shipped code takes types from `./api` and behaviour from the runtime
// API; its dev tools and tests may import this entry as TypeScript source.
export * from './models';
export * from './editableCreature';
export * from './contracts';
export * from './customAbility';
export * from './troop';
export * from './troopBenchmarks';
export * from './troopActions';
export * from './creatureStatTables';
export * from './spellSlotTables';
export * from './iwrTypes';
export * from './abilityScaling';
export * from './abilityAudit';
export * from './troopExport';

// Defined identically in creatureStatTables and abilityBenchmarks (re-exported by abilityScaling);
// name one explicitly so the star-exports above don't resolve it ambiguously.
export { parseDiceFormulaAverage } from './abilityScaling';
export * from './strikeDamage';
