# RFC: Milestone 5 — Generalized Experiential Knowledge, Failed-Experiment Memory, Property-Based Experimentation & Provenance Teaching

- Status: Proposed (architecture-only; no code changes in this PR)
- Baseline: commit `e4bf83e` (`package.json` version `0.4.1`)
- Scope owner: `civ-sim-core` core simulation (`src/sim/`)
- Companion documents: `docs/ARCHITECTURE.md`, `docs/INVARIANTS.md`, `docs/ASSUMPTIONS.md`

---

## 1. Executive Summary & Design Goals / Non-Goals

### 1.1 What the Emergence Audit found in v0.3/v0.4

The current engine (`e4bf83e`) simulates survival, biology, memory, norms and exchange well, but its **discovery space is developer-prescribed**. Every non-obvious capability is one of four string constants declared in `src/sim/agents/agent.ts` lines 51–54:

- `SKILL_RIVER_FORAGING = 'river_foraging'`
- `SKILL_WINTER_CACHING = 'winter_caching'`
- `SKILL_COASTAL_SCOUTING = 'coastal_scouting'`
- `SKILL_AGRICULTURE_TEND = 'agriculture_tend'`

Each constant is unlocked by a fixed probability roll (`0.004 * curiosity`, `0.003 * curiosity`, `0.004 * curiosity`, `0.06 * curiosity`) in `stepAgentBiologyAndUtility` (`agent.ts` lines 1245–1282), then read by hardcoded `if` branches for yield, spoilage, perception radius, inventory cap, exploration cost and cultivation gain. Teaching in `tryTeach` (`src/sim/interactions/interactions.ts` lines 715–740) copies only a string tag (`learner.knownDiscoveries.push(skill)`) with no conditions, evidence, provenance, or verification state.

Tool discovery is a second fixed catalogue. `src/sim/agents/tools.ts` lines 5 and 22–38 define `ToolKind` (`'foraging_stick' | 'stone_blade' | 'digging_hoe'`) and the `TOOL_RECIPES` table. Every tool effect is a `switch`/comparison on `tool.kind` in `agent.ts` (`selectCraftCandidate` lines 491–522; forage lines 927–934; wood lines 962–964; stone lines 985–987; tend_plot lines 1040–1044) and in `barter.ts` (`baseMarginalUtility` case `'tool'`, lines 50–58; `findTradeableTool` lines 132–138).

A third fixed catalogue is the five skill keys in `src/sim/agents/skills.ts` lines 15–21 (`foraging`, `woodcutting`, `mining`, `crafting`, `farming`). Every utility score and feedback loop is hardwired to those five keys.

The result is a **survival and social simulation with a fixed invention catalogue**, not a world where inhabitants can discover methods. Adding a new invention today requires a code change in at least four files (constants, utility branch, action branch, telemetry projection). M5 changes that architecture.

### 1.2 What M5 changes

M5 replaces the four discovery constants and the three-tool recipe table with four reusable mechanisms:

1. **Perception → experimentation → evaluation loop.** Agents combine and apply locally available materials and affordances, observe the outcome, and keep an experiential record.
2. **Experiential knowledge records (`KnowledgeEntry`).** Serialisable per-agent records keyed by a deterministic content signature (`methodKey`) over an action primitive, input property signature and context predicate. No global registry, no `world.unlockedMethods`.
3. **Failed-experiment memory.** Negative outcomes are first-class records that dampen utility, apply a retry cooldown, and re-open under changed context.
4. **Property-based artefacts and provenance teaching.** Artefacts carry a continuous material property vector. Teaching transmits method, context, reported outcome, confidence and lineage; the learner verifies the claim locally.

### 1.3 Explicit Goals

- G1: A reusable learning loop where new methods arise from existing actions and world physics, not from new named constants.
- G2: Serialisable, bounded experiential knowledge that is cloned in keyframes and deterministic.
- G3: Negative and failed-experiment memory with bounded penalty, cooldown, context-shift re-opening and time decay.
- G4: Material experimentation driven by a minimal continuous property vector and deterministic composition math.
- G5: Context-rich provenance teaching, local verification, trust-weighted debunking, and variant refinement (`parentMethodKey`).
- G6: Strict determinism, resource conservation, rewind byte-identity and Knowledge Mortality (Invariants Laws 1–6).
- G7: Zero tech tree, zero scripted progression, zero top-down unlocks; `dist/v0.3/` and `dist/v0.4/` remain frozen.

### 1.4 Explicit Non-Goals

- N1: No LLM, network call or generative model inside `src/sim/`. The core stays headless and deterministic.
- N2: No arbitrary chemistry or molecular engine. World physics and action primitives still bound what is physically possible. M5 removes fixed invention catalogues, not the laws of the world.
- N3: No preset governments, classes, religions or currency unlocks.
- N4: No rewrite of the social interaction primitives (share, steal, barter, dispute, trespass) in M5. That is M6.
- N5: No UI work in this repository (`civ-sim-ui` consumes `contract.ts` read-only).
- N6: No breaking change to `dist/v0.3/` or `dist/v0.4/`.

---

## 2. Codebase Diagnosis & Hardcoded Coupling Audit (at `e4bf83e`)

### 2.1 Hardcoded discovery constants and their readers

Declarations: `src/sim/agents/agent.ts` lines 51–54.

| Constant / symbol | Reader | File / lines | Effect |
|---|---|---|---|
| `SKILL_RIVER_FORAGING` | forage branch | `agent.ts` 922–926 | `riverBonus = 1.25` on `river_valley` |
| `SKILL_RIVER_FORAGING` | discovery roll | `agent.ts` 1247–1255 | `0.004 * curiosity` while foraging on river |
| `SKILL_WINTER_CACHING` | `getMaxInventoryFood` | `agent.ts` 103–108 | `+2.0` food cap (`BASE_MAX_INVENTORY_FOOD = 8.0`, line 48) |
| `SKILL_WINTER_CACHING` | carried spoilage | `agent.ts` 673–682 | rate `0.00125` instead of `0.0025` |
| `SKILL_WINTER_CACHING` | discovery roll | `agent.ts` 1256–1264 | `0.003 * curiosity` in autumn/winter with `inventoryFood >= 2.5` |
| `SKILL_COASTAL_SCOUTING` | `getAgentPerceptionRadius` | `agent.ts` 251–262 | `+1` radius on `coast` |
| `SKILL_COASTAL_SCOUTING` | explore branch | `agent.ts` 1229–1235 | explore energy cost `0.22` instead of `0.45` on `coast` |
| `SKILL_COASTAL_SCOUTING` | discovery roll | `agent.ts` 1265–1273 | `0.004 * curiosity` while exploring on coast |
| `SKILL_AGRICULTURE_TEND` | `hasCropKnowledge` | `agent.ts` 739–741 | gates starting a new plot |
| `SKILL_AGRICULTURE_TEND` | tend_plot branch | `agent.ts` 1042–1044 | `skillKnowBonus = 1.3` |
| `SKILL_AGRICULTURE_TEND` | discovery roll | `agent.ts` 1274–1282 | `0.06 * curiosity` while tending fertile tile |
| all four | snapshot projection | `agent.ts` 231 (`knownDiscoveries: [...agent.knownDiscoveries]`) | exposed in `AgentSnapshot` (`contract.ts` 67) |
| all four | active knowledge telemetry | `src/sim/emergence/emergence.ts` 261–270 (`getActiveKnowledgeTypes`) | counts only living carriers |
| all four | knowledge-loss counter | `src/sim/engine.ts` `stepSingleTick` knowledge-mortality block (uses `getActiveKnowledgeTypes` twice per tick) | increments `knowledgeLossesCount` |
| all four | keyframe clone | `src/sim/history/history.ts` line 61 | `knownDiscoveries: [...a.knownDiscoveries]` |
| all four | discovery event | `engine.ts` lines 437–448 | records `HistoricalEvent` type `'discovery'` |

There is no acquisition path other than these four rolls plus `tryTeach` copying the same strings. No method has a condition, an expected result, an observed result, or a verification flag.

### 2.2 Label-only teaching

`resolveLocalInteractions` (`interactions.ts` line 129) defines `tryTeach` at lines 715–740:

- Requires `max(learner.trust[teacher], teacher.trust[learner]) >= 0.3` (lines 716–721).
- Selects any string in `teacher.knownDiscoveries` not in `learner.knownDiscoveries` (lines 722–724).
- Probability `clamp(0.04 * effTrust * learner.curiosity, 0.002, 0.12)` (line 726).
- On success: `learner.knownDiscoveries.push(skill)` and one `discovery` event with `cause: transmitted_from:<id>` (lines 727–739).

No string tag records: what was tried, on which material or terrain, what outcome to expect, how confident the teacher is, how many hops the lineage has, or whether the learner has reproduced the result. A tag copied from a liar or a mistaken peer is indistinguishable from a self-tested one.

### 2.3 Fixed tool catalogue

`src/sim/agents/tools.ts`:

- `ToolKind` line 5; `ToolItem` lines 7–14 (stores `id`, `kind`, `durability`, `maxDurability`, `woodCost`, `stoneCost`).
- `TOOL_RECIPES` lines 22–38:
  - `foraging_stick`: wood 1.0, stone 0.0, durability 20.
  - `stone_blade`: wood 0.8, stone 0.8, durability 35.
  - `digging_hoe`: wood 1.0, stone 0.6, durability 30.
- `canCraftTool` lines 40–49, `craftToolItem` lines 51–61, `findBestToolFor` lines 63–75, `applyToolWear` lines 77–96 (`rawWear = 0.16 * (1 - craftingSkill * 0.35)`, clamped `[0.10, 0.25]`), `computeAvgToolDurability` lines 98–105.
- Caps: `MAX_INVENTORY_WOOD = 6.0`, `MAX_INVENTORY_STONE = 4.0`, `MAX_TOOLS_PER_AGENT = 3` (lines 1–3).

Tool-specific branches:

- `selectCraftCandidate` (`agent.ts` 491–522) hardcodes preference order `digging_hoe`/`stone_blade`/`foraging_stick`, with `tools.length >= 1 && inventoryWood < 1.8` early exit. It has no notion of a crafting *method*.
- `craftToolScore` (`agent.ts` ~725–732) and `craft_tool` execution (`agent.ts` 1006–1023) use `TOOL_RECIPES[craftCandidate]` directly and debit `world.ledger.consumedWood`/`consumedStone`.
- Forage tool bonus (`agent.ts` 927–934): `foraging_stick` 1.25, `stone_blade` 1.2.
- Woodcut tool bonus (`agent.ts` 962–964): `stone_blade` 1.4.
- Stone tool bonus (`agent.ts` 985–987): `stone_blade` 1.2.
- Cultivation tool bonus (`agent.ts` 1040–1041): `digging_hoe` 1.6.
- Barter (`barter.ts`): tool is a single `TradeGood` case (lines 50–58, 199–247); tools with durability `>= 5` trade for 1.0 or 1.5 bulk (lines 132–138, 205–207). All tools have the same subjective utility regardless of property.

### 2.4 Fixed skill categories

`src/sim/agents/skills.ts`:

- `SkillKey` line 4, `SKILL_KEYS` lines 15–21: `foraging`, `woodcutting`, `mining`, `crafting`, `farming`.
- `createInitialSkills` lines 36–52 (priors 0.02–0.12).
- `recordSkillPractice` lines 74–86: `gain = 0.025 * (1 - current) * (0.6 + 0.8 * curiosity)`.
- `decayUnusedSkills` lines 88–100: `SKILL_FLOOR = 0.02`, `SKILL_DECAY_FACTOR = 0.992` per season.
- `derivePrimaryFocus` lines 103–141: display-only plurality label when top skill exceeds mean by `0.12`; used by `toAgentSnapshot` (`agent.ts` 230), `trackSettlementClusters` (`emergence.ts` 190), and `milestone4.test.ts` Test 4.
- `computeSpecializationIndex` lines 143–188: `0.65 * avgSpread + 0.35 * avgPairDiff`, pair sample capped at 60 agents; emitted in `engine.ts` telemetry (~line 320).

**M5 decision:** keep `SKILL_KEYS` and skill utility feedback temporarily so v0.4.1 behaviour, snapshots and tests stay stable. M5 adds method-domain competence only as a derived readout (`competenceByPrimitive`), not as a replacement. Decoupling competence from the five keys is an explicit M6 deliverable (Section 7).

### 2.5 Shallow `MemoryEntry` versus experiential knowledge

`src/sim/agents/memory.ts`:

- `MAX_MEMORY_ENTRIES = 30` (line 1), `MEMORY_DECAY_FACTOR = 0.985` (line 2), `MEMORY_MIN_STRENGTH = 0.05` (line 3).
- `MemoryKind` lines 5–10: `resource_site`, `social_event`, `hazard`, `crop_plot`, `plot_claim`.
- `MemoryEntry` lines 12–21: `id`, `kind`, `tick`, `x`, `y`, `subjectId?`, `valence [-1,1]`, `strength [0,1]`.
- `decayMemories` lines 28–42; `recordMemory` lines 44–87 (dedupe on kind/x/y/subjectId, evict lowest strength at capacity); tile lookups lines 89–155.
- Flat tile index in `agent.ts` lines 284–320: `TILE_INDEX_SIZE = 131072`, `tileMemKey(x,y,kindCode) = (y * 512 + x) * 2 + kindCode` (line 285–289), generation-stamped with coordinate verification on hit, plus `evictLowestStrengthMemory` (lines 295–320).

What the schema cannot express:

- What action was tried, on which input material (only `kind`).
- What outcome was expected versus observed (only a scalar `valence`).
- Whether an action failed, how often, or by how much.
- Under which conditions it worked (season, biome, moisture, fertility are missing; only x/y).
- Who taught it, whether the agent tested it, or how many hops from the original experimenter.
- A refinement lineage from one method to a variant.
- A "who knows what" pointer that does not duplicate the full method.

### 2.6 Hidden behavioural assumptions that bias discovery

From `docs/ASSUMPTIONS.md` and source:

- `foodSecure = hunger < 48 && inventoryFood >= 3.8` (`agent.ts` 690) gates wood, stone, craft, tend_plot. Experiments will also be gated unless the exploration gate is revisited (Open Decision 4).
- `autumnCaution = (season === 'autumn' && inventoryFood < 6.0) ? 0.2 : 1.0` (`agent.ts` 691) suppresses non-food work in autumn, which suppresses autumn experimentation.
- `curiosity` multiplies discovery rolls and move score (`agent.ts` 695–698) and practice gain (`skills.ts` 74–86). It is the dominant uncontrolled variable for learning.
- Winter has zero regeneration (`world.ts` `seasonRegenMultiplier` lines 356–386), winter hunger multiplier `1.85` and food decay `0.008`/`0.015` (`world.ts` `stepWorldEcology` lines 388–507), so winter is a hard laboratory condition.
- Stone is non-renewable (`world.ts`, no regeneration branch; `ASSUMPTIONS.md`). Tool experiments consume a finite resource, so failure bias grows over long runs.
- Fixed inventory caps: food 8 (+2 with `winter_caching`), wood 6, stone 4, tools 3 (`agent.ts` 48, 103–108; `tools.ts` 1–3). Experiment inputs compete with survival stock.
- `MAX_TRUST_PEERS = 40` (`agent.ts` 49), with dead/low-score eviction in `setPeerTrust` (lines 110–132). Teaching and observation links are memory-bounded.
- Local perception radius 4 (`PERCEPTION_RADIUS`, line 47; coast +1 with `coastal_scouting`, lines 251–262) and gossip radius 4 (`norms.ts` line 3). Knowledge cannot jump across the map quickly.
- Continent B and the island are generated (`world.ts` `createWorld` lines 219–345) but unreachable (`isWalkableBiome` excludes `ocean` and `mountain`, lines 352–354; founders spawn only on continent A, `engine.ts` `spawnInitialFounders` lines 150–189). Every experiment is on continent A.

### 2.7 Existing contract and test coupling

`contract.ts` (`e4bf83e`): `AgentSnapshot` (lines 41–73) includes `knownDiscoveries: string[]`, `skills: AgentSkillsSnapshot`, `toolCount`, `avgToolDurability`, `memoryCount`; `TelemetryPoint` (lines 98–130) includes `discoveriesCount`, `activeKnowledgeTypes: string[]`, `toolsCrafted`, `toolsBroken`, `specializationIndex`, `settlementCount`, `mediumTradesCount`, `dominantExchangeMedium`; `HistoricalEvent` (lines 75–96) has type union including `'discovery'`, `'craft'`, `'agriculture'`, `'norm'`, `'settlement'`; `WorldSnapshot` (lines 150–163) includes `settlements` and `availableKeyframeYears`.

Function signatures that tests call directly:

- `resolveLocalInteractions(agents, world, season, tick, prng, nextAgentId, nextMemoryId, ticksPerYear)` — 8 positional arguments (`interactions.ts` 129–138). Called by `milestone2.test.ts` Test 2 (lines ~80–150) and Test 5, and `milestone4.test.ts` Tests 3 and 5.
- `tryExecuteBilateralBarter(a, b, season, minGain = 0.05, context?)` (`barter.ts` 144–150) — 3 required + 2 optional. Called in `milestone3.test.ts` Test 5 (lines 176–233) and `milestone4.test.ts` Test 5 (lines 579–718).
- `updateAgentMemoryFromPerception(agent, visibleTiles, tick, nextMemoryId)` — 4 args (`agent.ts` 322–327). Called in `milestone4.test.ts` Test 8 (line 772).
- `stepAgentBiologyAndUtility(agent, world, season, tick, ticksPerYear, prng, nextMemoryId, nextToolId?, allAgents?)` (`agent.ts` 652–662). Called in `milestone3.test.ts` Test 3 and `milestone4.test.ts` Tests 2 and 9.
- `trackSettlementClusters(agents, world, previousClusters, nextSettlementSeq, yearTick, recentMediumTradesByLocation)` (`emergence.ts` 110–117). Called in `milestone4.test.ts` Test 4.
- `getInternalAgents()`, `getInternalWorld()`, `getResourceConservationTotals()`, `getMultiResourceConservationTotals()`, `getKnowledgeLossesCount()` (`engine.ts` 748–827).

Caps and named strings asserted by tests:

| Test | Lines | Coupled assertions |
|---|---|---|
| `invariants.test.ts` Test 1 (line 13) | 13–24 | byte-identical `exportStateJson()` and `getEvents()` over 10 years, 10 seeds |
| Test 1b (line 26) | 26–36 | `rewindToYear(3)` then replay equals straight run |
| Test 2 (line 38) | 38–76 | finite/bounded agent fields; `tile.foodStock <= tile.maxFoodStock + 1e-6` |
| Test 3 (line 78) | 78–93 | `worldFood + agentFood` equals `initialFood + regeneratedFood - consumedFood - decayedFood` within `1e-6` |
| Test 4 (line 95) | 95–107 | 20 seeds, Y10 survival between 50% and 85% |
| Test 5 (line 109) | 109–127 | every event has `tick`, `year`, `season`, `location`, `actorIds`, non-empty `cause` |
| `milestone2.test.ts` Test 1 (line 22) | 22–54 | `MAX_MEMORY_ENTRIES = 30`, `decayMemories` evicts after 250 steps, snapshot `memoryCount <= 30` |
| Test 2 (line 56) | 56–154 | high-trust shares > low-trust; theft victim trust `-0.60`, witness `-0.30`; 8-arg `resolveLocalInteractions` |
| Test 3 (line 156) | 156–188 | imports `SKILL_WINTER_CACHING`, pushes it into `knownDiscoveries` of 3 founders, kills them, asserts `getActiveKnowledgeTypes` and `TelemetryPoint.activeKnowledgeTypes` exclude it and every living agent lacks it |
| Test 4 (line 190) | 190–250 | 10 seeds × 25 years; gen ≥ 2, thefts, old-age deaths, food conservation `1e-6`; trait ranges |
| Test 5 (line 252) | 252–264 | rewind Year 10 → replay to 20; snapshot and events byte-identical |
| `milestone3.test.ts` Test 1 (line 21) | 21–55 | 10 seeds × 25 years; food/wood/stone/seeds delta `< 1e-6`, `tools.delta === 0`; tile bounds; skill fields |
| Test 2 (line 57) | 57–110 | germination raises cultivation and `maxFoodStock`; soil depletion; fallow recovery; natural cultivated tile over 30 years |
| Test 3 (line 112) | 112–156 | crafter with wood 1.0, stone 0.8, no tools, spring; `outcome.craftedTool` defined; tool count 1; `consumedWood + inventoryWood == 1.0`, `consumedStone + inventoryStone == 0.8`; `applyToolWear` breaks tool within 350 iterations |
| Test 4 (line 158) | 158–174 | `specializationIndex > 0.05` in at least one of seeds 42, 303, 404, 606, 808 at 30 years |
| Test 5 (line 176) | 176–232 | complementary pair barter non-null, symmetric pair null (`tryExecuteBilateralBarter` 3 args), natural barter |
| Test 6 (line 234) | 234–246 | rewind Year 12 → replay to 25 byte-identical |
| Test 7 (line 248) | 248–275 | 100 years seeds 42/303: pop ≤ 250, elapsed `< 30000ms`, conservation delta `< 1e-5`, `tools.delta === 0` |
| `milestone4.test.ts` Test 1 (line 55) | 55–115 | conservation with caches; `tile.foodStock <= maxFoodStock + 1e-6`, `cachedFood <= MAX_TILE_CACHE_FOOD + 1e-6`, telemetry fields finite |
| Test 2 (line 117) | 117–322 | trespass gate; marker decay; witness trust; conservation `1e-6`; uses `stepAgentBiologyAndUtility` |
| Test 3 (line 324) | 324–504 | mediated restitution and retaliation events; ostracism blocks trade/teaching; pushes `'river_foraging'` into `knownDiscoveries`; expects non-ostracized teaching (`discovery` event) |
| Test 4 (line 505) | 505–577 | settlement read-only (JSON before/after identical); uses `derivePrimaryFocus`; cluster dissolution |
| Test 5 (line 579) | 579–718 | barter friction; medium trade tag; liquidity sums; 3 goods conservation; symmetric pair zero medium trades |
| Test 6 (line 719) | 719–734 | rewind Year 12 → 25 byte-identical with settlements/telemetry |
| Test 7 (line 736) | 736–770 | 100 years seeds 42/303: pop ≤ 250, elapsed `< 35000ms`, conservation `< 1e-5`, `tools.delta === 0` |
| Test 8 (line 772) | 772–835 | `MAX_MEMORY_ENTRIES`; eviction at capacity for `resource_site` and `crop_plot`; dedupe refresh; 4-arg `updateAgentMemoryFromPerception` |
| Test 9 (line 837) | 837–874 | trespass score gate prevents idle aborted trespass |
| Test 10 (line 876) | 876–973 | witness reactions with dead/absent owner; event cause contains `ownerPresent=false`, `witnessCount=` |
| Test 11 (line 975) | 975–990 | transitive cluster DFS of 3 agents at distance 3; centroid (3, 0) |

These assertions define the compatibility contract that the migration plan in Section 8 must protect.

---

## 3. Generalized Experiential Knowledge Schema (`KnowledgeEntry`)

### 3.1 Proposed module and ownership

New file: `src/sim/agents/knowledge.ts` (pure data + pure functions, no imports from `engine.ts`, no DOM, no global state).

Storage: `AgentState.knowledge: KnowledgeEntry[]` per living agent. **No global technology registry, no `world.unlockedMethods`, no module-level mutable knowledge table.** The only module-level state in M5 remains the existing generation-stamped tile index in `agent.ts` (lines 284–293), which indexes per-agent memories only.

Proposed constants:

```ts
export const MAX_KNOWLEDGE_ENTRIES = 24;
export const KNOWLEDGE_DECAY_FACTOR = 0.997;      // per simulated year, not per tick
export const KNOWLEDGE_MIN_STRENGTH = 0.08;
export const MAX_METHOD_SAMPLES = 8;             // bounded circular buffer
export const MAX_FAILURE_STREAK = 5;
export const MAX_PEER_HINTS = 12;
export const CONTEXT_SHIFT_COOLDOWN_TICKS = 180; // half a year
```

### 3.2 Proposed schema

```ts
export type ActionPrimitive =
  | 'gather'
  | 'combine'
  | 'apply'
  | 'store'
  | 'tend'
  | 'traverse'
  | 'observe';

export type InputMaterialRef = 'food' | 'wood' | 'stone' | 'artifact' | 'tile';

export type MethodOrigin =
  | 'self_experiment'
  | 'observed_peer'
  | 'taught'
  | 'modified_variant';

export type KnowledgeDomain =
  | 'extraction'
  | 'combination'
  | 'preservation'
  | 'cultivation'
  | 'perception'
  | 'mobility';

/** Bounded, quantized context. Never stores exact coordinates. */
export interface ContextPredicate {
  /** Coarse land class derived from TileState.biome. */
  biomeClass: 'any' | 'wet_lowland' | 'dry_lowland' | 'woodland' | 'coast';
  /** Quantized tile.moisture: 0 = [0, 0.4), 1 = [0.4, 0.7), 2 = [0.7, 1]. */
  moistureBand: 0 | 1 | 2;
  /** Quantized soilFertility / biomeBaseFertility: 0 = <0.65, 1 = [0.65, 0.9), 2 = >=0.9. */
  fertilityBand: 0 | 1 | 2;
  /** Bitmask: 1 = spring, 2 = summer, 4 = autumn, 8 = winter. */
  seasonMask: number; // 1..15
}

/** Quantized input property signature used in methodKey. */
export interface InputPropertySignature {
  material: InputMaterialRef;
  /** 0..3 buckets of relevant property: hardness for stone/wood work,
   *  nutrition for food, insulation for storage. */
  propertyBand: 0 | 1 | 2 | 3;
  /** 0 = small (<0.6), 1 = medium ([0.6,1.2)), 2 = large (>=1.2). */
  quantityBand: 0 | 1 | 2;
}

export interface MethodSignature {
  primitive: ActionPrimitive;
  primaryInput: InputPropertySignature;
  secondaryInput: InputPropertySignature | null;
  context: ContextPredicate;
}

/** Welford-style running summary: O(1) memory per metric. */
export interface OutcomeStats {
  mean: number;
  m2: number;      // sum of squared deviations
  count: number;
  min: number;
  max: number;
}

export interface OutcomeLedger {
  /** Primary scalar the method is judged by. */
  metric: 'yield' | 'energy' | 'hunger' | 'spoilage' | 'durability' | 'cultivation' | 'perception';
  /** Expected delta recorded at creation or transmission. */
  expectedDelta: number;
  observed: OutcomeStats;
  /** Last up to MAX_METHOD_SAMPLES raw deltas in deterministic order. */
  recentSamples: number[];
}

export interface KnowledgeEntry {
  id: string;                    // agent-local `kn_<seq>` via nextKnowledgeId
  methodKey: string;             // deterministic content signature, e.g. "m_8f3a21c9"
  signature: MethodSignature;
  ledger: OutcomeLedger;
  attemptCount: number;
  successCount: number;
  failureCount: number;
  consecutiveFailures: number;
  /** Signed reliability in [-1, 1]. Negative means net harmful. */
  valence: number;
  /** Confidence in [0, 1], derived (see 3.4); never a hard unlock flag. */
  confidence: number;
  /** Decay/eviction weight in [0, 1]. */
  strength: number;
  origin: MethodOrigin;
  sourceAgentId?: string;
  parentMethodKey?: string;
  transmissionDepth: number;
  /** Must be false for taught/observed until the learner succeeds locally. */
  independentlyVerified: boolean;
  createdTick: number;
  lastTestedTick: number;
  lastUsedTick: number;
  cooldownUntilTick: number;
  /** Domain derived from primitive + signature for readouts only. */
  domain: KnowledgeDomain;
}

export interface PeerMethodHint {
  peerId: string;
  domain: KnowledgeDomain;
  methodKey: string;
  confidence: number;
  lastSeenTick: number;
}
```

### 3.3 Deterministic `methodKey` derivation

`deriveMethodKey(signature: MethodSignature): string` hashes a canonical ASCII string with FNV-1a 32-bit:

```
canonical = primitive + '|' +
  primary.material + ':' + primary.propertyBand + ':' + primary.quantityBand + '|' +
  (secondary ? secondary.material + ':' + secondary.propertyBand + ':' + secondary.quantityBand : '-') + '|' +
  biomeClass + ':' + moistureBand + ':' + fertilityBand + ':' + seasonMask
hash = fnv1a32(canonical)
methodKey = 'm_' + hash.toString(16).padStart(8, '0')
```

Properties:

- Pure function of the bounded signature. Two agents that discover the same method in equivalent contexts produce the same `methodKey` without any shared registry. This is how social convergence (same name for the same method) works.
- No developer-named enum value for the method. A new material property bucket or a new context band produces a new key automatically.
- Collisions are possible in 32 bits; accept because `methodKey` is scoped per agent, and when comparing teacher to learner the full signature is also compared with `signaturesEquivalent(a, b)` on the bucket fields. Increasing to a pair of 32-bit hashes is a cheap future option.

### 3.4 Confidence, valence and decay

`updateConfidence(entry)` (pure):

```
sampleFactor  = entry.ledger.observed.count / (entry.ledger.observed.count + 3)
variance      = entry.ledger.observed.count > 1
                  ? entry.ledger.observed.m2 / (entry.ledger.observed.count - 1)
                  : 0
stability     = 1 / (1 + variance)
recency       = clamp01(1 - (tick - entry.lastTestedTick) / (2 * ticksPerYear))
verification  = entry.independentlyVerified ? 1.0 : 0.45
rawConfidence = sampleFactor * (0.55 * stability + 0.45 * recency) * verification
entry.confidence = clamp(rawConfidence, 0, 1)
```

`valence` is signed and separate from confidence:

```
successRatio = (successCount + 1) / (attemptCount + 2)
magnitude    = clamp(observed.mean / (abs(observed.mean) + 0.5), -1, 1)
valencesign  = observed.mean >= 0 ? 1 : -1
entry.valence = clamp(sign * successRatio + magnitude * 0.5, -1, 1)
```

A method can be **well understood and harmful** (high confidence, negative valence) or **poorly understood but promising** (low confidence, positive valence). Utility uses both.

### 3.5 Coexistence with `MemoryEntry[]` and separate budgets

Keep `MAX_MEMORY_ENTRIES = 30` (`memory.ts` line 1) and the 5-tick decay (`agent.ts` 322–330) unchanged so `milestone2.test.ts` Test 1 and `milestone4.test.ts` Test 8 stay valid. `MemoryEntry[]` stays episodic and location-scoped (30 entries). `KnowledgeEntry[]` is semantic, context-scoped, and separate: `MAX_KNOWLEDGE_ENTRIES = 24`.

Eviction rule at capacity (deterministic, lowest score first, ties by lowest `createdTick`, then lexicographic `methodKey`):

```
evictionScore = entry.strength
              + 0.35 * entry.confidence
              + min(0.25, 0.05 * entry.ledger.observed.count)
              + (entry.consecutiveFailures > 0 ? 0.05 : 0)
```

Crucial survival methods (high sample count, high confidence) are not flushed by routine `resource_site`/`crop_plot` memory churn, because memories are not in this list at all. Within knowledge, a repeatedly verified method scores at most `0.25 + 0.25` higher than a stale one, so churn can still evict obsolete methods.

Knowledge strength decays on each season boundary (four times a year) by `KNOWLEDGE_DECAY_FACTOR` only when `entry.lastUsedTick` is older than one year; entries below `KNOWLEDGE_MIN_STRENGTH` are dropped and logged as decay (not as knowledge loss, which requires a carrier's death). Failure entries decay faster (`0.985` per year) so old dead ends are retryable by later generations.

### 3.6 Meta-knowledge: "knowing who knows"

`AgentState.peerMethodHints: PeerMethodHint[]`, bounded at `MAX_PEER_HINTS = 12`. A hint means "peer X demonstrated or claimed a method in domain D with confidence C at tick T". It stores only `methodKey`, not the signature, ledger or inputs. Behaviour:

- Observation or hearing about a method adds/refreshes a hint (dedupe on `peerId + methodKey`).
- A hint can seed an **imitation attempt**: when the agent later experiments in the same `domain`, it can include the hinted `methodKey`'s signature as a candidate (available through the full entry only if actually taught; otherwise the agent uses a coarse domain prior).
- Hints decay on the same annual schedule and are evicted by lowest `confidence * recency`.
- Hints never enter `getActiveKnowledgeTypes` and never count as possession. They are strictly a search hint.

### 3.7 Knowledge Mortality check (Invariants Law 5)

Define `K_alive(t) = { entry.methodKey : entry in a.knowledge for some living agent a at tick t }`.

Structural proof:

1. `knowledge` is stored only inside `AgentState` (`AgentState` lives in `src/sim/agents/agent.ts`; the only consumers are agents and read-outs).
2. `getActiveKnowledgeTypes` (`emergence.ts` 261–270) iterates agents and skips `!agent.alive`. There is no global list to fall back to.
3. Death sets `agent.alive = false` in `stepAgentBiologyAndUtility` (starvation block ~1284–1311; old-age block ~1313–1321). A dead agent is skipped by `stepSingleTick` (`engine.ts` 358), by interaction's `living` filter (`interactions.ts` 140), by teaching (`interactions.ts` 715–740) and by observation (all observation sources are living peers).
4. The only arrows that enter `K_alive(t+1)` are: (a) the same carrier keeping its entry; (b) another living agent acquiring it from a living carrier through teaching, observation, or refinement; (c) independent experimentation producing a new entry. Arrows (b) require a living source at the time of transmission; arrow (c) creates a fresh entry from physics, not from the vanished one.
5. Therefore, if the carrier set `C(M)` becomes empty and no living agent re-derives `M` by experiment before transmission, `M ∉ K_alive(t+1)`. `knowledgeLossesCount` (`engine.ts` knowledge-mortality block, using `getActiveKnowledgeTypes`) increments for each key that disappears from the living set.

Physical evidence (leftover artefacts, plots, caches) is covered in Section 6: it does not hold knowledge in `K_alive`.

---

## 4. Failed-Experiment Memory & Negative Feedback

### 4.1 Failure classification

A trial produces a failure classification in `evaluateExperimentOutcome` (pure function in `knowledge.ts`):

| Class | Definition (observed delta) | Recorded |
|---|---|---|
| `waste` | inputs consumed, `observedDelta <= expectedDelta * 0.25` | failureCount +1, negative delta sample |
| `underperform` | `0.25 * expectedDelta < observedDelta < expectedDelta` | failureCount +1, low positive/negative sample |
| `biological_cost` | hunger or energy loss above the action's baseline cost, or health loss | failureCount +1, negative valence; `cooldownUntilTick` extended |
| `breakage` | artefact durability reaches 0 within 3 uses | failureCount +1, `metric = 'durability'` negative sample |
| `ecological` | soilFertility drops faster than baseline or cultivation cap decreases | failureCount +1, `metric = 'cultivation'` negative sample |

Each failure also records one episodic `hazard` memory at the location if health or hunger crossed a threshold, reusing `recordMemory` (this keeps existing hazard avoidance working).

### 4.2 Representation decision: unified table, committed

**Decision: a single `AgentState.knowledge: KnowledgeEntry[]` table holds positive and negative entries.** A negative entry is a `KnowledgeEntry` with `valence < 0`, `failureCount > successCount`, and an `OutcomeLedger` whose observed mean is below the acceptable delta. There is no separate `failedExperiments` array.

Trade-offs considered:

- Split table (positive entries + `FailureRecord[]`): simpler sign handling, but duplicates the signature, context, decay and keyframe code; a failure cannot later "graduate" into a working method without a migration; context-shift re-testing would have to look up both arrays. Extra memory per agent (two caps) and two keyframe clones.
- Unified table: one signature and `methodKey`, one eviction rule, one keyframe clone; a failure becomes a success by appending samples (running mean and valence update in place); teaching and observation use one path; failures and successes compete for the same bounded capacity, which naturally limits dead-end hoarding. Cost: every consumer must read `valence`/`observed.mean` to tell them apart.

Committed schema additions to `KnowledgeEntry` implied by this decision: `failureClass?: 'waste' | 'underperform' | 'biological_cost' | 'breakage' | 'ecological'` storing the latest classification, and `negativeSamples: number` (derived, optional cache). `recentSamples` stores signed deltas.

### 4.3 Behavioural effect in Utility AI

In `stepAgentBiologyAndUtility` (`agent.ts` 652), each candidate method maps to a utility contribution. For a KnowledgeEntry matching the current context and inputs:

```
failurePenalty = 0
if entry.valence < 0:
  failureRisk = clamp(-entry.valence, 0, 1) * entry.confidence
  failurePenalty = failureRisk * (0.55 - 0.30 * agent.traits.riskTolerance)

if tick < entry.cooldownUntilTick:
  failurePenalty += 0.15 * entry.confidence

utility = baseUtility * (1 + 0.35 * entry.valence * entry.confidence) - failurePenalty
```

- A confident failure (`confidence = 0.8`, `valence = -0.7`) removes about `0.8 * 0.7 * (0.55 - 0.3 * riskTolerance)` plus the relative discount; low-risk agents avoid it strongly, high-risk agents still probe it.
- A single failure with low confidence loses little utility. This prevents permanent deadlocks from one bad roll.
- Cooldown: on `biological_cost` or `breakage`, set `cooldownUntilTick = tick + CONTEXT_SHIFT_COOLDOWN_TICKS` (180 ticks = half a year).
- Context-shift re-opening: the penalty above applies only when `matchesContext(entry.signature.context, currentContext)` is true. If the season mask, moisture band, fertility band or biome class differs, the entry is treated as **unverified in this context**: penalty is multiplied by `0.25` and `cooldownUntilTick` is ignored. A method that failed in winter on dry hills remains testable in spring on wet river soil or with a different material band (different `methodKey`, so a fresh entry).
- After `MAX_FAILURE_STREAK = 5`, the entry remains in the table (for teaching warnings and history) but its penalty saturates; it is evicted by the normal strength rule over time.

### 4.4 Social warning transmission

A negative entry can be transmitted as a warning through the same teaching path as a positive entry, with:

- Same trust gate as v0.4.1: `effTrust >= 0.3` (`interactions.ts` 717–720).
- Probability multiplied by `0.5` compared with a positive entry of the same confidence (warnings are less frequent).
- Receiver scepticism: the received entry's `confidence` is multiplied by `computeLocalReputation(learner, teacher.id, nearbyLivingPeers)` mapping `[-1, 1] -> [0.25, 1.0]` (`norms.ts` 14–39). Distrusted or ostracized peers (`isOstracizedBy` blocks teaching entirely, `interactions.ts` 741–744) cannot poison beliefs: a reputation of `-1` yields confidence factor `0.25`, and the utility penalty scales with confidence.
- A warning never sets `independentlyVerified = true`. A learner that succeeds locally with the method records a positive sample, moves valence toward zero, and may create its own positive entry.

### 4.5 Decay, forgetting and re-testing

- Negative entries decay in strength at `0.985` per simulated year (faster than positive `0.997`) and are dropped below `KNOWLEDGE_MIN_STRENGTH`.
- Dropping a negative entry does not erase history: the keyframe and event log retain the original failure event; the living agent simply stops carrying the avoidance heuristic. Later descendants or desperate agents can re-test the dead end under new conditions.
- Hazard memories (episodic) still guard immediate danger, but their decay is unchanged (`memory.ts` 2). This keeps spatial hazard avoidance intact without freezing discovery forever.

---

## 5. Property-Based Material Experimentation & Artifacts (Compositional Physics)

### 5.1 Proposed modules

- `src/sim/world/materials.ts`: material property vector, raw material table, property bands, pure composition math, `MaterialSample`, `ArtifactState`.
- Integration in `src/sim/agents/artifacts.ts` (or same module): `applyArtifactWear`, `computeArtifactActionCoefficient`, `salvageArtifact`, conservation helpers.

No `ToolKind`, no `TOOL_RECIPES`, no per-tool `if`/`switch` in M5 code.

### 5.2 Minimal material property vector

All axes normalised to `[0, 1]` unless noted. Every axis must change at least one behaviour, otherwise it is rejected.

| Axis | Range | Why it exists (behaviour it drives) |
|---|---|---|
| `hardness` | 0..1 | Resistance to deformation; raises cutting/digging/extraction coefficient and durability. |
| `edge` | 0..1 | Cutting/sharpness; raises forage, wood and stone extraction gain. |
| `rigidity` | 0..1 | Structural stiffness; multiplies extraction leverage and cultivation tillage; falls naturally for soft mixes. |
| `mass` | 0..2 (units) | Carrying load; reduces movement/energy efficiency and lowers the light-tool bonus. |
| `durability` | 0..1 | Base wear resistance; scales `maxDurability` in uses. |
| `workability` | 0..1 | How much a material forms the shape; sets composition form weights and crafting success stability. |
| `perishability` | 0..1 | Spoilage rate of food; invalidates tools combined with fresh food (duds). |
| `nutrition` | 0..1 | Food value carried by food-derived artefacts; enables food bundles but penalises tool stability. |
| `seedViability` | 0..1 | Germination capability for tend/plot experiments; food keeps it, stone/wood do not. |
| `insulation` | 0..1 | Reduces carried and cached food spoilage; the preservation axis. |

Rejected axes (explicitly not added): colour, toxicity, conductivity, tensile strength, chemical reactivity, temperature. They add cost and unreadable behaviour without a distinct action effect in M5. If M6 adds a new effect (for example, watercraft buoyancy), that is one new axis and one new coefficient, not a new discovery constant (see 5.6).

### 5.3 Ground materials: existing world resources only

**Recommendation: start with the three existing resources (`food`, `wood`, `stone`) and existing tile affordances (`moisture`, `soilFertility`, `biome`, `season`).** This keeps worldgen, `createWorld` (`world.ts` 219–345), `TileSnapshot` (`contract.ts` 21–39) and v0.4.1 comparisons unchanged; no new tile field is needed because `TileState` already carries `moisture`, `elevation` and `soilFertility` (`world.ts` 11–17).

Raw property table:

| Raw material | hardness | edge | rigidity | mass | durability | workability | perishability | nutrition | seedViability | insulation |
|---|---|---|---|---|---|---|---|---|---|---|
| `food` (biomass) | 0.10 | 0.05 | 0.15 | 0.50 | 0.25 | 0.60 | 0.95 | 0.80 | 0.35 | 0.20 |
| `wood` (fiber/wood) | 0.30 | 0.10 | 0.55 | 0.40 | 0.55 | 0.85 | 0.35 | 0.00 | 0.00 | 0.55 |
| `stone` (mineral) | 0.85 | 0.25 | 0.90 | 0.95 | 0.80 | 0.30 | 0.00 | 0.00 | 0.00 | 0.10 |

These three rows are data, not discovery logic. They can later be extended by biome traits (for example, a wet-clay variant derived from `moisture > 0.7` in `river_valley`) without new branches.

### 5.4 Compositional combination rules

`composeArtifact(a: MaterialSample | null, b: MaterialSample | null, practice: number): ArtifactState | null`

A `MaterialSample` is `{ material: 'food' | 'wood' | 'stone'; quantity: number }` with `quantity > 0`. `practice` is `clamp01(agent.skills.crafting)` for the first M5 stages (later: domain competence). Both inputs optional-but-not-both-null: unary (`b = null`) is "shape one material"; binary is "combine two materials".

Let `qA`, `qB` be quantities, `p = practice`, and for binary:

```
formA = qA * workabilityA
formB = qB * workabilityB
wA = formA / (formA + formB)
wB = 1 - wA
massFractionA = (qA * massA) / (qA * massA + qB * massB)
massFractionB = 1 - massFractionA

mass           = qA * massA + qB * massB
hardness       = wA * hardnessA + wB * hardnessB
rigidity       = wA * rigidityA + wB * rigidityB
workability    = wA * workabilityA + wB * workabilityB
edge           = clamp01(max(edgeA, edgeB) * (0.75 + 0.25 * hardness)
                        + 0.25 * min(edgeA, edgeB) + 0.08 * p)
durability     = clamp01(0.60 * (wA * durabilityA + wB * durabilityB)
                        + 0.40 * min(durabilityA, durabilityB) + 0.15 * p)
insulation     = massFractionA * insulationA + massFractionB * insulationB
perishability  = massFractionA * perishabilityA + massFractionB * perishabilityB
nutrition      = massFractionA * nutritionA + massFractionB * nutritionB
seedViability  = massFractionA * seedViabilityA + massFractionB * seedViabilityB

stability      = clamp01(0.40 * rigidity
                        + 0.30 * (1 - abs(perishabilityA - perishabilityB))
                        + 0.30 * workability)
```

Unary (`b = null`): all weighted terms use material A directly; `mass = qA * massA`, `durability = clamp01(durabilityA + 0.15 * p)`, other axes copy A.

**Dud / failure rule:** if `stability < 0.40`, the combination is a `dud`. It yields a `failed_combine` event, consumes the inputs (ledger-decayed or partially salvageable, see 5.5), records a negative KnowledgeEntry with `metric = 'durability'` and `failureClass = 'waste'`, and produces no usable artifact. If `stability >= 0.40`, the artifact has `maxDurability = round(8 + 32 * durability)` uses (integer for deterministic wear accounting) and starts at `durability = maxDurability`.

Worked examples at `p = 0.2`:

1. **Light foraging aid — wood only, q = 1.0 (unary).**
   mass 0.40, hardness 0.30, edge 0.1075 (`0.10 * (0.75 + 0.075) + 0.025 + 0.016`), rigidity 0.55, durability 0.58, insulation 0.55, perishability 0.35.
   Forage coefficient `1 + 0.50 * edge + 0.30 * (1 - clamp01(mass))` = `1 + 0.0538 + 0.180 = 1.234`, close to v0.4.1 `foraging_stick` 1.25 (`agent.ts` 929–933), and it also has insulation 0.55 for storage use.

2. **Cutting blade — wood 0.8 + stone 0.8.**
   `formA = 0.68`, `formB = 0.24`, `wA = 0.739`, `wB = 0.261`; `massFractionA = 0.32 / 1.08 = 0.296`, `massFractionB = 0.704`.
   mass 1.08, hardness 0.443, rigidity 0.641, workability 0.706, edge `0.25 * 0.8609 + 0.025 + 0.016 = 0.256`, durability `0.60 * 0.6153 + 0.22 + 0.03 = 0.619`, perishability 0.104, insulation 0.233.
   Wood extraction coefficient `1 + 0.60 * edge + 0.25 * hardness = 1 + 0.154 + 0.111 = 1.265` (v0.4.1 `stone_blade` 1.4 at higher practice; at `p = 0.7` edge rises and reaches ~1.35).
   Stone extraction coefficient `1 + 0.35 * edge + 0.35 * hardness = 1 + 0.090 + 0.155 = 1.245` (v0.4.1 1.2).
   This naturally recreates a dual-purpose cutting/extracting implement without any `ToolKind`.

3. **Digging implement — wood 1.0 + stone 0.6.**
   `formA = 0.85`, `formB = 0.18`, `wA = 0.825`, `wB = 0.175`; mass 0.97, hardness 0.396, rigidity 0.611, durability 0.606, edge 0.25 * (0.75 + 0.099) + 0.025 + 0.016 = 0.253.
   Cultivation coefficient `1 + 1.30 * hardness * rigidity + 0.30 * durability = 1 + 0.314 + 0.182 = 1.496` (v0.4.1 `digging_hoe` 1.6; at `p = 0.5` it reaches ~1.58).

4. **Preservation / insulation bundle — wood 0.8 + food 0.6.**
   `formA = 0.68`, `formB = 0.36`, `wA = 0.654`, `wB = 0.346`; mass 0.62, rigidity 0.411, workability 0.763, durability 0.425, insulation `0.516 * 0.55 + 0.484 * 0.20 = 0.381`, perishability `0.516 * 0.35 + 0.484 * 0.95 = 0.641`, nutrition 0.387, seedViability 0.169, stability `0.40 * 0.411 + 0.30 * (1 - 0.60) + 0.30 * 0.763 = 0.164 + 0.120 + 0.229 = 0.513`.
   Usable for carry spoilage reduction `0.0025 * (1 - 0.45 * insulation)` = `0.0025 * 0.829 = 0.00207` per tick (v0.4.1 `winter_caching` 0.00125; a better-insulated wood bundle reaches that), and cache spoilage `0.0004 * (1 - 0.25 * insulation)`.

5. **Dud — stone 0.8 + food 0.8.**
   `formA = 0.24`, `formB = 0.48`, `wA = 0.333`, `wB = 0.667`; rigidity `0.333 * 0.90 + 0.667 * 0.15 = 0.400`, workability `0.333 * 0.30 + 0.667 * 0.60 = 0.500`, stability `0.40 * 0.400 + 0.30 * (1 - 0.95) + 0.30 * 0.500 = 0.160 + 0.015 + 0.150 = 0.325 < 0.40` → **dud**. This is an unforced failure that the agent discovers by trying.

Because composition is continuous, unexpected blends (for example, wood 2.0 + stone 0.2, or food 0.4 + wood 1.5) produce intermediate tool profiles with no named recipe. Some are duds.

### 5.5 Property-driven action evaluation and conservation

Replace property branches with pure coefficient functions in `materials.ts`:

```ts
export function forageCoefficient(art: ArtifactState | null): number
export function extractWoodCoefficient(art: ArtifactState | null): number
export function extractStoneCoefficient(art: ArtifactState | null): number
export function cultivationCoefficient(art: ArtifactState | null): number
export function carriedSpoilageRate(art: ArtifactState | null): number
export function cacheSpoilageFactor(art: ArtifactState | null): number
export function movementEnergyCoefficient(art: ArtifactState | null): number
```

Each returns `1.0` (or the baseline rate) when `art === null`. The mapping is derived from the artifact's stored property vector and `durability / maxDurability`:

```
freshness = durability / maxDurability            // 1.0 -> 0.0 as it wears
forage      = 1 + freshness * (0.50 * edge + 0.30 * (1 - clamp01(mass)))
woodGather  = 1 + freshness * (0.60 * edge + 0.25 * hardness)
stoneGather = 1 + freshness * (0.35 * edge + 0.35 * hardness)
cultivation = 1 + freshness * (1.30 * hardness * rigidity + 0.30 * durability)
```

Where a KnowledgeEntry exists for the action and context, multiply by the method's learned gain:

```
methodFactor = 1 + 0.30 * entry.valence * entry.confidence
```

This replaces every `if (knownDiscoveries.includes(...))` and `tool.kind === ...` branch. `river_foraging` becomes a learned gathering method whose signature carries `biomeClass: 'wet_lowland'`, `moistureBand: 2` on the `gather` primitive with primary input `food`, giving a yield multiplier learned from context instead of a named constant. `winter_caching` splits into two real mechanisms: a storage method (higher insulated `store` behaviour, reducing carried spoilage and raising effective inventory via an insulated container) and a `gather`/`store` method active in autumn/winter context. `coastal_scouting` becomes a `traverse`/`observe` method whose context includes `biomeClass: 'coast'`, yielding radius/energy effects derived from method valence. `agriculture_tend` becomes a `tend` method with `primaryInput.material = 'food'` and `context.fertilityBand >= 0`, learned by practising `tend` on fertile soil.

### 5.6 Strict conservation accounting for artifacts

Use `ArtifactState` embedded in `AgentState.artifacts` (replacing, in M5.2+, `AgentState.tools` through a compatibility adapter; see Section 8):

```ts
export interface ArtifactState {
  id: string;
  methodKey: string;
  properties: {
    hardness: number; edge: number; rigidity: number; mass: number;
    durability: number; workability: number; perishability: number;
    nutrition: number; seedViability: number; insulation: number;
  };
  durability: number;
  maxDurability: number;
  /** Exact embodied raw mass, for conservation. */
  containedFood: number;
  containedWood: number;
  containedStone: number;
  createdTick: number;
  createdByAgentId: string;
}
```

Ledger rules (all in `world.ledger`, extended additively with `salvagedFood/Wood/Stone` and `artifactDecayedFood/Wood/Stone` or reusing existing `consumed*`/`decayed*` fields; the RFC prefers reusing `decayedWood`/`decayedStone`/`decayedFood` for final loss and adding `artifactSalvagedWood`/`Wood` only if salvage is enabled):

- **Combine:** debit input quantities from the agent's inventory (`inventoryWood`, `inventoryStone`, `inventoryFood`) and add the same quantities to `artifact.containedWood/Stone/Food`. **Do not add crafting inputs to `ledger.consumedWood`/`consumedStone`** under the M5 accounting model; they move from "inventory" to "artifact embodied". (`v0.4.1` currently treats them as consumed and tracks tools separately; the compatibility adapter in M5.2 must translate the legacy path until tests are ported.)
- **Dud:** move inputs to `ledger.decayedWood`/`decayedStone`/`decayedFood` (or salvage a fixed fraction `0.25` back to the tile/agent and the rest to decayed). Either way exact.
- **Wear:** durability (a use count) decreases; material mass in the artifact does not change while it remains functional, so conservation is unaffected by wear.
- **Break:** when durability reaches 0, remove the artifact from the agent and move `containedFood/Wood/Stone` to `ledger.decayedFood/Wood/Stone` (or salvage a fraction; if salvage goes to the agent's inventory, add it there and debit only the remainder as decayed).
- **Transfer (barter/gift):** the artifact object moves between agents with no ledger change; contained mass travels with it. Tool-for-bulk barter is preserved, now using the artifact's property-derived subjective utility instead of a `ToolKind` case.
- **Other processes** (eat, spoil, cache decay, germination) are unchanged.

Conservation equations verified by `MultiResourceConservationTotals` (`engine.ts` 776–827), extended:

```
foodActual  = Σ(tile.foodStock + tile.cachedFood) + Σ(agent.inventoryFood) + Σ(agent.artifacts.containedFood)
foodExpected = ledger.initialFood + ledger.regeneratedFood - ledger.consumedFood - ledger.decayedFood

woodActual  = Σ(tile.woodStock + tile.cachedWood) + Σ(agent.inventoryWood) + Σ(agent.artifacts.containedWood)
woodExpected = ledger.initialWood + ledger.regeneratedWood - ledger.consumedWood - ledger.decayedWood

stoneActual = Σ(tile.stoneStock + tile.cachedStone) + Σ(agent.inventoryStone) + Σ(agent.artifacts.containedStone)
stoneExpected = ledger.initialStone - ledger.consumedStone   // stone has no regeneration
```

Seeds use the existing `seedsDropped/sown/sprouted/lost` formula unchanged. Tools either remain a count check (`toolsCrafted - toolsBroken`, delta 0) during the transition, or are replaced by `artifactCount === crafted - brokenOrScrapped`; the RFC requires `|delta| <= 1e-6` for food/wood/stone and `0` for the tool count.

Compatibility with existing bounds: `tile.foodStock <= tile.maxFoodStock + 1e-6` (`invariants.test.ts` Test 2, line 70) is untouched because no ecology rule changes. `MAX_TILE_CACHE_FOOD = 8.0` and cache bounds stay as in `world.ts` line 6. Artifact mass is carried inside agents and bounded by `MAX_ARTIFACTS_PER_AGENT` and raw input caps.

### 5.7 Extensibility Test Design (Zero-New-Constants Pledge)

To prove that adding a new property or environment trait needs no new discovery constant, `ToolKind` variant, skill key or named switch branch:

1. Add one axis (for example, `buoyancy` in `[0,1]`) to `MaterialProperties`, the raw material rows, and one coefficient function.
2. Add a new context field (for example, `elevationBand`) to `ContextPredicate` and to `currentContextFromTile(tile, season)`.
3. Add nothing to any `KNOWN_*` enum, `ToolKind`, `SKILL_KEYS`, or invention list.
4. Run Experiment 8 (Section 10): pass a synthetic material tuple with `buoyancy` through `composeArtifact` and the experiment loop. Assert that (a) a new `methodKey` is produced, (b) outcome deltas change relative to the old tuple, (c) failures are logged and dampen utility, (d) transmission copies the new signature with `transmissionDepth` increment, and (e) conservation remains within `1e-6`.
5. Delete the axis and rerun the existing suite unchanged.

If step 1 or 2 requires editing a discovery branch, the extensibility test fails.

---

## 6. Context-Rich Provenance Teaching, Observation & Variant Refinement

Replace `tryTeach` (`interactions.ts` 715–740) with three acquisition paths, all producing or updating `KnowledgeEntry` records.

### 6.1 Path 1 — independent experimentation

Trigger conditions (all local, no global state):

- `foodSecure` or the approved scarcity gate (Open Decision 4). Default recommendation: keep `foodSecure` for `combine`/`tend`; allow a small desperation probe (`curiosity * 0.03` chance per tick, only on the `apply`/`gather` primitives) when `hunger >= 70`.
- Spare inputs and spare energy (`energy >= 25`, or lower if the probe is cheap).
- Current tile affordance matches a candidate `ContextPredicate` (for example, local food/wood/stone quantities).
- Curiosity and `riskTolerance` raise candidate selection probability, not guaranteed outcome.

Candidate generation is bounded: at most `MAX_CANDIDATES_PER_TICK = 4` candidate signatures per agent, built from available input materials and the current context, ordered deterministically by `methodKey`.

On attempt, the engine applies the primitive (gather/combine/apply/store/tend/traverse/observe), computes the observed delta, and calls:

```ts
recordExperiment(agent, signature, expectedDelta, observedDelta, outcomeClass, tick)
```

which creates or updates the entry: Welford stats, success/failure counts, confidence, valence, `lastTestedTick`, and event emission (`type: 'discovery'` for first successful new key, `type: 'experiment'` for any trial if the event-set extension in Section 9 is approved).

### 6.2 Path 2 — passive local observation

In `resolveLocalInteractions`, a living agent can observe a living peer within `PERCEPTION_RADIUS = 4` (`agent.ts` 47; circular check in interactions reputation loop lines 869–901) executing an experiment or a method:

- Prerequisite: the observer can see the actor and the relevant tile (same circular radius check).
- Probability per observing tick: `clamp(0.05 * observer.curiosity * (0.5 + observer.trust[actor] * 0.5), 0.001, 0.10)`.
- The observer receives a copy with `origin = 'observed_peer'`, `independentlyVerified = false`, `transmissionDepth = actorEntry.transmissionDepth + 1`, `sourceAgentId = actor.id`, and confidence discounted by `0.5 * clamp01(computeLocalReputation(observer, actor.id, living))`.
- A hint is also added to `observer.peerMethodHints`.

Observation never transfers the actor's full confidence; it transfers the signature and a discounted claim.

### 6.3 Path 3 — active trusted teaching

Replaces `tryTeach`:

- Trust gate unchanged: `effTrust = max(learner.trust[teacher], teacher.trust[learner]) >= 0.3` (`interactions.ts` 717–720); blocked when `pairOstracized` (lines 389, 741–744).
- Probability: `clamp(0.04 * effTrust * learner.curiosity, 0.002, 0.12)` (same as v0.4.1 line 726), multiplied by `0.5` for negative entries.
- Candidate selection: teacher's entries not already present in learner with `signaturesEquivalent`, ordered by `confidence * strength` descending, tie-break by `methodKey` ascending (deterministic; replaces `prng.pick(untaught)` at line 729).
- Copy semantics:
  - `methodKey`, `signature`, `domain`.
  - `ledger.expectedDelta` from teacher's observed mean.
  - `ledger.observed` initialised empty; learner's entry has `origin = 'taught'`, `independentlyVerified = false`.
  - `transmissionDepth = teacher.transmissionDepth + 1`.
  - `sourceAgentId = teacher.id`.
  - `parentMethodKey`: teacher's `parentMethodKey ?? undefined`; refinement lineage handled in 6.5.
  - `confidence` at receipt = `teacher.confidence * clamp(computeLocalReputation(learner, teacher.id, living), 0.25, 1.0) * receiverScepticism`, where `receiverScepticism = 0.5 + 0.5 * learner.trust[teacher.id]`.
  - Event: `type: 'discovery'`, `cause: transmitted_from:<teacherId>;method=<methodKey>;depth=<d>;verified=false` (keeps Event Traceability Law and the `discovery` type used by existing tests until v0.5 contract adds `'experiment'`/`'transmission'`).

### 6.4 Verification lifecycle and emergent debunking

On the learner's first local execution of an unverified taught/observed entry:

```
actualDelta = observed outcome of the local attempt
reported    = entry.ledger.expectedDelta
tolerance   = max(0.15, 0.35 * abs(reported))

if abs(actualDelta - reported) <= tolerance:
  entry.independentlyVerified = true
  entry.origin = entry.origin            // keep provenance, add verification flag
  adjustPeerTrust(learner, teacherId, +0.04)
  recordEvent('discovery'/'verification')
else:
  entry.independentlyVerified = false
  append actualDelta as a sample (Welford updates, valence moves toward the true outcome)
  confidence = confidence * 0.6
  if reported > 0 and actualDelta < 0.25 * reported:
    adjustPeerTrust(learner, teacherId, -0.10)
    // debunking: learner treats teacher's claim as unreliable for this domain
    add/refresh peerMethodHint with confidence = hint.confidence * 0.5
```

Because trust updates are local and the entry remains with the learner's own data, a false or exaggerated teaching claim is naturally debunked after local testing. A teacher cannot force verification.

### 6.5 Transmission fidelity and bounded drift

When teaching, the receiver copies the context and expected delta through deterministic seeded noise:

```
noise = (prng.next() - 0.5) * 2                    // [-1, 1]
context drift: with 10% chance, flip one band field by +/-1 and clamp
reportedDelta = teacher.observed.mean * (1 + 0.08 * noise)
```

Only one band field changes, and `methodKey` is recomputed only if the signature's bucket bands change; the entry keeps `parentMethodKey = teacher.methodKey` when the signature changed, so cultural drift has a traceable lineage. Noise draws from the shared `PRNG` (`src/sim/prng.ts`) exclusively, in deterministic agent-pair order (`resolveLocalInteractions` bucket order and `seenPairs`), so rewind byte-identity holds.

### 6.6 Variant refinement (cumulative culture)

An agent with a working entry (`confidence >= 0.35`, `valence > 0.15`) may, during experimentation, perturb one parameter:

- Change input quantity band or secondary material, or flip one context band.
- Probability per feasible tick: `0.10 * curiosity * (0.5 + agent.traits.riskTolerance * 0.5)`.
- The variant is tested through Path 1; if it produces a better outcome in the new context (`observedDelta > parent.observed.mean * 1.15` and positive), the agent stores a new `KnowledgeEntry` with `origin = 'modified_variant'`, `parentMethodKey = parent.methodKey`, `transmissionDepth = parent.transmissionDepth` (refinement does not add hops), and `independentlyVerified = false` until it succeeds again.
- The lineage is preserved across teaching: a taught variant keeps `parentMethodKey`, so a future historical/genealogy readout (M7) can reconstruct who refined what.

### 6.7 Artefact- and environment-mediated rediscovery: decision

**Recommendation: allow restricted physical-evidence rediscovery, and keep Knowledge Mortality strict.** Weighing:

- Strict instant loss on carrier death is simplest and makes Law 5 trivial. But it makes artefacts physically inert: a perfectly good stone blade on a corpse cannot teach anyone anything. That weakens the property-based model.
- Full reverse-engineering of every leftover plot or cache would let knowledge "leak" out of the dead and blur Law 5.

Recommended rule: **physical evidence enables observation, not possession.** A living agent that directly perceives (within radius 4) an artefact created by another agent, or a cultivated plot/cache produced by a method, may add a `peerMethodHint`-like `evidenceHint` referencing the appropriate `domain` and an estimated signature. To turn the evidence into an actual `KnowledgeEntry`, the agent must spend a local experiment (combine/gather/tend attempt) and pay the material and energy cost. Plots and caches do not store full entries; artefacts store `methodKey` only as a physical tag, and the observing agent reconstructs a candidate signature from the artefact's visible property vector (bucketed). This is genuine independent rediscovery with physical evidence, requires no living carrier, and preserves Law 5: `K_alive` drops to zero immediately on the death of the last carrier (Section 3.7), because hints and physical tags are not entries in any `agent.knowledge` and `getActiveKnowledgeTypes` only reads living `knowledge` (plus the compatibility projection, Section 8).

If the repo owner prefers strict instant loss, Open Decision 2 covers it; the rest of the design is unchanged.

---

## 7. Boundary Conditions: Deferred to M6+

M5 must not become a big-bang rewrite. The following stay out of scope.

### 7.1 Deferred to M6 — General Interaction Primitives & Social Roles

- Replace the social action set share (`computeShareUtility` `interactions.ts` 113–116), steal (`computeStealUtility` 118–127), barter (`barter.ts` 144–285), dispute (`tryResolveDispute` 161–373), trespass (`agent.ts` 811–834, `engine.ts` 365–435) with general primitives: offer, request, accept, reject, transfer, promise, keep, break, cooperate, contest. M5 leaves their current functions and signatures intact.
- Decouple individual competence from socially recognized expertise/roles: replace the 5 fixed `SKILL_KEYS` (`skills.ts` 15–21) with extensible domain-keyed competence tags derived from practised method signatures (for example, `competenceByDomain[domain]`). In M5, `AgentSkillsSnapshot` (`contract.ts` 13–19) stays exactly as is, and M5 adds only additive `KnowledgeDomain`-keyed summaries.
- Remove the `primaryFocus` label's dependence on named skill keys (`derivePrimaryFocus`, `skills.ts` 103–141) once competence is extensible.

### 7.2 Deferred to M7 — Collective Structures, Multi-Continent & Historical Pattern Detection

- Persistent shared investments beyond individual caches (communal stores, infrastructure) with their own conservation and ownership semantics.
- Watercraft and Continent B / island colonization: `isWalkableBiome` (`world.ts` 352–354) and ocean crossing. M5 does not change walkability or spawn.
- Cross-continent cultural divergence.
- Read-only historical genealogy analyzer: who invented which `methodKey`, who adopted it, how signatures drifted/refined, and why entries vanished (reconstructable from keyframes, `HistoricalEvent` and lineage fields). M5 writes the data fields for this; M7 builds the analyzer.
- PixiJS visual layer and an optional one-way AI historian export. Both stay outside `src/sim/`.

### 7.3 Layer 4 purity

`src/sim/emergence/emergence.ts` remains a **read-only derived observer**. M5 may add read-only helpers that summarise `knowledge` (for example, `getActiveKnowledgeTypes` reading projected names) but must never mutate `AgentState` or `TileState`, never gate any action, and never hold the canonical knowledge registry. `findConnectedAgentClusters` (lines 18–58) and `trackSettlementClusters` (lines 110–259) keep their read-only contract.

---

## 8. Incremental Backward-Compatible Migration Plan (v0.4.1 → v0.5)

Every stage is a small PR/commit, independently testable. Until Stage M5.4, `package.json` stays at `0.4.1` and the bundle remains at `dist/v0.4/`. `dist/v0.3/` and `dist/v0.4/` are never edited. `.gitignore` keeps `!dist/v0.3/` and `!dist/v0.4/` (lines 3–4) and only adds `!dist/v0.5/` in M5.4.

### Stage M5.0 — Schema & pure-function foundation (no engine behaviour change)

- Add `src/sim/agents/knowledge.ts`: types, `deriveMethodKey`, `updateConfidence`, `recordExperiment`, `matchesContext`, `evictKnowledge`, `summarizeKnowledge`, pure functions only.
- Add `src/sim/world/materials.ts`: property vector, raw table, `composeArtifact`, dud rule, property-driven coefficient functions, `ArtifactState`.
- Add unit tests in a new `src/tests/milestone5.foundation.test.ts` (or keep new tests inside `milestone5.test.ts` later) covering method keys, deterministic ordering, composition examples from 5.4 including the dud and the four equivalents, confidence bounds, and knowledge mortality at unit level.
- Zero imports from `engine.ts`; engine does not call the new modules yet. `npm run verify` must pass with all 29 existing tests unchanged.

### Stage M5.1 — Shadow / dual-write and keyframe plumbing

- Add `knowledge: KnowledgeEntry[]`, `artifacts: ArtifactState[]`, `peerMethodHints: PeerMethodHint[]` to `AgentState` (`agent.ts` 56–94), initialised empty in `createAgent` (145–199) and in the newborn literal (`interactions.ts` 798–863).
- Clone all three in `cloneAgents` (`history.ts` 51–66) and include them in `AnnualKeyframe` (`history.ts` 9–39) automatically through `agents`. Update `rewindToYear` (`engine.ts` 679–741) — already clones agents, so only the cloner changes.
- Run the existing suite and assert rewind byte-identity against the v0.4.1 baseline snapshots: with empty knowledge/artifacts/hints, output JSON must be unchanged from `e4bf83e` except the additive snapshot fields (which are not yet added to `getSnapshot`; keep `toAgentSnapshot` unchanged in M5.1 so snapshots are byte-identical to v0.4.1). Add an internal check that keyframe round-trip preserves new fields.
- Performance check: 100-year runs still under 30 s.

### Stage M5.2 — Experimentation loop, failed memory, property evaluation (legacy adapter)

- Add `stepExperiments(agent, world, season, tick, prng, nextKnowledgeId)` called inside `stepAgentBiologyAndUtility` after perception and before utility selection.
- Add candidate generation, experiment execution for `combine`/`gather`/`store`/`tend`/`traverse`/`observe`, failure classification and utility penalty (Section 4.3).
- Introduce a **legacy adapter** so v0.4.1 actions remain: `legacyToolFromArtifact(artifact): ToolItem` and `artifactFromLegacyTool(tool): ArtifactState` map `ToolKind` recipes to fixed `MaterialSample` pairs for old code/tests only (for example, `digging_hoe` → wood 1.0 + stone 0.6). New code paths evaluate properties; the adapter is removed in M5.4.
- Extend `getMultiResourceConservationTotals` (`engine.ts` 776–827) to include `artifact.containedFood/Wood/Stone` and adjust the tool check. This is where `invariants.test.ts` Test 3 and `milestone3/4` conservation tests need the adapter (see matrix).
- Keep `knownDiscoveries` writes intact; map newly verified high-valence entries to the legacy projection if they correspond to legacy contexts (see M5.3).
- Tests: existing 29 must pass; add internal experiments for dud and equivalent artifacts.

### Stage M5.3 — Provenance teaching, observation, refinement, retirement of the 4 constants

- Replace `tryTeach` body (`interactions.ts` 715–740) with provenance teaching (6.3), keeping the `discovery` event shape and trust gate so existing tests still observe teaching. Add `observation` and `refinement` passes in the interaction loop.
- Add peer-gossip/observation paths local to `PERCEPTION_RADIUS`.
- Retire the four discovery rolls in `agent.ts` lines 1245–1282 behind a feature flag `M5_PROJECTION` (default on during v0.4.x compatibility): new discovery comes from `recordExperiment`, and `knownDiscoveries` is derived as a **projection** for backward compatibility:
  - `river_foraging` projected when a verified high-confidence `gather` method exists with `primaryInput.material === 'food'` and `context.biomeClass === 'wet_lowland'`.
  - `winter_caching` projected when a verified `store` or insulated-container method exists with `seasonMask` including autumn/winter or `insulation >= 0.5`.
  - `coastal_scouting` projected when a verified `traverse`/`observe` method exists with `context.biomeClass === 'coast'`.
  - `agriculture_tend` projected when a verified `tend` method exists with `primaryInput.material === 'food'` and `fertilityBand >= 0` (or fertility requirement met).
  - Projection is computed on demand by a pure function `projectLegacyDiscoveries(knowledge): string[]` and written into `agent.knownDiscoveries` so `getActiveKnowledgeTypes`, telemetry, snapshots, and Test 3 of milestone2 continue to work. If no carrier exists, the projection is empty, so Law 5 still holds for the projected names.
- Replace the four branch effects with property/method evaluation only behind the flag; in shadow mode compare legacy and property values on a sample of seeds and log differences internally.

### Stage M5.4 — 7-Experiment suite, balance verification, v0.5 contract and bundle

- Add `src/tests/milestone5.test.ts` (Section 10) with Experiments 1–8 plus dedicated compatibility checks.
- Update `contract.ts` additively (Section 9). Since `civ-sim-ui` consumes `contract.ts`, all new fields are additive and old fields stay present for v0.5 unless the owner chooses Open Decision 1's clean break.
- Bump `package.json` to `0.5.0`, add script `"build:bundle:v0.5": "esbuild src/sim/index.ts --bundle --format=esm --target=es2022 --sourcemap --outfile=dist/v0.5/engine.js && cp src/sim/contract.ts dist/v0.5/contract.ts"`, keep the existing `build:bundle` writing `dist/v0.4/` unless `verify` is switched with explicit sign-off. Add `!dist/v0.5/` to `.gitignore`, keeping `!dist/v0.3/` and `!dist/v0.4/`.
- Run the full 7-experiment suite and balance verification; record telemetry Tables A/B in the release notes like v0.4.1.

### 8.1 Exact Test Compatibility Matrix

Legend: **UC** = Unchanged-Compatible; **LA** = Needs Legacy Adapter; **SM** = Superseded-by-M5-Contract (documented replacement, never silently weakened).

| Suite / Test | Lines | Classification | Rationale |
|---|---|---|---|
| `invariants` 1 Determinism | 13–24 | UC | Additive deterministic fields must hash identically; no PRNG order change. |
| `invariants` 1b Rewind & Replay | 26–36 | UC | Keyframes clone `knowledge`, `artifacts`, `peerMethodHints`; rewind still uses `cloneAgents`. |
| `invariants` 2 Numerical Integrity | 38–76 | UC | New numeric fields (confidence, valence, properties, embodied mass) validated finite and bounded; `tile.foodStock <= tile.maxFoodStock + 1e-6` unchanged. |
| `invariants` 3 Resource Conservation | 78–93 | LA | Food actual sum must include `agent.artifacts.containedFood`; otherwise crafting does not bind. Adapter in M5.2; not weaker than `1e-6`. |
| `invariants` 4 Survival Envelope 50–85% | 95–107 | UC (balance re-baselined in M5.4 only with sign-off) | Separated from reproducibility per Emergence Audit; must not regress silently. |
| `invariants` 5 Event Traceability | 109–127 | UC | Every new `experiment`/`transmission` event must include `tick`, `year`, `season`, `location`, `actorIds`, non-empty `cause`. |
| `milestone2` 1 Bounded Memory | 22–54 | UC | `memory.ts` and `MAX_MEMORY_ENTRIES = 30` unchanged; knowledge has its own cap. |
| `milestone2` 2 Social Divergence | 56–154 | UC | Share/steal trust deltas unchanged; 8-arg signature unchanged. |
| `milestone2` 3 Knowledge Mortality (`winter_caching`) | 156–188 | LA | Depends on `SKILL_WINTER_CACHING` import and `knownDiscoveries` push. Kept by projection in M5.3; M5.4 adds an equivalent strict test on `KnowledgeEntry` keys. Never drops the Law 5 assertion. |
| `milestone2` 4 Generational Continuity & Conservation | 190–250 | LA (M5.2) | Food conservation must include `containedFood`; trait/gen assertions unchanged. |
| `milestone2` 5 Rewind Byte-Identity | 252–264 | UC | Requires keyframe clone completeness in M5.1. |
| `milestone3` 1 Multi-Resource Conservation | 21–55 | LA | Wood/stone actual sums include `containedWood/Stone`; `tools.delta === 0` is kept under the artifact count adapter. |
| `milestone3` 2 Emergent Agriculture & Soil Feedback | 57–110 | UC | Ecology untouched; `tend_plot` action still uses `recomputeTileMaxFoodStock`. |
| `milestone3` 3 Tool Crafting & Wear | 112–156 | LA (M5.2), SM in v0.5 | Directly asserts `outcome.craftedTool`, `TOOL_RECIPES` materials and `applyToolWear`. Keep via adapter during M5.2/M5.3; v0.5 adds the property-composition/wear test and keeps the old symbol as deprecated alias until contract sign-off. Never weakens conservation. |
| `milestone3` 4 Skill Specialization | 158–174 | UC | `SKILL_KEYS` retained in M5. |
| `milestone3` 5 Subjective Marginal Utility Barter | 176–232 | UC | `barter.ts` untouched; 3-arg call preserved. |
| `milestone3` 6 Rewind v0.3 State | 234–246 | UC | Same keyframe requirement as above. |
| `milestone3` 7 100-Year Carrying Capacity | 248–275 | UC | Performance budget and conservation adapter required. |
| `milestone4` 1 Conservation with Caches | 55–115 | LA (M5.2) | Food/wood/stone actual sums include artifacts; all cache/tile bounds unchanged. |
| `milestone4` 2 Memory-Backed Property Norms | 117–322 | UC | Trespass, markers, witness reactions untouched. |
| `milestone4` 3 Dispute Resolution & Ostracism | 324–504 | LA | Uses `a.knownDiscoveries.push('river_foraging')` and expects teaching `discovery` events. Projection keeps the string readable by `tryTeach` at M5.3; ostracism blocking must still yield zero teaching events. |
| `milestone4` 4 Persistent Settlements | 505–577 | UC | Layer 4 remains read-only; `derivePrimaryFocus` unchanged. |
| `milestone4` 5 Exchange Medium Barter Friction | 579–718 | UC | Barter untouched; tool case via adapter in M5.2+. |
| `milestone4` 6 Rewind v0.4 State | 719–734 | UC | Same keyframe clone requirement. |
| `milestone4` 7 100-Year Capacity & Non-Regression | 736–770 | UC | `< 35000ms` budget; conservation adapter required. |
| `milestone4` 8 Memory Eviction | 772–835 | UC | 4-arg `updateAgentMemoryFromPerception` and memory cap unchanged. |
| `milestone4` 9 Trespass Score Gate | 837–874 | UC | Utility gate untouched. |
| `milestone4` 10 Trespass Witness Reactions | 876–973 | UC | Engine trespass handling untouched; event cause format unchanged. |
| `milestone4` 11 Transitive Clusters | 975–990 | UC | `findConnectedAgentClusters` untouched. |

No conservation, determinism, rewind, or knowledge-mortality invariant is weakened at any stage.

---

## 9. Contract (v0.5), Serialization, Keyframe Rewind & Performance Budget

### 9.1 Additive contract interfaces (proposed `src/sim/contract.ts` additions for v0.5)

All existing types remain valid. New types are additive and read-only from `civ-sim-ui`.

```ts
export type MethodDomain = 'extraction' | 'combination' | 'preservation' | 'cultivation' | 'perception' | 'mobility';

export interface KnowledgeEntrySnapshot {
  methodKey: string;
  domain: MethodDomain;
  primitive: 'gather' | 'combine' | 'apply' | 'store' | 'tend' | 'traverse' | 'observe';
  origin: 'self_experiment' | 'observed_peer' | 'taught' | 'modified_variant';
  attemptCount: number;
  successCount: number;
  failureCount: number;
  confidence: number;          // [0, 1]
  valence: number;             // [-1, 1]
  transmissionDepth: number;
  independentlyVerified: boolean;
  parentMethodKey: string | null;
  createdTick: number;
  lastTestedTick: number;
}

export interface KnowledgeSummarySnapshot {
  activeMethodCount: number;
  distinctOriginCount: number;
  verifiedKnowledgeRatio: number;   // [0, 1]
  failedExperimentCount: number;
  transmissionEventsCount: number;
  variantRefinementCount: number;
  knowledgeLossCount: number;
  medianTransmissionDepth: number;
  topMethods: KnowledgeEntrySnapshot[]; // deterministically sorted, capped at 8 per agent max in snapshot
}

export interface ArtifactSnapshot {
  id: string;
  methodKey: string;
  durability: number;
  maxDurability: number;
  mass: number;
  properties: {
    hardness: number; edge: number; rigidity: number; durability: number;
    workability: number; perishability: number; nutrition: number;
    seedViability: number; insulation: number;
  };
  containedFood: number;
  containedWood: number;
  containedStone: number;
}

// AgentSnapshot additions:
// knowledgeCount: number;
// activeMethodCount: number;
// verifiedKnowledgeCount: number;
// artifactCount: number;
// knowledge: KnowledgeEntrySnapshot[]; (optional, bounded)
// artifacts: ArtifactSnapshot[];

// HistoricalEvent type additions:
// | 'experiment' | 'transmission' | 'refinement' | 'artifact_break'
// Event fields stay unchanged; cause string carries methodKey, delta, context bands.

// TelemetryPoint additions (all numbers):
// activeMethodCount: number;
// distinctOriginCount: number;
// verifiedKnowledgeRatio: number;
// failedExperimentCount: number;
// transmissionEventsCount: number;
// variantRefinementCount: number;
// knowledgeLossCount: number;
// medianTransmissionDepth: number;
```

`WorldSnapshot` gains no global knowledge map; all knowledge remains visible only through agents, preserving the two-repo read-only boundary and the no-global-registry rule. Readings are deterministic: `topMethods` sorted by `confidence * strength` desc, then `methodKey` asc.

### 9.2 AnnualKeyframe memory and size analysis

Worst-case 100-year run with 50 living and 150 dead agents (200 total) and up to 100 keyframes:

- Per living agent now:
  - `knowledge`: up to 24 entries. Compact JSON per entry ≈ 260 bytes (methodKey 12, signature bands ~80, ledger ~120, scalars ~50). Worst case ≈ 6.2 KB.
  - `memories`: 30 × ≈ 75 bytes ≈ 2.3 KB.
  - `artifacts`: ≤ 3 artifacts × ≈ 220 bytes ≈ 0.7 KB.
  - `peerMethodHints`: 12 × ≈ 70 bytes ≈ 0.8 KB.
  - base agent fields (trust ≤ 40 entries, skills, inventory, etc.): ≈ 1.8 KB.
  - Total ≈ 11.8 KB per living agent.
- Per dead agent: without mitigation, the same ≈ 11.8 KB (the agent only stops acting; arrays remain). 150 dead × 11.8 KB ≈ 1.8 MB per keyframe.
- World: 48×32 = 1536 tiles × ≈ 130 bytes ≈ 200 KB; settlements/telemetry/events lengths are counters, not copies (`eventsLength`, `telemetryLength` in `AnnualKeyframe`, `history.ts` lines 34–35). Ledger ≈ 0.2 KB. World total ≈ 0.2 MB.
- Keyframe ≈ 50 × 11.8 KB + 150 × 11.8 KB + 200 KB ≈ 2.6 MB worst case.
- 100 keyframes ≈ 260 MB worst case. Typical runs have far fewer living-only knowledge entries and fewer dead agents, but the worst case exceeds the comfortable memory budget (and interacts with the 4 GiB checkpoint cap only if serialized; keyframes live in RAM).

Concrete mitigations (all preserve rewind byte-identity):

1. **Strip ephemeral cognition from dead agents at keyframe save.** A dead agent never acts again (`stepSingleTick` skips `!agent.alive`, `engine.ts` 358), never teaches (skipped by `living` filters), and is excluded from `getActiveKnowledgeTypes`. Its `memories`, `knowledge`, `peerMethodHints` and `lastTestedTick` can be stored as `[]` and zeroed in the keyframe copy; its inventory, tools/artifacts, position, trust and death fields stay because conservation and identity need them. Proof of byte-identity: replay from a year boundary only ever reads dead agents' inventories/artifacts (conservation totals) and alive flags; no rule reads a dead agent's memories or knowledge (verified in `interactions.ts` `living` filter line 140, `emergence.ts` living filters, and `engine.ts` conservation sums). This drops dead-agent size to ≈ 0.8 KB → 150 × 0.8 KB = 120 KB per keyframe.
2. **Bounded knowledge fields already chosen:** `MAX_KNOWLEDGE_ENTRIES = 24`, `MAX_METHOD_SAMPLES = 8`, `MAX_PEER_HINTS = 12`. Worst case per keyframe becomes `50 × (6.2 + 0.8 + 0.7 KB) + 120 KB + 200 KB ≈ 0.7 MB`; 100 keyframes ≈ 70 MB. Acceptable in Node and browser.
3. **Optional interning:** store a per-keyframe `methodTable: Record<string, MethodSignature>` and have agent entries reference `methodKey` only, removing repeated signature objects. Adds one indirection and must be cloned on save. Recommended as a follow-up if 100-year browser runs approach 100 MB.
4. **No sliding window deletion** unless the owner approves losing early rewind points; arbitrary `rewindToYear(y)` (`contract.ts` 171) must keep working for every keyframe currently stored.

### 9.3 Runtime budget

Target: 100-year single-seed run (2 seeds in `milestone4.test.ts` Test 7, budget `< 35000ms`; `milestone3.test.ts` Test 7 `< 30000ms`) stays comfortably under ~35 s per seed in single-fork Vitest (`vitest.config.ts` single fork, `vitest.setup.ts` afterEach yield), and remains smooth in the browser bundle.

Risks and bounds:

- **Per-tick combination search:** naive enumeration over all material pairs × quantities × contexts would explode. Budget: at most `MAX_CANDIDATES_PER_TICK = 4` candidate signatures per agent per tick, built only from materials the agent actually carries on the current tile. Precompute material property rows once as module constants (immutable), and cache artifact-derived coefficients on the artifact object (`cachedCoefficients`, invalidated on durability change) so coefficient functions are O(1).
- **Perception/knowledge scanning:** knowledge matching scans at most `MAX_KNOWLEDGE_ENTRIES = 24` entries; interaction observation scans only the spatial buckets already built in `resolveLocalInteractions` (`interactions.ts` 351–369) within radius 4. No all-pairs or all-world scan is added.
- **No new 512-stride assumptions:** do not add a second flat fixed-stride index for knowledge. Knowledge lookup is a linear scan of ≤ 24 entries with a `methodKey` match; if profiling demands a map, build it per agent per tick after mutations, not a module-level global table (which would violate determinism/rewind and the no-global-registries rule).
- **Eviction and sorting:** `evictKnowledge` is O(24); candidate sorting is O(4 log 4); observation selection is O(bucket size).
- **Event volume:** emit one event per successful new method or verified transmission, not one per tick per agent. Repeated trials update the ledger silently (recommended); optionally emit `experiment` events only when the outcome statistically changes confidence by more than 0.05.
- **Performance gate:** keep Test 7's elapsed assertions; add a headroom check in M5.4 that reports elapsed ms per 100-year seed. If exceeded, reduce `MAX_CANDIDATES_PER_TICK` or observation probability, never drop conservation or determinism checks.

### 9.4 PRNG determinism & state serialization checklist

- No `Math.random()` anywhere in `src/sim/` (Architecture prohibition). All random draws (`prng.nextFloat`, `prng.chance`, `prng.pick`, `prng.nextInt`) come from the single `PRNG` (`src/sim/prng.ts`), whose 32-bit state is saved in every `AnnualKeyframe.prngState` (`history.ts` 12) and restored in `rewindToYear` (`engine.ts` 684).
- Deterministic iteration order:
  - `AgentState.knowledge` is an array; all sorts define full tie-breakers (`methodKey` asc, then `createdTick` asc).
  - `AgentState.trust` is a plain object; existing loops use `Object.entries`/`for...in` where insertion order matters and `setPeerTrust` iterates deterministically. New code must not iterate `Map`/`Set` from unordered sources; any `Set` of method keys must be sorted before serialization.
  - `peerMethodHints` array order is insertion order; dedupe updates in place; eviction ties broken by `peerId` lexicographic.
  - World tile iteration stays index order `world.tiles` (`y * width + x`).
- Serialization additions: `AgentState` new fields are JSON-serialisable plain data (no Maps, Sets, functions, class instances with private fields). `toAgentSnapshot`/`exportStateJson` must round-trip identically when called twice.
- `rewindToYear` restores all new state because it is carried inside `cloneAgents(frame.agents)`; add `cloneKnowledgeEntry` (deep copy of `signature`, `ledger.observed`, `recentSamples`) and `cloneArtifact` to `history.ts` `cloneAgents` lines 51–66. Every new counter (for example, `transmissionEventsCount`, `variantRefinementCount`, `failedExperimentCount`) must be added to `AnnualKeyframe` (`history.ts` 9–39), `saveAnnualKeyframe` (`engine.ts` 191–223), and `rewindToYear` (`engine.ts` 679–741) exactly like `trespassEventsCount` is today.
- Each new call that consumes PRNG must be guarded by fixed-order loops so rewind replay draws the same sequence. Adding a PRNG draw inside a loop that changes with map order would break byte-identity; keep all draws inside agent-array order or spatial-bucket order, both deterministic.

---

## 10. Experimental Verification Plan: The 7 Research Experiments (`src/tests/milestone5.test.ts` Design)

These are reproducible scientific experiments, not scripts that force a result. Each has a research question, controlled variables, measured observables, and falsifiable integrity checks. They live in `src/tests/milestone5.test.ts` (new file; do not modify existing test files except through the compatibility matrix in Section 8).

### Experiment 1 — Isolated Inhabitants

- **Question:** With no peers to imitate, do agents independently invent methods, avoid confident failures, and separate useful from harmful methods?
- **Setup:** 12 founders on standard config, but interactions disabled (either `initialFounders: 1` with local worlds across seeds, or a test-only interaction hook that skips `resolveLocalInteractions`). Run 10 seeds × 10 years.
- **Observables:** active method count per living agent; `verifiedKnowledgeRatio`; distribution of `valence` for discovered entries; ratio of failed trials that were not immediately retried within cooldown; retry interval vs `CONTEXT_SHIFT_COOLDOWN_TICKS`; conservation delta `< 1e-6`.
- **Falsifiable checks:** at least one positive-valence entry appears in a majority of seeds; no agent retries a high-confidence negative entry inside its cooldown; all numeric fields finite; conservation delta `< 1e-6`; replay of the same seed is byte-identical.

### Experiment 2 — High-Curiosity vs Low-Curiosity Groups

- **Question:** Does curiosity increase discovery rate and failure cost, and is there a survival trade-off?
- **Setup:** Matched seeds, same world and starters; cohort A curiosity shifted high (for example, clamp-trait override `0.85`), cohort B shifted low (`0.25`). Same PRNG stream per comparison (log and reset PRNG state between cohorts using `getState`/`setState`).
- **Observables:** discoveries per agent-year; `failedExperimentCount`; mean energy and hunger at year 5; survival at year 10; variance in discovery count across seeds.
- **Falsifiable checks:** high-curiosity group has `>=` discovery rate; no NaN; conservation holds; no deterministic assertion that high curiosity must survive better (the trade-off may either way).

### Experiment 3 — Remove Knowledgeable Individuals

- **Question:** When all carriers of an emergent method die, does living knowledge drop to zero immediately (Law 5), and how long does independent rediscovery take?
- **Setup:** Run seed(s) until methods emerge and are taught to a subset; record `methodKey` of a verified non-trivial method and its living carriers; kill exactly those carriers (test hook sets `alive = false`, `health = 0`, `deathCause = 'starvation'`, as `milestone2.test.ts` Test 3 lines 156–188 does for strings). Step one season.
- **Observables:** `getActiveKnowledgeTypes`/`K_alive` for that `methodKey`; `knowledgeLossesCount` increment; naive survivors' entry count; ticks until a living naive agent creates an entry with that or an equivalent signature (or permanently).
- **Falsifiable checks:** immediately after death and one season later, zero living agents hold that `methodKey`; telemetry `activeMethodCount` reflects the drop; no ghost retention through `peerMethodHints` or artifacts; conservation delta unchanged; if physical evidence existed, rediscovery still requires a real experiment tick and material/energy cost.

### Experiment 4 — Introduce New Generations

- **Question:** Does knowledge persist and drift across generations through provenance chains?
- **Setup:** Multi-generational runs (40–60 years) with existing reproduction (`interactions.ts` 745–867) and old-age mortality (`agent.ts` ~1313–1321). Seeds 42 and 303 (or 10 seeds for 40 years).
- **Observables:** `transmissionDepth` distribution; `medianTransmissionDepth`; ratio of taught (`independentlyVerified = true`) vs untransmitted (`false`) entries; parent-child lineage (`parentMethodKey`), verification confirmations and debunkings (trust delta on mismatch); drift magnitude of reported deltas vs actual.
- **Falsifiable checks:** generation ≥ 3 in surviving runs; all lineage references point to existing parent keys or null; taught entries start `independentlyVerified: false`; verified entries have at least one local sample; conservation within `1e-6`; determinism.

### Experiment 5 — Different Resource Distributions

- **Question:** Do distinct ecologies produce distinct method signatures and artifact property profiles without biome-specific discovery constants?
- **Setup:** Same founder PRNG profile (re-seed or reuse same trait seeds) on contrasting worlds: river-heavy (search seeds for high river-valley tile share), dry hills/stone-heavy, coastal-heavy. Same founders' traits where possible; at minimum matched seed matrix and report biome composition.
- **Observables:** set of `methodKey` signatures with context bands; artifact property vectors (hardness/edge/insulation distributions); share of verified methods per domain; survival and conservation.
- **Falsifiable checks:** method signature sets differ between ecologies; no code branch references `river_foraging`, `winter_caching`, `coastal_scouting` or `agriculture_tend`; the experiment does not assert a specific method must appear — it measures whether signatures and property profiles emerge; zero NaN; conservation holds.

### Experiment 6 — Identical Seeds & Conditions (Determinism + Rewind)

- **Question:** Are knowledge, failure, artifact, provenance and keyframe states byte-identical across reruns and rewind replay?
- **Setup:** Run seed 42 (and one long seed) twice to year 25; then `rewindToYear(12)` and step 13 years (mirrors `milestone4.test.ts` Test 6). Also compare a straight year-25 run with rewind from year 25 to year 12 and replay.
- **Observables:** `JSON.stringify(getSnapshot())`, `JSON.stringify(getEvents())`, `exportStateJson()`.
- **Falsifiable checks:** exact string equality; `availableKeyframeYears` matches; no `Math.random` (static grep in `src/sim/`); all new keyframe counters restored.

### Experiment 7 — Remove a Resource Source Mid-Run

- **Question:** When a resource category vanishes mid-simulation, do agents stop retrying failing dependent methods, switch to alternatives, or collapse cleanly?
- **Setup:** Run seed 42/303 to year 5; zero all `stoneStock` (or all lake/river food in a local test world) and remove any legacy regeneration path application for that resource during the run via a test intervention hook; continue 10–20 years.
- **Observables:** retry rate of methods whose signature requires the missing resource; failure counts and cooldowns for dependent methods; shift to methods using other materials; population trajectory; conservation ledger with the intervention accounted (initial stock adjustment must be reflected in the ledger before stepping so the equation still holds); NaN/crash check.
- **Falsifiable checks:** zero NaN or thrown errors; conservation equation still holds exactly after the intervention is booked in `ledger.initialStone`/`initialFood` (or equivalent); dependent method utilities drop after repeated failures; no crash on empty material candidates; no infinite loop.

### Experiment 8 — Extensibility Check

- **Question:** Can a novel material property tuple or context combination flow through experimentation, evaluation, failure logging, provenance teaching and conservation with zero edits to discovery enums, `ToolKind`, or named switch statements?
- **Setup:** A unit test that constructs a synthetic material tuple (for example, an extra `buoyancy`-like rendering with a new property axis) and a novel context band, runs `composeArtifact`, `recordExperiment`, `evaluateExperimentOutcome`, utility penalty, `teachEntry`, and conservation accounting in isolation.
- **Observables:** new distinct `methodKey`; correct outcome/evaluation; failure entry on a synthetic bad tuple; taught entry with `transmissionDepth` = parent + 1 and `independentlyVerified: false`; conservation delta `< 1e-6`.
- **Falsifiable checks:** the test compiles and passes without adding any entry to a discovery-constant list, `ToolKind`, `SKILL_KEYS`, or a named `switch` on material names; a source-level assertion (test reads the relevant files) confirms no legacy string constants are referenced in the new modules.

### Note on the Y10 survival envelope

Per the Emergence Audit, keep **reproducibility and conservation invariants** (Law 1–3, 5–6; Experiments 3, 6, 8) separate from **balance-envelope regressions** (Invariant 4, 50%–85% survival at Year 10). M5.4 reports both: the integrity suite must pass exactly as today; survival-envelope measurements are reported as a research result. Any envelope shift is reviewed with the owner and never "fixed" by weakening an invariant or adding a discovery constant.

---

## 11. Open Decisions for Sign-Off, Key Risks & Rejected Alternatives

### 11.1 Open decisions (recommendations ready for sign-off)

1. **Legacy `knownDiscoveries: string[]` in v0.5.**
   - Option A (recommended): keep the field as a deterministic projection from verified `KnowledgeEntry` records during v0.5, marked deprecated; remove in v0.6.
   - Option B: clean break in v0.5 (remove from `AgentSnapshot`/`TelemetryPoint`; keep `dist/v0.3/` and `dist/v0.4/` frozen).
   - Trade-off: A keeps `milestone2.test.ts` Test 3 and `milestone4.test.ts` Test 3 working and keeps `civ-sim-ui` compatible; B is cleaner but forces coordinated UI and test changes. Recommendation default: **A for v0.5**.

2. **Artifact/plot reverse-engineering after carrier death.**
   - Option A (recommended): restricted physical-evidence rediscovery (perception + a paid local experiment; no inherited entry; Law 5 still strict for `K_alive`).
   - Option B: strict instant loss on death (dead artifacts give no hints).
   - Trade-off: A makes property artifacts meaningful and adds a realistic rediscovery path, at the cost of more interaction code and more assertions; B is simpler and matches the current four-constant mortality test directly. Recommendation default: **A**.

3. **Unified `KnowledgeEntry` table (positive + negative) vs split tables.**
   - Option A (recommended): unified table with signed `valence`, `failureClass`, and faster failure decay (Section 4.2).
   - Option B: separate `knowledge` + `failedExperiments` arrays.
   - Trade-off: A has one key, one cap, one clone, and in-place graduation from failure to success; B separates "facts" from "warnings" at the cost of duplicated schema and context-shift logic. Recommendation default: **A**.

4. **Exploration gate during scarcity.**
   - Option A (recommended): keep `foodSecure` gating for `combine`/`tend`; add a small desperation probe (`curiosity * 0.03` per tick on `apply`/`gather`) when `hunger >= 70` and inputs are spare.
   - Option B: strict `foodSecure` gating for all experiments (no desperate experiments).
   - Trade-off: A lets knowledge be discovered under pressure at a small starvation risk; B is safer for the 50%–85% survival envelope. Recommendation default: **A**, with a kill switch constant so M5.4 balance runs can compare both.

5. **Raw material starting set.**
   - Option A (recommended): existing `food`/`wood`/`stone` only plus existing tile `moisture`/`soilFertility`/season affordances.
   - Option B: add a fourth material (for example, `fiber`/`clay`) in M5.
   - Trade-off: A keeps worldgen, `TileSnapshot`, conservation tests and v0.4.1 comparisons stable; B adds more blend variety but inflates genesis, ledger and tile schema. Recommendation default: **A**, with the extensibility test (Experiment 8) proving a fourth material is additive later.

6. **Keyframe memory retention strategy for 100+ year runs.**
   - Option A (recommended): strip dead-agent ephemeral cognition at keyframe save, keep bounded living knowledge, and keep all keyframes for exact rewind; add optional method-table interning if 100-year memory approaches ~100 MB.
   - Option B: keep everything and accept the memory growth; Option C: compact/sliding only old keyframes (loses some rewind years).
   - Trade-off: A preserves arbitrary rewind byte-identity at low cost; C saves memory but violates the expectation that any recorded year is rewindable. Recommendation default: **A**.

### 11.2 Risk register and mitigations

| Risk | Mitigation |
|---|---|
| **Combinatorial explosion** of material pairs/quantities/contexts | Hard cap `MAX_CANDIDATES_PER_TICK = 4`; material rows are constant; candidates built only from carried/current-tile inputs; no global search. |
| **Unreadable event spam** | One event per new verified method / transmission / refinement / breakage; repeated trials update ledger silently; cap event volume and keep cause strings structured (`method=<key>;delta=<x>;ctx=<bands>`). |
| **Knowledge churn / forgetting** | Separate `MAX_KNOWLEDGE_ENTRIES = 24` from 30 memories; eviction weighted by confidence, sample count, strength; `KNOWLEDGE_DECAY_FACTOR = 0.997`; survival-critical high-sample entries score higher. |
| **Calorie starvation from failed experiments** | Experiments require spare inputs and energy; failure penalty + cooldown reduces repeats; desperation probe bounded and `riskTolerance`-scaled; M5.4 measures Y10 survival envelope. |
| **Performance regression** in 100-year runs | O(1) artifact coefficients cached; O(24) knowledge scan; candidate cap; reuse spatial buckets; retain existing `< 30000ms`/`< 35000ms` assertions and measure headroom. |
| **Hidden bias in property weights** (for example, stone always dominates) | Document material rows and weights in `docs/ASSUMPTIONS.md` at M5.4; Experiment 5 checks multiple ecologies; coefficients are pure functions tested in M5.0; owner reviews the table before M5.4. |
| **Accidental breaking of rewind byte-identity** | New counters added to `AnnualKeyframe`/`saveAnnualKeyframe`/`rewindToYear`; deep clone knowledge/artifacts; deterministic ordering; Experiment 6 and existing rewind tests run at every stage. |
| **Accidental conservation leak through artifacts** | Extend conservation totals with `containedFood/Wood/Stone`; adapters in M5.2; assert `< 1e-6` in every experiment; dud/break/salvage paths move mass to ledger. |
| **Legacy test conflict during projection** | `projectLegacyDiscoveries` derived on demand from verified entries; empty when no carrier; adapter symbols kept until v0.5 sign-off; no test weakened. |

### 11.3 Rejected alternatives

1. **LLM-driven in-loop invention.** A language model inside `src/sim/` would break determinism, rewind byte-identity, headless purity, performance and reproducibility, and would let narrative replace physics. Rejected. (An out-of-loop one-way AI historian export is an M7 optional readout only.)
2. **Big-bang rewrite replacing M1–M4 plus social primitives simultaneously.** Rewriting ecology, skills, barter, norms, settlements and discovery in one step would make the 29 existing tests and the 50%–85% survival envelope impossible to attribute, and would blur Layer 4 purity. Rejected in favour of the five staged PRs in Section 8.
3. **Expanded discrete recipe graph / tech tree disguised as "crafting."** Adding more `ToolKind` entries, more `TOOL_RECIPES` rows, or a prerequisite tech graph would keep the exact problem the Emergence Audit flagged: a developer-authored invention catalogue with hidden progression. Rejected; property-based composition with continuous math and emergent failures is the replacement.
4. **Storing knowledge in a global `world.unlockedMethods` map.** Would violate the no-global-registry, no-top-down-unlock rules, break Knowledge Mortality (a global map retains entries after all carriers die), and complicate rewind and Layer 4 read-only separation. Rejected; knowledge is per-agent only.

---

*End of RFC. This document proposes architecture only. No files under `src/sim/`, `src/tests/`, `dist/`, `package.json`, `package-lock.json`, `tsconfig.json`, `vitest.config.ts`, `vitest.setup.ts`, `.gitignore`, `.nojekyll`, `.github/workflows/publish-engine.yml`, `docs/ARCHITECTURE.md`, `docs/INVARIANTS.md` or `docs/ASSUMPTIONS.md` are changed by this branch.*

---

## Approved Decisions (Locked — 2026-12-31)

The six Open Decisions in Section 11.1 are now locked for M5. Where a locked decision differs from draft wording elsewhere in this RFC, the locked decision governs.

1. **Legacy `knownDiscoveries` (Decision 1).** Keep `knownDiscoveries: string[]` as a read-only derived compatibility projection during v0.5 while `dist/v0.3/` and `dist/v0.4/` remain frozen. Defer removal until v0.6.
2. **Knowledge Mortality (Decision 2).** Strict instant loss on carrier death. No post-death reverse-engineering from dead agents, corpses, or leftover plots/caches in M5. Leftover physical caches and plots stay ordinary observable/forageable tile resources. *Reconciliation:* this overrides the draft recommendation in Section 6.7 for restricted physical-evidence rediscovery; no `evidenceHint` path is built in M5, and Law 5 stays strict.
3. **Failure Storage (Decision 3).** A unified `KnowledgeEntry[]` table carries signed outcome statistics (`meanDelta`, `successCount`, `failureCount`, `valence`/outcome classification) inside a dedicated cognitive cap `MAX_KNOWLEDGE_ENTRIES = 24`, separate from `MAX_MEMORY_ENTRIES = 30`. *Reconciliation:* Section 3.2's `OutcomeLedger` is implemented as a compact O(1) Welford running summary (`count`, `meanDelta`, `m2`, `minDelta`, `maxDelta`) with no unbounded outcome history arrays; the bounded `recentSamples` buffer is not carried into M5.0 and may be added later only within the existing sample cap.
4. **Experimentation Gate (Decision 4).** Hybrid gate: routine experiments use `foodSecure`, plus a bounded low-rate desperation-experiment path during `hunger >= 70` with smaller input stakes so scarcity can still drive adaptation.
5. **Starting Materials (Decision 5).** Start with the existing raw materials only (`food`, `wood`, `stone`), mapped to normalized `[0, 1]` property vectors so v0.5 stays comparable to v0.4.1. Keep the material registry extensible so new materials can be added later without modifying enums or switch statements.
6. **100-Year Keyframes (Decision 6).** Retain full annual keyframes through v0.5 using compact deterministic keys and O(1) Welford running statistics (no unbounded outcome history arrays inside agents).

*Reconciliation note on test file naming:* Section 8 (Stage M5.0) names the new unit suite `src/tests/milestone5.foundation.test.ts`. The M5.0 implementation uses `src/tests/m5-foundation.test.ts` as the canonical path for the pure schema and function foundation tests. Section 10's `src/tests/milestone5.test.ts` remains the later full experiment suite.
