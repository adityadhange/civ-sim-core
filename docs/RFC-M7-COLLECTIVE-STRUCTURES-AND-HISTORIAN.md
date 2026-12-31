# RFC: Milestone 7 — Persistent Collective Structures, Voyaging, Cultural Divergence & Historian

- **Repository:** `adityadhange/civ-sim-core`
- **Branch:** `docs/rfc-m7`
- **Baseline `main` SHA inspected:** `6d8e6cf603266f81d579b5037ed0c313ced67371` (PR #2 merge; M5.1 shadow integration)
- **Status:** Architecture-only RFC; implementation is not authorized by this document.
- **Unmerged inputs:** M6 is read from `docs/rfc-m6` at `2ad5cab` (**[unmerged — `origin/docs/rfc-m6` `2ad5cab`]**). M5.4 is read from `docs/m5-4-experiments` at `5028e2c` (**[unmerged — `origin/docs/m5-4-experiments` `5028e2c`]**). These refs were inspected without checking them out or modifying them. No `docs/m5-3-spec` or `feat/m5-2-*` branch appeared in the remote branch listing at inspection.
- **Scope:** exactly this RFC file. No simulation, test, configuration, bundle, existing-document, or existing-branch changes are part of M7 architecture approval.

All mainline references below are to the baseline SHA above unless explicitly marked unmerged/pending. Line ranges are one-based and refer to files at that baseline. Proposed M7 names are design proposals, not existing symbols.

---

## 1. Executive Summary, Goals, Dependencies & Non-Goals

### 1.1 Architectural position

M5 moves discovery away from fixed catalogues toward bounded experiential knowledge and continuous material composition. The current mainline contains M5.0/M5.1 foundations: `KnowledgeEntry`, `MetaKnowledgeEntry`, material property vectors, artifact composition/wear, and shadow cognition on agents. The M5 RFC's six decisions are locked in its “Approved Decisions (Locked — 2026-12-31)” section (RFC-M5 lines 1184–1195): legacy projections remain compatibility-only through their planned version; Law 5 remains strict; knowledge is bounded at `MAX_KNOWLEDGE_ENTRIES = 24`; experimentation uses the hybrid gate; raw world-generation materials remain `food`, `wood`, `stone`; and annual keyframes remain complete through v0.5.

M6 proposes the behavioral seam that M7 consumes: ten general interaction primitives, verifiable commitments, extensible `competence[]`, and Layer 4 recognized roles. **[unmerged — `origin/docs/rfc-m6` `2ad5cab`]** These are not current-mainline capabilities and M7 must not imply that their code has landed. M6's proposed primitives are `offer`, `request`, `accept`, `reject`, `transfer`, `promise`, `keep`, `break`, `cooperate`, and `contest`; its `RoleSnapshot` is observational, never an action permission.

M7 adds persistent physical affordances and the ability to traverse existing water gaps. It does not create social institutions by population thresholds. Repeated investment, maintenance, access, and mutual dependence may make a tile function as storage, shelter, path, landing place, or shared worksite, but no semantic building catalogue exists. A voyager crosses because a composed artifact's measured physical properties and available carrying margin make a risky route viable, not because a sailing technology flag was unlocked. Separated populations can diverge because of founder sampling, ecology, drift, and limited contact. A genealogy analyzer and historian export observe the resulting trace without feeding interpretations back into simulation truth.

### 1.2 Goals

1. Generalized, persistent tile structures with material accounting, continuous affordances, upkeep, decay, salvage, and socially negotiated access.
2. Property-based ocean traversal and possible settlement of Continent B and the island, including cargo, storm, starvation, capsize, return, and mortality accounting.
3. Reproducible Layer 4 measurements of cultural divergence and re-contact diffusion.
4. An on-demand, strictly read-only genealogy analyzer answering all eight questions in the Emergence Audit Section 10.
5. A deterministic, versioned, one-way JSON/Markdown historian packet that external AI/UI clients may narrate but cannot write into the engine.
6. Determinism, Law 5, conservation (`|delta| < 1e-6`), rewind byte-identity, bounded memory, ASCII ordering, and a headless core remain non-negotiable.

### 1.3 Non-goals

- No scripted civilization tiers: no tribe/chiefdom/state/empire enum or population-triggered stage transitions.
- No hardcoded government, law, religion, currency, police, court, or tax modules.
- No `BuildingKind`, `ToolKind`, or action enum values for granary/shelter/road/dock/boat/ship/harbor.
- No `buildBoat()`, `unlockSailing()`, global technology registry, or `if (hasBoat)` gate.
- No LLM, network request, `fetch()`, API key, DOM, browser UI, Node-only import, or LLM SDK inside `src/sim/`.
- No UI implementation in this repository.
- No modification or breakage of frozen `dist/v0.3/`, `dist/v0.4/`, or planned frozen `dist/v0.5/` and `dist/v0.6/` artifacts. M7 publishes an additive `dist/v0.7/` only after its release gate.
- No automatic conversion of external historian prose into events, memories, knowledge, roles, or world state.

### 1.4 Version boundary

M7 is an additive v0.7 contract. M7.0–M7.3 are staged behind disabled-by-default experimental flags; M7.1's read-only analyzer/export can be useful before the physical systems ship. Existing snapshots and legacy projections remain stable until the separately approved version migration. No prior dist directory is regenerated.

---

## 2. Codebase Diagnosis & Current Barriers to M7

### 2.1 Map and unreachable landmasses

Mainline defaults are 48 × 32 = 1,536 tiles, 12 founders, and 90 ticks/season (360 ticks/year): `DEFAULT_WORLD_CONFIG`, `src/sim/engine.ts` lines 81–87; the public `WorldConfig` is in `src/sim/contract.ts` lines 5–11.

`createWorld(width, height, seed, prng)` in `src/sim/world/world.ts` (approximately lines 215–347) computes normalized coordinates and three potential masks:
- A: center (0.28, 0.48), radii (0.26, 0.38);
- B: center (0.74, 0.48), radii (0.24, 0.36);
- island: center (0.50, 0.76), radii (0.12, 0.15).

The largest potential determines the `ContinentId` label; elevation combines that potential with deterministic smooth noise and an edge fade. Biome classification uses elevation thresholds (ocean below 0.28; coast near ocean and below 0.38; mountain above 0.78; hills above 0.64; then moisture-based river valley/forest/grassland). Crucially, the `continent` label is assigned even to ocean tiles. Therefore raw counts of `continent === 'B'` are not landmass size.

A deterministic reproduction of the current generator at default seed 42 gives this diagnostic census (not a promise for other seeds; counts are seed/config-specific):

| Label | Ocean | Coast | River valley | Grassland | Forest | Hills | Mountain | Total |
|---|---:|---:|---:|---:|---:|---:|---:|---:|
| A | 57 | 42 | 28 | 49 | 79 | 74 | 100 | 429 |
| B | 637 | 80 | 23 | 67 | 57 | 63 | 107 | 1,034 |
| island | 5 | 3 | 0 | 23 | 8 | 16 | 18 | 73 |
| **Total** | **699** | **125** | **51** | **139** | **144** | **153** | **225** | **1,536** |

Thus default seed 42 has 837 non-ocean tiles, of which 612 are walkable land (coast/river/grassland/forest/hills), 225 are mountain, and 699 are ocean. B has 397 non-ocean tiles (290 walkable, 107 mountain); the island has 68 non-ocean tiles (50 walkable, 18 mountain). The island is small but not a single-tile feature. A and B are not currently reachable because `isWalkableBiome(biome)` returns false for both `ocean` and `mountain` (`world.ts` lines 352–354), and movement uses that predicate. Founder selection is explicitly filtered to `t.continent === 'A'` plus walkable/food-supporting biomes, falling back only to all walkable tiles (`engine.ts` lines 185–195). B and island tiles are generated but cannot be settled by ordinary movement.

The tile-level `discovered` flag is a single boolean on `TileSnapshot` (`contract.ts` lines 20–37); founders set it on spawn (`engine.ts` lines 181–188). It is not per-agent fog-of-war. Local perception limits what agents can observe, but the public tile flag is shared world state. M7 must not call this per-agent visibility. Either retain it as “ever locally observed by any agent” and add per-agent memory-based knowledge, or defer a true fog-of-war redesign. The RFC recommends the former for compatibility and labels the limitation honestly.

### 2.2 Current investments and caches are individual, not collective

`TileSnapshot` already exposes `plantedSeeds`, `cultivation`, `soilFertility`, `markerStrength`, `markerAgentId`, `cachedFood`, `cachedWood`, and `cachedStone` (`contract.ts` lines 20–37). `TileState` adds `elevation`, `moisture`, `baseMaxFoodStock`, `maxWoodStock`, and `markerTick` (`world.ts` lines 11–17). The world exports `MAX_PLANTED_SEEDS = 3.0`, `MAX_TILE_CACHE_FOOD = 8.0`, `MAX_TILE_CACHE_WOOD = 6.0`, `MAX_TILE_CACHE_STONE = 4.0`, and `MARKER_DECAY_PER_TICK = 0.00035` (`world.ts` lines 4–7).

The ecology loop decays markers and food caches, with food-cache spoilage 0.0004/tick or 0.0007 in harsh winter (`world.ts` ecology loop; cache and marker transitions are in the latter half of the file). Agent utility supports individual `store_cache` and `withdraw_cache` against food and marker/trust rules (`agent.ts`, cache utility and execution paths around lines 760–930). Mainline `cachedWood` and `cachedStone` are initialized to zero and included in conservation totals but have no deposit/withdraw action; the assumptions document states this explicitly. `AgentState` has individual inventories and tools, but no persistent contribution ledger or shared structure reference (`agent.ts` lines 58–99).

These fields express cultivation, a fading marker, and a cache. They do not express a multi-agent physical investment whose material mass persists independently of its builders, can be maintained by later agents, has measurable enclosure/load/traversability, or can be contested and repaired. M7 adds a generalized structure object, not named building types.

### 2.3 Material-property readiness

`MaterialProperties` has ten normalized [0,1] axes: `hardness`, `edge`, `rigidity`, `mass`, `durability`, `workability`, `perishability`, `nutrition`, `seedViability`, and `insulation` (`src/sim/world/materials.ts` lines 7–31). `DEFAULT_MATERIAL_REGISTRY` defines only `food`, `wood`, and `stone` (`materials.ts` lines 130–169); `registerMaterial` returns a new immutable registry (`materials.ts` lines 187–200). `combineMaterialsToArtifact` creates continuous derived properties and exact `inputMassBreakdown`; `applyArtifactWear` separates salvage and loss (materials.ts, composition/wear functions after line 170).

The ten axes do not encode water displacement, water ingress, or cargo capacity explicitly. Deriving flotation from `1 - mass` and rigidity alone would confuse material density with geometry and trapped air; insulation is not waterproofing. M7 should add a backward-compatible optional physical extension for artifacts/structures rather than silently reinterpret M5's normalized axes. Keep raw worldgen materials unchanged; do not add a worldgen “boat material”.

### 2.4 Proximity settlement and history limitations

`findConnectedAgentClusters(living, maxDist = 3, minSize = 3)` is a pure DFS connected-component calculation (`src/sim/emergence/emergence.ts` lines 14–59). `deriveSettlementClusters` and `trackSettlementClusters` produce read-only spatial snapshots; tracking matches by member overlap or centroid distance and derives age/status/focus/liquidity (`emergence.ts` lines 61–259). A `SettlementSnapshot` contains centroid, members, cooperation, norm respect, local reputation, nearby cultivation/cache, focus, and dominant exchange medium (`contract.ts` lines 132–148). It is a proximity tracker, not a persistent physical institution, and it does not prove that members contributed to a common asset.

`HistoryLedger` currently stores `events: HistoricalEvent[]`, `telemetry: TelemetryPoint[]`, annual `keyframes: Map<number, AnnualKeyframe>`, and `nextEventSeq` (`src/sim/history/history.ts` lines 1–91). `HistoricalEvent` carries id/tick/year/season/type/actorIds/location/summary/cause (`contract.ts` lines 75–96). The current ledger has no general event cap/retention policy; keyframes retain event and telemetry lengths. Events are useful traces but `cause` is currently a string and event types are coarse. A flat event list cannot reliably reconstruct construction genesis, contribution shares, voluntary participation, maintenance, misuse, response, diffusion, founder survival, and transformation/collapse. M7 therefore needs structured causal metadata and a bounded analyzer over evidence that actually exists; it must not infer missing events as facts.

### 2.5 M5 and M6 seam points

- Mainline `KnowledgeEntry` records `methodKey`, action, input/context signatures, expected and observed outcomes, attempt/success/failure counts, valence/confidence/strength, origin, source, `parentMethodKey`, transmission depth, verification, and tick fields (`src/sim/agents/knowledge.ts`; interface appears near lines 35–90). `MAX_KNOWLEDGE_ENTRIES = 24` is a hard per-agent bound. `MetaKnowledgeEntry` is a bounded peer/domain reliability hint, not a method grant.
- Mainline agent knowledge/artifact fields are optional compatibility-era fields (`AgentState.knowledge?`, `peerHints?`, `artifacts?`; `agent.ts` lines 58–99). M5.1 shadow bridge and dual-write behavior are present at this baseline.
- Locked M5 Law 5 requires immediate loss of a method when all living carriers die. Physical ruins may remain, but they cannot instantly regenerate a `KnowledgeEntry` or a lost method.
- M5.2 `exp_artifact_*` IDs and a separate `artifactMassLedger` are **pending/not on inspected main**. The M5.4 plan describes these as future M5.2 work; do not treat them as shipped. Its M5.1 branch reference and M5.2/M5.3 staging are **[unmerged — `origin/docs/m5-4-experiments` `5028e2c`]**. In particular, M6's shadow-era artifact references must not be mistaken for the pending M5.2 separation.
- The M6 ten primitives, `competence[]`, and `RoleSnapshot` are **[unmerged — `origin/docs/rfc-m6` `2ad5cab`]**. M7 depends on the approved implementation contract, not merely this proposal. M6's `offer/request/accept/reject/transfer/promise/keep/break/cooperate/contest` are used below only as proposed dependency names.

**M5.4 plan reconciliation at this baseline — [unmerged — `origin/docs/m5-4-experiments` `5028e2c`]:** The plan is not an implementation record. Six concrete status mismatches/gaps remain visible when compared with main: (1) its stage table still calls M5.1 unmerged, but PR #2 is merged at this baseline; (2) M5.2 experimentation and `artifactMassLedger` are not present on main; (3) M5.3 provenance/verification/variant integration is not present as a complete stage on main; (4) the planned `src/tests/milestone5.test.ts` is absent; (5) the plan says dead-agent cognition stripping was implemented in `ab3fe73`, but main's `cloneAgents` copies every agent and `saveKeyframe` clones that full array (`src/sim/history/history.ts` lines 62–81 and 109–117); and (6) the v0.5 release gate/package change has not landed: main's `package.json` remains `0.4.1`, `build:bundle` targets `dist/v0.4/`, and `dist/v0.5/` artifacts are absent. The M5.4 document's Section 8.2 contains five owner sign-off questions, not a separately enumerated “six fixes” list; the six items above are the six independently verifiable main-vs-plan reconciliation gaps, not a claim that the plan itself labels them as fixes. Do not import the M6 RFC's shadow-era `shadow_<toolId>` artifact alignment as proof that pending M5.2 `exp_artifact_*` IDs or `artifactMassLedger` have shipped.

---

## 3. Physical Collective Structures & Shared Pools

### 3.1 No building catalogue: one generalized physical record

Propose `src/sim/world/structures.ts` with a `StructureState` attached to a tile. It is a physical aggregate with continuous properties and provenance, not a semantic building type.

```ts
export interface StructureState {
  id: string; // struct_<seq>
  x: number;
  y: number;
  inputMassBreakdown: Record<string, number>;
  properties: MaterialProperties & {
    enclosure: number;
    loadCapacity: number;
    traversability: number;
    waterResistance: number;
  };
  integrity: number;
  maxIntegrity: number;
  contributors: Record<string, number>; // bounded top-K; deterministic tie-break
  createdTick: number;
  lastMaintainedTick: number;
  linkedAccessMarker: {
    markerAgentId: string | null;
    markerStrength: number;
    promiseIds: string[]; // bounded active references, not ownership locks
  };
}
```

No `kind`, `buildingType`, `ownerId`, `publicPool`, or fixed use enum. Structure utility is evaluated from its properties and context. `contributors` stores bounded cumulative contribution mass/effort, not legal title. If an agent falls out of top-K, preserve a deterministic aggregate `otherContribution` value and never pretend the map is a complete historical list; the genealogy analyzer can recover earlier details only if corresponding events remain.

### 3.2 Continuous affordances

For a tile with a structure, derive bounded affordances:
- **Storage:** `storageScore = enclosure * (0.35 + 0.65 * insulation) * integrityRatio`. Food spoilage becomes `baseRate * (1 - min(MAX_SPOILAGE_REDUCTION, storageScore * STORAGE_BONUS))`; no negative spoilage and no free food. The structure's finite capacity bounds deposits. Food decay remains ledgered.
- **Shelter:** `shelterScore = integrityRatio * enclosure * (0.4 * insulation + 0.6 * rigidity)`. Apply a bounded reduction to winter exposure damage and resting energy cost only to agents actually on that tile. Do not make shelter grant immunity; hunger-related damage remains.
- **Traversal:** `pathScore = integrityRatio * traversability * (0.5 + 0.5 * rigidity)`. Reduce movement energy by a capped fraction. Repeated traffic may compact/raise traversability only if an explicit conserved input/effort rule supports it; traffic alone must not create material mass.
- **Load/capacity:** storage and carried cargo are limited by derived `loadCapacity`; mass and structural integrity constrain it.
- **Landing / coastal use:** high water resistance and load capacity may support staging from a coast tile, but does not create a special dock class.

Initial tuning proposals: `MAX_SPOILAGE_REDUCTION = 0.65`, `STORAGE_BONUS = 0.55`, shelter damage reduction cap 0.45, rest-cost reduction cap 0.25, path movement-energy reduction cap 0.30. These are hypotheses, not established constants; calibrate with factorial experiments in Section 11.

### 3.3 Upkeep, decay, repair, abandonment

Every structure has deterministic per-tick decay:
`decay = maxIntegrity * baseDecayRate * seasonMultiplier * neglectMultiplier * exposureMultiplier`.
Start with base rate 0.00008–0.00025/tick; winter multiplier 1.5, harsh winter 2.0, drought 1.2; neglect multiplier grows from 1.0 to at most 3.0 as `tick - lastMaintainedTick` crosses a configurable grace interval. Avoid a hard “abandoned” state that scripts a social label: abandonment is inferred from no maintenance and declining integrity.

Repair consumes actual input material quantities, adds them to `inputMassBreakdown`, and increases `maxIntegrity`/integrity only according to a bounded property-weighted repair function. M6 `cooperate` can coordinate repair and M6 `promise` can record an upkeep commitment, but the physical update is still a deterministic engine transition. A promise does not itself repair anything. Demolition or collapse partitions remaining structure mass into recoverable salvage and explicit loss; salvage enters tile stock or a bounded cache, never agent inventory by magic.

### 3.4 Shared access and proto-governance without a government module

Access is a local interaction problem. An agent can offer material/effort, request access, accept/reject, promise restraint or maintenance, cooperate, or contest misuse. Local witnesses can update trust and norms, and ostracism can reduce future cooperation. Reuse existing markers and local witness/perception rules as evidence. A marker is not a legal ownership lock. A promise is not a global law. A rejected request does not automatically make access illegal. The system must permit competing conventions, tolerated free-riding, negotiated reciprocity, and breakdown.

### 3.5 Law 5 and physical ruins

**Recommendation: retain strict Law 5.** If all builders die, the physical structure remains as a physical shelter/storage/salvage affordance, but no agent instantly learns its construction recipe from the ruin. Agents may observe current physical effects and use the structure if locally accessible. That observation is not a reverse-engineered `KnowledgeEntry`; M7 must not translate the existence of a ruin into a method, input breakdown, or recipe in an agent's brain. The stored mass breakdown is an engine conservation record, not an agent-visible blueprint. Partial structural hints are an explicit open decision only if later approved; default is no recipe recovery.

### 3.6 Conservation proof obligation

For each raw material key \(m\):
`initial_m + regenerated_m = worldStock_m + agentInventory_m + artifactEmbodied_m + structureEmbodied_m + consumed_m + decayed_m + lost_m`.
Construction transfers stock/inventory into `StructureState.inputMassBreakdown`; repair transfers new input into the same structure; salvage transfers structure mass back into tile/cache stock; explicit loss is booked to a decay/loss ledger. No structure mass is both embodied and in inventory. Use a dedicated `structureMassLedger` with `constructed`, `repaired`, `salvaged`, `decayed`, and current `embodiedByMaterial`; ensure its counters are transfer accounting, not additional mass to add twice to the actual side. Require `abs(actual - expected) < 1e-6` for every material and every intermediate operation. Enforce `tile.foodStock <= tile.maxFoodStock + 1e-6` and existing `MAX_TILE_CACHE_FOOD/WOOD/STONE`; excess salvage must be split into capped cache, tile stock headroom, and explicit loss. Do not silently clip.

---

## 4. Property-Based Water Traversal & Continent B / Island Crossing

### 4.1 Recommended physics extension (Option B)

Choose **Option B: add optional backward-compatible `buoyancy` and `waterResistance` physical axes** in an M7 physical extension, not to the ten locked M5 `MaterialProperties` axes. The ten-axis vector remains byte-compatible and unchanged. Legacy artifacts derive fallback values deterministically (e.g. wood buoyancy 0.75 / resistance 0.55, stone 0.03 / 0.75, food 0.10 / 0.05) in one explicit adapter; newly composed M7 artifacts can carry explicit weighted physical extension values. This avoids the false assumption that low material mass alone creates displacement or that insulation implies waterproofing.

A useful normalized load margin:
`buoyantCapacity = totalMaterialQuantity * buoyancy * rigidity * (0.5 + 0.5 * waterResistance) * CARRY_SCALE`
`loadMargin = buoyantCapacity - (hullMaterialMass + cargoMass * CARGO_MASS_FACTOR)`.
Crossing is physically eligible only when loadMargin > 0 and durability/integrity exceed a minimum. Cargo mass includes food/wood/stone/artifacts. Capacity must be computed from actual material breakdown and derived properties, not a named raft/boat flag.

Worked illustrative cases (normalized units, for parameter-shape demonstration only):
- 8 units wood, buoyancy .75, rigidity .55, resistance .55: buoyant capacity before scale = 8 × .75 × .55 × .775 = 2.5575. With `CARRY_SCALE = 1.5`, capacity ≈ 3.84; a 1.5 cargo load with factor 1.0 leaves positive margin ≈ 2.34.
- 6 units stone, buoyancy .03, rigidity .90, resistance .75: capacity ≈ 0.18 before scale, ≈ 0.27 after; hull-equivalent mass is high, so it fails.
- Adding 5 cargo units to the wood case makes cargo demand 5; load margin becomes negative (≈ -1.16), so overload prevents departure or raises a bounded failure probability if load changes mid-voyage.

These coefficients must be validated against physical plausibility and not treated as scientific naval engineering. A composite with a little wood and much stone must not float merely because average mass is low.

### 4.2 Voyage transitions and risk

A voyage is a state transition attached to an agent and carried artifact reference, not a `Boat` object. Entering an ocean tile requires a viable load-bearing artifact or a viable coastal structure/launch platform. Each ocean step computes:
- energy cost = base sea cost × distance/current/load factor, with load factor increasing continuously toward capacity;
- exposure and hunger continue; at-sea starvation/health rules remain active;
- storm multiplier is higher in winter and harsh winter; use the existing seeded PRNG only;
- capsize chance increases as load margin approaches zero, integrity/durability falls, and storm multiplier rises;
- wear reduces artifact durability; if it breaks, split remaining embodied mass into cargo recovery, salvage, and loss using exact ledgers.

Use a bounded `VoyageState` (origin, destination estimate, current position, artifact ID, cargo manifest, departure tick, cumulative distance, risk exposure, return intent). Do not encode “has boat”. The presence of a viable artifact plus current physical conditions is the eligibility condition. On death at sea, carried inventory and artifacts must be dropped into an explicit ocean wreck/salvage state or booked as loss; no object may vanish. A wreck may be recoverable only through physical discovery and retrieval, not omniscient transfer.

### 4.3 Local discovery, return, and Law 5

Agents discover coastal silhouettes and new land only within their current local perception radius (currently `PERCEPTION_RADIUS = 4`, `agent.ts` line 49; coast bonus is an existing M5-era discovery behavior). A voyage may extend local perception by a small coastal lookout bonus, but it must not reveal all of B/island. `tile.discovered` remains the existing shared “ever seen by someone” marker, not per-agent fog-of-war. Per-agent knowledge remains bounded in memory and knowledge records.

On a successful crossing, record `hazard` and `resource_site` memories at observed locations; store `traverse` method context with biome/ocean predicate and material-property signature. M5 `ActionPrimitive` includes `traverse` and context predicates are quantized; the crossing method is remembered through `KnowledgeEntry`, not a new tech string. Return voyages can carry knowledge/artifacts, but M6 transmission remains local and trust-mediated. If the sole living carrier of a crossing method dies, Law 5 removes that method immediately. A physical wreck, structure, or surviving artifact does not resurrect the lost recipe.

### 4.4 Continent and island access

Keep `mountain` impassable in M7. Ocean traversal is a sufficiently large new mechanic; mountain climbing would confound experiments and create a second traversal model. The island may be reachable from A or B depending on generated ocean distance and viable load. B and island colonization is emergent; no founder teleportation or forced settlement seeding in production. Test-only fixtures may position agents for controlled isolation experiments, but those fixtures must be clearly test-only.

### 4.5 At-sea conservation

At every tick, reconcile:
`agentInventory + carriedArtifactMass + onboardCargo + oceanWreckMass + recoveredSalvage + consumed + decayed + explicitLoss`
against the material ledger. Capsize and mid-ocean death must be ordinary deterministic transitions with exact mass partitioning. `structureMassLedger` is included in the global reconciliation. Require `|delta| < 1e-6` for each material, including when the artifact breaks during the same tick as death. No “cargo lost” summary event may replace numerical ledger entries.

---

## 5. Multi-Continent Cultural Divergence & Re-Contact

### 5.1 Isolation and ecological conditions

Isolation comes from ocean distance, costly/rare voyages, local perception, bounded gossip/teaching, and mortality of carriers. No culture label is assigned from biome. The same seed may yield different local outcomes; ecological differences are sampled from actual tile distributions.

The default-seed census in Section 2 shows B is not ecologically identical to A, but both have mixed forest/grassland/hills/coast/river/mountain. Island is smaller and more grassland/hills-heavy. Current world generation uses a single worldFertility roll shared across all continents; it does not deliberately create regional fertility variance. M7 should initially measure actual ecology without adding arbitrary continent multipliers. If multi-seed tests show insufficient ecological separation, introduce only a bounded per-continent environmental noise term, not culture tags, and make it an open assumption with matched-seed controls.

### 5.2 Divergence mechanisms

1. **Founder effect:** a small crossing party samples a subset of living agents' traits, methods, artifacts, and social norms. This is a natural sampling process, not a hardcoded cultural package.
2. **Ecological selection:** local food/wood/stone mix, coast/river/forest/hills availability, and season exposure alter utility and method success.
3. **Independent reinvention and drift:** M5 variant refinement and independently discovered methods can diverge. Preserve parent links only for actual descendants; independent reinvention must not be mislabeled as transmission. Apply `DEFAULT_INFO_DRIFT_RADIUS` only where it exists in the M5 implementation; verify the shipped constant before implementation rather than assuming it is active on main.
4. **Social learning:** M6 competence and recognized roles may specialize locally. **[unmerged — M6 RFC]** `competence[]`, `goodLiquidity`, promise reliability, and role recognition are measured separately; none is a continent-specific assigned value.
5. **Re-contact:** rare voyagers carry methods, artifacts, and exchange conventions between populations. Trust starts at actual agent state, not a scripted “foreignness” penalty.

### 5.3 Re-contact dynamics

A second wave may arrive with unfamiliar `KnowledgeEntry` methods, artifact properties, and a different local dominant exchange medium. The receiving population can accept, reject, contest, test, teach, refine, or ignore. M5's `verifyTransmittedKnowledge` and `createVariantMethod` can produce verification/debunking and descendant variants; independent rediscovery is a separate lineage root. M6 `offer`/`transmitKnowledge`/ `contest` are **[unmerged — M6 RFC]** interaction pathways, not global broadcast.

Possible outcomes are syncretism (verified hybrid variants), debunking (failed local replication and trust/reliability loss), asymmetric dependence (one side relies on a method/material the other supplies), or demographic/knowledge shock (contact introduces disease-like resource pressure only if such a mechanic is separately modeled; M7 must not invent disease). No-contact and contact arms should be compared from the same keyframe.

### 5.4 Layer 4 divergence metrics

Compute metrics from living populations partitioned by current continent; exclude dead carriers from active method sets to preserve Law 5. Use deterministic ASCII sorting for all sets and ties.

- **Method Jaccard distance:** \(1 - |M_A \cap M_B| / |M_A \cup M_B|\), with 0 if both sets empty.
- **Method Jensen–Shannon divergence:** build distributions over living method-key carrier counts, smooth only with a documented epsilon, normalize, and compute symmetric JS divergence in bits.
- **Artifact centroid distance:** mean each of the ten property axes (plus separately versioned water axes) over living artifact mass or count; report both weighting conventions. `L2 = sqrt(sum((centroidA_i-centroidB_i)^2))`.
- **Competence divergence:** cosine distance and L1 distance over aligned sorted domain keys; missing domains are zero, but report the union size to avoid hiding sparsity.
- **Exchange-medium match rate:** share of settlements/populations whose dominant medium agrees; report `none` separately.
- **Norm/commitment gaps:** difference in promise fulfillment rate, mean norm respect, contest rate, and verified/debunked teaching rate. Label sample sizes and missing evidence.

All metrics are observational outputs. They cannot alter utility, route choice, trust, or the next PRNG draw.

---

## 6. Read-Only Historical Genealogy Analyzer

### 6.1 Boundary and evidence model

Propose `src/sim/analysis/genealogy.ts`. It imports only public immutable data types and pure helper types. It may consume copied `HistoricalEvent[]`, `TelemetryPoint[]`, annual `WorldSnapshot`/keyframe diffs, and optional M7 structured event evidence. It MUST NOT be imported by `src/sim/agents/`, `src/sim/interactions/`, or `src/sim/world/`. It is on-demand/offline, never called inside the per-tick loop.

The existing `HistoricalEvent.cause: string` is insufficient for robust causality. M7 should add an optional, versioned structured `causeData`/evidence payload to new event records (without rewriting historical strings), e.g. `{ motiveSignals, inputs, parentEventIds, witnessIds, observedBy, confidence }`. Do not infer hunger, scarcity, utility, intent, or coercion unless the source event or a sampled snapshot records it. If data is absent, return `unobserved` or `incomplete`.

### 6.2 Proposed TypeScript interfaces

```ts
export type EvidenceStatus = 'observed' | 'incomplete' | 'unobserved';
export interface CausalEvidenceRef {
  eventIds: string[];
  tickStart: number;
  tickEnd: number;
  status: EvidenceStatus;
  confidence: number;
  relation: 'direct' | 'temporal_correlation' | 'derived';
  noteCode: string;
}
export interface PracticeSpan {
  key: string;
  family: 'method' | 'structure' | 'exchange_norm' | 'settlement_role';
  startTick: number;
  endTick: number | null;
  status: 'active' | 'transformed' | 'collapsed' | 'unknown';
  carrierIds: string[];
  evidence: CausalEvidenceRef[];
}
export interface StructuralEpoch {
  epochId: string;
  startTick: number;
  endTick: number | null;
  location: { x: number; y: number };
  integrityStart: number;
  integrityEnd: number | null;
  contributionShares: Record<string, number>;
  accessSignals: string[];
  evidence: CausalEvidenceRef[];
}
export interface LineageRecord {
  lineageId: string;
  family: PracticeSpan['family'];
  parentIds: string[];
  childIds: string[];
  originEventIds: string[];
  spans: PracticeSpan[];
  epochs: StructuralEpoch[];
  survivedFounders: boolean | null;
  yearsPastFounderCohort: number | null;
  confidence: number;
  evidenceStatus: EvidenceStatus;
}
export interface GenealogyGraph {
  schemaVersion: 'genealogy.v1';
  lineages: LineageRecord[];
  eventIndex: Record<string, string[]>;
  questions: Record<string, {
    answerCode: string;
    evidence: CausalEvidenceRef[];
    confidence: number;
  }>;
  disclaimers: string[];
}
```

All arrays/maps are bounded or built transiently on demand. Sort IDs using explicit ASCII comparison (`a < b ? -1 : a > b ? 1 : 0`), never locale-sensitive collation.

### 6.3 Four lineage families

1. **Knowledge/method:** method key roots; transmission parent edges; variant descendants via `parentMethodKey`; independent reinvention roots; carrier spans; verification/debunk events. A method key with no verified parent edge is not automatically a descendant.
2. **Collective structure:** first mass contribution → construction → repairs/maintenance → access and misuse signals → contested/restituted episodes → abandonment/collapse → salvage. The structure ID is the lineage anchor.
3. **Exchange-medium and promise norms:** regional `goodLiquidity` trajectories, observed trades, promise/reliability and restraint conventions. Do not infer a “currency” from a dominant medium; report a local exchange-medium pattern.
4. **Settlement and recognized roles:** proximity-cluster birth/growth/split/merge/dissolution plus M6 role snapshots. Role recognition is social evidence, not an institutional office.

### 6.4 The eight Emergence Audit questions

1. **Who first contributed?** Earliest construction/investment event; actor IDs, tick/year, location. If first observed event may postdate actual origin, label “earliest recorded contributor”, not “first ever”.
2. **Why did they contribute?** Parse structured cause evidence such as scarcity/surplus, hunger, origin, utility, and context. Return observed signals, not generated motive prose. If only free text exists, quote its event ID and mark confidence low.
3. **Who managed/anchored it later?** Aggregate repeated contribution, maintenance, witness recognition, and promise-keeping across seasonal epochs. Separate initial builders from later stewards.
4. **Was participation voluntary?** Evidence signatures: offers/accepts/cooperation and uncoerced transfer versus contest, scuffle, trespass, forced recovery, or explicit coercion fields. Absence of coercion evidence is not proof of consent. Return `unknown` where unobserved.
5. **How did people react to misuse?** Correlate witness contest/reject, trust/reliability drops, ostracism/shunning, and restitution offers inside bounded tick/space windows. State whether direct causal link or temporal correlation.
6. **Did the practice spread?** Build diffusion edges from M5 `m5_teach:`, `m5_observe:`, `m5_variant:` provenance and M6 adoption events; report adoption curve, distinct carriers, hop count, and continent crossing. No edge without a source/recipient event.
7. **Did it survive its founders?** Compare living carrier/maintainer presence with death ticks of the original cohort. Return tri-state `true | false | null`; report years after last founder death. Distinguish continuous inheritance from death gap followed by independent reinvention.
8. **What changed or ended it?** Identify nearby temporal catalysts: harsh winter/drought, resource depletion, carrier deaths/Law 5 loss, break waves, ostracism, specialist removal, or competing parent variants. Label every relation `temporal_correlation` unless direct event linkage establishes causation. Never narrate correlation as proof.

### 6.5 Performance, retention, epistemic limits

Analyzer execution is explicitly on-demand. For large histories, process annual deltas incrementally in a caller-owned analysis cache; do not add rollup state to the engine until a separate decision approves it. Set caps for retained event IDs, lineage nodes, epochs, and evidence refs. When an event is pruned, a source log was throttled, or no observer was within `PERCEPTION_RADIUS`, mark the result incomplete/unobserved. Preserve event ID anchors exactly; never fabricate replacement IDs.

---

## 7. One-Way Historian Export Packet

### 7.1 Versioned schema

Propose `src/sim/analysis/historian-export.ts` as a pure JSON/Markdown serializer. No `fetch()`, Node `fs`/crypto, API keys, LLM SDK, network call, or engine write-back.

```ts
export interface HistorianExportV1 {
  schemaVersion: 'historian.v1';
  engineVersion: string;
  seed: number;
  worldConfig: { width: number; height: number; ticksPerSeason: number };
  spanYears: { fromYear: number; toYear: number };
  provenanceHash: string;
  continentSummaries: Array<{
    continent: 'A' | 'B' | 'island';
    epochs: Array<Record<string, unknown>>;
  }>;
  lineages: GenealogyGraph['lineages'];
  keyEvents: Array<{ eventId: string; tick: number; year: number; type: string; evidenceCode: string }>;
  counterfactualPair?: {
    baselineHash: string;
    alternateHash: string;
    changedConditions: string[];
    comparisonMetrics: Record<string, number | string | null>;
  };
  evidenceDisclaimers: {
    unobservedCount: number;
    incompleteCount: number;
    throttledEventCount: number | null;
    correlationOnlyCount: number;
    assumptionsDocument: 'docs/ASSUMPTIONS.md';
    assumptionsSummary: string[];
  };
}
```

`Record<string, unknown>` above is a wire-shape sketch; implementation must replace it with typed continent epoch records before shipping. All arrays have deterministic ordering. Token/byte presets: `compact` target ≤12 KB, `standard` target ≤48 KB, `full` no preset truncation but still bounded by available evidence. Budgeting is byte-based in core; token estimates are advisory and model-dependent. Truncation is ranked by documented salience: persistence, population impact, geographic spread, evidence confidence, then ASCII event ID.

### 7.2 Provenance hash and deterministic serialization

Use a pure browser-compatible FNV-1a 32-bit digest over canonical UTF-8 bytes initially; call it a reproducibility checksum, not cryptographic tamper proof. If cryptographic SHA-256 is later required, expose it as an optional host adapter outside `src/sim/`. Canonicalization must sort object keys by ASCII, preserve array order only where semantically ordered, normalize numeric formatting, and exclude the `provenanceHash` field from its own digest. Same simulation evidence and preset must produce byte-identical JSON and hash.

### 7.3 One-way trust boundary

The engine exports structured facts, event anchors, and explicit uncertainty. An external AI may produce a chronicle, essay, timeline, or UI visualization outside the engine. The core never parses that prose back into events, memories, knowledge, roles, or simulation state. External text is untrusted presentation, not simulation evidence. This blocks prompt injection and narrative hallucinations from acquiring mechanical authority. Any later human-authored annotation must remain outside the core evidence schema and clearly separated from engine facts.

### 7.4 Counterfactual pairing

A pair is valid only when both runs share a common serialized keyframe/hash at year Y and are forked from that exact state with deterministic, declared differences. Example: baseline no-crossing versus alternate voyaging enabled; or drought catalyst versus no catalyst. Export both hashes, exact changed conditions, shared seed/config, and comparable year span. Do not compare unrelated seeds as if they were a controlled counterfactual.

---

## 8. Performance, Keyframes, Conservation & World Scale

### 8.1 Map size

The 48×32 default is 1,536 tiles and already generates three land labels. Default seed 42's census is in Section 2. 64×40 gives 2,560 tiles (+66.7% tile work and tile-state memory) and increases per-tick world ecology cost roughly linearly. Do not change the default map size in M7.0–M7.3; first measure the 48×32 route gap and island access across at least 100 seeds. A configurable preset may be considered after evidence shows 48×32 systematically prevents meaningful crossing or island colonization. Larger maps also increase pathfinding, snapshot, and keyframe size.

### 8.2 Keyframe footprint model

Annual keyframes clone the world, agents, knowledge, peer hints, artifacts, settlement state, counters, and event/telemetry lengths. `cloneWorldState` shallow-copies tile objects (`history.ts` lines 34–43); `cloneAgents` deep-copies nested mutable agent fields and M5 shadow state (lines 52–78). Existing `AnnualKeyframe` stores sequence IDs and counters (lines 10–32). M7 must extend these clones for structures and voyages, never share mutable nested references.

Estimate by measurement, not guessed static byte figures: serialize 100-year and 200-year frame sets with the existing UTF-8 byte counter pattern in `engine.ts` `getKeyframeStats()` (near the end of file). Report median/max/total and per-tile/per-agent bytes with and without optional systems. A 48×32 world creates 1,536 tile records per frame; 100/200 years create 101/201 annual frames if year 0 is retained. Each structure, contributor entry, voyage manifest, and ledger map adds linear JSON cost. Dead-agent stripping is not approved as an M7 shortcut: preserve the current agent history unless a separate proof shows Law 5 and byte-identical rewind remain intact.

### 8.3 Hot-loop budget

The current milestone 3 suite contains a 100-year runtime guard under 30 seconds for its tested configuration (M5 RFC test inventory references `milestone3.test.ts` Test 7). M7 target: <45 seconds for a single-seed 100-year headless run on CI, and no per-tick genealogy/export work. Structures should be iterated by sparse active-structure index, not all tiles if few structures exist. Voyage logic should run only for active voyagers. Annual snapshots are O(tiles + agents + active structures), while analysis is lazy.

### 8.4 New state that must rewind

Every new mutable field must be included in the annual keyframe and clone path:
- World: `TileState.structures` (or structure IDs if canonical structures live in a world map), ocean wreck/cargo state, any per-tile path compaction, and discovery counters.
- World ledgers: `structureMassLedger` per-material counters; ocean departure/arrival/capsize/death/loss counters; salvage and decay counters.
- Engine sequence IDs: `nextStructureSeq`, `nextVoyageSeq`, `nextWreckSeq`, and any new event sequence only if separate from existing `HistoryLedger.nextEventSeq`.
- Agents: optional `voyageState`, carried artifact reference/state, cargo manifest, voyage exposure/distance, and any new bounded voyage memory/knowledge state. Existing agent `knowledge`, `peerHints`, `artifacts`, traits, inventory, trust, and memories already clone in `cloneAgents`.
- Existing `AnnualKeyframe` counters/seqs: mirror every new engine counter and sequence; restore in `rewindToYear()`; clone nested record maps and arrays.
- History: new event payload arrays/metadata and any bounded retention cursor if introduced.

A keyframe round-trip must restore the exact PRNG state, all IDs, ledgers, structures, agent cargo, wrecks, events/telemetry lengths, and produce byte-identical replay. Do not add mutable analyzer caches to the engine.

### 8.5 Deterministic and platform hygiene

Use only the seeded PRNG; zero `Math.random()`. Use ASCII comparators everywhere; zero `localeCompare` in new code and remove existing M5 shadow `localeCompare` sites only in the separately scoped cleanup PR, not silently as part of this RFC-only branch. No DOM, `window`, `fetch()`, Node `fs`, Node `crypto`, or browser storage imports inside `src/sim/`. Pure FNV-1a is browser-safe.

---

## 9. Hidden Assumptions & Anti-Bias Matrix

All values below are proposed initial test ranges, not locked constants.

| New parameter/formula | Starting range | Bias risk | Sensitivity test | Assumption alignment |
|---|---|---|---|---|
| Structure base decay | 0.00008–0.00025/tick | Over-favors permanent monuments or makes cooperation futile | sweep ×0.5/1/2; 50-year persistence | Record physical persistence, avoid scripted stability |
| Winter/harsh-winter/drought multipliers | 1.2–2.0 | Climate deterministically destroys non-shelter societies | compare matched seeds and season cohorts | Existing seasonal scarcity is documented |
| Storage spoilage reduction cap | 0.35–0.65 | Food preservation may dominate all other methods | factorial structure insulation/enclosure test | No free food; decay ledger stays exact |
| Shelter damage/rest reduction | 0.10–0.45 / 0.05–0.25 | Cold-adapted populations become overpowered | winter survival with/without structure | Exposure remains nonzero |
| Path energy reduction | 0.05–0.30 | Traffic corridors centralize movement | matched route energy and ecological pressure | Movement remains physical |
| Contributor/access cap | top-K 8–16; structures/tile 1–3 | First movers monopolize provenance/access | vary K; contributor churn and misuse tests | Bounded records; no ownership enum |
| Buoyancy threshold | loadMargin >0; safety margin 0.1–0.3 | Water travel may be too easy or impossible | cargo sweep, wood/stone mixtures | Continuous properties; no tech unlock |
| Storm/capsize risk | base 0.001–0.01/sea-step; winter multiplier 1.5–3 | Voyaging extinction or risk-free colonization | 100 seeds, season stratification | PRNG deterministic; outcomes empirical |
| Sea energy cost | 0.5–1.5× land movement baseline | Favors high energy/risk agents and wealthy cargo groups | distance/load factorial sweep | Explicit energy budget |
| Founder crossing group size | natural party size; test 2–6 | Artificially selected founder traits can manufacture divergence | compare random party sampling with matched traits | Founder effect measured, not scripted |
| Regional ecology variance | initially 0 additional multiplier; later ±5–15% if justified | Biome stereotypes can pre-load cultural outcomes | matched ecology vs natural variation | Existing shared fertility assumption remains visible |
| Genealogy correlation window | 1–4 seasons; space radius 2–5 tiles | Spurious blame or causal overclaim | vary window and compare false-link rate | Correlation is not causation |
| Export salience weights | persistence 0.30, impact 0.25, spread 0.20, confidence 0.15, recency 0.10 | Narrative packets privilege dramatic/high-population events | perturb weights; inspect omitted evidence | Export is evidence-first, never a narrator oracle |
| Export byte budgets | compact 12 KB; standard 48 KB | Important minorities/rare practices may be truncated | compare top-K lineage recall | Explicit truncation disclaimers |

Document each chosen value and observed bias in `docs/ASSUMPTIONS.md` only in the separately authorized M7.4 release PR. Until then, the RFC is the design record.

---

## 10. Incremental Backward-Compatible Migration Plan (v0.6 → v0.7)

Each stage is a separate PR, independently reviewable and revertible. No stage changes frozen older dist artifacts.

### M7.0 — Pure schemas and unit tests

Add `src/sim/world/structures.ts`, pure buoyancy/load-margin helpers, `src/sim/analysis/genealogy.ts`, and `src/sim/analysis/historian-export.ts` with synthetic fixture tests. No engine mutation, no world fields, no agent behavior. Test normalization, bounds, conservation algebra, deterministic canonicalization, genealogy uncertainty, and no feedback imports.

### M7.1 — Read-only genealogy/export

Wire the analyzer to existing v0.5/v0.6 event/telemetry/keyframe logs. It can ship before structures and voyaging. Add event IDs to every evidence claim, byte-identical export test, budget/truncation test, and a test proving the analyzer has no import path into Layers 1–3.

### M7.2 — Collective structures

Add `experimentalCollectiveStructures?: boolean`, default `false`; structure ledger, sparse tile structure state, upkeep/decay/salvage, property affordances, contributor cap, and deposit/withdraw for currently unused cached wood/stone. Add deep clone/rewind parity before enabling any engine behavior. Existing M5 artifact accounting must remain separate from structure accounting.

### M7.3 — Voyaging and divergence

Add `experimentalVoyaging?: boolean`, default `false`; physical water traversal, cargo, storm/capsize/wreck transitions, local discovery, return routes, continent metrics, and voyage counters. Ocean movement must not be possible without a viable physical artifact or coastal structure. Keep mountain impassable.

### M7.4 — Research gate and v0.7 release

Add `src/tests/milestone7.test.ts` with 7+1 experiments; counterfactual rewind branch export; default-flag decision; additive v0.7 public contract; update `docs/ASSUMPTIONS.md`; publish `dist/v0.7/`. Update `.gitignore` only if needed to retain all prior frozen `dist/v0.X/` directories. The release PR must verify no prior dist contents changed.

### Test compatibility matrix

| Existing suite | Expected M7 status | Required protection |
|---|---|---|
| `invariants.test.ts` | Pass unchanged | determinism, finite bounds, food conservation, survival envelope, event traceability |
| `milestone2.test.ts` | Pass unchanged | memory bounds, social interaction behavior, Law 5, rewind |
| `milestone3.test.ts` | Pass unchanged | multi-resource conservation, skills/tools, barter, 100-year runtime |
| `milestone4.test.ts` | Pass unchanged | cache caps, marker decay, trespass/norms, settlement read-only, exchange medium |
| `m5-foundation.test.ts` | Pass unchanged | material registry, composition, wear/salvage, knowledge schema and bounded stats |
| `m5-shadow.test.ts` | Pass unchanged | M5.1 dual-write, shadow artifact and knowledge rewind byte identity |
| M6 suite | Pass unchanged once M6 implementation lands; currently pending | primitives, promises, competence, roles and M6 conservation/rewind |
| M7 suite | New; staged | physical conservation, ocean conservation, divergence observables, genealogy evidence, export determinism |

No legacy test may be weakened or have its expected invariant loosened to accommodate M7. Empirical outcomes are reported rather than asserted as fixed historical outcomes.

---

## 11. M7 Research Experiments Plan

Create `src/tests/milestone7.test.ts`. Every experiment separates Tier 1 hard integrity checks from Tier 2 empirical observables. Never force a specific society to invent a structure, cross an ocean, form a role, or develop a particular culture.

1. **Structure emergence vs abandonment.** Tier 1: construction/repair/salvage/loss mass reconciles under 1e-6; tile caps hold; no NaN. Tier 2: measure whether sustained cooperative groups maintain higher-integrity structures and whether shelter/storage changes winter survival/spoilage; measure decay and salvage after builders die or leave.
2. **Commons misuse and governance without government.** Tier 1: no unauthorized mass duplication; promise state changes are deterministic; access evidence is local. Tier 2: compare witnessed/unwitnessed and restraint-promise/no-promise fixtures; report free-riding, contest, ostracism, restitution, and collapse rates.
3. **Buoyancy and crossing physics without boat enum.** Tier 1: property helper thresholds, cargo mass, artifact wear and loss all conserve. Tier 2: wood-dominant cases should have higher crossing success than stone-dominant cases; winter/storm should raise risk; cargo overload should reduce margin. Avoid asserting every wood artifact floats.
4. **Voyager mortality and Law 5.** Tier 1: remove all living carriers of an ocean traversal method and assert zero active carriers immediately; no ghost knowledge from wrecks. Tier 2: measure independent rediscovery and survival of alternate lineages.
5. **Isolated-continent divergence (50–100 years).** Tier 1: deterministic runs and no cross-continent knowledge leakage without contact. Tier 2: compare Jaccard/JS method divergence, medium match, artifact centroid distance, competence/norm gaps across matched and contrasting ecology.
6. **Re-contact and counterfactual branch.** Tier 1: both arms fork from the same keyframe and each conserves/replays exactly. Tier 2: compare syncretism, debunking, contest, trade-medium changes, and generate a valid `counterfactualPair`.
7. **Genealogy fidelity and anti-hallucination.** Tier 1: seeded fixture event IDs map to all eight answers; known founder survival flags exact; absent evidence yields `unobserved`/`incomplete`; no fabricated cause. Tier 2: measure precision/recall of direct links and correlation flags.
8. **Determinism, rewind, one-way isolation.** Tier 1: identical seeds/configs produce byte-identical exports/hash; rewind replay identical across structures, voyages, cargo, wrecks and genealogy; static scan proves no Layer 4 analysis import from Layers 1–3, no `Math.random()`, `localeCompare`, `fetch()`, LLM, DOM or Node-only imports under `src/sim/`. Tier 2: compare packet budgets and evidence recall.

---

## 12. Open Decisions, Risk Register & Rejected Alternatives

### 12.1 Eight decisions requiring sign-off

1. **Ruins after builder death.** Recommended: strict M5 Law 5; ruins remain physical shelter/storage/salvage but do not reveal recipes. Alternative: partial structural hints that may seed experiments. Trade-off: hints improve archaeological discovery but risk silently weakening knowledge mortality and converting physical state into an unearned method.
2. **Buoyancy model.** Recommended: Option B, optional explicit `buoyancy`/`waterResistance` extension while preserving the ten M5 axes. Alternative: derive entirely from existing axes. Trade-off: additive axes are clearer and more physically expressive but expand artifact schemas and require backward-compatible defaults.
3. **Map scale.** Recommended: retain 48×32 default for M7 and run 100-seed crossing census; add configurable 64×40 preset only if evidence warrants. Alternative: change default to 64×40 now. Trade-off: 66.7% more tiles and keyframe work may create ocean headroom but raises runtime/memory.
4. **Discovery semantics.** Recommended: retain shared `tile.discovered` as “ever seen by any agent”, document it, and use per-agent memories/knowledge for local epistemic claims. Alternative: implement per-agent/per-continent fog-of-war now. Trade-off: true fog is more faithful but expands snapshots and visibility logic.
5. **Mountain traversal.** Recommended: keep mountain impassable in M7. Alternative: allow high-energy climbing. Trade-off: climbing adds a second terrain traversal model and confounds ocean experiments.
6. **Structure caps.** Recommended: `MAX_STRUCTURE_CONTRIBUTORS = 12`, `MAX_STRUCTURES_PER_TILE = 2`, with deterministic top-K plus aggregated “other”. Alternative: larger caps or one structure per tile. Trade-off: lower caps protect memory/performance but can erase contributor identity and constrain layered construction.
7. **Genealogy execution.** Recommended: strictly on-demand/offline; optional caller-owned annual rollup cache outside engine. Alternative: store incremental genealogy rollups on keyframes. Trade-off: rollups accelerate queries but increase rewind state, keyframe bloat, and risk analysis feedback.
8. **Historian export budget/helper.** Recommended: default `compact` (≤12 KB) and ship pure serializer only; add browser/CLI wrapper outside `src/sim/` separately. Alternative: default `standard` (≤48 KB) and ship helper alongside. Trade-off: compact fits constrained context windows but truncates rare lineages; standard preserves more evidence but costs tokens and transfer size.

### 12.2 Risk register

| Risk | Severity | Mitigation / acceptance test |
|---|---|---|
| Ocean crossing causes extinction or voyage spam | High | risk/load thresholds, energy reserve, seeded storm tests, voyage cooldown only if physically justified; report extinction rate across 100 seeds |
| Continent B is empty or uninteresting | High | census reachable walkable tiles and distance; test 100 seeds; do not force settlement; only tune map if evidence supports it |
| Keyframe bloat over 100–200 years | High | sparse active structures, bounded manifests/contributors, measure actual serialized bytes; defer dead-agent stripping |
| Structure spam covers every tile | Medium | per-tile caps, construction input cost, integrity decay, sparse index; test saturation and no free traffic mass |
| Genealogy mistakes correlation for causation | High | typed relation field, event IDs, confidence, explicit unknown; anti-hallucination fixture test |
| Export exceeds free-tier context budget | Medium | deterministic compact default, byte budgets, salience ranking, truncation disclaimer and omitted counts |
| Layer 4 feeds back into Layers 1–3 | Critical | import-direction static test; no runtime imports; no analyzer-derived state in engine; review public API |
| B ecology homogeneity masks divergence | Medium | report per-continent biome/resource distributions; matched ecology controls; only add region variance after sensitivity evidence |
| Law 5 is weakened by ruins or wrecks | Critical | no knowledge reconstruction from structure/artifact/wreck; kill-last-carrier test |
| Contribution ledger implies ownership or fixed government | Medium | no owner field or access lock; local promises/markers/witness evidence only |

### 12.3 Rejected alternatives

- **Hardcoded `BuildingKind` and `Boat` class/tech tree:** rejected because it replaces emergent physical affordances with a developer catalogue and unlock condition.
- **Scripted civilization stages (band → tribe → state → empire):** rejected because social complexity must emerge from behavior and dependence, not a progression ladder.
- **In-loop LLM historian/diplomat:** rejected because nondeterministic external prose would affect Layer 1–3 state and violate headless reproducibility.
- **Global omniscient event-cause narrator:** rejected because unobserved motives cannot be reconstructed honestly; local evidence and explicit uncertainty are required.

---

## Implementation gate

This RFC is an architecture proposal, not authorization to implement M7. Before the first M7 code PR, sign off the eight decisions in Section 12.1, verify the M6 implementation contract against its merged code (not its unmerged RFC), and reconcile the M5.2/M5.3 status against actual mainline. Preserve all six M5 locked decisions and all existing integrity laws.


---

## Approved Decisions (Locked — 2027-01-01)

The eight Open Decisions in Section 12.1 are now locked for M7. Where a locked decision differs from or refines draft wording elsewhere in this RFC, the locked decision governs.

1. **Knowledge from Physical Ruins (Decision 1).** Strict Law 5 (Knowledge Mortality): no automatic recipe recovery or post-death reverse-engineering from leftover physical ruins or structures after builder death. Ruins remain ordinary physical shelter, storage, or salvage resources only.
2. **Buoyancy Physics (Decision 2 — Optional-Extension Guard).** Add `buoyancy` and `waterResistance` strictly as an **optional extension object** on artifacts/structures rather than expanding M5's 10-axis `MATERIAL_PROPERTY_AXES` array or mutating `DEFAULT_MATERIAL_REGISTRY`. This preserves M5.0 schema compatibility and existing registry tests while avoiding false flotation assumptions from mass/rigidity alone.
3. **World Dimensions (Decision 3).** Retain the default `48×32` (`1,536`-tile) map. Evaluate `64×40` only later if empirical M7 ocean-crossing or divergence runs show cramped dynamics.
4. **Discovery Semantics (Decision 4).** Retain shared `tile.discovered` as "ever locally observed by any agent" and document that limitation explicitly; defer a per-agent fog-of-war redesign.
5. **Mountain Traversal (Decision 5).** Keep `mountain` tiles impassable in M7 to preserve scope focus on ocean traversal and collective structures.
6. **Structure Limits (Decision 6).** Cap tracked contributors at `12` per structure (top-K) and structures at `2` per tile (allowing shelter + storage coexistence while keeping keyframe JSON bounded).
7. **Genealogy Execution (Decision 7).** Run `GenealogyGraph` analysis strictly on-demand/offline—never inside the per-tick simulation hot loop—and keep it strictly read-only Layer 4 with zero feedback into Layer 1–3 simulation state.
8. **Historian Export (Decision 8).** Default `HistorianExportV1` to the compact `~12 KB` budget preset (to fit free-tier LLM context windows). Keep any external helper scripts outside `src/sim/`, strictly one-way with zero write-back, `fetch()`, or LLM calls inside `src/sim/`.

*Reconciliation reminder:* M7 implementation remains gated until M5.2–M5.4 and M6 land on `main`; re-verify line references and artifact IDs (`exp_artifact_*` / `artifactMassLedger`) before starting Stage M7.0.
