# RFC: Milestone 6 — General Interaction Primitives, Verifiable Commitments, Extensible Competence & Socially Recognized Roles

- **Target Repository:** `adityadhange/civ-sim-core`
- **Branch:** `docs/rfc-m6` (this RFC is the only file changed by the branch)
- **Baseline `main` SHA inspected:** `6d8e6cf` (`6d8e6cf603266f81d579b5037ed0c313ced67371`, PR #2 merge of M5.1 shadow integration; M5.0 + locked M5 RFC + `v0.4.1`)
- **Unmerged refs inspected strictly read-only:** `docs/m5-4-experiments` @ `e4f2c8c` (`docs/M5-4-EXPERIMENTS-PLAN.md`). `docs/m5-3-spec` @ `8af0cdbb` and `docs/rfc-m7` @ `44a8033` are also read-only references. M5.2 implementation APIs and M5.3 provenance fields remain unmerged dependencies.
- **Status:** Architecture-only RFC. Zero code, test, config, bundle, or existing-doc modifications.
- **Scope guardrails honored:** exactly one new file (`docs/RFC-M6-INTERACTION-PRIMITIVES-AND-ROLES.md`); no edits to `src/`, `src/tests/`, `dist/`, `package.json`, `package-lock.json`, `tsconfig.json`, `vitest.config.ts`, `vitest.setup.ts`, `.gitignore`, `.nojekyll`, `.github/workflows/publish-engine.yml`, or any existing `docs/` file; no touching any existing branch; no `npm` commands.

All file paths, symbol names, constants, formulas, and line ranges below were verified directly against `main` @ `6d8e6cf` unless explicitly marked **[unmerged — `docs/m5-4-experiments` `e4f2c8c`]**.

---

## 1. Executive Summary, Goals & Non-Goals

### 1.1 Baseline & How M6 Builds on M5

M5 (M5.0 merged in `main`, M5.1 merged via PR #2 at `6d8e6cf`) replaced fixed discovery catalogues and fixed tool recipes with generalized experiential knowledge and property-based material experimentation. M6 completes the behavioral transition the Emergence Audit flagged and M5's Section 7.1 explicitly deferred (RFC-M5 `docs/RFC-M5-GENERALIZED-LEARNING.md` lines 822–826): stop encoding developer-prescribed social transactions and fixed skill enums; replace them with reusable, domain-neutral interaction primitives, verifiable local commitments, extensible domain-keyed competence, and Layer 4 socially recognized roles that emerge solely from repeated contribution, local peer perception, and structural dependence.

M6 interacts with the six **Approved Decisions (Locked — 2026-12-31)** (RFC-M5 lines 1184–1195) as follows:

| Locked M5 decision | M6 interaction |
| --- | --- |
| 1. Legacy `knownDiscoveries` read-only projection until v0.6, removal deferred to v0.6 | M6 applies the identical pattern to the fixed skill enums: `AgentSkillsSnapshot` stays a read-only projection through v0.6 (Section 5.5), deferring its removal to v0.7. |
| 2. Strict instant Knowledge Mortality (Law 5) | M6 keeps Law 5 untouched: promises of dead parties expire as `expired_incapacitated` and role recognition severs instantly on death (Section 6.3). No post-mortem credit. |
| 3. Unified `KnowledgeEntry[]` with `MAX_KNOWLEDGE_ENTRIES = 24` and O(1) Welford `RunningOutcomeStats` | M6 reuses `KnowledgeEntry` as a first-class transfer payload (Section 3.1 `offer`) and reuses the same O(1) Welford pattern for its new bounded counters (Section 4.1); no unbounded outcome history arrays anywhere. |
| 4. Hybrid experimentation gate (`foodSecure` + desperation probe) | M6 does not modify the gate; the `request` primitive's urgency derives from the same biological state (`hunger`, `energy`, season) already read by the gate. |
| 5. Raw materials only (`food`, `wood`, `stone`), extensible `registerMaterial` | M6 builds competence on `deriveDomainKey` + material-property domains so a registered synthetic material (e.g. `clay`) spawns competence and role domains with zero enum edits (Sections 5.2, 5.6). |
| 6. Full annual keyframes through v0.5 with compact deterministic keys and O(1) Welford stats | M6 extends the keyframe with bounded M6 state and re-analyzes size (Section 10.3); No dead-agent cognition stripping is implemented or assumed: `cloneAgents()` in `src/sim/history/history.ts` deep-clones `knowledge`, `peerHints`, and `artifacts` for every agent, including dead agents. `SimulationEngine.getKeyframeStats()` already exists in `src/sim/engine.ts` (1215–1248). |

Existing gameplay at `6d8e6cf` is built on exactly three raw materials (`food`, `wood`, `stone`: `RAW_MATERIAL_KEYS`, `src/sim/world/materials.ts` lines 171–175) and 360-tick years (`DEFAULT_TICKS_PER_YEAR`, `src/sim/agents/knowledge.ts` line 16; `WorldConfig.ticksPerSeason` default 90, `src/sim/contract.ts` line 10), with annual keyframes (`saveAnnualKeyframe`, `src/sim/engine.ts` lines 226–259).

### 1.2 Explicit Goals

1. **10 reusable interaction primitives** (`offer`, `request`, `accept`, `reject`, `transfer`, `promise`, `keep`, `break`, `cooperate`, `contest`) as composable, deterministic, strictly local, domain-neutral schemas and pure transition functions in a proposed `src/sim/interactions/primitives.ts`.
2. **Verifiable local agreements/promises** (`PromiseRecord`) with bounded lifecycle, witness observability, and explicit voluntary-defection vs involuntary-incapacity distinction.
3. **Trust calibration** — scalar `agent.trust[peerId]` retained as canonical with a minimal bounded multi-axis augmentation evaluated and decided (Section 4.3).
4. **Extensible domain-keyed competence** (`src/sim/agents/competence.ts`, proposed) replacing the fixed 5-key `SKILL_KEYS` gameplay reads while keeping a read-only legacy projection.
5. **Layer 4 read-only socially recognized role & structural dependence tracking** (`src/sim/emergence/roles.ts`, proposed) with a hard zero-role-gated-logic guarantee.
6. **Zero scripted institutions**: no governments, laws, courts, police, classes, professions, religions, or currency unlocks anywhere in `src/sim/`.
7. **Full determinism, conservation, and rewind byte-identity** preserved (Invariants Laws 1–6, `docs/INVARIANTS.md`), with ASCII (`<`/`>`) ordering everywhere instead of `localeCompare`.

### 1.3 Explicit Non-Goals

- No re-implementing M5 experimentation/provenance machinery; M6 consumes it (`KnowledgeEntry`, `deriveDomainKey`, `MetaKnowledgeEntry`, `transmitKnowledge`, `registerMaterial`) as-is.
- No LLM inside `src/sim/` (also M5.4 non-goal, [unmerged — `docs/m5-4-experiments` `e4f2c8c`] Section 1.4).
- No preset governments, laws, courts, police, social classes, profession/job enums, religions, or currency unlocks.
- No global market order book, no global credit registry, no omniscient breach broadcast.
- No Continent B / island watercraft colonization (`isWalkableBiome`, `src/sim/world/world.ts` lines 352–354 stays unchanged) and no M7 historical genealogy analyzer (RFC-M5 lines 828–834).
- No UI work; `civ-sim-ui` keeps consuming `contract.ts` separately.
- No modifications to frozen `dist/v0.3/` and `dist/v0.4/` (both present at `main` `6d8e6cf`) or the future `dist/v0.5/`.

---

## 2. Codebase Diagnosis & Hardcoded Coupling Audit (at `6d8e6cf`)

### 2.1 Hardcoded social transactions in `src/sim/interactions/interactions.ts` (901 lines)

| Coupling | Location (file:lines) | Detail |
| --- | --- | --- |
| Share utility | `computeShareUtility` 113–116 | `cooperation * 0.65 + trust * 0.55` — share action exists only as a named function. |
| Steal utility | `computeStealUtility` 118–127 | `hungerFactor * 0.45 + aggression * 0.35 + riskTolerance * 0.2 - trust * 0.4` with `hungerFactor = clamp((hunger - 50)/50, 0, 1)`. |
| Share execution | `tryShare` 549–597 | Gates `giver.inventoryFood >= 2 && receiver.hunger >= 55`, `utility > 0.28`, transfer `min(receiverCap, giver.inventoryFood - 1.0, 2.0)`; trust bumps `+0.25` receiver→giver, `+0.08` giver→receiver (560–561); memories valence `0.75`/`0.4`. |
| Steal execution | `trySteal` 606–697 | Gates `hunger >= 65`, `inventoryFood < 1.2`, tile scarce (`foodStock < 0.5`) or winter; stolen `min(cap, victim.inventoryFood * 0.45, 2.0)`; victim health −5; trust −0.6 victim→thief (629); witnesses within `WITNESS_RADIUS` −0.3 (656–682). |
| Coexistence trust bump | 699–712 | `trustAB/trustBA >= -0.1`, both `cooperation > 0.3`, `prng.chance(0.08)` → mutual `+0.08`. |
| Teaching | `tryTeach` 715–744 | Label-only: `effTrust >= 0.3`, `prob = clamp(0.04 * effTrust * curiosity, 0.002, 0.12)`, copies `knownDiscoveries` strings. (M5.1 shadows this via `applyShadowTransmission`, engine.ts 909–977.) |
| Reproduction coupling | 746–863 | Requires `mutualTrust >= 0.25` (749, 764) inside the pair loop; child gets kinship prior `setPeerTrust(..., 0.55)` (849–853). |
| Dispute resolution | `tryResolveDispute` 162–332 | Mediated restitution (194–265): mediator selection needs mutual trust `>= 0.25` and `cooperation >= 0.45` (185–186), restores `min(0.8, offender.inventoryFood - 0.5, foodRoom)` food or `min(0.6, ...)` wood; trust bumps 0.22/0.1/0.08/0.08 (223–226); witnesses `+0.1` (227–243). Unmediated retaliation (267–306): `aggression > 0.55`, energy −6 both, health −4 offender, recovered `min(0.6, ...)` food, trust −0.2/−0.25. Informal shunning (308–331): trust −0.1, event when local reputation crosses −0.35 (323). |
| Grievance precondition | 143–160 | Memories with `kind === 'social_event' && valence <= -0.55 && strength >= 0.35` define disputable grievances — dispute logic is welded to memory internals. |
| Pair loop & distance | 334–402 | Spatial tile buckets (335–344), pair dedup via `seenPairs` (346–384), interaction distance strictly `Manhattan <= 2` (365–368). |
| Cooldowns | 165–166 (`lastDisputeTick < 20`), 398–399 (`lastTradeTick >= 25`) | Per-pair/per-agent tick cooldowns are hardwired per transaction type. |
| Medium-trade gossip | 409–445, 486–545 | `goodLiquidity` learning: failed complementary match bumps `goodLiquidity[learned] += 0.035` (523–528), trusted-pair averaging `+ (mean - v) * 0.1` (534–542), `clampLiquidity` to `[0.05, 1.0]` (108–111). |
| 8-parameter signature | `resolveLocalInteractions` 129–138 | `(agents, world, season, tick, prng, nextAgentId, nextMemoryId, ticksPerYear)` — used by `src/tests/milestone2.test.ts` Test 2 (line 56: "Social Divergence…"). |
| Reputation readout | 869–898 | Recomputes `agent.reputation` from peers within Euclidean-capped `PERCEPTION_RADIUS = 4` neighborhood. |

### 2.2 Hardcoded exchange logic in `src/sim/interactions/barter.ts` (287 lines)

- `BULK_GOODS = ['food','wood','stone']` (line 12), `BULK_QTYS = [0.5, 1.0, 1.5]` (line 13) — the entire offer lattice is a fixed 3×3 grid.
- `baseMarginalUtility` 29–61: hand-tuned per-good formulas, e.g. food `(0.35 + hunger/100 * 1.4 + winter 0.45) / (1 + inventoryFood * 0.42)`, wood denominator `1 + inventoryWood * 0.55`, stone `1 + inventoryStone * 0.65`, tool `(tools.length === 0 ? 1.1 : 0.35) * (0.6 + max(foraging, woodcutting, farming))`.
- `computeMarginalUtility` 68–82: liquidity premium `goodLiquidity[good] * 0.42 * failures/(failures + 3)`.
- `tryExecuteBilateralBarter` 144–286: 5-arg compatibility `(a, b, season, minGain = 0.05, context?)` (144–150); mutual trust floor −0.2 (151–152); swap search over bulk-for-bulk (170–198), bulk-for-tool (201–228), tool-for-bulk (229–255); atomic execution with exact conservation (259–285); `findTradeableTool` requires `durability >= 5` (132–137).

### 2.3 Norms & property interactions

- `src/sim/interactions/norms.ts` (80 lines): `PERCEPTION_RADIUS_LOCAL = 4` (line 3); `computeLocalReputation` 14–37 (`directTrust * 0.7 + gossipScore * 0.3`, gossip only from peers with `trustInPeer > 0.2`); `isOstracizedBy` 43–53 with the analytic fast path `0.7 * direct - 0.3 > -0.35` (51) and the `-0.35` threshold (52); `isLocallyOstracizedByPeers` 60–79 (mean local reputation `<= -0.35`).
- `src/sim/agents/agent.ts` (1330 lines): `PERCEPTION_RADIUS = 4` (49), `MAX_TRUST_PEERS = 40` (51), `trust: Record<string, number>` max 40 peers (77); cache `store_cache` gating `canStoreCache` 783–797 (`lastStoreTick >= 10`, marker owner or trust `>= 0.35`); authorized `withdraw_cache` 799–812; `trespassEligible` 818–829 and `trespassUtility` 830–836 (`(hunger-45)/55 * 0.55 + aggression*0.3 + riskTolerance*0.2 - normRespect*0.55 - trust*0.25`), `trespassScore` gate `> 0.28` (837–842).
- `src/sim/engine.ts` (1267 lines): trespass event post-processing with owner-present checks and witness trust penalties at 423–442; `markerStrength`/`markerAgentId` live on `TileState`/`TileSnapshot` (`src/sim/contract.ts` 34–35, `src/sim/world/world.ts` 11; `MARKER_DECAY_PER_TICK = 0.00035`, world.ts line 9); `normRespect` on `AgentState` (agent.ts 89) and `AgentSnapshot` (contract.ts 69).

### 2.4 Fixed skill & role-like labels in `src/sim/agents/skills.ts` (188 lines) and `src/sim/contract.ts` (174 lines)

- `SkillKey` union (line 4) and `SKILL_KEYS = ['foraging','woodcutting','mining','crafting','farming']` (15–21).
- `SKILL_FLOOR = 0.02` (23), `SKILL_DECAY_FACTOR = 0.992` (24), prior clamp `clampPrior` max 0.12 (31–34).
- `createInitialSkills` 36–52: founder-trait priors (e.g. farming `0.02 + cooperation * 0.045 + noise`).
- `recordSkillPractice` 74–86: `gain = 0.025 * (1 - current) * (0.6 + 0.8 * curiosity)`.
- `decayUnusedSkills` 88–98: seasonal, floor at `SKILL_FLOOR`.
- `derivePrimaryFocus` 103–137: `'generalist'` when `bestVal - mean < 0.12` (121), otherwise one of 5 fixed labels (7–13, 125–136). Display-only by contract (docstring 100–102), but it is the only "role" vocabulary in the codebase and is read by settlement clustering (`src/sim/emergence/emergence.ts` 188–200: `focusCounts`/`dominantFocus`).
- `computeSpecializationIndex` 143–188: per-agent spread `(top - mean)/0.8` (161), pairwise L1/5 over a 60-agent sample cap (166), combined `avgSpread * 0.65 + avgPairDiff * 0.35` (187).
- `AgentSkillsSnapshot` (`src/sim/contract.ts` 13–19) and `AgentSnapshot.primaryFocus` (63) freeze this vocabulary into the public contract; gameplay formulas read named keys directly (`barter.ts` 42, 47, 55–57; `agent.ts` 943, 973, 996, 1054).

### 2.5 M5 seam points M6 reuses directly

| Symbol | Location | M6 reuse |
| --- | --- | --- |
| `ActionPrimitive` | `src/sim/agents/knowledge.ts` 21–28 | `'gather' | 'combine' | 'apply' | 'store' | 'tend' | 'traverse' | 'observe'` — domain-key vocabulary for competence; M6's `cooperate` maps onto these primitives per participant. |
| `deriveDomainKey(action, inputSignature)` | knowledge.ts 299–305 | Returns `` `${action}:${inputToken(signature.primary)}` `` — the canonical competence domain key; new materials/actions yield new keys with zero enum edits. |
| `MetaKnowledgeEntry` | knowledge.ts 116–122 (`peerId`, `domainKey`, `perceivedReliability`, `observedTick`, `strength`), cap `MAX_PEER_HINTS = 12` (13) | The substrate for "knowing who knows": socially recognized expertise (Section 6.3) reads exactly these hints, no new global registry. |
| `KnowledgeEntry` | knowledge.ts 86–114, cap `MAX_KNOWLEDGE_ENTRIES = 24` (10), Welford `updateOutcomeStats` 229–256, `computeKnowledgeConfidence` 368–384 | Payload of knowledge-transfer offers; confidence feeds negotiation utility (Section 7.4). |
| `ArtifactState` | `src/sim/world/materials.ts` 55–64; `combineMaterialsToArtifact` 228–403; `registerMaterial` 188–200; `DEFAULT_MATERIAL_REGISTRY` 131–169 | Transferable asset with exact `inputMassBreakdown` conservation; synthetic-material extensibility proof (Section 5.6). |
| Shadow hooks | `src/sim/engine.ts`: `ensureShadowState` 707–711, `recordShadowKnowledge` 713–736, `applyShadowAfterTick` 738–862, `applyShadowTransmission` 909–977 | M6.1 mirrors this proven dual-write pattern (Section 9, Stage M6.1). |
| Artifact namespaces | Current `agent.artifacts` `shadow_<toolId>` entries are read-only 1:1 mirrors of `agent.tools`, rebuilt each tick by `applyShadowAfterTick` (`engine.ts` 738–862; alignment 833–861). | Never transfer, wear, salvage, cap-count or ledger-count `shadow_*`. Pending M5.2 only: `exp_artifact_*`, `MAX_ARTIFACTS_PER_AGENT = 3`, and `artifactMassLedger` (`input`, `dudLost`, `salvaged`, `lost`). |

**Determinism hygiene flag:** `applyShadowTransmission` currently sorts teacher knowledge with `a.methodKey.localeCompare(b.methodKey)` (`src/sim/engine.ts` line 921). Replace it with pure ASCII `<`/`>` comparison as a separately verified determinism hygiene fix.

### 2.6 Test compatibility inventory (at `6d8e6cf`)

| Suite | Tests | Interaction with M6 surface |
| --- | --- | --- |
| `src/tests/invariants.test.ts` | 6 (`describe` line 12; its 13, 26, 38, 78, 95, 109) | Laws 1–6; M6 must not weaken any (Section 9.6). |
| `src/tests/milestone2.test.ts` | 5 (22, 56, 156, 190, 252) | Test 2 calls `resolveLocalInteractions` directly with the 8-param signature (Section 2.1). |
| `src/tests/milestone3.test.ts` | 7 (21–248) | Test 5 depends on `tryExecuteBilateralBarter` semantics and `minGain = 0.05`. |
| `src/tests/milestone4.test.ts` | 11 (55–975) | Tests 2, 3, 8, 9, 10 exercise marker/trespass/dispute/witness paths M6.3 replaces behind the flag. |
| `src/tests/m5-foundation.test.ts` | 8 (116–867) | Pure M5 schemas; M6 must keep `registerMaterial` extensibility (Test 4, line 361) and static purity (Test 8, line 867). |
| `src/tests/m5-shadow.test.ts` | 6 (35–166) | Test 1 pins v0.4.1 behavioral parity (Seeds 42/303, 25 years) — M6.1 must reproduce this shadow pattern. |

---

## 3. Unified 10-Primitive Interaction Algebra (proposed `src/sim/interactions/primitives.ts`)

### 3.0 Design axioms

A1. **Strictly local:** every primitive requires `Manhattan(a, b) <= INTERACTION_RADIUS` (`INTERACTION_RADIUS = 2`); `WITNESS_RADIUS = 4` is reserved for observers/reputation/gossip. Read only the two agents' bounded state, nearby living peers, and the shared tile. No global queries.
A2. **Domain-neutral:** payloads are typed unions over existing assets (bulk good, `ArtifactState`, `KnowledgeEntry`, cache access grant, labor), never named transaction enums.
A3. **Deterministic:** all randomness via the injected `PRNG` (`src/sim/prng.ts` 15–59); all orderings via pure ASCII `<`/`>` on ids/keys; all arithmetic clamped and finite.
A4. **Atomic & conserved:** every state transition either fully applies or fully aborts; `|delta| < 1e-6` on every ledger-checked quantity (Section 3.4).
A5. **Composable:** complex legacy behaviors are compositions (Section 3.2), not special cases; the legacy functions stay intact until M6.3 removes them behind the flag.

### 3.1 The primitives

Shared types (proposed):

```ts
type Payload =
  | { kind: 'bulk'; good: 'food' | 'wood' | 'stone'; qty: number }
  | { kind: 'artifact'; artifactId: string }                    // pending M5.2 exp_artifact_* only; never shadow_*
  | { kind: 'knowledge'; methodKey: string }                    // M5 transmitKnowledge handoff
  | { kind: 'cacheAccess'; tileX: number; tileY: number; untilTick: number }
  | { kind: 'labor'; action: ActionPrimitive; domainKey: string; targetX: number; targetY: number; effort: number };

type ReasonCode =
  | 'low_trust' | 'ostracized' | 'insufficient_surplus' | 'unfavorable_utility'
  | 'capacity_full' | 'competing_commitment' | 'high_risk';

interface PromiseRecord {
  id: string;                       // nextPromiseSeq
  promisorId: string;
  promiseeId: string;
  kind: string;                     // payload kind or 'restraint' | 'labor'
  domainKey: string;                // deriveDomainKey or 'access:<x>,<y>' etc.
  owedPayload?: Payload;            // deferred delivery
  promisedRestraint?: { tileX: number; tileY: number; untilTick: number }; // non-aggression / no-withdraw
  createdTick: number;
  deadlineTick: number;
  witnessIds: string[];             // max 4 living witnesses within WITNESS_RADIUS at creation
  trustAtStake: number;             // bounded [0, 1]
  status: 'open' | 'kept' | 'broken' | 'expired_incapacitated' | 'cancelled';
}
```

1. **`offer`** — propose giving a `Payload`, optionally conditioned on a reciprocal `request` or deferred `promise` (`consideration?: { requested?: Payload; deferredPromise?: PromiseSpec }`). Zero demand = voluntary gift. Pure evaluation: builds an `OfferMsg` and scores it (Section 7.4); no state change.
2. **`request`** — solicit a payload, access, assistance, knowledge transfer, or cooperation from a nearby living peer. Carries `urgency ∈ [0, 1]` derived from biological need/context (`hunger`, `inventoryFood`, season, `MAX_OPEN_PROMISES_PER_AGENT` headroom), mirroring the need factors already inside `computeStealUtility` (interactions.ts 118–127) and `trespassUtility` (agent.ts 830–836) — urgency is an input, never a scripted outcome.
3. **`accept`** — commit to an offer or request. Executes an atomic immediate `transfer`, or instantiates a verifiable `PromiseRecord` for deferred fulfillment. Refuses (produces `reject`) if preconditions fail.
4. **`reject`** — decline with exactly one bounded `ReasonCode`. Rejections update `recentBarterFailures`-style friction counters (reusing the `recentBarterFailures` semantics, agent.ts 92) and feed a bounded negative memory (`recordMemory`, `src/sim/agents/memory.ts` 44–87), but are **not** logged as individual chronicle events (Section 10.2).
5. **`transfer`** — atomic, strictly conserved movement of bulk stock between two living agents, between an agent and a tile cache (`cachedFood/cachedWood/cachedStone`, world.ts 6–8, `MAX_TILE_CACHE_*`), of an `ArtifactState` between inventories (pending M5.2 `MAX_ARTIFACTS_PER_AGENT = 3`), or of epistemic state via M5 `transmitKnowledge` (knowledge.ts 585–661, preserving original `sourceAgentId` provenance). `transmitKnowledge()` sets `sourceAgentId = teacherEntry.sourceAgentId ?? teacherId`, preserving inventor/ancestor lineage at depth ≥ 2. Direct-teacher attribution/debunking requires `reportedByAgentId` (planned on unmerged `docs/m5-3-spec` @ `8af0cdbb`, not on main). Independently verified entries MUST NOT be overwritten by higher-confidence unverified taught copies. Never mints or clones mass; respects `getMaxInventoryFood` (agent.ts 109–114), `MAX_INVENTORY_WOOD = 6.0` / `MAX_INVENTORY_STONE = 4.0` (tools.ts 1–2).
6. **`promise`** — create a `PromiseRecord` (schema above) with `deadlineTick > createdTick`, `witnessIds` = living agents within `WITNESS_RADIUS` other than the two parties (bounded to 4, ASCII-sorted by id), `trustAtStake = clamp(0.3 + 0.4 * mutualTrust, 0, 1)`. Enforces `MAX_OPEN_PROMISES_PER_AGENT` (Section 4.1).
7. **`keep`** — fulfill an open `PromiseRecord` at or before `deadlineTick` via atomic `transfer` or verified cooperative action execution. Updates reliability (Section 4.3); witnesses in `witnessIds` that are still alive and within `WITNESS_RADIUS` observe fulfillment and update their trust in the promisor positively, proportional to `trustAtStake`.
8. **`break`** — default on an open record when `tick > deadlineTick`, or explicit repudiation before it. The resolver computes a **breach class** first:
   - `voluntary`: promisor alive, `hunger < 65`, and held ≥ the owed quantity (or could have performed the restrained/labor action) at deadline — observers apply the full negative update.
   - `involuntary`: promisor dead, `hunger >= 65`, or the owed stock verifiably lost externally (e.g. spoilage) — observers apply a reduced update (default multiplier 0.35, Section 8) and the record closes as `expired_incapacitated` (death) or `broken` with reduced valence.
   This distinction reuses exactly the observable facts witnesses can already perceive (position, `alive`, `hunger`, inventories) — no global registry.
9. **`cooperate`** — coordinated multi-agent execution on a shared tile/task (co-tending a plot, shared cache maintenance, joint extraction/construction, active teaching session). Participants commit `effort ∈ (0, 1]`; the produced yield is split strictly according to the agreed terms recorded at formation (arbitrary share vector, e.g. proportional to effort, or fixed by the offer terms). **No hardcoded egalitarian or hierarchical split formula exists in the engine** — the split is data of the agreement. Each participant's effort and outcome feed their `competence` domain (Section 5) and the contribution summaries (Section 6.2).
10. **`contest`** — active challenge over a disputed resource, marked tile/cache, artifact, or unresolved breach. Sub-outcomes, chosen by deterministic scoring over local traits (`aggression`, `cooperation`), third-party presence (living peers within `WITNESS_RADIUS` and their `trust` stance), and relative `energy`/`health`:
    - `yield` / `concede` — challenger or holder backs down; possibly a `promise` of future restraint.
    - `mediated_settlement` — a third party's `offer` of arbitration terms, resolved via `accept` (this *replaces* the hardcoded mediator scan of `tryResolveDispute` interactions.ts 177–192 with an emergent proposal).
    - `intimidation` / `retreat` — posture exchange with energy cost, no mass movement.
    - `scuffle` — physical contest with bounded energy/health cost (bounds inherited from the retaliation block, interactions.ts 267–283: energy −6, health −4 per event) and **atomic recovery** of at most the disputed quantity.

### 3.2 Exact Legacy Equivalence Table

Every M1–M4 social behavior at `6d8e6cf` maps onto primitive compositions with **no special-case transaction enums**:

| Legacy behavior (location at `6d8e6cf`) | M6 composition |
| --- | --- |
| Food share (`tryShare`, interactions.ts 549–597, called at 599–601) | `offer(bulk food, zero demand)` → `accept` → `transfer`; trust/memory updates move from hardcoded bumps (560–561) into the accept/keep reliability updates. |
| Scarcity theft (`trySteal`, 606–697) | `contest(tile-adjacent food)` with sub-outcome `scuffle`/`intimidation`; victim-side effect equivalent to the old health/trust penalties emerges from contest costs and witness observation. Theft remains *possible* (scarcity + low trust + aggression) but is no longer a named action. |
| Direct barter (`tryExecuteBilateralBarter`, barter.ts 144–286) | `offer(bulk A qty, condition: request bulk B qty)` → `accept` → two `transfer`s (or one double-sided atomic transfer). The 3×3 `BULK_QTYS` lattice generalizes to utility-driven quantities (Section 7.4). |
| Emergent medium trade (interactions.ts 409–445, 486–545) | Same chain as barter, where the requested side is a good the offerer itself learned to value from friction — `goodLiquidity` (kept as the learned liquidity state) enters the offer/accept utility premium (Section 7.4), preserving the M4 mechanism without the named "medium trade" branch. |
| Teaching (`tryTeach`, 715–744) + M5.1 shadow (`applyShadowTransmission`, engine.ts 909–977) | `request(knowledge methodKey)` → `accept` → `transfer` (epistemic) via M5 `transmitKnowledge`; can also run as a `cooperate` teaching session. |
| Store cache (`canStoreCache`, agent.ts 783–797) | Unilateral action stays; optionally wrapped as `offer(cacheAccess)` when another agent is present and trusted. |
| Withdraw cache (`canWithdrawAuthorized`, 799–812) | `transfer` between tile cache and agent, gated by the existing marker/trust/plot-claim predicates (unchanged rules, relocated behind the transfer preconditions). |
| Property trespass (`trespassEligible/trespassUtility`, 818–842; engine.ts 423–442) | `contest(marked tile/cache)`; owner-present witnesses react via their own primitives (`contest`, `reject`, future `promise` of restraint), replacing the hardcoded witness trust penalty block (engine.ts 431–442) with witness-driven updates. |
| Mediated restitution (`tryResolveDispute` 194–265) | `contest(breach or grievance)` → third party emits `offer(arbitration terms: restitution payload)` → `accept` → `transfer` restitution. |
| Unmediated retaliation (267–306) | `contest` → `scuffle` sub-outcome with the same energy/health cost bounds and atomic recovery quantity. |
| Informal shunning (308–331) | Repeated `reject(reason: 'ostracized' | 'low_trust')` + `isOstracizedBy` predicate (norms.ts 43–53) — shunning becomes the *absence* of accepted interactions, observed at Layer 4, rather than a coded event. |
| Coexistence bonding (699–712) | Emergent from repeated low-stakes `offer`/`accept` gift exchanges; the `prng.chance(0.08)` bump becomes the natural trust drift of successful trivial interactions. |
| Reproduction (746–863) | Unchanged in M6.0–M6.2; in M6.3 the `mutualTrust >= 0.25` gate (764) reads the same trust store (possibly multi-axis, Section 4.3) — reproduction is not a social primitive and stays a biological pair rule. |

### 3.3 Novel Emergent Behaviors Enabled (impossible at v0.4.1)

- **Deferred credit / IOU promises across winter:** autumn food surplus promised against spring wood (Experiment 6.1/11.1).
- **Harvest-share labor pacts:** `cooperate` on a plot with a promised share of the germinated yield (`promise` with `owedPayload` quantified at formation).
- **Mutual plot-respect non-aggression agreements:** bilateral `promise(promisedRestraint)` around marked tiles — property becomes a *negotiated* convention instead of only a marker threshold (agent.ts 790–792, 805–808).
- **Conditional aid:** `offer` with `consideration.requested` = future labor or restraint.
- **Multi-agent pooled cache maintenance:** `cooperate` on `store` actions raising a shared `cachedFood` stock.
- **Reputation-backed apprenticeship offers:** `offer(knowledge)` conditioned on `cooperate` sessions, accepted preferentially when the teacher's recognition is high (Section 6.3).
- **Third-party arbitration offers:** any nearby trusted agent can propose mediation terms (no hardcoded mediator scan).
- **Coalition contests:** multiple agents' `contest` participation weighted by third-party presence and trust stances.

### 3.4 Atomicity & Conservation Proofs

Preconditions for every mass-moving primitive (`transfer`, `keep` fulfillment, `cooperate` yield split, `contest` recovery):

- P1: both parties `alive` and `Manhattan distance <= INTERACTION_RADIUS` at the tick of execution (re-verified inside the transition, not trusted from proposal time).
- P2: source stock ≥ quantity before mutation; capacity headroom (`getMaxInventoryFood`, `MAX_INVENTORY_WOOD/STONE`, `MAX_TILE_CACHE_*`, tool slot count) ≥ quantity on the receiving side.
- P3: the transition applies all debits and credits in one synchronous block with no intervening PRNG draws or world mutation; any failed sub-step aborts the whole transition (rollback-free by construction: state is only mutated after all checks pass).
- P4: artifacts move by identity (`tools.splice` + `push`, as barter.ts 260–275 already does); `inputMassBreakdown` is never recomputed on transfer, so M5 artifact mass is conserved by identity.
- P5: knowledge transfer goes exclusively through `transmitKnowledge`/`verifyTransmittedKnowledge`, preserving `MAX_KNOWLEDGE_ENTRIES = 24` eviction and `sourceAgentId` provenance; epistemic handoff creates no duplicated `methodKey` ownership ambiguity (one entry per `methodKey` per agent, engine.ts 937–944).
- P6: tile-cache transfers hit `world.ledger` exactly as the existing `store_cache`/`withdraw_cache` paths do (engine.ts conservation check `getMultiResourceConservationTotals`, engine.ts ~1132–1160, stays authoritative).

Under P1–P6, for each tick: `Σ inventories + Σ tile stocks` changes only by the same ± quantity on both sides, hence `|delta| < 1e-6` holds for food, wood, stone, seeds (`MAX_PLANTED_SEEDS` accounting unchanged), and M5 artifact mass; the invariant test law 3 (`invariants.test.ts` line 78; milestone3.test.ts line 21) remains verifiable.

---

## 4. Commitments, Local Reputation & Emergent Conventions

### 4.1 Bounded Promise/Agreement Lifecycle

- **`MAX_OPEN_PROMISES_PER_AGENT = 6`** (recommended), counting records where the agent is either promisor or promisee. Reject with `competing_commitment` if either party is at cap; each party's bounded open-promise view remains ≤ 6. The old 1–2 MB estimate is superseded by the combined M5+M6 estimate in Section 10.3.
- **Cleanup:** on each deadline check pass, records transition deterministically: `kept`/`broken`/`expired_incapacitated`/`cancelled` records are removed from `agent.openPromises` immediately and summarized into bounded per-direction counters (Section 6.2). Dead parties: when an agent dies, all open records where it is promisor close as `expired_incapacitated` (feeding reduced observer updates); records where it is promisee close as `cancelled` with zero trust effect.
- **Deterministic deadline checking order:** once per tick, before `resolveLocalInteractions`, iterate living agents in existing array order (agents are stored in deterministic insertion order, engine.ts 222, 572), and within each agent iterate `openPromises` sorted by `(deadlineTick asc, id ASCII asc)`.
- **Rewind serialization:** `nextPromiseSeq` joins the keyframe sequence block (`AnnualKeyframe`, `src/sim/history/history.ts` 11–42, next to `nextAgentSeq`…`nextArtifactSeq` at 15–19); `openPromises` deep-clone via a new branch in `cloneAgents` (history.ts 62–82). See Section 10.4.

### 4.2 Strictly Local Observability

- Observers of a `keep`/`break`/`contest` resolution: the promisor, the promisee, and `witnessIds` ∩ (living ∧ within `WITNESS_RADIUS` at resolution tick). No global credit bureau, no omniscient breach broadcast.
- Beyond direct witnesses, information spreads exactly the way reputation already does: trusted local peer gossip inside `computeLocalReputation` (norms.ts 14–37, `trustInPeer > 0.2`, distance ≤ `WITNESS_RADIUS = 4` / existing `PERCEPTION_RADIUS_LOCAL = 4`). A breach in camp A is invisible to camp B until a trusted chain carries it — and it decays with memory (`MEMORY_DECAY_FACTOR = 0.985`, `src/sim/agents/memory.ts` line 2).
- Promise rejection (`reject`) is observable only by the two parties (plus incidentally nearby peers who *see* the exchange, mirroring the witness pattern of trySteal, interactions.ts 656–682 — recommended default: rejection is pairwise-only; observed refusal enters memory only of the two parties).

### 4.3 Trust Representation Trade-Off

| Option | Pros | Cons |
| --- | --- | --- |
| Keep scalar `agent.trust[peerId]` (agent.ts 77) | Zero migration; every existing formula (norms.ts, barter.ts 151, interactions.ts everywhere) untouched; `MAX_TRUST_PEERS = 40` semantics unchanged; smallest keyframe footprint. | Conflates warmth, reliability, and competence; a reliable-but-cold expert and a warm-feckless friend are indistinguishable. |
| Full multi-axis tuple per peer (benevolence, reliability, competence) × 40 peers | Richest differentiation. | 3× trust state and keyframe cost; every one of the ~20 existing trust read sites needs a migration rule; risk of subtle divergence between axes breaking the m5-shadow parity pinning (m5-shadow.test.ts line 35). |
| **Recommended: scalar canonical + single derived reliability side-channel** | Keep `agent.trust[peerId]` as the single canonical scalar (all existing sites untouched). Add one bounded map `promiseReliability: Record<string, { kept: number; broken: number }>` (bounded to `MAX_TRUST_PEERS` entries with the same `setPeerTrust` eviction policy, agent.ts 116–139). Offer/accept utility and deference read a blend `0.55 * scalar + 0.25 * reliabilityScore(peer)`; only promise-creation pricing reads reliability directly. | One extra bounded map (≈ 40 × ~16 bytes/agent), rewind-cloned; a two-axis *effective* trust without rewriting the trust graph. |

**Commitment:** scalar canonical + derived `promiseReliability` side-channel (Open Decision 1, Section 12.1). Migration notes: add the map in M6.1 (optional, default empty); `cloneAgents` clones it; `setPeerTrust` eviction mirrors into it; no existing formula changes in M6.1–M6.2.

### 4.4 How Conventions Emerge Without Scripting

(a) **Exchange conventions / indirect mediums.** Chain: failed direct matches raise `recentBarterFailures` (interactions.ts 496–505) → liquidity premium raises the subjective value of historically acceptable goods (`computeMarginalUtility`, barter.ts 74–81) → under M6, this premium enters the *offer/accept utility* (Section 7.4) instead of a hardcoded medium-trade branch → agents begin accepting offers denominated in goods they don't personally consume because the premium prices the *resale option* → a good becomes a locally dominant medium exactly when it maximizes `(acceptance rate × premium)` in a region, observable at Layer 4 the way `dominantExchangeMedium` already is (engine.ts 309–321; contract.ts 129). Nothing in the rules names any medium.

(b) **Informal property/access norms.** Chain: tile markers (agent.ts 599–631, `markerStrength` decay world.ts 9) seed exclusion → agents can now *promise restraint* (`promisedRestraint`) around marked tiles → repeated `keep` on restraint promises raises reliability → third parties who observe violations `contest` and witnesses update trust → the marker + reliable restraint pattern becomes a locally expected convention; `trespassUtility`-like evaluations now include the *expected reputational cost* of breaking standing promises, so violations fall or rise with actual enforcement history. If ecology makes enforcement too costly, the convention collapses instead (no bias guarantee, Section 4.5).

(c) **Proto-commons.** Chain: repeated `cooperate` on shared cache maintenance with `cacheAccess` payloads → access grants become expected among contributors → non-contributors face `reject('competing_commitment')`/`'low_trust'` and `contest` for access → a bounded commons regime exists exactly where contribution and enforcement sustain it.

(d) **Informal dispute arbitration.** Chain: contest → nearby high-trust third party emits `offer(arbitration terms)` → if accepted, restitution executes and *both* parties' reliability toward the mediator improves → the mediator's acceptance rate grows (local deference, Section 6.2) → an informal arbiter role exists only where parties repeatedly accept. Compare the hardcoded mediator scan (interactions.ts 177–192): same ingredients, but now chosen by the parties, not the developer.

### 4.5 Emergence Anti-Bias Check

The rules are symmetric by construction; formally, for every rule r with parameters θ, M6 requires that there is an ecology/trait assignment under which the behavior r enables is selected *against*:

- **Cooperation:** `cooperate` only fires when an offer is both proposed and accepted; utility weights include `traits.cooperation` as an input, not a reward. In a population with cooperation ~0.1 and aggression ~0.9 (possible under `createAgent` trait draws, agent.ts 161–208), offer acceptance rates converge to ~0 and the interaction economy collapses to solitary + contest behavior. No rule raises the base cooperation rate.
- **Egalitarianism:** `cooperate` splits are agreement data (Section 3.1, item 9). A dominant agent may keep 90% of yield if the other accepts; nothing normalizes shares.
- **Hierarchy:** deference (Section 6.2) is a *readout-driven preference weight* in accept/contest scoring; it can be overridden by urgency, and it vanishes when recognition collapses (Section 6.3). There is no command authority anywhere in Layer 2.
- **Markets:** liquidity premiums are bounded (`clampLiquidity [0.05, 1.0]`, interactions.ts 108–111) and only materialize under repeated friction; in a barter-sufficient ecology the premium ≈ 0 and bilateral exchange persists without any medium.
- **Communal ownership:** markers and restraint promises are individual/bilateral; commons regimes (Section 4.4c) require sustained cooperation and enforcement, and dissolve when contribution stops (access grants expire at `untilTick`).

The M6.4 sensitivity suite (Section 11.5) empirically verifies both directions: harsh-scarce/low-trust seeds must be able to end in hoarding + contest dominance, abundant/mixed seeds must be able to sustain promises and proto-commons, with **no simulation-code change between the two runs**.

---

## 5. Extensible Competence Model Replacing Fixed `SKILL_KEYS` (proposed `src/sim/agents/competence.ts`)

### 5.1 Schema

```ts
export interface CompetenceEntry {
  domainKey: string;          // deriveDomainKey(action, inputSignature) or material-property domain tag
  propertyProfile?: { [axis in MaterialPropertyAxis]?: number }; // optional normalized [0,1] snapshot
  mastery: number;            // [0, 1]
  practiceCount: number;
  recentPracticeTick: number;
  lastDecayedSeason: number;  // season index of last decay application
  usedThisSeason: boolean;
}

export const MAX_COMPETENCE_DOMAINS = 20;   // recommended (range considered 16–24)
```

Stored as `agent.competence?: CompetenceEntry[]` (optional until the M6 flag default flips; additive to `AgentState`, agent.ts 58–100, mirroring the M5 optional shadow fields at 96–99). Per-agent memory: 20 × ~72 bytes ≈ 1.4 KB worst case.

**Eviction rule** (when at `MAX_COMPETENCE_DOMAINS` and a new domain appears): evict the entry with the lowest `(mastery, recency)` — concretely, minimum `mastery`; ties broken by oldest `recentPracticeTick`; ties again broken by ASCII-greatest `domainKey` (pure `<`/`>` string comparison, no `localeCompare`). This preserves high-mastery expertise while cycling stale exploratory domains, and is fully deterministic.

### 5.2 Domain Key Alignment with M5

`domainKey` is `deriveDomainKey(action, inputSignature)` (knowledge.ts 299–305) — actual format is `${action}:${material}:${propertyBand}:${quantityBand}`, for example `'combine:wood:2:1'` — and, for property-flavored practice, the normalized material-property domain tag built from `MATERIAL_PROPERTY_AXES` (materials.ts 21–32). Consequence: practicing with a registered synthetic material `'clay'` (via `registerMaterial`, materials.ts 188–200) or a novel action context automatically spawns a distinct competence domain with **zero enum or switch changes** — the same zero-edit property M5 already proved for knowledge (`m5-foundation.test.ts` Test 4, line 361).

### 5.3 Learning, Decay & Transfer

- **Diminishing-returns mastery update** (deliberately parallel to `recordSkillPractice`, skills.ts 81–83, so population-level learning speed stays comparable):
  `gain = 0.025 * (1 - mastery) * (0.6 + 0.8 * curiosity)`; `mastery ← clamp01(mastery + gain)`; `practiceCount += 1`; `recentPracticeTick = tick`; `usedThisSeason = true`.
  Practicing is triggered by the same action outcomes that already feed M5 shadow knowledge (`mapActionToPrimitive`, m5-bridge.ts 105–124; `applyShadowAfterTick`, engine.ts 863–907), so competence is *experience-derived*, not trait-destined: a low-prior agent can out-practice a high-prior founder.
- **Decay:** seasonal, for entries with `usedThisSeason === false`: `mastery ← max(competenceFloor, mastery * 0.992)` with `competenceFloor = SKILL_FLOOR = 0.02` (identical constants, skills.ts 23–24, so v0.4.1-vs-v0.6 comparisons stay interpretable); then `usedThisSeason ← false` and `lastDecayedSeason` stamped. Wired at the existing seasonal decay site (engine.ts 633–657).
- **Transfer learning (evaluated, default OFF for v0.6.0):** when a domain `d1` is practiced, domains `d2` with property-profile similarity `sim(d1, d2) = 1 - (1/|axes|) * Σ|p1_axis - p2_axis| >= 0.75` (hardness/edge-weighted axes from `MATERIAL_PROPERTY_AXES`) receive a bounded boost `+0.004 * sim * (1 - mastery2)`, capped so total injected mastery < 25% of the practiced gain. **Recommended default: disabled** until M6.4 measures whether it adds adaptive value beyond noise (Open Decision 7); the code path is specified so enabling it is a one-constant change.

### 5.4 Generalized Population Specialization Index

`computeSpecializationIndexV2(agents)` over sparse arbitrary-length vectors:

- Per agent: `mean = Σ mastery / n`, `peak = max mastery`; spread `= clamp01((peak - mean) / 0.8)` (0.8 kept from skills.ts 161 for comparability).
- Pairwise divergence: mean L1 distance over the union of practiced domains (missing domains count as 0 mastery), normalized by the union size.
- Sampling cap: if living count `N > 60`, sample the living agents sorted by ASCII `id` before applying the 60-agent sampling cap; do not sample by raw array arrival order.
- Final: `clamp01(avgSpread * 0.65 + avgPairDiff * 0.35)` (weights kept from skills.ts 187).
- Degenerate inputs verified: `N = 0` → 0; one agent with 1 domain → spread 0 (peak = mean) → index 0; flat identical 5-domain vectors → 0; 20-domain peaked vector → positive, never NaN (all divisions guarded by `n > 0` / `pairs > 0` as in skills.ts 147, 184).

### 5.5 Read-Only Legacy `AgentSkillsSnapshot` Projection

During v0.6, `toAgentSnapshot()` (agent.ts 210–258) keeps emitting the exact legacy shape (`contract.ts` 13–19) via a **projection strictly inside `toAgentSnapshot`**:

```
foraging   ← mean mastery of domains with primary action 'gather' + food-property domains
woodcutting← mean mastery of domains with primary action 'gather' on wood/high-rigidity sources
mining     ← mean mastery of 'gather' on stone/high-hardness sources
crafting   ← mean mastery of 'combine' / 'apply' domains
farming    ← mean mastery of 'tend' domains
```

(each mapped to ≥ `SKILL_FLOOR` so the legacy floor contract holds), and `primaryFocus` (contract.ts 63) re-derives from the projected vector with the same 0.12 threshold (skills.ts 121). **Gameplay under the M6 flag never reads this projection** — engine formulas consume `agent.competence` directly; the projection exists solely so `AgentSnapshot` consumers (UI, milestone3.test.ts Test 4, milestone4.test.ts Test 4's `dominantFocus`) remain byte-stable. Removal is scheduled for v0.7 (Open Decision 4).

### 5.6 Extensibility Proof (synthetic `'clay'` end-to-end)

1. Test calls `registerMaterial(DEFAULT_MATERIAL_REGISTRY, 'clay', { hardness: 0.2, rigidity: 0.35, workability: 0.9, … })` (materials.ts 188–200) — no module edits (proven pattern, m5-foundation.test.ts Test 4).
2. An agent performs a `combine` action on a clay input during `applyShadowAfterTick` (engine.ts 863–907); `buildInputSignatureFromAction` (m5-bridge.ts 190–251) yields a signature whose primary is the clay property token; `deriveDomainKey` returns a fresh `'combine:clay:1:1'` key.
3. `recordCompetencePractice` inserts `{ domainKey: 'combine:clay:1:1', mastery: prior + gain }` — no switch statement touched.
4. `computeSpecializationIndexV2` includes the new domain in unions/spreads; the specialization readout moves without code change.
5. If the agent's clay practice benefits others (e.g. via a `cooperate` build), peers' `MetaKnowledgeEntry`/`peerHints` (knowledge.ts 116–122, engine.ts 969–976) begin pointing at them for `'combine:clay:1:1'` → recognized expertise for a material that did not exist at design time (Section 6.3), with zero edits to `skills.ts` enums or switch tables. ∎

---

## 6. Socially Recognized Roles & Structural Dependence (Layer 4 Read-Only Separation)

The Emergence Audit's 5-stage distinction is modeled with a hard separation: stages 1–4 are Layer 2 state; stage 5 is a Layer 4 readout only.

1. **Individual competence** — private `agent.competence[]` (Section 5). Never directly visible to peers.
2. **Repeated observable contribution** — per-agent bounded summary of *other-benefiting* outcomes per `domainKey`: `contribution?: Record<string, ContributionSummary>` where `ContributionSummary = { kept: number; acceptedOffersGiven: number; coopEffort: number; teachCount: number; lastContributionTick: number }`, capped to 12 domain keys (eviction: lowest `kept + coopEffort`, ASCII tie-break), with exponential aging `* 0.97` per season (cadence aligned with `goodLiquidity` decay, engine.ts 647–650). Solo foraging that benefits nobody contributes **nothing** to this summary.
3. **Socially recognized expertise** — purely derived: agent X is "recognized for d" in the eyes of observer O when O's `peerHints` (knowledge.ts 116–122, cap `MAX_PEER_HINTS = 12`) contains X for `domainKey d` with `perceivedReliability >= 0.5` (matching `findTrustedKnowers`' default threshold, knowledge.ts 883–902). Zero global role labels; recognition is per-observer and decays with hint strength.
4. **Structural dependence** — bounded read-only tracker: for each living agent Y, how much of Y's net received food/wood/stone/artifacts/teaching/mediation in the last 2 seasons originated from agent X, expressed as a normalized incoming dependence ratio per domainKey (`dependRatio?: Record<string, Record<string, number>>` with ratios in `[0, 1]`), plus a network vulnerability scalar (`maxX dependRatio`). Bounded: only the top 6 incoming sources per agent per season window are retained (ASCII tie-breaks), recomputed from the same transfer counters the ledger already observes — Layer 4 consumes these; it never mutates them.
5. **Persistent social arrangement / recognized role** — `src/sim/emergence/roles.ts` (proposed) emits `RoleSnapshot[]` **only** when an agent accumulates, for ≥ 3 consecutive seasons (`K = 3`): (i) ≥ 3 distinct observers recognizing them for a shared domainKey (stage 3), (ii) contribution summary above the local 75th percentile for that domain (stage 2), and (iii) mean incoming dependence ratio ≥ 0.3 across ≥ 3 dependents (stage 4). The snapshot is `{ agentId, domainKeys, recognitionCount, dependentsCount, dependRatio, firstRecognizedSeason }` — a description, never a cause.

### 6.1 Zero Role-Gated Simulation Logic (hard guarantee)

Layer 2 action code MUST NEVER branch on snapshot role labels: no `if (agent.role === 'crafter')`, no `if (agent.isLeader)`, no import of `roles.ts` anywhere under `src/sim/agents/` or `src/sim/interactions/`. Enforced by the static purity test (Section 11.8: `m6_role:` identifiers appear in zero simulation modules; `roles.ts` imports nothing from `interactions.ts`). This mirrors the existing discipline stated at skills.ts 100–102 ("Never branch simulation logic on primaryFocus") and RFC-M5 § 7.3 Layer 4 purity (lines 836–838).

### 6.2 Emergent Authority & Deference Without Government Enums

Asymmetric deference arises *inside existing decision functions* as a preference weight, not a command channel: when evaluating `accept` on a `request`/`offer`/mediation `offer`, the utility may include `+ deferenceWeight(proposer) * 0.15`, where `deferenceWeight` reads only the evaluator's own Layer 2 `peerHints` and bounded local incoming-transfer counters. There are zero imports from `src/sim/emergence/roles.ts` anywhere in `src/sim/agents/` or `src/sim/interactions/`; `roles.ts` remains strictly one-way, read-only Layer 4. Trust and urgency can override this bounded preference; it never inverts into a scripted contest rule. Leadership is descriptive and observer-dependent, not an office.

### 6.3 Fragility & Mortality

On death or local ostracism (`isLocallyOstracizedByPeers`, norms.ts 60–79, already computed per keyframe at engine.ts 1015–1018) of a recognized specialist: recognition instances referencing an agent with `!alive` OR `isLocallyOstracizedByPeers` are filtered immediately in the same tick's post-interaction recomputation; incoming dependence edges sever at that point — there is no persistence of roles beyond the person. Downstream dependents face the shortfall with exactly the tools already specified: substitute goods, re-directed `request`s, own re-specialization (competence practice, Section 5.3), or hunger. **Zero instant guild replacement** — no rule searches for a "successor".

### 6.4 Settlement Integration

`trackSettlementClusters` (emergence.ts 110–259) already derives per-settlement aggregates (`avgCooperation`, `avgNormRespect`, `avgLocalReputation`, `dominantFocus`, 172–201). M6 optionally annotates each `SettlementSnapshot` with read-only `roleDiversityCount` (distinct recognized domainKeys among members) and `dependenceConcentration` (max member dependRatio), computed from the same read-only trackers — clustering rules (`qualifies`, overlap `>= 0.4` or `dist <= 5`, emergence.ts 146–148) and all state mutations are untouched. Annotation lands in v0.6 as additive optional contract fields (Section 10.1).

### 6.5 Deference, Incumbency & Circulation

- `deferenceWeight(evaluator, peer)` is strictly Layer 2 evaluator-local state, bounded `[0, 1]`: the evaluator's own `peerHints` pointing at the peer plus its bounded local incoming-transfer counters. It never reads `RoleSnapshot[]`, `roles.ts`, or a global tracker.
- The acceptance bonus is capped at `0.15` per evaluation and applies only to `accept` on a request, offer, or mediation offer. It never adds mass, overrides capacity/conservation checks, or creates command authority.
- Incumbency risk: repeated acceptance can raise recognition and inflow, so M6.4 tests newcomers and challengers explicitly (Section 11.5). If scalar trust or promise reliability falls below `-0.2` (barter.ts 151–152), the deference bonus goes to 0; contest willingness remains driven by normal trait, urgency, and trust terms.
- Circulation: local inflow counters decay per season, and `peerHints` decay through existing knowledge decay. The bonus can vanish in one bad season. No office, rank, or persistent authority label exists.

### 6.6 Role Mortality, Dead-Agent State & Keyframe Policy

- Recognition and role snapshots include only living, non-locally-ostracized agents. Death or local ostracism (`isLocallyOstracizedByPeers`, norms.ts 60–79) removes the agent from recognition counts on the same readout computation; dependence edges into that agent are severed immediately in the next recomputation.
- No global role table, successor search, or post-mortem credit exists. A dead specialist's competence, contribution, and promises do not pass to another agent. Open promises close as specified in Section 4.1.
- At `6d8e6cf`, `saveKeyframe` calls `cloneAgents`, which clones `knowledge`, `peerHints`, and `artifacts` for **all** agents, living and dead (history.ts 62–82, 109–117). M6 does not assume dead-agent cognition is stripped.
- M6 keyframe policy: keep full deterministic annual keyframes through M6.3. Measure full state with Section 10.3. Only after measurement may M6.4 remove transient dead-agent fields (`openPromises` already closed, expired `peerHints`, rejected-memory churn) if and only if rewind byte-identity and conservation tests still pass. Never strip fields read by replay, recognition, or conservation. Until then, keep full state and report the measured footprint.

---

## 7. Bounded Negotiation Engine, Utility Scoring & Performance Budget

### 7.1 Deterministic bounded tick scheduler

- **Pair discovery:** reuse the spatial tile-bucket pattern (interactions.ts 335–344) with the same `INTERACTION_RADIUS = 2` / `Manhattan <= 2` window (365–368). Iteration order over `living` is existing array order; within a tile bucket, neighbors are visited in insertion order; pair dedup via `seenPairs` keyed on deterministic living indices (377–384). No sorting by locale-sensitive keys anywhere; where a canonical order is needed (e.g. promise deadline queue, witness lists), sort by numeric key first and pure ASCII `<`/`>` string comparison second.
- **Per-agent per-tick proposal budget:** `MAX_PROPOSALS_PER_TICK = 2` initiated offers/requests/contests per agent per tick (recommended; range considered 1–2). Budget resets each tick; desperate-gating (7.3) can *raise* effective priority but never the cap.
- **Per-pair cooldown:** `pairCooldownTicks = 20` after a `reject` (same value as the existing dispute cooldown, interactions.ts 165–166) and `lastTradeTick >= 25` semantics retained for accepted trades (398–399), preventing offer/reject and request/reject ping-pong.

### 7.2 Starvation / priority gating

Proposal evaluation order per pair is priority-sorted by a deterministic urgency score: `urgency = max(biologicalUrgency, promiseDeadlineUrgency)` where `biologicalUrgency` reuses the need factors already inside `computeStealUtility`/`trespassUtility` (hunger, inventory, season, winter factor) and `promiseDeadlineUrgency` rises as `deadlineTick - tick → 0`. Agents with `hunger >= 65` (the old steal gate, interactions.ts 610) always evaluate `request`/`contest` proposals before voluntary gifts; low-priority deferred-promise and gift proposals are skipped for the tick when the pair budget is exhausted. This gates *ordering and entry*, never outcomes.

### 7.3 Unified subjective utility scoring

`scoreOffer(evaluator, offer)` generalizes barter.ts and interactions.ts into one function:

```
immediateUtility  = Σ mu(payload gains) - Σ mu(payload costs)        // computeMarginalUtility, barter.ts 68–82
deferredUtility   = discount * E[fulfillment gain] - riskPenalty      // for promise-backed terms
liquidityPremium  = goodLiquidity[good] * 0.42 * failures/(failures+3) // unchanged M4 formula, barter.ts 77–81
knowledgeValue    = f(KnowledgeEntry.confidence, valence)             // M5 confidence, knowledge.ts 368–384
trustTerm         = 0.55 * trust(peer) + 0.25 * reliabilityScore(peer) // Section 4.3 blend
deferenceTerm     = 0.15 * deferenceWeight(peer)                      // Section 6.2 (evaluator-local Layer-2 state only)
traitTerms        = cooperation/aggression/curiosity weights as in computeShareUtility/StealUtility (interactions.ts 113–127)
openPromiseRisk   = -(openPromises * 0.02) - breachHistoryPenalty      // Section 4.1 counters
```

`accept` fires when `scoreOffer >= MIN_GAIN` (`MIN_GAIN = 0.18` baseline from the actual `interactions.ts` call site; `barter.ts` default `0.05` is not the active call-path value) and preconditions pass; `reject` otherwise, with the `ReasonCode` derived from the first failed precondition in a fixed order (capacity → surplus → trust → utility → risk). There is no global price table, no currency unlock, and no medium list — the liquidity state (`goodLiquidity`, agent.ts 93) is the only "exchange memory", exactly as in M4.

### 7.4 Cognitive cap reconciliation

| Cap | Value | Source | M6 eviction priority (protected → evicted) |
| --- | --- | --- | --- |
| `MAX_MEMORY_ENTRIES` | 30 | memory.ts 1 | survival hazards/plot claims → social events → generic |
| `MAX_KNOWLEDGE_ENTRIES` | 24 | knowledge.ts 10 | verified high-confidence → stale low-valence (existing `computeKnowledgeEvictionScore`, knowledge.ts 386–412) |
| `MAX_PEER_HINTS` | 12 | knowledge.ts 13 | existing `metaScore` (829–840) |
| `MAX_TRUST_PEERS` | 40 | agent.ts 51 | dead-peer-first, then lowest |v|; mirrored eviction in `promiseReliability` and every peer-keyed map (agent.ts 123–137) |
| `MAX_OPEN_PROMISES_PER_AGENT` | 6 (new) | Section 4.1 | Counts both promisor and promisee commitments; reject `competing_commitment` if either party is at cap |
| `MAX_COMPETENCE_DOMAINS` | 20 (new) | Section 5.1 | lowest mastery/stalest |
| `contribution` | 12 domain keys | Section 6 | lowest `kept + coopEffort`, ASCII tie-break |
| `dependRatio` | 6 incoming sources | Section 6 | lowest ratio, ASCII peer tie-break |
| `witnessIds` | 4 witnesses | Section 3.1 | deterministic tick/ASCII ordering |

Survival facts (hazard/plot memories) and active promises are explicitly shielded: promise records live outside the memory array; memory eviction (`evictLowestStrengthMemory`, agent.ts 304–329; `recordMemory` overflow, memory.ts 68–87) is unchanged and cannot touch promises.

### 7.5 100-Year runtime budget

Hot-loop estimate at N living agents (12–150), 36,000 ticks, single-fork Vitest (`vitest.config.ts`/`vitest.setup.ts` at repo root, 258/274 bytes — single-worker config as used by the existing 100-year tests, milestone3.test.ts line 248, m5-shadow.test.ts line 166):

- Pair discovery: O(N × 25) bucket lookups/tick (unchanged from M4's ≤ 2 window) ≈ 150 × 25 = 3,750 candidate pairs/tick worst case, capped by the pair-dedup set.
- Promise deadline sweep: O(N × ≤ 6) = ≤ 900 record checks/tick, each O(1).
- Proposal scoring: ≤ 2 proposals/agent/tick, each O(payload × peers-in-radius) ≈ O(10) → ≤ 3,000 mu evaluations/tick worst case (mu is O(1) arithmetic, barter.ts 29–61).
- Contribution/dependence recomputation: seasonal, O(N × ≤ 12 domains) — amortized ≈ 0/tick.
- Total ≈ ≤ 8,000 extra O(1)-ish ops/tick over the M5 baseline; at ~2–3 M baseline ops/tick this stays well inside the existing 100-year budget (~40 s ceiling on Seeds 42 & 303; m5-shadow Test 6 already measures runtime+keyframe footprint, line 166). M6.4 adds explicit runtime assertions to `milestone6.test.ts` (Section 11.7).

---

## 8. Hidden Assumptions & Anti-Bias Sensitivity Matrix

| New constant / formula | Default (range) | Pattern it could accidentally favor / suppress | M6.4 sensitivity check | `docs/ASSUMPTIONS.md` philosophy fit |
| --- | --- | --- | --- | --- |
| `MAX_PROPOSALS_PER_TICK` = 2 (1–2) | Favors fast talkers in dense settlements; suppresses slow deliberation in sparse ones | Vary 1↔2 on Seeds 42/303; measure offer/reject ratios & survival | Same family as bounded caps documented for memory/trust (ASSUMPTIONS § 2); must be listed with rationale |
| `pairCooldownTicks` = 20 post-reject (10–40) | High values suppress renegotiation → favor stubborn hierarchies; low values favor nagging spam | Sweep 10/20/40; check ping-pong rate & medium emergence | Mirrors existing dispute cooldown (ASSUMPTIONS § 4 "Dispute resolution") |
| Promise `deadlineTick` range (created + 90..720) | Long deadlines enable credit but invite strategic default | Cross-winter IOU experiment (11.1) with 180/360/540 | Must not become a scripted credit cycle (ASSUMPTIONS § 5 anti-threshold stance) |
| Voluntary breach trust penalty = −0.5×trustAtStake; involuntary multiplier 0.35 (0.2–0.5) | High penalties favor honest-with-surplus agents; low penalties favor defectors (11.2 measures divergence) | Defector-injection experiment with 0.2/0.35/0.5 | Document as bias risk; symmetric: no moral label, just observer updates |
| Contest scuffle cost (energy −6, health −4, per event) | Mirrors retaliation block (interactions.ts 267–283); too cheap favors aggression, too dear pacifies | Sweep ±50%; contest rate vs survival | Same as documented retaliation costs in ASSUMPTIONS § 4 |
| Competence gain 0.025 × (1 − m) × (0.6 + 0.8 × curiosity) | Kept from skills.ts 82 for comparability; may under-reward low-curiosity specialists | Compare v0.4.1 vs v0.6 specialization curves | Explicit continuity assumption to record |
| Competence decay 0.992 / floor 0.02 | Kept from skills.ts 23–24 | Same biases as v0.4.1 (documented, ASSUMPTIONS § 3) | Re-validate under sparse domains (a rarely-practiced 20th domain decays identically) |
| Transfer factor 0.004 × sim, sim ≥ 0.75 (OFF default) | ON could homogenize profiles (suppress specialization); OFF may under-adapt to new materials | Clay experiment with ON/OFF arms (11.4) | Must not create property-determinism (skill destiny) |
| Contribution decay 0.97/season; window 2 seasons | Short windows favor episodic heroes; long windows fossilize reputations | Specialist-removal shock (11.3) recovery time | Layer-4-only constant; document that it cannot gate actions |
| Role recognition thresholds (rel ≥ 0.5, K = 3 seasons, depend ≥ 0.3, ≥ 3 observers) | Too lax → label spam; too strict → roles never emerge | Sweep ×0.5/×2 on abundant seeds | Layer-4 readout only; failure mode is "no roles", never "forced roles" |
| Rejection memory valence −0.3 (−0.15..−0.5) | Harsh rejection memory chills all exchange; mild lets spam through | Measure post-reject offer rates | Symmetric with existing negative-valence memories (theft −0.9, interactions.ts 639) |

Every row above must be added to `docs/ASSUMPTIONS.md` in M6.4 (additive update allowed then; this RFC does not touch it), following the existing "Emergence bias / distortion" section pattern (ASSUMPTIONS § 1–4).

---

## 9. Incremental Backward-Compatible Migration Plan (v0.5 → v0.6)

Every stage is an independently verifiable PR. `dist/v0.3/`, `dist/v0.4/` and (once published) `dist/v0.5/` are immutable; `.gitignore` gains only `!dist/v0.6/` at M6.4. Until M6.4, `package.json` stays at the current version and the bundle directory is unchanged.

- **Stage M6.0 — Pure schemas & unit tests.** Add `src/sim/interactions/primitives.ts` (types + pure transition functions + `scoreOffer`), `src/sim/agents/competence.ts`, `src/sim/emergence/roles.ts` (types + pure helpers only). Zero engine behavior change; no `AgentState` mutation of live runs. New unit tests only. Verify: full existing suites pass untouched.
- **Stage M6.1 — Shadow/dual-write integration.** Add `experimentalSocialPrimitives?: boolean` (default **false**) to engine config; when on, agents gain optional `competence?`, `openPromises?`, `promiseReliability?`, `contribution?` fields (mirroring M5's optional shadow fields, agent.ts 96–99); keyframe deep-cloning extended in `cloneAgents` (history.ts 62–82); exact SHA-256 parity check vs frozen v0.5 baseline with flag off (byte-identical runs, as m5-shadow Test 1 does for v0.4.1, line 35); keyframe byte measurement uses the existing `SimulationEngine.getKeyframeStats()` on main (engine.ts 1215–1248); current `cloneAgents()` deep-clones cognition for living and dead agents alike.
- **Stage M6.2 — Extensible competence behind the flag.** With `experimentalSocialPrimitives = true`, gameplay reads switch from `agent.skills.X` (barter.ts 42/47/55–57; agent.ts 943/973/996/1054) to `agent.competence` (legacy fixed domains seeded 1:1 from `SKILL_KEYS` priors at flag-on conversion so behavior starts comparable); read-only `AgentSkillsSnapshot` projection active in `toAgentSnapshot` (Section 5.5); ride-along hygiene: replace the single `localeCompare` at engine.ts 921 with ASCII comparison. Flag off ⇒ identical behavior.
- **Stage M6.3 — 10-primitive interaction engine behind the flag.** Flag on: `resolveLocalInteractions` delegates to the primitive scheduler; `tryShare`/`trySteal`/`tryExecuteBilateralBarter`/`tryResolveDispute`/`tryTeach`/trespass paths become legacy-only (flag off); `PromiseRecord` deadlines wired (Section 4.1); multi-axis/reliability trust blend (Section 4.3); `goodLiquidity` generalization into offer utility (Section 7.3); Layer 4 role/dependence readouts + settlement annotation (Section 6.4). Flag off ⇒ byte-identical legacy path, pinned by the SHA-256 parity harness from M6.1.


### 9.5 Apply-now architectural corrections (binding)

The following clarifications supersede any earlier shorthand in Sections 1–9:

1. **Artifact namespaces:** `shadow_<toolId>` in `agent.artifacts` is a read-only 1:1 mirror of `agent.tools`, rebuilt each tick by `applyShadowAfterTick` in `src/sim/engine.ts` (738–862). M6 must never transfer, wear, salvage, cap-count or ledger-count shadow entries. M6 asset payloads, transfers, wear and salvage apply only to pending M5.2 `exp_artifact_*` entries, `MAX_ARTIFACTS_PER_AGENT = 3`, and `artifactMassLedger` counters `input`, `dudLost`, `salvaged`, `lost`. Those M5.2 symbols are **unmerged/pending**, not present on main at the audited baseline.
2. **Knowledge provenance:** current `transmitKnowledge()` preserves lineage with `sourceAgentId = teacherEntry.sourceAgentId ?? teacherId`; it does not identify the immediate reporter after multi-hop teaching. M5.3's `reportedByAgentId` is **planned on unmerged docs/m5-3-spec @ 8af0cdbb**, not a mainline API. Keep these meanings distinct. Protect `independentlyVerified: true` entries from replacement by unverified taught copies.
3. **JSON safety:** replace any proposed `contribution: Map<...>` with `contribution?: Record<string, ContributionSummary>`; `dependRatio?: Record<string, Record<string, number>>`. ASCII-sort keys before serialization, eviction and iteration. Never store Map/Set in new M6 snapshots or keyframes. Deep-clone every nested Record, array and payload in `cloneAgents()`.
4. **Radius split:** `INTERACTION_RADIUS = 2` applies to execution of offer/request/accept/reject/transfer/promise/keep/cooperate/contest. `WITNESS_RADIUS = 4` applies to observers, witnesses, reputation and gossip. The existing pair scheduler is Manhattan radius 2 (interactions.ts 365–368); reputation at interactions.ts 869–898 uses Euclidean radius 4; norms.ts uses Manhattan radius 4. Keep those semantics explicit. Increasing execution radius to 4 increases dense-tile candidate offsets from 12 to 40 (~3.3×).
5. **Atomic edge cases:** revalidate capacity at accept and promise deadline; return `reject('capacity_full')` or close an unfulfillable deadline as `expired_incapacitated` without minting/destroying mass. `cacheAccess.untilTick` expires permission only and never overwrites `markerAgentId`/`markerStrength`. Cooperation shares may be unequal, proposed from utility/leverage/effort; allocate all but the last participant deterministically and give the last the exact remainder, with `|delta| < 1e-6`. Contest recovery is clamped to held stock; no scuffle at `energy <= 0`; clamp energy/health to [0,100] and inventories to non-negative.
6. **Peer-map eviction:** `setPeerTrust()` eviction and dead-peer cleanup must mirror deletions into `promiseReliability` and every peer-keyed M6 record. `MAX_OPEN_PROMISES_PER_AGENT = 6` counts both promisor and promisee; reject `competing_commitment` if either party is at cap. Additional bounds: contribution 12 domains, dependence 6 incoming sources, witness IDs 4.
7. **Specialization sampling:** ASCII-sort living agents by ID before the 60-agent cap in proposed `computeSpecializationIndexV2`; never use raw population-array arrival order.
8. **Utility and bias calibration:** use transfer learning `0.004 × sim × (1 - mastery2)`, OFF by default. Voluntary breach requires observable `hunger < 65`, held owed stock and no incapacity; use −0.5 × trustAtStake and involuntary multiplier 0.35. Flag trust term 0.80 (=0.55 + 0.25) against legacy 0.55; deference cap; `-0.02` per open promise; rejection memory valence `-0.3` (numerically milder/above the `-0.55` grievance trigger, though repeated rejects consume memory slots); low-curiosity gain weighting. These are M6.4 sensitivity knobs, not moral truths.
9. **Exact baseline citations:** main at `6d8e6cf` has `src/sim/interactions/interactions.ts` 901 lines, `src/sim/agents/agent.ts` 1330, `src/sim/engine.ts` 1267, `src/sim/agents/skills.ts` 188, and `src/sim/contract.ts` 174. `tryShare` is lines 549–597 (called at 599–601). Use `getMultiResourceConservationTotals()`, not a nonexistent `verifyConservation`. `deriveDomainKey` is `${action}:${inputToken(signature.primary)}`; normalized examples are `combine:wood:2:1` and `combine:clay:1:1`. The active barter call path passes 0.18 to `tryExecuteBilateralBarter`; 0.05 is only its function default.
10. **Layer 4 boundary:** Layer 2 `scoreOffer()` reads only the evaluator's own local `peerHints` and bounded incoming-transfer counters. It must not import roles. Layer 4 `roles.ts` is read-only and one-way. Both `!alive` and `isLocallyOstracizedByPeers` immediately filter a specialist and sever incoming dependence edges.

### 9.6 Exact Test Compatibility Matrix

Test counts on main @ `6d8e6cf`:

| Suite | Tests | Classification | Protection |
| --- | ---: | --- | --- |
| `invariants.test.ts` | 6 | Unchanged-Compatible | Laws 1–6 remain strict. |
| `milestone2.test.ts` | 5 | Legacy-Flag-Compatible | Keep the existing direct `resolveLocalInteractions` signature and flag-off behavior. |
| `milestone3.test.ts` | 7 | Legacy-Flag-Compatible | Keep legacy barter semantics under flag-off; add flag-on equivalents. |
| `milestone4.test.ts` | 11 | Legacy-Flag-Compatible | Marker/cache/trespass/dispute/witness behavior remains exact under flag-off. |
| `m5-foundation.test.ts` | 8 | Unchanged-Compatible | Material registry, composition, knowledge schema and purity remain unchanged. |
| `m5-shadow.test.ts` | 6 | Unchanged-Compatible | M5.1 shadow parity and rewind remain unchanged. |
| `m5-experimentation.test.ts` | Pending M5.2 | Needs M6 Equivalent Test | Not present on audited main; add after M5.2 lands. |
| `m5-provenance.test.ts` | Pending M5.3 | Needs M6 Equivalent Test | Not present on audited main; M5.3 spec is unmerged. |
| `milestone5.test.ts` | Pending / verify after M5 merge | Needs M6 Equivalent Test | Do not infer existence from unmerged branches. |

### Stage M6.4 — Sensitivity gate and v0.6 release

Add `src/tests/milestone6.test.ts`; run all Tier 1 integrity gates and Tier 2 observables in Section 11; sweep the bias-sensitive constants in Section 8; explicitly decide whether `experimentalSocialPrimitives` remains default-off (default false unless hard integrity gates pass and empirical review approves enabling); finalize the additive optional v0.6 contract in Section 10; update `docs/ASSUMPTIONS.md`; publish `dist/v0.6/`. Preserve frozen `dist/v0.3/`, `dist/v0.4/`, and future/published `dist/v0.5/` byte-for-byte. Do not modify them. M5.2/M5.3 dependencies remain pending until merged to main.


---

## 10. Additive v0.6 Contract, Keyframe Rewind Memory Analysis & Event Throttling

### 10.1 Additive public contract

All additions are optional; current consumers retain the existing contract shape when the M6 flag is off.

```ts
export interface PromiseSummarySnapshot {
  openPromisesCount: number;
  keptPromisesCount: number;
  brokenPromisesCount: number;
  fulfillmentRate: number;
}
export interface CompetenceSnapshot {
  domainKey: string;
  mastery: number;
  practiceCount: number;
  lastPracticedTick: number;
}
export interface RecognizedRoleSnapshot {
  agentId: string;
  domainKeys: string[];
  recognitionCount: number;
  dependentsCount: number;
  dependenceScore: number;
  firstRecognizedSeason: number;
}
export interface DependenceEdgeSnapshot {
  sourceAgentId: string;
  domainKey: string;
  ratio: number;
}
export interface M6TelemetryAdditions {
  openPromisesCount?: number;
  keptPromisesCount?: number;
  brokenPromisesCount?: number;
  coopEventsCount?: number;
  contestEventsCount?: number;
  distinctCompetenceDomains?: number;
  recognizedRoleCount?: number;
  promiseFulfillmentRate?: number;
  avgDependenceScore?: number;
  specializationIndexV2?: number;
}
```

Add the optional M6 telemetry properties to `TelemetryPoint`; add optional `roleDiversityCount?: number` and `dependenceConcentration?: number` to `SettlementSnapshot`. Retain the existing string type of `HistoricalEvent.cause` and use deterministic prefixes: `m6_offer:`, `m6_request:`, `m6_promise:`, `m6_keep:`, `m6_break:`, `m6_coop:`, `m6_contest:`, `m6_role:`. These additions are additive; do not make existing public fields required or alter old event types.

### 10.2 Event anti-spam

Routine rejects are friction/memory, not individual chronicle events. Aggregate by (agent, peer, reason, season); emit a compact event only on a meaningful threshold crossing or transition (promise create/keep/break, successful transfer, contest outcome, role appearance/disappearance). Do not emit per-tick utility scoring or repeated role snapshots. Suppressing an event must never suppress state changes, witness updates, memories, or conservation accounting. Event IDs and ordering use saved sequence IDs, tick, then ASCII IDs.

### 10.3 Honest 100-year keyframe JSON estimate

At main @ `6d8e6cf`, `cloneAgents()` clones all agents including dead agents and deep-clones `knowledge`, `peerHints`, and `artifacts`; it does not strip dead-agent cognition. `SimulationEngine.getKeyframeStats()` already exists in `src/sim/engine.ts` 1215–1248. No estimate below assumes stripping.

Planning scenario: 101 annual frames (year 0 through 100), average 120 living plus 80 dead agents retained per frame = 200 agent snapshots. Estimated serialized bytes per agent for the specified combined M5+M6 fields:

| Field | Bound | Approx bytes / entry | Approx bytes / agent |
| --- | ---: | ---: | ---: |
| M5 `knowledge` | 24 | 250–330 | 6,000–7,920 |
| M5 `peerHints` | 12 | 75–110 | 900–1,320 |
| Pending M5.2 `exp_artifact_*` | 3 | 180–320 | 540–960 |
| M6 `competence` | 20 | 45–75 | 900–1,500 |
| M6 `openPromises` | 6 | 220–360 | 1,320–2,160 |
| Trust | 40 | 18–32 | 720–1,280 |
| `promiseReliability` | 40 | 30–48 | 1,200–1,920 |
| `contribution` | 12 | 75–115 | 900–1,380 |
| `dependRatio` | 6 sources | 45–90 | 270–540 |
| **Subtotal** | | | **12,750–18,980** |

For 200 retained agents × 101 frames, those named fields alone imply approximately **258–383 MB decimal** (246–365 MiB), excluding base AgentState fields, world state, event/telemetry arrays, JSON punctuation and runtime object overhead. With 120 total retained agents, the same subtotal is approximately 155–230 MB. These are engineering estimates, not measured values; key lengths, populated optional fields, and dead-agent accumulation change the result. Full annual snapshots remain the default. Compare actual bytes via `getKeyframeStats()`; optional future dead-agent cognition stripping requires measured savings, Law 5 review, and byte-identical rewind proof before adoption.

### 10.4 Determinism and rewind checklist

Every mutable field must be included in `cloneAgents()`, `AnnualKeyframe`, save, restore and `rewindToYear()`:
- Agent arrays: `competence[]`, `openPromises[]`, nested `witnessIds[]`, and any stored role-observation inputs.
- JSON-safe Records: `promiseReliability`, `contribution`, nested `dependRatio`, and all peer-keyed counters; clone every nested object and ASCII-sort keys.
- Nested payloads: deep-clone `owedPayload`, embedded artifact/knowledge metadata, participant IDs and artifact property/mass-breakdown records.
- Counters: promise created/kept/broken/expired; cooperation/contest counts; competence-domain counts; contribution/dependence recompute cursors; event-throttle counters and last-flush ticks.
- Sequence IDs: `nextPromiseSeq` and every additional M6 proposal/event sequence; never derive IDs from array length or wall clock.
- Global ledgers: pending M5.2 `artifactMassLedger` (`input`, `dudLost`, `salvaged`, `lost`) and every mutable M6 transfer/promise counter.
- No `Map`/ `Set` in serialized state. `contribution` is `Record<string, ContributionSummary>`; `dependRatio` is `Record<string, Record<string, number>>`.
- Snapshot → advance → rewind → replay must reproduce byte-identical keyframes, events, telemetry and final state for same seed/config, including dead and living agents.

---

## 11. M6 Research Experiments Plan (`src/tests/milestone6.test.ts`)

Every experiment separates Tier 1 hard integrity checks from Tier 2 empirical observables. Tier 2 must never force a particular social arrangement, technology, economy, role or institution.

### 11.1 Deferred Credit & Promises
- **Tier 1:** create, keep, voluntarily break, involuntarily expire and dead-party expire promises; enforce six-open-promise cap counting both roles; unique IDs; no post-mortem fulfillment; exact mass conservation; deterministic witnesses; full rewind.
- **Tier 2:** cross-winter IOU frequency, fulfillment/default rates, whether deferred exchange appears, and observed scarcity/incapacity versus voluntary breach.

### 11.2 Defector Injection & Local Reputation
- **Tier 1:** inject a controlled defector; only observers with valid local evidence update trust/reliability; peer-map eviction is mirrored; no global reputation update.
- **Tier 2:** compare exchange access, rejection frequency, recovery and reputation trajectories without asserting universal punishment.

### 11.3 Emergent Role Recognition & Specialist-Removal Shock
- **Tier 1:** role snapshots are derived only; no Layer 2 import of roles; death or local ostracism filters the specialist and severs incoming dependence edges immediately; no successor assignment.
- **Tier 2:** measure role appearance/persistence and dependent substitution, re-specialization, migration or scarcity.

### 11.4 Extensible Competence (`clay` synthetic material)
- **Tier 1:** register clay without enum changes; verify colon-delimited domain key, bounded competence, deterministic ordering and snapshots.
- **Tier 2:** compare specialization and transfer-learning ON/OFF arms; report whether the new domain changes readouts without forcing adoption.

### 11.5 No-Moral-Bias Regime Divergence
- **Tier 1:** utility contains only declared state/trait terms; no hidden moral, leader/follower or profession bonuses; breach uses observable evidence.
- **Tier 2:** sweep trust/reliability weights, deference cap, breach penalty, open-promise risk and rejection valence; report divergence and survival without prescribing a preferred result.

### 11.6 Primitive Composition & Atomic Conservation
- **Tier 1:** compose offer→accept→transfer, promise→keep, cooperate, contest, cache access and third-party offer chains; all mass deltas satisfy `|delta| < 1e-6`; test capacity races, marker/access expiry, low-held-stock recovery, zero-energy scuffles and deterministic remainder assignment.
- **Tier 2:** measure observed composition and unequal utility/leverage-based cooperation proposals.

### 11.7 Determinism, Rewind Byte-Identity & 100-Year Stress
- **Tier 1:** Seeds 42 and 303; byte-identical same-seed runs and rewind/replay; 100 simulated years with a target of approximately <40 seconds in the existing single-worker CI configuration (record baseline-relative regression if hardware differs); measure actual keyframe bytes using `getKeyframeStats()`; no stripping assumption.
- **Tier 2:** report runtime distribution, peak population, living/dead counts, keyframe bytes and per-field serialized bytes; compare full snapshots with an experimental stripped-copy estimate only.

### 11.8 Static Purity & Coupling Check
- **Tier 1:** zero `SKILL_KEYS` gameplay branches in M6 code; zero `Math.random()`, zero `localeCompare`, zero DOM/Node imports under `src/sim/`, zero Layer 2 imports of `roles.ts`, and no LLM/network call in simulation code.
- **Tier 2:** report bundle/import-graph changes; no outcome-based pass/fail based on which roles or institutions emerge.

---

## 12. Open Decisions, Risk Register & Rejected Alternatives

### 12.1 Eight Open Decisions

1. **Trust model.** Options: scalar trust only; scalar plus bounded promise reliability; or replace scalar with a multi-axis vector. Scalar-only cannot distinguish kept/broken commitments; replacing it increases migration/eviction cost. **Default: scalar canonical trust plus bounded `promiseReliability`.**
2. **Promise cap and breach penalty.** Options: cap 3/6/10; count promisor only or both parties; fixed or trust-at-stake penalty. Counting both prevents asymmetric abuse. **Default: six commitments per agent in either role; voluntary −0.5 × trustAtStake, involuntary multiplier 0.35, voluntary only with hunger <65, held stock and no incapacity.**
3. **Trust peer cap.** Options: 20/40/60; lower caps forget faster, higher caps cost more and evict less. **Default: `MAX_TRUST_PEERS = 40`, mirrored eviction across reliability and peer-keyed state.**
4. **Legacy `AgentSkillsSnapshot`.** Options: remove in v0.6, keep indefinitely, or read-only projection for one cycle. Immediate removal breaks consumers; indefinite retention fossilizes old vocabulary. **Default: read-only projection in v0.6, remove in v0.7.**
5. **Proposal lifecycle.** Options: single-tick synchronous or multi-tick queued offers. Queues add stale-capacity races, rewind state and spam. **Default: synchronous atomic proposals; `PromiseRecord` alone represents deferred obligations.**
6. **Third-party mediation.** Options: dedicated primitive, global mediator registry, or composition. A shortcut creates an 11th primitive/social office. **Default: `contest` → third-party `offer` → `accept`.**
7. **Competence transfer learning.** Options: ON, OFF or none. ON may homogenize profiles; OFF may slow adaptation. **Default: OFF in v0.6.0 until M6.4 sensitivity evidence justifies enabling.**
8. **Keyframe/dead-agent stripping.** Options: strip immediately, retain full snapshots, or strip only after measurement and rewind proof. Immediate stripping risks Law 5/history semantics. **Default: full annual keyframes; measure actual combined M5+M6 size; defer stripping until proven necessary and safe.**

### 12.2 Risk Register

| Risk | Severity | Mitigation |
| --- | --- | --- |
| Negotiation O(N²) slowdown | High | Interaction radius 2, pair dedup, proposal cap 2, dense-tile benchmark and 100-year stress. |
| Promise-default death spiral | High | Separate voluntary/incapacity, multiplier 0.35, penalty sweeps and cascade metrics. |
| `MAX_TRUST_PEERS` clipping | Medium | Dead-peer-first plus mirrored eviction; measure churn and false forgetting. |
| Hidden utility morality bias | Critical | Formula audit; no moral/role/profession bonuses; Tier 1 purity checks. |
| Reject/proposal event spam | Medium | Aggregate routine rejects and only emit meaningful transitions. |
| Keyframe RAM bloat | High | Bounded fields, actual `getKeyframeStats()`, full-snapshot default, rewind proof. |
| M5+M6 dual-flag complexity | High | M6 flag default false, independent M5 flags, flag-combination compatibility tests. |
| Layer 4 leakage into Layer 2 | Critical | Static import test; read-only one-way roles projection. |
| Shadow/experimental artifact collision | Critical | Exclude all `shadow_*`; M6 only operates on pending `exp_artifact_*` plus ledger. |

### 12.3 Rejected Alternatives

- **Hardcoded profession/class/guild enums:** rejected because they predetermine social categories and turn descriptive roles into developer-assigned identities.
- **Scripted institutional state machine (`if (population >= 20)`):** rejected because institutions must arise from repeated behavior, not progression thresholds.
- **Global market order book / central currency ledger:** rejected because it imposes an omniscient market abstraction and predefined exchange medium.
- **In-loop LLM negotiation inside `src/sim/`:** rejected because model/network nondeterminism, cost and latency compromise reproducibility and local deterministic simulation.
- **Dedicated mediation shortcut:** rejected because mediation composes from contest, offer and accept; a shortcut encodes a social office.
- **Array-order specialization sampling:** rejected because arrival order biases the sample; ASCII ID ordering is deterministic and order-neutral.

---

## Implementation gate

This RFC is architecture only, not implementation authorization. Before M6 code lands, verify pending M5.2 artifact APIs and M5.3 provenance API against merged `main`; confirm flag-off compatibility, run all Tier 1 checks, and review Tier 2 outcomes without forcing any civilization trajectory. Preserve M5's six locked decisions and all existing integrity laws.

---

## Approved Decisions (Locked — 2027-01-01)

The eight Open Decisions in Section 12.1 are now locked for M6 (subject to re-checking exact line numbers and M5.2/M5.3 APIs once M5 merges into `main`):

1. **Trust Model (Decision 1).** Keep scalar `agent.trust[peerId]` as canonical and add one bounded `promiseReliability: Record<string, { kept: number; broken: number }>` side-channel, with mirrored eviction in `setPeerTrust` and dead-peer cleanup.
2. **Open Promise Cap & Breach Rules (Decision 2).** Set `MAX_OPEN_PROMISES_PER_AGENT = 6` counting promises where the agent is either promisor or promisee; retain voluntary penalty `-0.5 * trustAtStake` and involuntary multiplier `0.35`, using observable `hunger < 65` (aligned with legacy steal gate) and holding owed stock / not incapacitated for voluntary breach classification (all subject to M6.4 calibration).
3. **Trust Peer Cap (Decision 3).** Retain `MAX_TRUST_PEERS = 40`, mirroring eviction across `promiseReliability` and any peer-keyed map.
4. **Legacy `AgentSkillsSnapshot` Projection (Decision 4).** Keep `AgentSkillsSnapshot` as a read-only derived projection strictly inside `toAgentSnapshot()` during `v0.6`; defer removal to `v0.7`.
5. **Proposal Lifecycle (Decision 5).** Use single-tick synchronous atomic proposals (no multi-tick queued offer state); use `PromiseRecord` exclusively for deferred obligations.
6. **Third-Party Mediation (Decision 6).** Compose mediation from `contest` -> third-party `offer` -> `accept` with zero dedicated mediation shortcut or 11th primitive.
7. **Competence Transfer Learning (Decision 7).** Keep cross-domain transfer learning **OFF** by default in `v0.6.0` (enable only after M6.4 sensitivity experiments justify it).
8. **Keyframe & Dead-Agent Stripping Policy (Decision 8).** Retain full annual keyframes first, measure actual 100-year combined M5+M6 footprint via `getKeyframeStats()`, and defer dead-agent cognition stripping until measured data and rewind byte-identity tests prove it is needed and safe.
