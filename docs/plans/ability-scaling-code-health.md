# `abilityScaling.ts` Code Health refactor

**Audience:** a CRISPR session with no other context. Everything needed is restated here.
**Requested by:** Mark, 2026-12-17, after CodeScene ranked this file the project's worst hotspot.
**Execution mode:** wave by wave, via the loop in §Execution protocol, with a Code Health measurement
after every wave.
**Target:** every file that ends up holding code from `abilityScaling.ts` scores **≥ 9.5** in
`code_health_review`.

## Baseline (2026-12-17, commit `be87917`)

`src/creature-builder/logic/abilityScaling.ts`: Code Health **3.04** (CodeScene Cloud: 3.05), 2,267
lines (1,477 lines of code), 77 functions, 20 revisions, friction 0.63 (0.56 a month earlier).
The DamageDice rule work in `bdb323a` (v0.13.1) took the project's hotspot Code Health from 6.72 to
6.60.

| Smell | Where |
|---|---|
| Brain Class risk | 77 functions in one module |
| Complex Method | `parseAbilityDescription` cc 68; `parsePrimary` 17; `scaleProportionally` 17; `applyFn` 14; `tokenizeLevelExpr` 13; `applyDamageDiceRules` 12; `parseAbilityDescriptionWithReport` 12; `getDisplayBenchmark`, `getTierInfo`, `troopAttackLineResolver` 10 |
| Large Method | `parseAbilityDescription`, 286 lines of code (limit 70) |
| Bumpy Road | `parseAbilityDescription` 13 bumps; `tokenizeLevelExpr`, `applyFn`, `parseAbilityDescriptionWithReport` 3; seven more functions at 2 |
| Deep nesting | `parseAbilityDescriptionWithReport` depth 5; `troopAttackLineResolver`, `parseAbilityDescription` depth 4 |
| Complex Conditional | `scalesWithLevel:467`, `scaleProportionally:847`, `literalDamageDice:2190` |
| Code Duplication | one structural-similarity group spanning 31 functions |
| Primitive Obsession | 59% of functions take only primitives |
| Overall complexity | high mean cyclomatic complexity |

`parseAbilityDescription` (lines 1486–1866) dominates the score. It runs eight scans in sequence over
one description, and all of them write to shared state (`replacements`, `scalableValues`,
`placeholderIndex`, `processedFormulas`, `processedCheckPositions`, `proseLines`):

1. `@Damage` macros, one scalable value per comma-separated instance (1505–1584)
2. persistent prose damage (1585–1615)
3. plain prose damage, grouped into troop lines (1616–1655)
4. `@Check` macros with a literal `dc:N` (1657–1723)
5. plain `DC N` text, skipping positions step 4 claimed (1724–1763)
6. `@Template` areas, with troop shrink labels (1764–1826)
7. valued-condition links (1827–1858)
8. right-to-left splice of every replacement (1859–1865)

## Measurement

- The orchestrating session measures with the CodeScene MCP tools: `code_health_review` for the
  findings and `code_health_score` for the checkpoint. Subagents have no MCP tools, and the shell
  `cs` CLI is not signed in, so measurement stays in the orchestrating session.
- Every wave records its scores in §Score log.
- CodeScene Cloud holds a **Planned refactoring** goal on `abilityScaling.ts` (set 2026-12-17). Once
  the file becomes a barrel it scores 10 and the goal reads as met. The score log tracks the new
  modules, which carry no CodeScene goal.

## Settled decisions

1. **Pure refactor.** Every exported function returns identical output for every input. Existing
   tests stay unedited; waves may add tests.
2. **`abilityScaling.ts` stays as a re-export barrel.** Its 30 importers (services, editor store,
   Svelte sections, tests) and `logic/index.ts` (which ReignMaker vendors as
   `src/vendor/crispr-logic`) keep their imports. The public surface stays the same, so the work
   needs no kernel tag bump. ReignMaker picks up the new files at its next re-vendor.
3. **New modules sit flat in `logic/`**, beside the barrel, matching the folder's convention. They
   import from each other directly, never through the barrel.
4. **The module graph stays acyclic.** A move that would create a cycle moves the shared piece one
   layer down instead.
5. **Parser order holds.** The scans keep today's order and share one placeholder counter, so
   placeholder numbering and `scalableValues` order come out identical.
6. **`logic/` stays Foundry-free and self-contained** (`logicPurity.test.ts`, `tsconfig.logic.json`).
7. **The golden corpus diff is a committed, reusable dev tool (Mark, 2026-12-17).** Reusable dev
   tools belong in the repo; nothing dev-only may enter the distribution (the release zip ships
   `module.json LICENSE README.md dist lang packs assets`). The tool records parser and renderer
   output over the local PF2e bestiary (`_pf2e-source/packs`, the corpus
   `abilityScaling.corpus.test.ts` already reads) and diffs later runs against that recording. The
   recording is generated locally and gitignored, and the tool skips itself when the corpus or the
   recording is absent, so fresh clones and CI stay green.
8. **`damageDiceRules.ts` holds the DamageDice rule linking and application (W5, 2026-12-17).**
   Splitting them out of `abilityRules.ts` makes the Fast Healing helpers a leaf again and takes both
   files to 10. The barrel re-exports `linkDamageDiceRules` and `applyDamageDiceRules` from it.

## Target module map

Names and cuts are the W1/W2 executor's judgment, within decisions 3 and 4.

| Module | Contents (current lines) |
|---|---|
| `abilityBenchmarkTables.ts` | DC, spell-attack, persistent and healing tables; range lookups; `interpolateAbilityValue`, `valueToAbilityScalar`, `DC_BY_LEVEL`, `dcByLevel` (22–260, 448–452) |
| `abilityBenchmarks.ts` | dice helpers (`parseDiceFormulaAverage`, `parseDiceComponents`, `formatDiceFormula`); `*ToBenchmark`, `scale*`, benchmark labels (496–707) |
| `abilityTiers.ts` | tier arrays, `getEffectiveBenchmark`, proportional scaling, `getTierInfo`, classification, tier formulas, overrides, `getDisplayBenchmark`, tier stepping (708–1206) |
| `levelExpression.ts` | `splitTopLevel`, `formulaAverage`, `extractDamageInstance`, tokenizer, `evalLevelExpression`, `extractLevelDerivedDiceInstance` (1252–1485) |
| `troopLines.ts` | `troopLineScale`, `stampTroopLine`, `troopAttackLineResolver`, sweep/salvo patterns, `backfillTroopLines` (316–416, 2042–2075) |
| `abilityDescriptionParser.ts` | macro and prose regexes; `parseAbilityDescription` and `parseAbilityDescriptionWithReport`, plus the scanner modules from W3 |
| `abilityRendering.ts` | `getScaledRecommendation`, `getEffectiveValue`, `renderAbilityDescription(Html)`, `processAbility(ies)ForScaling`, `getAbilityDescription` (1936–2118) |
| `abilityRules.ts` | Fast Healing rule helpers, DamageDice rule linking and application, `composeFastHealingName` (2119–2262) |
| `abilityScaling.ts` | re-exports only, plus the table-access exports at 2263+ |

## Execution protocol

Waves run in strict sequence, with one commit per wave.

```
for each wave W0..W5:
  1. wave-executor            — implements the wave per its spec below
  2. test-verifier            — npm run check && npx vitest run (+ golden diff from W1 on)
  3. wave-executor            — fixes anything test-verifier found; re-verify
  4. orchestrator             — code_health_review on every touched logic/ file; append to §Score log
  5. wave-reviewer            — diff vs this doc's decisions + the wave's Done-when
  6. wave-executor fixes findings; re-review. Max 2 fix→review loops, then STOP
  7. orchestrator             — pre_commit_code_health_safeguard; commit
```

| Wave | Executor | Reviewer | Rationale |
|---|---|---|---|
| W0 golden diff | opus | opus | Mechanical harness |
| W1 leaf modules | opus | opus | Moves only |
| W2 mid-layer modules | opus | opus | Moves only; the cycle risk is enumerated |
| W3 parser pipeline | **fable** | **fable** | Shared-state decomposition; ordering is subtle |
| W4 complex functions | **fable** | opus | Expression parser and scaling math rewrites |
| W5 close-out | opus | opus | Residual smells against measured findings |

**Verification:** `npm run check`, `npx vitest run`, and the golden diff with zero differences. The
Playwright e2e suite stays out of the loop; its login fixture has been broken since Foundry build 371.

**STOP and report to Mark when:**
- the golden diff shows any difference that the executor cannot trace to its own bug;
- a move needs a cycle or a `logic/` import from outside the folder;
- a file plateaus below 9.5 across two consecutive measured loops;
- two fix→review loops on one wave fail to converge;
- anything needs a decision this doc leaves open;
- anything dev-only would enter the distribution.

---

## W0 — golden diff

**Commit:** `Add a golden corpus diff for ability scaling output`

1. Add a vitest file beside `abilityScaling.corpus.test.ts` that collects every NPC ability
   description the same way, then runs `parseAbilityDescription`,
   `parseAbilityDescriptionWithReport` and `renderAbilityDescription` at levels −1, 1, 10 and 24.
2. Record mode (an env var, e.g. `GOLDEN_RECORD=1`) writes the output as JSON to a gitignored path
   outside the shipped folders. Check mode compares against it and reports the first differing
   ability with its description, level and both outputs.
3. Skip when the corpus or the recording is absent.
4. Add an npm script for each mode, and a short usage note in the test's header.
5. Record the baseline from `be87917`, or from the current head if `abilityScaling.ts` is unchanged.
6. Confirm a deliberate one-character change to a parser regex turns check mode red, then revert it.

**Done when:** check mode runs green against an unchanged tree and red against the deliberate
change; `npx vitest run` stays green on a clone without the corpus; the recording path is
gitignored; and nothing new appears under `dist lang packs assets` or in `src/index.ts`'s import
graph.

## W1 — leaf modules

**Commit:** `Split benchmark tables, level expressions and rule helpers out of abilityScaling`

Move `abilityBenchmarkTables.ts`, `abilityBenchmarks.ts`, `levelExpression.ts` and `abilityRules.ts`
out verbatim. Re-export their public names from `abilityScaling.ts`. Make no logic changes.

**Done when:** verification is green, the golden diff is empty, and each new file has a recorded score.

## W2 — mid-layer modules

**Commit:** `Split tiers, troop lines and rendering out of abilityScaling`

Move `abilityTiers.ts`, `troopLines.ts`, `abilityRendering.ts` and `abilityDescriptionParser.ts`
out verbatim. `abilityScaling.ts` now holds only re-exports and the table-access exports.

**Done when:** verification is green, the golden diff is empty, `abilityScaling.ts` scores 10, and
every module has a recorded score.

## W3 — parser pipeline

**Commit:** `Decompose parseAbilityDescription into ordered scanners`

1. Introduce a parse-context object holding the shared state, with methods for the operations every
   scan repeats: allocate a placeholder, push a replacement, record a scalable value, claim a
   position.
2. Extract one function per scan, steps 1–7 above. `parseAbilityDescription` becomes the context
   setup, the seven calls in today's order, and the splice.
3. Split the `@Damage` scan further: it holds per-instance extraction inside a macro loop.
4. Flatten `parseAbilityDescriptionWithReport` (depth 5) using guard clauses and an extracted
   per-entry classifier.
5. If the scanners make `abilityDescriptionParser.ts` too large to reach 9.5, move them to
   `abilityDescriptionScanners.ts`.

**Done when:** verification is green, the golden diff is empty, no parser function exceeds cc 9 or
70 lines of code, nesting stays below 4, and the parser files' scores are recorded.

## W4 — complex functions

**Commit:** `Simplify level-expression parsing and scaling helpers`

Bring each function from the baseline Complex Method list that is still above cc 9 to 9 or below:
`parsePrimary`, `applyFn`, `tokenizeLevelExpr` (lookup tables in place of branch chains),
`scaleProportionally`, `applyDamageDiceRules`, `getTierInfo`, `getDisplayBenchmark`,
`troopAttackLineResolver`. Encapsulate the three complex conditionals as named predicates.

Two doc comments came across misplaced from the original; fix them while rewriting their functions:
the docblock above `TROOP_TARGET_TIER` in `abilityTiers.ts` describes `getTierInfo`, and the one
above `ResolvedTroopLine` in `troopLines.ts` describes `troopAttackLineResolver`.

**Done when:** verification is green, the golden diff is empty, and no function in the new modules
exceeds cc 9.

## W5 — close-out

**Commit:** `Clear residual Code Health findings in ability scaling modules`

Run `code_health_review` on every module. Fix what remains below 9.5, guided by the findings:
duplication first, then primitive obsession (domain types such as `CreatureLevel` and
`BenchmarkScalar` where they remove real ambiguity). Update the CodeScene goal comment with the
final scores, then retire the goal once the next cloud analysis confirms them.

Known leftovers from W1–W2 review: the `FAST HEALING / REGENERATION RULE-ELEMENT HELPERS` banner in
`abilityRules.ts` now also heads DamageDice code, and the "DAMAGE TYPES" banner in
`levelExpression.ts` heads the damage-instance helpers. If `abilityRules.ts` stays below 9.5, split
`literalDamageDice`, `linkDamageDiceRules` and `applyDamageDiceRules` into `damageDiceRules.ts`, which
makes the Fast Healing helpers a leaf again; log that module as a decision.

**Done when:** every module scores ≥ 9.5, or Mark accepts a documented shortfall.

## Score log

| Wave | File | Score | Notes |
|---|---|---|---|
| baseline | `abilityScaling.ts` | 3.04 | 77 functions; `parseAbilityDescription` cc 68 |
| W0 | `tests/abilityScaling.golden.test.ts` | 8.92 | Dev tool, outside the target; residual cc 9 ×2 and primitive obsession |
| W1 | `abilityBenchmarkTables.ts` | 10.0 | |
| W1 | `abilityBenchmarks.ts` | 9.53 | Bumpy road in `damageToBenchmark`; primitive obsession |
| W1 | `levelExpression.ts` | 7.22 | `parsePrimary` cc 17, `applyFn` 14, `tokenizeLevelExpr` 13; duplication; W4 targets |
| W1 | `abilityRules.ts` | 9.38 | `literalDamageDice` cc 10 and its complex conditional; W4 targets |
| W1 | `abilityScaling.ts` | 4.37 | Still holds the tiers, parser, rendering, troop lines and `applyDamageDiceRules` |
| W2 | `abilityTiers.ts` | 7.59 | `scaleProportionally` cc 17, `getTierInfo` and `getDisplayBenchmark` 10; complex conditionals in `scalesWithLevel` and `scaleProportionally`; W4 targets |
| W2 | `troopLines.ts` | 8.95 | `troopAttackLineResolver` cc 10, depth 4; W4 targets |
| W2 | `abilityRendering.ts` | 8.54 | `getEffectiveValue` cc 9; complex conditional in `getAbilityDescription`; primitive obsession |
| W2 | `abilityDescriptionParser.ts` | 6.65 | `parseAbilityDescription` cc 68, 288 LoC; `parseAbilityDescriptionWithReport` depth 5; W3 targets |
| W2 | `abilityRules.ts` | 9.21 | Gained `applyDamageDiceRules` |
| W2 | `abilityScaling.ts` | — | Re-exports only. `code_health_review` returns zero findings and `score: null`; `code_health_score` answers "Could not determine" for a function-free file. Taken as meeting W2's "scores 10" |
| W3 | `abilityDescriptionParser.ts` | 10.0 | `ParseContext` + seven scanners; max cc 6, max depth 2; no findings |
| W4 | `levelExpression.ts` | 8.81 | Lookup-table tokenizer and evaluator; Code Duplication group of 6 and Primitive Obsession (41%) remain; W5 |
| W4 | `abilityTiers.ts` | 9.68 | Primitive Obsession (46%) only |
| W4 | `troopLines.ts` | 10.0 | |
| W4 | `abilityRules.ts` | 9.38 | Overall Code Complexity only; W5 `damageDiceRules.ts` split |
| W5 | `abilityRendering.ts` | 9.68 | Primitive Obsession (57%) only |
| W5 | `levelExpression.ts` | 9.68 | Duplication cleared; Primitive Obsession (45%) only |
| W5 | `abilityRules.ts` | 10.0 | Fast Healing helpers only; a leaf again |
| W5 | `damageDiceRules.ts` | 10.0 | New (decision 8) |
| W5 | `abilityDescriptionParser.ts` | 10.0 | Dead `isNaN` guards removed |
| W5 | `abilityTiers.ts` | 9.68 | Unchanged score; `hasCustomValue` exported for rendering |
| final | `abilityBenchmarkTables.ts`, `troopLines.ts` | 10.0 | Untouched in W5 |
| final | `abilityBenchmarks.ts` | 9.53 | Untouched since W1 |

## Non-goals

- No behaviour change, and no edits to existing tests.
- No changes to consumers' imports; the barrel carries them.
- `creatureStatTables.ts` also defines `parseDiceFormulaAverage` (see `logic/index.ts:18`). Merging
  the two belongs to another change.
- The other two hotspots, `editor/store.svelte.ts` (5.77) and `services/actorQueries.ts` (6.26),
  stay out of scope.

## Follow-ups found during the refactor (outside this plan)

Accepted behaviour differences:

- `evalLevelExpression` (W4) uses more stack per nesting level, so it overflows sooner. On a cold
  first call it now handles about 1,128 nested parens (2,598 before) and 3,118 unary signs (7,795
  before); deeper inputs throw the same `RangeError` the old code threw past its own limit. The
  deepest corpus `@Damage` nesting is 7. **Approved by Mark (2026-12-17)** as an exception to
  decision 1.
- Under `Object.prototype` pollution of `token` (W5), the old tokenizer read the polluted value for
  whitespace lexemes and returned wrong results; the new one reads own keys only and evaluates
  correctly. Accepted: no plain-data input reaches the difference.

Fixed after W5 with Mark's approval (2026-12-17), followed by a golden re-record:

- `constructor(3)+1` evaluated to 4; function names now resolve on own keys only.
- Beiran Frosthunt "Icy Japes" gave `benchmark: NaN`: `stampTroopLine` averaged a flat term as 0.
  Troop lines now average with `formulaAverage`; flat-only salvo lines (Pistol Salvo, Kestros
  Volley) now carry their `troopLine` tag.
- The persistent-damage claim keyed on formula text left prose repeating that formula unscaled (12
  descriptions, e.g. blight bomb). A persistent clause now claims only its own span.
- An empty or missing `@Template` type threw; it now labels as "Area radius".

Position claims and instance-following labels (Mark, 2026-12-17; `5c8f0d9`, `damageLabels.ts`):

- A `@Damage` macro claims its span (body plus `{label}`), as persistent clauses do; text claims are
  gone. Prose that repeats a macro's formula elsewhere now scales.
- A label's dice follow the macro's instances. A restated formula becomes that instance's
  placeholder (`{{0} fire damage}`); a label totalling identical instances becomes a sum placeholder
  (`{{0+1+2+3+4} damage}`); a label matching neither stays as written. Labels add no scalable values.
- Instance formulas are replaced at their offset, which repaired four templates corrupt at the old
  first-occurrence replace (`{{4}}` in Generate Bomb, Reef Rake, Cloak of Gnawing Leaves).
- The plain renderer fills every occurrence of `{N}` and the sum syntax; old stored templates render
  unchanged.
- **Release gate: the stored template grammar changed.** ReignMaker reads the same flags and renders
  with its vendored copy of the old renderer, which shows `{{0} fire damage}` and
  `{{0+1+2+3+4} damage}` literally. Re-vendor ReignMaker (or bump the kernel tag) with the next
  CRISPR release. Decision 2's "no kernel tag bump" no longer holds for this change, and a
  downgrade below it breaks the same way.

Still open, for Mark:

- A literal `0` term on a multi-term troop line (`@Damage[1d6[slashing],0[cold]]`) still gives a
  NaN benchmark through the zero-width interval in `damageToBenchmark`. No corpus instance.
- Templates saved before the offset fix keep their corruption until the ability is re-imported.

## House rules (`CLAUDE.md`)

- v14 only, TypeScript everywhere; comments only for the non-obvious *why*.
- `logic/` stays Foundry-free with no imports escaping the folder (ReignMaker vendors it).
