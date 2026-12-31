# Milestone 5.4 — Research Experiments Plan, Test Architecture & v0.5 Release Gate

- **Target Repository:** `adityadhange/civ-sim-core`
- **Branch:** `docs/m5-4-experiments`
- **Baseline `main` SHA:** `6d8e6cf` (M5.1 shadow integration merged via PR #2; M5.0 + locked M5 RFC decisions + `v0.4.1`)
- **Cross-Check Read-Only:** `origin/main` at `6d8e6cf` — PR #2 (`feat/m5-1-shadow`, head `c739aab` after `ab3fe73`) is MERGED and `feat/m5-1-shadow` deleted; `docs/rfc-m5` and `feat/m5-0-foundation` also merged. M5.2 and M5.3 remain pending on `main`.
- **Originally Branched From:** `195b90c` (M5.0 merged + locked M5 RFC decisions, `v0.4.1`)
- **Pending Upstream Stages:** M5.2 (experimentation loop, `artifactMassLedger`, `experimentalLearning` flag) and M5.3 (provenance teaching, observation, verification, variant refinement, legacy discovery retirement behind `M5_PROJECTION`)
- **Status:** Specification only (zero code, test, or bundle modifications in this branch)

---

## 1. Purpose, Baseline, Dependency Map & Non-Goals

### 1.1 Purpose
This document defines the scientific verification suite (`src/tests/milestone5.test.ts`), reproducible research harness, empirical comparison protocol (`v0.4.1` vs `v0.5`), and objective Go / No-Go release gate for **Milestone 5.4** of `civ-sim-core`. It operationalizes Section 10 of [docs/RFC-M5-GENERALIZED-LEARNING.md](RFC-M5-GENERALIZED-LEARNING.md) while honoring all six locked architectural decisions (`2026-12-31`).

### 1.2 Baseline & Stage Dependency Map

| Stage / Ref | Status at `195b90c` | Key Symbols / Files | Dependency for M5.4 |
| --- | --- | --- | --- |
| **M5.0** (`main` `195b90c`) | Merged | [src/sim/agents/knowledge.ts](../src/sim/agents/knowledge.ts), [src/sim/world/materials.ts](../src/sim/world/materials.ts), [src/tests/m5-foundation.test.ts](../src/tests/m5-foundation.test.ts) | Provides pure `KnowledgeEntry`, `MAX_KNOWLEDGE_ENTRIES = 24`, `MAX_PEER_HINTS = 12`, Welford `RunningOutcomeStats`, `DEFAULT_MATERIAL_REGISTRY`, `combineMaterialsToArtifact`, `applyArtifactWear`, `registerMaterial`. |
| **M5.1** (`origin/feat/m5-1-shadow` `ab3fe73`) | Merged via PR #2 (`main` `6d8e6cf`, including refactor `c739aab`) | `src/sim/agents/m5-bridge.ts`, `src/tests/m5-shadow.test.ts`, `getShadowLivingMethodKeys()`, `getShadowStateDigest()`, `getKeyframeStats()` | Plumbs `knowledge`, `peerHints`, `artifacts` onto `AgentState` and `cloneAgents` in `history.ts` — `cloneAgents()` deep-clones knowledge, peerHints, and artifacts for ALL agents unconditionally (no dead-agent stripping), alongside `nextArtifactSeq` and `getKeyframeStats()`. Adds keyframe size telemetry. |
| **M5.2** (pending) | Not yet on remote | `stepExperiments` (tentative name until M5.2 lands), `artifactMassLedger` (pending M5.2 design), `experimentalLearning` flag (pending M5.2 design), `legacyToolFromArtifact` adapter (tentative name until M5.2 lands), `exp_artifact_*` separation from `shadow_*` (pending M5.2 design) | Required before Experiments 1, 2, 5, 7, and 8 can execute against `SimulationEngine` with `experimentalLearning: true`. |
| **M5.3** (pending) | Not yet on remote | Provenance teaching, passive observation, verification/debunking, variant refinement, `projectLegacyDiscoveries` (`M5_PROJECTION`), and `reportedByAgentId` (M5.3 dependency for direct-teacher debunking, distinct from `sourceAgentId`) | Required before Experiments 3 (strict Law 5 on living `methodKey`s) and 4 (multi-generational `transmissionDepth`, verification, and refinement chains) run end-to-end. |
| **M5.4** (this plan) | Target deliverable | `src/tests/milestone5.test.ts`, `src/sim/contract.ts` (v0.5 additive), `docs/ASSUMPTIONS.md`, `dist/v0.5/` | Owns the 7+1 experiment suite, `v0.4.1` vs `v0.5` empirical comparison, `experimentalLearning` default flip decision, v0.5 contract/telemetry additions, and `dist/v0.5/` packaging. |

### 1.3 Locked M5 Architectural Decisions Honored
1. **Legacy `knownDiscoveries: string[]`:** Retained as a read-only derived compatibility projection in `v0.5` while `dist/v0.3/` and `dist/v0.4/` remain frozen; removal deferred to `v0.6`.
2. **Strict Knowledge Mortality (Law 5):** Instant loss on carrier death. No post-death reverse-engineering from dead agents, corpses, or leftover plots/caches in M5.
3. **Unified `KnowledgeEntry[]` Table:** Signed outcome statistics (`meanDelta`, `successCount`, `failureCount`, `valence`, `failureClass`) with O(1) Welford running summary (`count`, `meanDelta`, `m2`, `minDelta`, `maxDelta`) inside `MAX_KNOWLEDGE_ENTRIES = 24`, separate from `MAX_MEMORY_ENTRIES = 30`.
4. **Hybrid Experimentation Gate:** Routine experiments require `foodSecure`; a bounded low-rate desperation probe (`hunger >= 70`, smaller input stakes) allows scarcity-driven adaptation.
5. **Starting Raw Materials:** Strictly existing `food`, `wood`, `stone` mapped to normalized `[0, 1]` property vectors (`DEFAULT_MATERIAL_REGISTRY`), extensible via `registerMaterial` without enums or switch statements.
6. **Full Annual Keyframes:** Retained through `v0.5` using compact deterministic keys, O(1) Welford summaries, and bounded per-agent cognitive caps (`MAX_KNOWLEDGE_ENTRIES = 24`, `MAX_PEER_HINTS = 12`, `MAX_TOOLS_PER_AGENT = 3`) with O(1) Welford stats; dead-agent cognition stripping is left as an optional future optimization if `getKeyframeStats()` indicates excessive 100-year keyframe growth.

### 1.4 Explicit Non-Goals
- No scripted historical outcomes, threshold unlocks, or forced discovery assertions (no asserting that a specific `methodKey` *must* be invented on a given seed).
- No M6 general social interaction primitives (`offer`/`request`/`promise`) or replacement of `SKILL_KEYS` (`src/sim/agents/skills.ts`).
- No M7 collective infrastructure, watercraft, or Continent B / island colonization (`isWalkableBiome` in `src/sim/world/world.ts` stays unchanged).
- No LLM inside `src/sim/` and no UI changes (`civ-sim-ui` consumes `dist/v0.5/contract.ts` separately).

---

## 2. Scientific Method: Integrity Checks vs Empirical Observables

Per the Emergence Audit and [docs/RFC-M5-GENERALIZED-LEARNING.md](RFC-M5-GENERALIZED-LEARNING.md) Section 10, every experiment separates **Tier 1 falsifiable integrity laws** from **Tier 2 empirical observables** so balance quirks never masquerade as invariants and invariants never script history.

### 2.1 Tier 1 — Hard Falsifiable Integrity Checks (MUST Pass Every Run)
1. **Determinism & Rewind Byte-Identity (Law 1):** Identical `WorldConfig` and `seed` produce byte-identical `getSnapshot()`, `getEvents()`, `exportStateJson()`, and keyframe-rewound replays (`rewindToYear(y)`).
2. **Numerical Integrity & Bounds (Law 2):** Zero `NaN` or `Infinity` across all agent, tile, artifact, and knowledge fields; `0 <= hunger, health, energy <= 100`; `0 <= tile.foodStock <= tile.maxFoodStock + 1e-6`; `knowledge.length <= 24` (`MAX_KNOWLEDGE_ENTRIES`); `memories.length <= 30` (`MAX_MEMORY_ENTRIES`); `peerHints.length <= 12` (`MAX_PEER_HINTS`); `Object.keys(trust).length <= 40` (`MAX_TRUST_PEERS`); all `MaterialProperties` axes in `[0, 1]`.
3. **Multi-Resource & Artifact Mass Conservation (Law 3):** `|delta| < 1e-6` for `food`, `wood`, `stone`, `seeds`, and (once M5.2 lands) `artifactMassLedger` embodied mass; `tools.delta === 0` under the legacy adapter.
4. **Knowledge Mortality (Law 5):** `getLivingActiveMethodKeys` (and projected `knownDiscoveries`) reads exclusively from living agents; killing all carriers of a `methodKey` drops its living count to `0` on the same tick with zero ghost provenance resurrection.
5. **Event Traceability (Law 6):** Every `HistoricalEvent` includes `tick`, `year`, `season`, `location`, `actorIds`, and a non-empty `cause` tied to simulation state.
6. **Architectural Hygiene:** Zero `Math.random()`, zero DOM/browser imports in `src/sim/`, zero global `unlockedMethods` registries, and zero hardcoded discovery/tool-kind string branches inside M5 modules (`knowledge.ts`, `materials.ts`, and M5.2/M5.3 modules).

### 2.2 Tier 2 — Empirical Research Observables (REPORTED, Not Forced)
- Discovery rate (new `self_experiment` entries per agent-year), attempt-to-dud ratio, failed-experiment count, and cooldown adherence rate.
- Survival rate (Y10, Y25, Y40, Y100), population trajectory, `maxGen`, median lifespan, and death cause split (`starvation` vs `old_age`).
- Transmission metrics: `transmissionDepth` (median/max), `taught` vs `observed_peer` vs `independentlyVerified` ratio, verification match vs mismatch debunking counts, and trust-delta directionality.
- Variant refinement lineage depth (`origin === 'modified_variant'`, `parentMethodKey` chains) and ecological divergence (method-signature Jaccard/JS divergence and artifact property centroids across biomes).
- Mid-run shock response: post-shock `failureClass` spikes, substitution toward alternative materials, and adaptation vs collapse outcomes.

### 2.3 Separate Handling of the Year-10 50%–85% Survival Envelope
- [src/tests/invariants.test.ts](../src/tests/invariants.test.ts) Test 4 (`TWENTY_SEEDS`, lines 95–107) and [src/tests/milestone2.test.ts](../src/tests/milestone2.test.ts) Test 4 (`TEN_SEEDS`, lines 173–250) remain intact regression diagnostics for `v0.4.1` / legacy mode (`experimentalLearning: false` if needed once M5.2 lands).
- M5.4 measures and reports the `v0.5` (`experimentalLearning: true`) Year-10 survival envelope across `TWENTY_SEEDS` as a **Tier 2 empirical observable** alongside `v0.4.1` without weakening existing test files or distorting physics to force a preset percentage.

---

## 3. Experimental Harness & Minimal Test-Only Manipulation Specs

### 3.1 Baseline Configuration & Seed Cohorts
- **Baseline `WorldConfig`** (`DEFAULT_WORLD_CONFIG`, [src/sim/engine.ts](../src/sim/engine.ts) lines 47–53): `seed: 42`, `width: 48`, `height: 32`, `initialFounders: 12`, `ticksPerSeason: 90` (`TICKS_PER_YEAR = 360`).
- **Existing Repo Seed Cohorts:**
  - `TEN_SEEDS = [101, 202, 303, 404, 505, 606, 707, 808, 909, 1010]` ([src/tests/invariants.test.ts](../src/tests/invariants.test.ts) line 4)
  - `TWENTY_SEEDS = [11, 22, 33, 44, 55, 66, 77, 88, 99, 110, 121, 132, 143, 154, 165, 176, 187, 198, 209, 220]` ([src/tests/invariants.test.ts](../src/tests/invariants.test.ts) lines 5–8)
  - **Telemetry Showcase Cohort:** `[42, 101, 202, 303, 404, 505]` (used for 40-year Table A; `[42, 303]` for 100-year Table B).

### 3.2 Confounder Neutralization & PRNG Coupling Rules
1. **`worldFertility` Confounder (`src/sim/world/world.ts`):** `createWorld` draws `worldFertility = prng.nextFloat(0.35, 1.35)` (documented in [docs/ASSUMPTIONS.md](ASSUMPTIONS.md) line 12), which scales all tile `food` and `maxFood` globally. For paired A/B arms (Experiments 2 and 5), **matched-seed pairing** must be used: Arm A and Arm B start from the exact same `seed` (identical `worldFertility`, terrain, and initial stocks) and mutate only the single independent variable after `new SimulationEngine({ seed })` construction.
2. **PRNG-Stream Coupling:** Changing an agent's trait (e.g., `curiosity`) or removing agents alters how many `prng` rolls occur per tick, which shifts downstream `prng` draws between Arm A and Arm B. Therefore, A/B comparisons must **never** assume tick-by-tick PRNG lockstep after divergence; instead, evaluate paired statistical deltas across `N = 10` matched seeds.

### 3.3 Pure Harness Helpers for `src/tests/milestone5.test.ts`
Prefer existing engine constructors and hooks (`getInternalAgents()`, `getInternalWorld()`, `applyCatalyst()`, `getMultiResourceConservationTotals()`) without modifying `src/sim/` physics:

1. **Isolated Cohort Helper (`isolateAgents` / `initialFounders: 1`):**
   - Option A (zero engine hooks): run `new SimulationEngine({ seed, initialFounders: 1 })` across 10 seeds (guaranteed zero peer interaction, zero teaching, zero observation).
   - Option B (multi-agent spatial isolation on one map): space `K` founders on separate walkable tiles with Manhattan distance `>= 12` (exceeding `PERCEPTION_RADIUS = 4` and interaction distance `2`) or use an optional test-only `WorldConfig` flag `disableInteractions?: boolean` (marked *optional M5.4 test hook* if multi-agent isolated comparison on a single `48x32` map is desired).
2. **Curiosity-Shifted Matched Cohort (`shiftCohortCuriosity(engine, targetRange)`):**
   - Construct two `SimulationEngine({ seed })` instances; iterate `engine.getInternalAgents()` and clamp/remap `agent.traits.curiosity` into `[0.75, 0.95]` (High) vs `[0.10, 0.25]` (Low) while preserving `cooperation`, `aggression`, `riskTolerance`, `(x, y)`, `inventoryFood`, and `world` intact.
3. **Selective Carrier Removal (`removeMethodCarriers(engine, targetMethodKey)`):**
   - Identify all living agents in `engine.getInternalAgents()` whose `knowledge` contains `targetMethodKey`; set `agent.alive = false`, `agent.health = 0`, `agent.deathCause = 'starvation'`. Leave naive living agents, physical tiles, and inventories untouched so `getMultiResourceConservationTotals()` remains exact (`|delta| < 1e-6`).
4. **Ecology Override Helper (`overrideWorldEcology(engine, profile)`):**
   - Construct matched `SimulationEngine({ seed })` and remap walkable tiles to a target biome profile (`'river_heavy'`, `'hills_stone_heavy'`, `'coastal_heavy'`), recomputing `baseMaxFoodStock`, `maxFoodStock`, `soilFertility = biomeBaseFertility(biome)`, `foodStock`, `woodStock`, `stoneStock`, **and updating `world.ledger.initialFood`, `initialWood`, `initialStone`** by the exact net change so conservation holds (`|delta| < 1e-6`).
5. **Mid-Run Resource Shock Helper (`applyResourceShock(engine, target)`):**
   - At target tick (e.g., Year 10–15), zero `tile.stoneStock` (or `river_valley` `tile.foodStock`) across `engine.getInternalWorld().tiles` and add the exact removed mass to `world.ledger.consumedStone` (or `world.ledger.decayedFood`) so post-shock conservation stays `|delta| < 1e-6`.
6. **Optional Minimal Test Hooks (Only If Needed in M5.4):**
   - `WorldConfig.experimentalLearning?: boolean` (expected from M5.2).
   - `WorldConfig.disableInteractions?: boolean` (optional; only if single-map multi-agent isolation is preferred over `initialFounders: 1` across 10 seeds).

---

## 4. Detailed Protocols for the 7+1 M5 Research Experiments

### Experiment 1 — Isolated Inhabitants
- **Research Question:** Without peers to imitate or teach, do isolated inhabitants independently invent `self_experiment` methods, avoid confident failures during cooldown, and separate useful from harmful methods?
- **Hypothesis & Null:** *H1:* Isolated agents accumulate `self_experiment` entries with both positive and negative valences and net-negative (`valence <= 0`) consecutive failures respect the risk-adjusted cooldown window (`FAILURE_COOLDOWN_TICKS - Math.round(riskTolerance * 60)`, i.e., 120–180 ticks). *H0:* Agents fail to experiment or retry failed methods inside cooldown.
- **Controlled Variables:** `width: 48`, `height: 32`, `ticksPerSeason: 90`, `experimentalLearning: true`, zero peer contact.
- **Independent Variable / Arms:** Isolated mode (`initialFounders: 1` per seed, or `disableInteractions: true`) vs baseline social cohort (`initialFounders: 12`) on matched seeds.
- **Replicates & Horizon:** `TEN_SEEDS` (10 seeds) × 10 years (`3,600` ticks).
- **Step-by-Step Protocol:** Initialize `SimulationEngine` per seed with `initialFounders: 1`; step `3,600` ticks; inspect `agent.knowledge` and `agent.memories` at Years 2, 5, and 10.
- **Measured Observables:** `self_experiment` `methodKey` count, failed-experiment count (`failureCount > 0`), `valence` distribution, cooldown adherence (`lastTestedTick` gap `>= FAILURE_COOLDOWN_TICKS - Math.round(riskTolerance * 60)` (120–180 ticks) for `valence <= 0` entries with active strength, unless context shifted), survival ticks.
- **Tier 1 Integrity Checks:** Zero `origin === 'taught'` or `'observed_peer'` entries; `transmissionDepth === 0` for all entries; `knowledge.length <= 24`; `|delta| < 1e-6` across all ledgers.
- **Confounders & Traps:** Single founders cannot reproduce (`initialFounders: 1`), so horizon is capped at 10 years before old-age extinction; `worldFertility` variance affects survival duration.
- **Est. Runtime Budget:** `~1.5s` total across 10 seeds.

### Experiment 2 — High-Curiosity vs. Low-Curiosity Groups
- **Research Question:** Does higher curiosity accelerate method discovery at the cost of higher dud/material waste and potential starvation trade-offs under winter scarcity?
- **Hypothesis & Null:** *H1:* High-curiosity cohorts produce more `self_experiment` attempts, more duds/failures, and more distinct `methodKey`s than low-curiosity matched cohorts, with a measurable calorie/material cost. *H0:* Curiosity produces no difference in attempt or failure rates.
- **Controlled Variables:** Identical `seed`, world terrain, `worldFertility`, founder positions, starting inventories, `cooperation`, `aggression`, and `riskTolerance`.
- **Independent Variable / Arms:** Arm A (`curiosity` shifted to `[0.75, 0.95]`) vs Arm B (`curiosity` shifted to `[0.10, 0.25]`).
- **Replicates & Horizon:** `TEN_SEEDS` (10 matched pairs = 20 runs) × 15 years (`5,400` ticks).
- **Step-by-Step Protocol:** Create paired engines per seed; apply `shiftCohortCuriosity`; step `5,400` ticks; collect paired deltas `(Arm A - Arm B)`.
- **Measured Observables:** Paired delta (`Arm A - Arm B`) and win/tie/loss reporting for `highCuriosity.attempts - lowCuriosity.attempts` alongside dud count, distinct living `methodKey`s, `independentlyVerified` ratio, failed entries, food/wood/stone spent on duds, median lifespan, Y10/Y15 population.
- **Tier 1 Integrity Checks:** attempts `>= 0`; duds `<= attempts`; zero `NaN`/`Infinity`; bounded `knowledge.length <= 24`; exact mass conservation (`|delta| < 1e-6`); zero `Math.random`/DOM. Neither survival advantage nor guaranteed per-pair attempt ordering is asserted as a Tier 1 failure condition (`highCuriosity.attempts >= lowCuriosity.attempts` is an empirical Tier 2 expectation, not a hard invariant).
- **Confounders & Traps:** PRNG stream diverges after tick 1; low-curiosity cohorts may still discover via desperation probes (`hunger >= 70`) if scarcity hits.
- **Est. Runtime Budget:** `~4.0s` total.

### Experiment 3 — Remove Knowledgeable Individuals (Knowledge Mortality — Law 5)
- **Research Question:** When all living carriers of an emergent `methodKey` die, does living knowledge drop to zero immediately (Law 5) with zero ghost provenance resurrection, and can naive survivors independently rediscover an equivalent method later?
- **Hypothesis & Null:** *H1:* Removing all carriers of `targetMethodKey` immediately drops its living count and projected `knownDiscoveries` presence to `0`; any later reappearance has `origin: 'self_experiment'` and `transmissionDepth: 0`. *H0:* Knowledge leaks from dead carriers, corpses, or leftover artifacts/caches.
- **Controlled Variables:** Identical world/seed before and after removal; leftover physical caches/plots remain ordinary tile resources.
- **Independent Variable / Arms:** Selective removal of all living carriers of a target verified `methodKey` (while `>= 3` naive living agents remain).
- **Replicates & Horizon:** Seeds `[42, 303, 606, 909]` (or first 3 seeds from `TEN_SEEDS` that produce a partial-diffusion `methodKey` by Year 5–10); step 1 tick + 1 season (`90` ticks) + 15 years (`5,400` ticks) post-removal.
- **Step-by-Step Protocol:** Step until a verified positive `methodKey` is held by `1..N-2` living agents; record `K_alive` before removal; call `removeMethodCarriers(engine, targetMethodKey)`; **before stepping**, assert `getLivingActiveMethodKeys` excludes `targetMethodKey`; step 1 season and verify telemetry; step 15 years and inspect any rediscovery.
- **Measured Observables:** Pre/post `activeMethodCount`, `knowledgeLossesCount` increment, ticks until independent rediscovery (if any), origin & `transmissionDepth` of rediscovered entries.
- **Tier 1 Integrity Checks:** Immediate `0` living carriers at same tick; zero ghost `taught`/`observed_peer` entries referencing dead carrier IDs; conservation `|delta| < 1e-6`.
- **Confounders & Traps:** If a `methodKey` has already diffused to 100% of living agents, removing all carriers causes extinction; pick a `methodKey` held by a strict subset (`< living.length - 2`).
- **Est. Runtime Budget:** `~2.5s` total.

### Experiment 4 — Multi-Generational Continuity & Transmission Chains
- **Research Question:** Do emergent methods persist, verify, debunk, and refine across generations (`generation >= 3`) after original founders die of old age?
- **Hypothesis & Null:** *H1:* Over 40–60 years, surviving lineages transmit methods across `transmissionDepth >= 1`, verify/debunk claims locally (adjusting direct-reporter trust), and produce `modified_variant` refinements. *H0:* Knowledge dies with founders or fails to verify/refine across generations.
- **Controlled Variables:** Standard `DEFAULT_WORLD_CONFIG` with `experimentalLearning: true`, reproduction (`interactions.ts`), and old-age mortality (`ageYears >= 50`).
- **Independent Variable / Arms:** Long-horizon observation across `TEN_SEEDS` + Seed `42` and Seed `303`.
- **Replicates & Horizon:** `TEN_SEEDS` × 40 years (`14,400` ticks) in default suite; Seeds `42, 303` × 60 years (`21,600` ticks) in extended sweep.
- **Step-by-Step Protocol:** Run `SimulationEngine({ seed, experimentalLearning: true })` for 40 years; snapshot at Years 10, 20, 30, 40; inspect living agents' `knowledge`, `parentMethodKey`, `transmissionDepth`, `independentlyVerified`, and `trust`.
- **Measured Observables:** `maxGen`, `births`, `deathsAge`, `transmissionDepth` median/max, `taught` vs `independentlyVerified` ratio, verification match vs mismatch debunking counts, `modified_variant` count, retention of founder-era `methodKey`s after all `generation === 1` agents die.
- **Tier 1 Integrity Checks:** `maxGen >= 3` in surviving multi-gen runs; `taught`/`observed_peer` entries start `independentlyVerified: false`; trust deltas hit the direct reporting peer (via a separate M5.3 field such as `reportedByAgentId`, distinct from `sourceAgentId` which preserves original-inventor/ancestor lineage at `transmissionDepth >= 2`), never an unencountered distant ancestor; `|delta| < 1e-6`.
- **Confounders & Traps:** Seeds that go extinct before Year 20 censor late-generation metrics; report survival-conditioned vs unconditional averages separately.
- **Est. Runtime Budget:** `~10.0s` for `TEN_SEEDS` × 40y.

### Experiment 5 — Contrasting Resource Distributions
- **Research Question:** Do contrasting ecological resource distributions produce divergent `methodKey` signatures and artifact property centroids without any biome-specific discovery constants?
- **Hypothesis & Null:** *H1:* `river_heavy`, `hills_stone_heavy`, and `coastal_heavy` ecologies yield distinct `ActionPrimitive` mixes, input material ratios, and `ArtifactState` property centroids (hardness/edge vs insulation/perishability). *H0:* All ecologies converge to identical method signatures.
- **Controlled Variables:** Identical `seed` per matched triplet (same founder traits, positions, and initial inventories); exact `world.ledger` initialization after ecology override.
- **Independent Variable / Arms:** 3 matched ecology arms (`river_heavy`, `hills_stone_heavy`, `coastal_heavy`) via `overrideWorldEcology`.
- **Replicates & Horizon:** 5 seeds (`[42, 101, 303, 404, 606]`) × 3 arms = 15 runs × 20 years (`7,200` ticks).
- **Step-by-Step Protocol:** Instantiate matched engines; apply `overrideWorldEcology` and update `world.ledger.initial*`; step `7,200` ticks; aggregate living `KnowledgeEntry` signatures and `ArtifactState.properties`.
- **Measured Observables:** Distribution of `ActionPrimitive`, input material shares (`food`/`wood`/`stone`), mean `ArtifactState.properties` vectors, `BiomeClass` predicates, pairwise Jaccard distance of `methodKey` sets between arms.
- **Tier 1 Integrity Checks:** Exact conservation (`|delta| < 1e-6`) after ledger adjustment; zero `NaN`; static check confirming zero hardcoded biome-discovery names inside M5 modules.
- **Confounders & Traps:** `hills_stone_heavy` has lower baseline `maxFoodStock`, which can increase starvation; equalize total initial map food across arms or report food-normalized rates.
- **Est. Runtime Budget:** `~5.0s` total.

### Experiment 6 — Identical Seeds, Determinism & Rewind Byte-Identity
- **Research Question:** Are all M5 knowledge entries, Welford stats (`m2`, `meanDelta`), `peerHints`, `artifacts`, `artifactMassLedger`, and `AnnualKeyframe` counters 100% deterministic and byte-identical after `rewindToYear`?
- **Hypothesis & Null:** *H1:* Parallel identical runs and `rewindToYear(12)` + replay produce byte-identical JSON snapshots and event logs, while distinct seeds diverge. *H0:* Any non-deterministic map iteration, PRNG desync, or missing keyframe clone breaks byte-identity.
- **Controlled Variables:** `experimentalLearning: true`, `DEFAULT_WORLD_CONFIG`.
- **Independent Variable / Arms:**
  - Arm A (Replay Determinism): two fresh engines (`seed: 42`, `seed: 303`) run 25 years.
  - Arm B (Rewind Byte-Identity): run to Year 25 (and Year 40 on Seed `303`), `rewindToYear(12)`, step forward back to target year.
  - Arm C (Negative Determinism): compare `seed: 42` vs `seed: 43` at Year 10.
- **Replicates & Horizon:** Seeds `[42, 303]` × 25–40 years; `[42, 43]` × 10 years.
- **Step-by-Step Protocol:** Serialize `getSnapshot()`, `getEvents()`, `exportStateJson()`, and internal `knowledge`/`artifacts`/`artifactMassLedger` digests; compare exact strings.
- **Measured Observables:** Exact string equality (`===`), `availableKeyframeYears`, `getKeyframeStats()` RAM footprint.
- **Tier 1 Integrity Checks:** Zero diff on Arm A and Arm B; non-empty diff on Arm C; `Math.random` grep count `=== 0` in `src/sim/`.
- **Confounders & Traps:** `cloneAgents()` currently clones all agents unconditionally, so no keyframe fields are stripped at save; if dead-agent cognition stripping is introduced later as a Decision 6 optimization, Arm B must verify it never strips state needed for replay or conservation.
- **Est. Runtime Budget:** `~4.5s` total.

### Experiment 7 — Mid-Run Resource Removal / Ecological Shock
- **Research Question:** When a resource category vanishes mid-simulation, do agents stop retrying failing dependent methods via cooldowns, shift toward alternative materials/contexts, or collapse cleanly without NaNs or conservation leaks?
- **Hypothesis & Null:** *H1:* Removing `stoneStock` or depleting `river_valley` `foodStock` spikes `failureClass` (`'waste'`/`'underperform'`), activates `FAILURE_COOLDOWN_TICKS = 180` on dependent methods, and shifts activity toward non-dependent methods. *H0:* Agents infinite-loop on missing resources, throw errors, or leak mass.
- **Controlled Variables:** Pre-shock history from Year 0 to Year 10 (`3,600` ticks) on surviving seeds `[42, 303]`.
- **Independent Variable / Arms:**
  - Arm A (`stone_shock`): zero `tile.stoneStock` at Year 10 + book removed mass in `world.ledger.consumedStone`.
  - Arm B (`river_food_shock`): zero `river_valley` `tile.foodStock` + apply `drought` catalyst at Year 10 + book removed food in `world.ledger.decayedFood`.
- **Replicates & Horizon:** Seeds `[42, 303]` × 25 years (10y pre-shock + 15y post-shock).
- **Step-by-Step Protocol:** Step 10 years; record pre-shock baselines; call `applyResourceShock`; step 15 more years; compare pre-shock vs post-shock telemetry.
- **Measured Observables:** Post-shock `failureClass` counts, retry cooldown activations on stone/river-dependent `methodKey`s, substitution rate toward wood/food/grassland methods, population trajectory.
- **Tier 1 Integrity Checks:** Zero `NaN`/exceptions/infinite loops; conservation `|delta| < 1e-6` post-shock.
- **Confounders & Traps:** Because stone is already non-renewable in `v0.4.1`, `stone_shock` at Year 10 tests abrupt depletion before natural exhaustion.
- **Est. Runtime Budget:** `~3.0s` total.

### Experiment 8 — Structural Extensibility Check (Synthetic 4th Material)
- **Research Question:** Can a synthetic 4th material (e.g., `'clay'`) with normalized `[0, 1]` `MaterialProperties` flow end-to-end through candidate composition, evaluation, failure/dud logging, provenance teaching, verification, and wear/salvage conservation with zero edits to `materials.ts`, `knowledge.ts`, or discovery enums?
- **Hypothesis & Null:** *H1:* `registerMaterial` produces a valid extended registry that generates distinct `methodKey`s, evaluates outcomes, teaches with `transmissionDepth + 1`, and conserves mass (`|delta| < 1e-6`). *H0:* Any hardcoded `'food' | 'wood' | 'stone'` switch or enum blocks the synthetic material.
- **Controlled Variables:** Local test registry created via `registerMaterial(DEFAULT_MATERIAL_REGISTRY, ...)` (never mutating `DEFAULT_MATERIAL_REGISTRY`).
- **Independent Variable / Arms:** Synthetic `'clay'` material paired with `'wood'` and `'stone'` in good (`stability >= 0.4`) and dud (`stability < 0.4`) blends.
- **Replicates & Horizon:** Deterministic unit + micro-loop test (`100` ticks).
- **Step-by-Step Protocol:** Register `'clay'`; run `combineMaterialsToArtifact`, `recordKnowledgeOutcome`, `shouldRetryMethod`, `transmitKnowledge`, `verifyTransmittedKnowledge`, and `applyArtifactWear`; run static source scan on `src/sim/agents/knowledge.ts`, `src/sim/world/materials.ts`, and M5.2/M5.3 modules.
- **Measured Observables:** Distinct `methodKey`, dud `failureClass === 'waste'`, `transmissionDepth` increment, `independentlyVerified` transition, scrap + loss mass sum.
- **Tier 1 Integrity Checks:** Per-material-key two-state check — Intact (`!broken`): `|artifact.inputMassBreakdown[key] - inputMass[key]| < 1e-6` (empty scrap / loss); Broken (`broken === true`, `durability === 0`): `|inputMass[key] - ((scrap[key] ?? 0) + (loss[key] ?? 0))| < 1e-6`; population ledger sums `inputMassBreakdown` only over currently unbroken artifacts: `embodied === input - dudLost - salvaged - lost`, `|delta| < 1e-6`; static grep confirms zero `river_foraging`, `winter_caching`, `coastal_scouting`, `agriculture_tend`, `ToolKind`, `Math.random`, or DOM imports in M5 modules.
- **Confounders & Traps:** Ensure test does not mutate `DEFAULT_MATERIAL_REGISTRY` (already `Object.freeze`d in `materials.ts`).
- **Est. Runtime Budget:** `< 0.1s`.

---

## 5. Statistical Aggregation & Report Format

### 5.1 Reproducible Telemetry Output Schema
Research scripts (run via `node --input-type=module` against `dist/v0.5/engine.js` or Vitest reporters, never committed as bulky JSON/CSV files) must emit compact per-seed NDJSON lines matching:
```json
{
  "version": "v0.5",
  "experiment": "exp4_generations",
  "seed": 303,
  "horizonYears": 40,
  "finalPop": 12,
  "maxGen": 4,
  "attempts": 180,
  "duds": 42,
  "artifactsCrafted": 64,
  "artifactsBroken": 21,
  "livingMethodKeys": 11,
  "failedEntries": 6,
  "verifiedRatio": 0.68,
  "medianDepth": 2,
  "maxDepth": 4,
  "variantRefinements": 5,
  "knowledgeLosses": 1,
  "conservationOk": true,
  "keyframeMb": 4.2,
  "elapsedMs": 1420
}
```

### 5.2 Paired-Difference & Small-Sample Reporting Rules
- **Matched-Seed Arms (Experiments 2, 5, 7):** Always report **paired differences** (`Arm A - Arm B` per seed): `meanDelta`, `medianDelta`, `minDelta`, `maxDelta`, `IQR`, and `win / tie / loss` counts across `N` seeds—never cherry-pick a single favorable seed (e.g., Seed `303`).
- **Small-Sample Caveats:** For `N = 6` or `N = 10` seeds, **do not** report p-values or claim broad statistical significance; report exact counts, medians, ranges, and survival-conditioned vs unconditional means (explicitly noting extinct seeds).

### 5.3 Side-by-Side `v0.4.1` vs `v0.5` Comparison Table Schema
M5.4's final report must include a side-by-side table across `[42, 101, 202, 303, 404, 505]` (40y) and `[42, 303]` (100y) comparing `v0.4.1` (`experimentalLearning: false`) vs `v0.5` (`experimentalLearning: true`) across these exact columns:
`Version | Seed | Pop Y10 | Pop Y25 | Pop Y40 | Pop Y100 | Max Gen | Attempts/Duds | Artifacts Crafted/Broken | Living Method Keys | Failed Entries | Active Taught/Verified Ratio | Transmission Depth (Med/Max) | Variant Refinements | Knowledge Losses | Conservation OK | Keyframe MB | Elapsed ms`

---

## 6. `src/tests/milestone5.test.ts` Architecture & Single-Fork Vitest Budget

### 6.1 Alignment with `vitest.config.ts` & `vitest.setup.ts`
The repository enforces single-fork sequential execution (`pool: 'forks'`, `singleFork: true`, `fileParallelism: false` in [vitest.config.ts](../vitest.config.ts) lines 4–12) and a macrotask yield between tests (`setImmediate` in [vitest.setup.ts](../vitest.setup.ts) lines 5–7) to prevent `onTaskUpdate` worker RPC timeouts.

### 6.2 Fast Default Suite vs Extended Research Sweep
To keep `npm run verify` responsive (`< 30s` added by `milestone5.test.ts`, total verify `< 75s`) while preserving full research depth:

| Test Block in `milestone5.test.ts` | Experiments Covered | Default `npm run verify` Scope | Timeout | Extended (`RUN_EXTENDED_M5=1`) |
| --- | --- | --- | --- | --- |
| **Fast Integrity & Unit Gates** | Exp 1 (10 seeds × 10y), Exp 3 (3 seeds), Exp 6 (Seed 42 25y rewind), Exp 8 (synthetic `'clay'` + static hygiene) | Full | `15,000 ms` per test | Same |
| **Matched Social & Ecology Sweeps** | Exp 2 (5 matched pairs × 15y), Exp 5 (3 seeds × 3 ecologies × 20y), Exp 7 (Seeds `42, 303` shocks) | 3–5 matched seeds | `30,000 ms` per test | `TEN_SEEDS` (10 matched pairs) |
| **Multi-Gen & 100y Budget Gate** | Exp 4 (`[42, 303, 404, 606, 808]` × 40y), Exp 6-long (Seed `303` 40y rewind), Keyframe RAM check (`getKeyframeStats()`) | 5 seeds × 40y + 100y Seed `303` | `45,000 ms` per test | `TEN_SEEDS` × 40y + `60y` + `TWENTY_SEEDS` Y10 envelope |

- **Never weaken Tier 1 checks** in default mode: determinism, rewind byte-identity, Law 5 instant loss, conservation `< 1e-6`, and static hygiene run unconditionally on every `npm run verify`.
- **Memory Guard:** Assert `getKeyframeStats()` stays comfortably bounded (`< 120 MB` worst case for 100y runs per RFC Section 9.2 Decision 6).

---

## 7. M5.4 Release Gate, Default Flag Decision & `dist/v0.5/` Packaging Plan

### 7.1 Tier 1 Hard Release Gate (All Mandatory)
1. `npm run typecheck` (`tsc --noEmit`): 0 errors.
2. `npm run test`: 100% pass across all suites (`invariants.test.ts`, `milestone2.test.ts`, `milestone3.test.ts`, `milestone4.test.ts`, `m5-foundation.test.ts`, `m5-shadow.test.ts`, M5.2/M5.3 suites, and `milestone5.test.ts`) with **zero** `onTaskUpdate` timeouts.
3. Exact conservation (`|delta| < 1e-6`) across food, wood, stone, seeds, and `artifactMassLedger`; `tools.delta === 0` under legacy adapter.
4. Byte-identical `rewindToYear` across both `experimentalLearning: false` and `experimentalLearning: true`.
5. Strict Law 5 instant knowledge loss verified on both `KnowledgeEntry` keys and projected `knownDiscoveries`.

### 7.2 `experimentalLearning` Default Flip Criteria (`false` vs `true`)
Flip `DEFAULT_WORLD_CONFIG.experimentalLearning` from `false` (M5.2 safe default) to `true` for `v0.5.0` **if and only if all 5 criteria pass**:
1. **Non-degenerate survival:** `TEN_SEEDS` healthy Y25 runs `>= 4/10` (pop `>= 4`) and `TWENTY_SEEDS` Y10 survival is non-degenerate (no universal extinction `0%` or trivial immortality `100%`; any shift outside `50%–85%` is documented and signed off).
2. **Real emergent activity:** Surviving 40-year seeds exhibit `> 0` self-experiments, `> 0` verified methods, `> 0` provenance transmissions, and `> 0` variant refinements.
3. **Runtime & RAM within budget:** 100-year Seed `303` completes in `< 35,000 ms` with keyframe RAM `< 120 MB`.
4. **Chronicle readability:** Event count stays bounded (no per-tick failed-experiment spam; `recentEvents` remains informative).
5. **Legacy test compatibility:** Frozen `v0.4.1` literal-tag tests (such as `milestone2.test.ts` Test 3 and `milestone4.test.ts` Test 3c) pass either via `M5_PROJECTION` or explicit `experimentalLearning: false` opt-out *only* where testing the frozen v0.4.1 literal-tag contract.

### 7.3 Additive `v0.5` Contract Preview (`src/sim/contract.ts`)
All additions are strictly additive and read-only (preserving `knownDiscoveries: string[]` per Decision 1):
- **`AgentSnapshot` additions:** `knowledgeCount`, `activeMethodCount`, `verifiedKnowledgeCount`, `artifactCount`, plus bounded `knowledge?: KnowledgeEntrySnapshot[]` and `artifacts?: ArtifactSnapshot[]` (RFC Section 9.1).
- **`TelemetryPoint` additions:** `activeMethodCount`, `distinctOriginCount`, `verifiedKnowledgeRatio`, `failedExperimentCount`, `transmissionEventsCount`, `variantRefinementCount`, `knowledgeLossCount`, `medianTransmissionDepth`.
- **`HistoricalEvent.type` — reconcile two options:** Option A (recommended): keep the existing `HistoricalEvent.type` union unchanged (`birth` | `death` | `discovery` | `trade` | `conflict` | `migration` | `catalyst` | `craft` | `agriculture` | `norm` | `settlement`) and rely on structured cause prefixes (`m5_experiment:`, `m5_dud:`, `m5_teach:`, `m5_observe:`, `m5_verify:`, `m5_warn:`, `m5_variant:`) — matching M5.2's `craft` + cause-prefix convention on `main` at 6d8e6cf. Option B: add additive `HistoricalEvent.type` literals (`'experiment' | 'transmission' | 'refinement' | 'artifact_break'`) in v0.5.0. The choice must be confirmed (Section 8.2 item #4) alongside the additive `AgentSnapshot` / `TelemetryPoint` fields before M5.4 bundles `dist/v0.5/`.

### 7.4 Bundle & Repository Packaging Checklist
1. Bump `package.json` `"version"` from `"0.4.1"` to `"0.5.0"`.
2. Update `package.json` `"build:bundle"` to output `dist/v0.5/engine.js` and `dist/v0.5/contract.ts`.
3. Update `.gitignore` to retain frozen bundles alongside `v0.5`:
   ```gitignore
   node_modules/
   dist/*
   !dist/v0.3/
   !dist/v0.4/
   !dist/v0.5/
   ```
4. Verify `git diff dist/v0.3/ dist/v0.4/` is completely empty (frozen bundles untouched).
5. Update `docs/ASSUMPTIONS.md` to `v0.5.0` with final M5 constants, experimentation gates, property axes, cooldowns, and known biases.
6. Leave `.github/workflows/publish-engine.yml` untouched (zero-Actions direct-branch GitHub Pages / jsDelivr serving continues).

### 7.5 Test Compatibility Matrix Summary
- **Unchanged-Compatible (UC):** `invariants.test.ts` (Tests 1, 1b, 2, 4*, 5), `milestone2.test.ts` (Tests 1, 2, 5), `milestone3.test.ts` (Tests 2, 4, 5, 6, 7), `milestone4.test.ts` (Tests 2, 4, 5, 6, 7, 8, 9, 10, 11), `m5-foundation.test.ts`. (*Test 4 envelope re-baselined only with owner sign-off if default flips.)
- **Legacy Adapter / Projection (LA):** `invariants.test.ts` Test 3, `milestone2.test.ts` Tests 3–4, `milestone3.test.ts` Tests 1 & 3, `milestone4.test.ts` Tests 1 & 3 (require `artifactMassLedger` conservation inclusion and `M5_PROJECTION` or explicit `experimentalLearning: false` for literal-tag tests).
- **New M5 Suites:** `m5-shadow.test.ts` (M5.1), M5.2 experimentation tests, M5.3 provenance tests, and `src/tests/milestone5.test.ts` (M5.4).

---

## 8. Threats to Validity, Risks & Owner Sign-Off Checklist

### 8.1 Threats to Experimental Validity
1. **`worldFertility` Confounding:** A single `nextFloat(0.35, 1.35)` draw per world can overwhelm treatment effects unless matched-seed pairing is strictly enforced.
2. **Small-Seed Variance (`N = 6` or `N = 10`):** Rare founder extinctions or lucky early discoveries can swing percentages by 10%–20%; requires paired deltas and `RUN_EXTENDED_M5=1` sweeps before generalizing.
3. **PRNG Path Divergence:** Any extra stochastic roll in Arm A shifts all subsequent PRNG draws relative to Arm B, making single-seed comparisons noisy.
4. **Founder Extinction Censoring:** Seeds that go extinct before Year 15 contribute `0` late-generation observations; must report both unconditional and survivor-conditioned metrics.
5. **Starvation Feedback Masking Learning:** Overly harsh winter scarcity can kill agents before `foodSecure` allows experimentation, hiding learning quality behind survival bottlenecks.
6. **Single-Continent Confinement:** Founders spawn only on Continent A (`isWalkableBiome` blocks ocean crossing), preventing cross-continent cultural divergence in M5.
7. **Keyframe RAM Growth at High Population:** Unbounded dead-agent cognition would inflate 100-year keyframes; bounded today by per-agent cognitive caps and O(1) Welford stats, measured via `getKeyframeStats()`, with optional dead-agent cognition stripping deferred unless 100-year keyframe JSON footprint exceeds the budget.
8. **Over-Interpreting `knownDiscoveries` Projection:** Derived legacy names only project contexts matching the 4 legacy behaviors and undercount novel property-based methods; always inspect `KnowledgeEntry[]` and `activeMethodCount` for true M5 richness.

### 8.2 Owner Sign-Off Checklist Before Executing M5.4 Release
1. **Default Flag Decision:** Flip `DEFAULT_WORLD_CONFIG.experimentalLearning` to `true` in `v0.5.0`, or keep `false` (opt-in) for one more release?
2. **Y10 Survival Envelope Policy:** If `experimentalLearning: true` shifts `TWENTY_SEEDS` Y10 survival outside `50%–85%`, calibrate M5 experimentation costs or keep `invariants.test.ts` Test 4 pinned to `experimentalLearning: false`?
3. **Extended Sweep Scope:** Approve default `npm run verify` fast subset (`~30s` for `milestone5.test.ts`) + `RUN_EXTENDED_M5=1` for full 20-seed / 60-year / 100-year tables?
4. **`v0.5` Contract Field Scope:** Confirm the exact additive fields on `AgentSnapshot`, `TelemetryPoint`, and `HistoricalEvent.type` in `src/sim/contract.ts` for `civ-sim-ui` consumption — including whether event-type extension (Option B additive literals) vs cause-prefix reuse (Option A) is selected before M5.4 bundles `dist/v0.5/`.
5. **Bundle Pinning:** Confirm immediate tracking of `dist/v0.5/engine.js` and `dist/v0.5/contract.ts` on `main` while keeping `dist/v0.3/` and `dist/v0.4/` byte-identical.
