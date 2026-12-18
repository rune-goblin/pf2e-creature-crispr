# ReignMaker as an API consumer: Phase 0

Status: in progress, 2026-12-18.

ReignMaker stops vendoring `creature-builder/logic` and reaches CRISPR only through
`game.modules.get('pf2e-creature-crispr').api`, taking CRISPR's types from a tag-pinned GitHub
devDependency (`import type` only). ReignMaker's side: `pf2e-reignmaker/docs/plans/crispr-as-dependency.md`.
This plan is Phase 0: everything ReignMaker still computes with the vendored kernel becomes an API call.

## Steps

1. **Types entry.** `logic/api.ts` declares `CrisprApi` (the runtime API's shape) and re-exports
   the contracts and model types consumers name. `package.json` `exports["./api"].types` points at
   it. `logic/` purity covers it. `docs/api/README.md` stops telling consumers to vendor.
2. **Save-target composition.** A target that supplies none of `createActor`/`updateActor`/
   `cloneActor` gets CRISPR's own writer, placing new and cloned actors in the folder its
   `folderFor(creature, context)` returns. Supplying some but not all three throws at registration.
   `onAfterSave` receives a `SaveContext` carrying `sourceActorId` for clones.
3. **Rescale preview.** The actor readers take a document instead of a world-actor id, so a
   compendium actor loads as an `EditableCreature`. `previewCreatureAtLevel(actor, level)` runs the
   rescale computation and returns level, HP, AC and each strike's attack and damage, writing nothing.
4. **Ability audit.** `auditAbility(description, level)` and `TROOP_TARGET_TIER` on the API.
5. **Troop export.** `normalizeTroopExport(raw, opts)` and `troopSizeLabel` on the API, pure. The
   consumer's flags derive from the raw source, so the consumer calls `exportActorSource` and
   normalizes the result; CRISPR still performs every transformation.
6. **Release.** Version bump, API docs with version gates, `npm run check`, `npm test`, e2e. The
   release carries the template-grammar change (`ability-scaling-code-health.md`), so ReignMaker
   must release against it.

Each step ships with its tests; e2e specs drive the public API in a real world.

## Findings

- **pf2e 8.7 untrained skills (fixed).** pf2e 8.7 prepares every core skill with a `base`, so
  `extractSkillsFromActor` read untrained skills as authored and every save wrote them.
  `rescale-api.spec.ts` caught it.
- **Zero-edit save writes pf2e defaults (open).** pf2e 8.7.2's compendium sources omit empty
  `attributes.immunities`/`resistances`/`weaknesses`, `details.creatureType` and default sense
  `acuity`; a zero-edit save writes them back. No gameplay effect, but
  `export-roundtrip.spec.ts:64` stays red until saves skip values equal to pf2e's defaults.
