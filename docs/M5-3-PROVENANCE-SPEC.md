# M5.3 — Provenance, Teaching, Observation, Verification & Legacy Retirement

- Status: implementation specification; no simulation code changed by this document.
- Repository: `adityadhange/civ-sim-core`
- Inspected baseline: `6d8e6cf603266f81d579b5037ed0c313ced67371` (main; PR #2 / M5.1 merge).
- Target implementation branch: `feat/m5-3-provenance` (create only after M5.2 is merged).
- Compatibility target: v0.5; `dist/v0.3/` and `dist/v0.4/` remain frozen.

> **Baseline freshness:** GitHub reported `main` at exactly `6d8e6cf603266f81d579b5037ed0c313ced67371` during this audit. No newer main commit was present.

## 1. Purpose, Baseline & Non-Goals

M5.3 turns M5.0's per-agent experiential records and M5.1's shadow dual-write into a socially transmitted, locally testable knowledge system. A claim must retain who directly reported it, who originally discovered it, the context in which it applies, and whether the receiving agent independently reproduced it. Observation may suggest that a peer has a method, but must not reveal the peer's private method parameters.

### Dependency status at inspected main

| Stage | Status on inspected main | M5.3 consequence |
|---|---|---|
| M5.0 foundation | Merged. `knowledge.ts`, unified bounded knowledge records, Welford statistics, transmission/verification/variant primitives, materials foundation and foundation tests exist. | Use and extend the existing pure functions; do not fork a second knowledge model. |
| M5.1 shadow dual-write | Merged by PR #2 at the baseline SHA. | Treat shadow knowledge as existing compatibility scaffolding, but close the overwrite/alive/determinism gaps below. |
| M5.2 artifact integration / experimentation gate | **Pending; not merged on main.** | M5.3 implementation is blocked until M5.2 lands and is re-audited. The main-branch absence of `WorldConfig.experimentalLearning`, `exp_artifact_*` properties, and `SimulationEngine.artifactMassLedger` is intentional to record here, not to fill with invented contracts. |
| M5.3 | This document only. | Teaching, observation, verification, variants, compatibility projection, telemetry/events and rewind-safe integration. |
| M5.4 | Later calibration/experiments. | Measure ecological balance, survival, cultural divergence and runtime; do not smuggle balancing changes into M5.3. |
| M6+ | Later social/institutional work. | No governments, laws, institutions, currencies, new social primitives or prescribed technology progression in M5.3. |

### Scope boundaries

- Keep `AgentState.knowledge: KnowledgeEntry[]` as the only semantic method store. Keep `MAX_KNOWLEDGE_ENTRIES = 24` separate from `MAX_MEMORY_ENTRIES = 30`.
- Keep `knownDiscoveries: string[]` as a **read-only derived compatibility projection** in v0.5. It is not an acquisition or mutation API; remove only in v0.6.
- Preserve strict Law 5: knowledge exists only on living carriers. Death immediately removes that carrier's knowledge from the living set. Never infer/recover knowledge from dead agents, corpses, plots, caches, tools or artifacts.
- Preserve the existing 10-axis material-property model and the raw starting material registry: food, wood and stone only.
- Preserve full annual keyframes and O(1) Welford summaries; no unbounded trial histories.
- No LLM, network, DOM/Node imports, `Math.random()`, global `unlockedMethods`, world-level method registry, tech tree or scripted unlock path.
- No M5.3 changes to `dist/`, package manifests, CI/config, existing tests or frozen release artifacts. Add a new focused test file only.

## 2. Pre-M5.3 Coupling Inventory

All references below were checked directly against the inspected main files. Line numbers refer to that baseline and must be rechecked after M5.2 merges.

### Four legacy discovery literals and readers

| Legacy literal | Current source / line(s) | Current behavioural meaning | M5.3 compatibility mapping |
|---|---|---|---|
| `river_foraging` | `src/sim/agents/agent.ts:53` declaration; discovery roll around 1259–1263; forage bonus around 933 | River-valley forage coefficient 1.25 | Verified `gather` method with food input and wet-lowland/river context; effect represented by observed yield, not a named skill branch. |
| `winter_caching` | `agent.ts:54`; food cap `109–113`; carried spoilage `683–686`; roll around 1267–1271 | +2.0 food inventory capacity and reduced carried-food spoilage (0.00125 vs 0.0025) | Verified `store`/preservation method, winter/season context and insulation-related artifact properties; capacity/spoilage effects must be represented continuously and tested. |
| `coastal_scouting` | `agent.ts:55`; perception radius around 267–270; explore cost around 1240; roll around 1275–1279 | +1 coast perception radius and reduced coastal exploration energy cost | Verified `traverse`/perception method with coast context and locally measured perception/energy outcomes. |
| `agriculture_tend` | `agent.ts:56`; crop-knowledge gate around 749; cultivation bonus around 1051; roll around 1284–1288 | Enables plot tending and 1.3 skill-knowledge multiplier | Verified `tend` method with tile/soil context and measured cultivation/yield delta. |

Other current coupling:
- `agent.ts:87` stores `knownDiscoveries: string[]`; `toAgentSnapshot` around line 244 copies it; `contract.ts:64` exposes it; `history.ts:72` clones it.
- `emergence.ts:261–273` derives active legacy knowledge types and distinct count from living agents' string arrays.
- `milestone2.test.ts:156–188` asserts winter-caching knowledge mortality; `milestone4.test.ts:324–504` seeds river-foraging and expects legacy teaching/discovery behaviour.
- Four literals must be removed from behavioural readers and isolated in `src/sim/agents/legacy-projection.ts`. Do not leave duplicates in agent, interaction, engine or telemetry code.

### Existing teaching and interaction contract

- `resolveLocalInteractions` is declared at `src/sim/interactions/interactions.ts:129–138` with exactly eight positional parameters: `agents, world, season, tick, prng, nextAgentId, nextMemoryId, ticksPerYear`.
- `tryTeach` at `interactions.ts:715–740` is label-only: it selects an untaught string from `teacher.knownDiscoveries`, gates on max directional trust >= 0.30, and pushes the string to the learner. It carries no method signature, outcome, confidence, lineage or verification.
- Preserve the eight-argument call shape. Add only an optional trailing `options?` object, defaulted internally, so existing direct callers continue compiling. The engine may pass the new context explicitly.
- Pair processing already computes living agents and an alive set near `interactions.ts:140`; reuse these structures. Keep existing ostracism checks and pair-local social behaviour.

### M5.0 knowledge API and constants

Verified in `src/sim/agents/knowledge.ts`:
- `MAX_KNOWLEDGE_ENTRIES = 24` (line 10), `MAX_PEER_HINTS = 12` (line 13), `DEFAULT_INFO_DRIFT_RADIUS = 0.05` (line 19).
- `KnowledgeEntry` (line 86) contains method signature/action, expected delta, Welford `observed` stats, counts, valence/confidence/strength, origin, optional `sourceAgentId`, transmission depth, verification and tick/cooldown fields.
- `cloneKnowledgeEntry` (line 323) deep-clones the entry's nested signature/stats; it must be extended for new scalar provenance fields.
- `recordKnowledgeOutcome` (line 414) creates/updates records and evicts at the 24-entry cap.
- `transmitKnowledge` (line 585) returns an unverified taught copy, increases `transmissionDepth`, and preserves the original `sourceAgentId` with `teacherEntry.sourceAgentId ?? teacherId`.
- `verifyTransmittedKnowledge` (line 671) already records the verification trial itself and returns `trustDelta`; its own documentation explicitly prohibits also calling `recordKnowledgeOutcome` for that same trial.
- `createVariantMethod` (line 729) creates an unverified child with `parentMethodKey`.
- Peer hint helpers and cap are around lines 803–887.

**Provenance gap:** In a depth-2 chain A → B → C, B's transmitted copy retains A as `sourceAgentId`. C therefore needs a distinct `reportedByAgentId = B` to attribute a direct-teacher claim, warning and debunk to B without erasing A as original inventor. Add optional `reportedByAgentId?: string` and `verificationResolved?: boolean` (one-shot anti-farming latch) and optional `refinementDepth?: number` to the entry model. Treat an absent value as `0` in all lineage logic; `cloneKnowledgeEntry()` copies `refinementDepth` only when it is defined. A taught copy sets `reportedByAgentId = teacher.id`; original `sourceAgentId` remains unchanged. A taught copy sets `reportedByAgentId = teacher.id`; original `sourceAgentId` remains unchanged.

### M5.1 gaps confirmed on main

- **M5.1 shadow-transmission hazards already fixed on current main:** the historical `applyShadowTransmission` overwrite/alive/`localeCompare` hazards were patched on main in commit `10025f6` (merged via `cf7c14c`). M5.3 must preserve those guards: living learner and teacher checks, protection of `independentlyVerified === true` entries from unverified copies, and deterministic ASCII ordering. Do not re-implement these fixes from scratch or weaken them.
- **`recordKnowledgeOutcome` verification semantics:** for an existing entry, it executes `if (params.independentlyVerified === true) entry.independentlyVerified = true;`. Passing `false` or omitting the parameter never clears an existing `true` flag. Keep this monotonic behaviour; the separate shadow merge guard must also remain intact.

## 3. Active Provenance Teaching Protocol

### Pair eligibility

A teaching attempt is eligible only when all are true:
1. Teacher and learner are distinct and both have `alive === true`.
2. Manhattan distance is <= 2 (not the wider perception radius).
3. The pair is not ostracized under the existing local ostracism logic.
4. Effective directional trust is >= 0.30. Use the learner's trust in teacher for the claim's credibility; do not allow a high reverse score alone to make the learner trust a hostile teacher. If backward compatibility requires a symmetric preliminary gate, the final trust weight remains learner → teacher.
5. The relevant method/domain is not in its teaching cooldown; do not repeatedly transmit the same key to the same learner on consecutive ticks. Store cooldown timestamps on `AgentState` (`lastTeachTick?: number`, `lastObserveTick?: number`) or in a bounded per-agent tick map that is deep-cloned by `cloneAgents()`; never put cooldown timestamps in `peerHints` / `MetaKnowledgeEntry`.
6. Optional `peerHints` lookup can prioritize a known peer/domain, but a hint is not possession and cannot bypass distance, living, ostracism or trust checks.

A deterministic teaching cooldown key is the ordered pair (teacher ID, learner ID, methodKey). Keep its timestamp in the learner's AgentState-level cooldown storage, not in the capped peer-hint records or a global mutable registry.

### Selection and transmission

- Select only teacher entries with positive valence, nonzero strength, and useful confidence. Negative entries travel through the separate warning protocol in Section 5.
- Deterministic ordering: confidence descending, strength descending, methodKey ascending by explicit ASCII comparator. Apply a bounded PRNG selection only after eligibility and candidate filtering.
- Call `transmitKnowledge(entry, teacherTrust, learner.traits.curiosity, tick, prng, DEFAULT_INFO_DRIFT_RADIUS, teacher.id)`. This preserves the existing drift model and records the immediate reporter.
- The resulting entry starts unverified with zero local samples and `transmissionDepth = teacherEntry.transmissionDepth + 1`. Do not mark taught knowledge verified because the teacher is trusted.
- Merge by method key/signature. If a matching learner entry is independently verified, preserve it unchanged (including stats, confidence and provenance) or merge only non-destructive metadata; never replace it with the unverified copy. Otherwise accept a strictly better unverified claim under a documented comparison rule. At capacity, use the existing deterministic eviction score and tie-break, but never evict an independently verified entry to admit an unverified one if any lower-priority candidate exists.
- Emit one `m5_teach:` event only when a new claim is accepted, not on every repeated encounter.

### Peer hints

- Keep `peerHints` bounded by `MAX_PEER_HINTS = 12` and use the exact `MetaKnowledgeEntry` shape on main: `{ peerId, domainKey, perceivedReliability, observedTick, strength }`.
- Refresh/dedupe by `peerId + domainKey`, where `domainKey` is derived from `deriveDomainKey(entry.action, entry.inputSignature)`; update `perceivedReliability`, `observedTick` and `strength` deterministically via `recordMetaKnowledge()`.
- Hints say only “peer may know domain”; they never contain a method key, method possession, private `blendBias`, `shaping`, `compaction`, exact input recipe, outcome samples or confidence internals.
- `MetaKnowledgeEntry` contains no teaching or observation cooldown timestamp. Keep cooldowns on `AgentState` (or its bounded, deep-cloned tick map) so `MAX_PEER_HINTS = 12` remains a clean domain-pointer cap.
- A hint can influence which peer is approached or which domain is explored, but cannot create a `KnowledgeEntry`.

### Preserve the public interaction signature

Recommended signature:

```ts
export interface LocalInteractionOptions {
  experimentalLearning?: boolean;
  // additional bounded runtime context may be added here
}

export function resolveLocalInteractions(
  agents: AgentState[],
  world: WorldState,
  season: Season,
  tick: number,
  prng: PRNG,
  nextAgentId: () => string,
  nextMemoryId: () => string,
  ticksPerYear: number,
  options?: LocalInteractionOptions
): InteractionEventData[]
```

The first eight arguments remain unchanged. Default options must preserve M2/M4 behaviour while the experimental feature is disabled. M5.2's eventual `experimentalLearning` contract must be used rather than introducing a competing flag.

## 4. Passive Local Peer Observation

Observation is weaker than teaching and must not leak hidden internal method state.

- Radius: strictly within `PERCEPTION_RADIUS = 4` (verified `agent.ts:49`). A coast extension to 5 is permitted only when the observer has a **verified** traverse/perception entry that grants it. Use the existing deterministic spatial buckets; do not scan all N agents per observer/tick.
- Only living peers and observable public actions/outcomes qualify. Observation cannot read the target's private `knowledge` array, hidden `blendBias`, `shaping`, `compaction`, exact method signature, private confidence, or full outcome ledger.
- Record a coarse outcome category/domain and a `peerHints` item only. No copied `KnowledgeEntry` and no direct method possession.
- **v0.5 is locked to hint-only passive observation:** call `recordMetaKnowledge()` to update `peerHints` only; passive observation creates zero `KnowledgeEntry` records. `origin: 'observed_peer'` remains a valid `knowledge.ts` origin for a future opt-in extension, but is not used by the v0.5 observation path.
- Per-observer per-tick cap: at most 2 distinct peers; same peer/domain cooldown: 30 ticks. Store the cooldown outside `MetaKnowledgeEntry` on `AgentState` (or a bounded per-agent tick map deep-cloned by `cloneAgents()`). These are proposed M5.3 defaults, not existing main constants.
- Deterministic spatial-bucket iteration must use stable agent-array order or ASCII ID order. Deduplicate peer/domain hints before applying `MAX_PEER_HINTS = 12`.

## 5. Single-Write Verification & Trust-Delta Debunking

### Verification path

When a learner tests a taught entry:
1. Resolve the direct reporter using `reportedByAgentId`, not `sourceAgentId`.
2. If the reporter is absent, dead, or has been evicted from the learner's bounded trust table, verification still updates the learner's own knowledge but applies no trust delta.
3. If `verificationResolved === true`, do not apply another trust delta. The first completed verification is the only trust-bearing resolution for that transmitted claim.
4. Call `verifyTransmittedKnowledge(entry, actualDelta, matchTolerance, tick)` exactly once and store its returned entry. **Do not call `recordKnowledgeOutcome` for that same trial.** That would increment attempt/sample counts twice.
5. Set `verificationResolved = true` after the first resolved trial. A mismatch remains a local failure record and may be retried after cooldown, but must not repeatedly punish the reporter. A future re-transmission is a new claim and gets a fresh latch.

### Tolerance and trust

Use the baseline formula unless a context-specific calibration is approved:

```ts
const matchTolerance = Math.max(0.15, 0.35 * Math.abs(expectedDelta));
```

The 0.15 floor prevents near-zero expected deltas from demanding exact floating-point agreement. If expectedDelta is near zero, a symmetric absolute tolerance still applies; do not divide by expectedDelta.

- Match: apply `VERIFY_MATCH_TRUST_DELTA = +0.04` to the direct reporter.
- Mismatch: apply `VERIFY_MISMATCH_TRUST_DELTA = -0.10` to the direct reporter.
- Never apply the mismatch penalty to the distant original inventor in `sourceAgentId` unless that same agent was the direct reporter.
- Respect `MAX_TRUST_PEERS = 40` and existing `setPeerTrust` eviction semantics. Do not recreate an evicted peer entry just to penalize it.
- Apply trust delta only when the context is sufficiently comparable. If biome/season/moisture/fertility context differs outside the entry's declared predicate, mark the result context-mismatched/softened and do not blame the teacher. The learner may record a local observation/failure, but it is not evidence that the report was false.
- A `modified_variant` result must not penalize the parent teacher: the learner changed the method. Keep lineage via `parentMethodKey` and report only local variant outcomes.

### Debunk memory and norms separation

- A debunk memory should be milder than the existing grievance threshold. `interactions.ts` computes grievance targets from `social_event` memories with `valence <= -0.55`; `norms.ts` uses local trust/gossip. Do not create a debunk memory at or below -0.55.
- Recommended debunk memory valence: -0.25 (proposed default); use a distinct memory subject/cause tag so it cannot be confused with theft, retaliation or dispute grievance.
- Never call `tryResolveDispute` or create a norm violation merely because a knowledge claim failed. A false claim is an epistemic mismatch, not automatically a social crime.

## 6. Variant Refinement & Cumulative Culture

Variant generation is a bounded experiment, not a tech tree.

### Eligibility and selection

- Parent must be living-carried, independently verified, positive-valence, confidence >= 0.60, and outside its refinement cooldown.
- Candidate selection probability is `clamp01(PRNG * curiosity * refinementRate)`; all draws must use the engine PRNG in fixed agent/entry order. No `Math.random()`.
- A variant must change at least one quantized signature dimension; if derived `methodKey` equals the parent key, reject it.
- No self-parenting: `parentMethodKey` must not equal the child's `methodKey`; prevent cycles by requiring the parent key to be an existing ancestor or the immediate source entry, never a descendant.
- A child starts `origin: 'modified_variant'`, `independentlyVerified: false`, empty Welford stats and no success count. It inherits neither the parent's verified state nor its confidence as proof.
- Keep `transmissionDepth` for social hops and optional `refinementDepth?: number` for transformation lineage. A locally refined child sets `variant.refinementDepth = (parentEntry.refinementDepth ?? 0) + 1`. `transmitKnowledge()` copies `refinementDepth` only when it is defined and never increments it.
- Cooldown both the parent and candidate family to prevent same-tick variant storms. One variant attempt per agent per 120 ticks is the proposed default.

### Bounded perturbations

Allow only small quantized perturbations:
- `quantityBand`: at most one adjacent bucket up/down.
- Secondary held material: add/remove/change one secondary material only when physically held/available and permitted by the material registry.
- Context: move one adjacent moisture/fertility band or adjust the season mask by one seasonal bit; never invent an impossible biome.
- Keep the existing material set (food, wood, stone) and property axes. New material kinds are not part of M5.3.
- The child's expected delta is a hypothesis, not a copied success. The first local trial must be charged through the ordinary experiment/material ledger path.

### Failure and eviction

If the parent is evicted before a variant attempt is committed, abort and retain the parent if still present; if the parent is no longer available, do not reconstruct it from lineage metadata. If the variant fails, keep its negative/failed record under the unified 24-entry cap and preserve the parent. Ecological specialization emerges from verified context-specific success; no dominance bonus or forced eviction of competing methods is allowed.

## 7. Retiring the Four Hardcoded Discoveries Behind Read-Only knownDiscoveries Projection

### Projection rule

Implement a dedicated pure adapter:

```ts
projectLegacyDiscoveries(agent: Pick<AgentState, 'alive' | 'knowledge'>): string[]
```

It returns only legacy labels whose matching M5 knowledge record is independently verified, positive-valence, and carried by an agent with `alive === true`. Return a deterministic ASCII-sorted unique array. Dead agents return `[]`. No global registry, physical evidence, artifacts, plots, caches or peer hints are read.

### Mapping

| Legacy capability | M5 semantic record required | Continuous property / artifact mechanism |
|---|---|---|
| `river_foraging` | Verified `gather`/extraction entry, food input, wet-lowland/river context, positive observed yield delta | `forageCoefficient` / generic extraction coefficient from artifact edge, mass and freshness; no river-only bonus constant. |
| `winter_caching` | Verified `store`/preservation entry, cold-season context and positive measured preservation outcome | Artifact insulation through `carriedSpoilageRate` and `cacheSpoilageFactor`; food capacity improvement must be a bounded, continuous effect tied to a verified storage method, not a string-based +2.0 branch. |
| `coastal_scouting` | Verified `traverse`/perception entry with coast context and positive measured energy/perception outcome | Verified method effect on perception radius/traverse energy; only the verified method grants coast radius extension. |
| `agriculture_tend` | Verified `tend`/cultivation entry with fertile-soil context and positive cultivation outcome | `cultivationCoefficient` from artifact hardness, rigidity and durability, plus measured method outcome. |

The M5.1 material module currently exposes `forageCoefficient`, `extractWoodCoefficient`, `extractStoneCoefficient`, `extractionCoefficient`, `cultivationCoefficient`, `carriedSpoilageRate` and `cacheSpoilageFactor`; see `src/sim/world/materials.ts`. M5.2's `exp_artifact_*` property additions are **pending and absent on inspected main**. Do not cite or depend on exact property names until M5.2 is merged. The projection maps verified method semantics to legacy labels; it does not itself apply any physical bonus.

### Winter-caching special case

The old capability affects both food inventory capacity (+2.0) and carried spoilage. Removing the literal without replacing both effects risks a winter survival cliff. M5.3 should express preservation as a bounded property-based capacity adjustment plus insulation-driven spoilage reduction, with no hard-coded legacy label in the agent behaviour path. M5.4 must compare winter survival, carried-food loss and cache spoilage against baseline seeds before tuning the coefficients. If M5.2's artifact integration does not provide a defensible capacity signal, keep capacity unchanged until owner sign-off rather than inventing a hidden bonus.

### Dual-mode compatibility boundary

- With `experimentalLearning: false`, preserve the old M2 Test 3 and M4 Test 3c observable behaviour through an explicit compatibility mode. It may expose existing legacy strings and legacy event semantics only while the flag is false.
- With `experimentalLearning: true`, all four strings are projection-only, sourced from verified living M5 knowledge; no discovery roll or `tryTeach` string push remains.
- Do not silently change existing tests. New tests must prove both modes. Once M5.4 validates migration, v0.6 removes the projection and legacy contract field.

## 8. Events, Rewind Safety, Determinism & Runtime Budget

### Event causes

Use structured, stable cause prefixes:
- `m5_teach:` — accepted taught claim (include method key, teacher and depth).
- `m5_observe:` — coarse peer observation/hint only (peer and domain; no hidden signature).
- `m5_verify:` — local verification resolution (method key, match/mismatch, context comparable flag).
- `m5_warn:` — negative warning shared (method key and source peer).
- `m5_variant:` — bounded refinement created (parent/child keys and refinement depth).

Throttle: one event per accepted state transition, not per attempted pair or repeated observation. No event for a rejected merge, cooldown skip or context-incomparable test. Keep cause fields bounded and avoid full serialized entries.

### Keyframe and determinism checklist

`history.ts:11–40` defines `AnnualKeyframe`; `history.ts:62–81` clones agent state including knowledge, hints and artifacts. Deep-clone every new mutable nested field added to AgentState/KnowledgeEntry/keyframe counters. If new sequence counters or telemetry totals are introduced, add them to `AnnualKeyframe`, save and rewind restoration, and test replay byte identity.

- Explicit ASCII comparator for all method/peer/lineage sorting. Replace `engine.ts:921` `localeCompare`.
- Zero `Math.random()`; all randomness from the existing PRNG and fixed iteration order.
- No DOM or Node imports in `src/sim/`; no global unlocked-method state.
- Preserve O(1) Welford stats and avoid unbounded arrays. Existing bounded `recentSamples` is not part of the locked M5.0 compact schema; do not reintroduce it without approval.
- Spatial observation uses deterministic buckets, not O(N²) peer scans.
- Keep one forked Vitest process and the existing 100-year budget. M5.3 target: full 100-year paired-seed suite remains < 35–40 seconds on the project CI/runtime; record baseline and M5.3 timings rather than relaxing prior <30s / <35s assertions.

## 9. Test Compatibility Matrix & Planned m5-provenance.test.ts

### Existing suites and status

The six baseline suites exist and were inspected. This is a compatibility obligation, not a claim that they were rerun during this documentation task.

| Suite | Existing test count | Required M5.3 outcome |
|---|---:|---|
| `src/tests/invariants.test.ts` | 6 | Preserve deterministic export/events, rewind replay, finite bounds, conservation, survival envelope and event schema. |
| `src/tests/milestone2.test.ts` | 5 | Preserve memory cap/decay, interaction trust, strict knowledge mortality, multi-seed ecology and rewind. |
| `src/tests/milestone3.test.ts` | 7 | Preserve resource/tool conservation, cultivation, specialization, barter, rewind and 100-year runtime. |
| `src/tests/milestone4.test.ts` | 11 | Preserve dispute/trespass/ostracism, settlement read-only, barter, memory and 100-year behaviour; adapt legacy Test 3c only via explicit dual-mode boundary. |
| `src/tests/m5-foundation.test.ts` | 8 | Preserve pure knowledge schema, Welford, cap/eviction, transmission, verification, variants, hints and legacy compatibility assertions. |
| `src/tests/m5-shadow.test.ts` | 6 | Preserve shadow dual-write, artifact accounting/keyframe footprint, conservation and determinism; add regression for verified-entry protection and alive guard. |
| `src/tests/m5-experimentation.test.ts` | Pending | M5.2-owned; not present on inspected main. Add/extend only after M5.2 merge. |

### New focused tests (minimum 9)

1. **Depth-2 provenance:** A teaches B, B teaches C; C's copy has `sourceAgentId=A`, `reportedByAgentId=B`, `transmissionDepth=2`. A mismatch by C penalizes B only.
2. **Verified-entry protection:** higher-confidence incoming unverified copy cannot replace learner's `independentlyVerified: true` entry, including at capacity.
3. **Observation limits:** peers beyond radius 4 are invisible; coast radius 5 is permitted only with a verified traverse entry; max 2 distinct peers observed per tick; assert `recordMetaKnowledge()` writes only a coarse `{ peerId, domainKey, perceivedReliability, observedTick, strength }` hint, with no `KnowledgeEntry` created and no hidden parameters copied.
4. **Single-write verification:** one test updates Welford count, attemptCount and success/failure count exactly once; `recordKnowledgeOutcome` is not called for the same verification.
5. **Context mismatch and norms non-collision:** different season/biome context softens the mismatch and produces no teacher penalty; debunk memory remains above -0.55 and does not trigger grievance/dispute handling.
6. **Negative warning skepticism:** warning acceptance is trust-weighted; low-trust/hostile peer warning is discounted or ignored; high-trust warning remains unverified until learner tests it.
7. **Variant lineage:** child changes a quantized signature, gets a distinct key, `parentMethodKey`, increments refinementDepth, leaves transmissionDepth unchanged, starts unverified; no cycles or self-parenting.
8. **Legacy retirement and Law 5:** each projection label requires verified living knowledge; death of the last carrier removes it immediately; no artifacts/plots/caches resurrect it; false-mode M2/M4 compatibility still passes.
9. **Rewind and long-run integrity:** serialize state/events before and after rewind replay and assert byte identity; 10-seed conservation checks; paired 100-year run under 35–40s with deterministic event order and bounded keyframe growth.

Also add a static hygiene assertion over new M5.3 modules for no `Math.random`, DOM/Node imports, `localeCompare`, global `unlockedMethods`, or legacy literals outside `legacy-projection.ts` and the explicit disabled-mode compatibility adapter.

## 10. Tunable Knobs, Risks & Ordered M5.3 Implementation File Plan

### Proposed knobs

These are M5.3 starting defaults for owner review, not constants already present on main.

| Knob | Proposed default | Allowed tuning range | Failure mode if too low/high |
|---|---:|---:|---|
| Teaching distance | 2 tiles | 1–2 | Too low: cultural isolation; too high: implausible long-range transfer. |
| Minimum learner→teacher trust | 0.30 | 0.30–0.60 | Too low: poisoning; too high: fragmented knowledge islands. |
| Teaching cooldown per peer/method | 60 ticks | 30–180 | Too low: event/entry churn; too high: slow diffusion. |
| Observation radius | 4 | 3–4; 5 coast only with verified traverse | Too wide: hidden-information leak; too narrow: weak imitation. |
| Observation cap | 2 peers/agent/tick | 1–3 | Too high: O(N²)-like load and hint spam. |
| Observation peer/domain cooldown | 30 ticks | 20–120 | Too low: repeated hints; too high: missed new context. |
| Verification tolerance | max(0.15, 0.35 × abs(expectedDelta)) | floor 0.10–0.25; factor 0.25–0.45 | Too tight: seasonal false debunks; too loose: false claims survive. |
| Match trust delta | +0.04 | +0.02–+0.06 | Too high: trust farming; too low: no reward for reliable teaching. |
| Mismatch trust delta | -0.10 | -0.05–-0.12 | Too high magnitude: brittle social trust; too low: no deterrent. |
| Debunk memory valence | -0.25 | -0.15 to -0.40 | At/below -0.55 risks collision with grievance trigger. |
| Variant confidence threshold | 0.60 | 0.55–0.75 | Too low: noise refinement; too high: cultural stagnation. |
| Variant attempt cooldown | 120 ticks | 60–240 | Too low: variant storms; too high: slow cumulative culture. |
| Max variant perturbation | one adjacent band | fixed | Larger changes cease to be refinement and become unrelated experiments. |
| RefinementDepth cap | 8 | 4–12 | Too low: shallow lineage; too high: long-lived lineage metadata churn. |

### Risk register

| Risk | Mitigation |
|---|---|
| Echo chambers / correlated claims | Unverified taught entries stay distinct from verified entries; trust-weighted warnings; independent local trials; source and reporter remain separate. |
| Seasonal false debunking | Context comparability gate; no trust penalty for out-of-context tests; context bands and season masks part of signature. |
| `tryResolveDispute` collision | Debunk memory valence stays above -0.55; no dispute call or norm infraction from an epistemic mismatch. |
| Chronicle/event spam | Emit only on accepted transitions; bounded causes; per-peer/method cooldown; no event on rejected/duplicate attempts. |
| Winter survival cliff | Replace both old food-cap and spoilage effects; insulation affects spoilage, capacity requires a separately justified bounded signal; M5.4 winter A/B runs. |
| Keyframe growth | Fixed 24 knowledge entries, 12 peer hints, compact Welford stats, deep clone only bounded fields; retain all annual keyframes. |
| Trust poisoning | Directional learner trust, skepticism toward negative warnings, one-shot trust resolution, reporter-only deltas. |
| Verified knowledge regression | Merge invariant protects verified entries even when incoming confidence is higher; regression test at and below cap. |
| Performance regression | Spatial buckets, bounded scans, no pairwise all-agent observation scan, one-fork test run, 100-year benchmark. |

### Ordered minimal implementation plan (after M5.2 merge)

1. **Re-audit baseline first.** Confirm M5.2 merged to main; record new SHA; inspect its actual `experimentalLearning`, `exp_artifact_*`, `artifactMassLedger`, experimentation gate and conservation APIs. Rebase no assumptions from this spec over changed contracts.
2. **`src/sim/agents/knowledge.ts`.** Add reporter/latch/refinement fields and cloning; implement non-destructive merge helper; enforce verified-entry protection; keep Welford and cap invariants; add one-shot verification helper or explicit caller guard.
3. **New `src/sim/agents/legacy-projection.ts`.** Implement pure living-only projection and keep all four literal strings here (plus narrowly scoped disabled-mode compatibility handling).
4. **`src/sim/agents/agent.ts`.** Replace four discovery rolls and behavioural string branches with knowledge/property evaluation; keep legacy field as projection only; preserve hybrid experimentation gate from M5.2.
5. **`src/sim/interactions/interactions.ts`.** Extend `resolveLocalInteractions` with optional trailing options; replace label-only `tryTeach` with active provenance teaching, negative warning skepticism and passive coarse observation; preserve first eight parameters and existing M2/M4 behaviour when disabled.
6. **`src/sim/emergence/emergence.ts`.** Derive active knowledge/legacy projection from living verified entries; hints do not count as possession.
7. **`src/sim/engine.ts`.** Integrate verification and reporter trust deltas; remove shadow-transmission bypass; replace localeCompare; add event prefixes, bounded counters and telemetry; preserve M5.2 artifact accounting.
8. **`src/sim/history/history.ts`.** Deep-clone all new fields and include/restore any new counters in annual keyframes.
9. **`src/sim/contract.ts` — untouched during M5.3.** M5.3 exposes read-only `SimulationEngine.getProvenanceMetrics()` and stable `m5_*:` `HistoricalEvent.cause` prefixes without editing `contract.ts`. Batch additive v0.5 contract fields and the Option A vs Option B `HistoricalEvent.type` choice into M5.4.
10. **New `src/tests/m5-provenance.test.ts`.** Implement the nine focused tests above, plus static hygiene and compatibility checks. Do not modify the six existing suites unless a narrowly scoped assertion must be adapted with explicit owner approval.
11. **Verification and handoff.** Run full `npm run verify`, 10-seed conservation/determinism, paired 100-year timing, rewind byte-identity and legacy dual-mode tests. Commit/push implementation branch only; do not merge M5.3 without review.

### M5.4 handoff

M5.3 should deliver stable, auditable mechanics and telemetry, not tuned balance. M5.4 owns matched-seed evaluation of knowledge diffusion, verified/unverified ratios, trust changes, warning accuracy, seasonal context mismatch, variant depth, legacy-to-property parity, winter survival and runtime. Any change to the defaults above after initial implementation should be supported by measured A/B results and owner sign-off.

### Owner sign-off before coding

The following design choices govern implementation: (1) directional learner→teacher trust replaces the legacy symmetric max-trust gate for provenance claims; (2) **LOCKED: passive observation is hint-only in v0.5** — `recordMetaKnowledge()` updates `peerHints` only and creates no `KnowledgeEntry`; (3) context-incomparable verification records a local result but never penalizes the reporter; (4) winter food-cap replacement waits for a concrete M5.2 artifact signal if insulation alone cannot justify it; and (5) the proposed cooldown/observation/variant defaults in Section 10. M5.3 implementation remains gated on the merged M5.2 baseline and owner acceptance of the remaining choices.
