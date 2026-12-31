# Simulation Assumptions (v0.4.1)

This document records the exact constants, formulas, and structural biases of the current engine. All values below are read from the source files at the paths given. The engine is headless and deterministic (seeded PRNG, no `Math.random()`).

World defaults (`src/sim/engine.ts`, `DEFAULT_WORLD_CONFIG`): width 48, height 32, initialFounders 12, ticksPerSeason 90, so 360 ticks per year. Founders spawn only on walkable tiles of continent A.

---

## 1. World & Ecology (`src/sim/world/world.ts`)

### Creation constants
- `worldFertility = prng.nextFloat(0.35, 1.35)` per world. It multiplies `food` and `maxFood` at tile creation.
- `biomeBaseFertility(biome)` — initial `soilFertility` and fertility baseline:
  - `river_valley`: 1.0
  - `grassland`: 0.85
  - `coast`: 0.85
  - `forest`: 0.75
  - `hills`: 0.5
  - `ocean`, `mountain`: 0.0
- `isFertileBiome`: `river_valley`, `grassland`, `coast`, `forest`.
- `isWalkableBiome`: every biome except `ocean` and `mountain`.
- Per-tile resource ranges at creation:
  - coast: maxFood 8–14, wood 2–6, stone 2–5
  - river_valley: maxFood 16–26, wood 8–16, stone 2–6
  - grassland: maxFood 10–18, wood 4–10, stone 1–4
  - forest: maxFood 11–19, wood 20–40, stone 2–6
  - hills: maxFood 5–10, wood 6–14, stone 15–30
  - mountain: stone 25–50, no food/wood
  - Initial `foodStock` is 40%–75% of `maxFood` (biome-specific ranges in `baseResourcesForBiome`).

### Seasonal regeneration
- `seasonRegenMultiplier`:
  - spring 1.15
  - summer 0.85
  - autumn 0.35
  - winter 0.0
- Catalysts multiply the season value:
  - `harsh_winter` during winter: ×0.25
  - `drought` (all seasons): ×0.4
  - `bountiful_spring` (all seasons): ×1.6
- Carrying capacity: `recomputeTileMaxFoodStock` sets `maxFoodStock = baseMaxFoodStock * (1 + 0.65 * cultivation) * (soilFertility / biomeBaseFertility)`. Any clipped food above the new cap is logged as `decayedFood`.
- Germination (spring/summer only, when `plantedSeeds >= 0.05`, `soilFertility > 0.35`, `regenMult > 0`):
  - `germinated = min(plantedSeeds, 0.015 * regenMult * soilFertility * (1 + 0.8 * cultivation))`
  - `cultivation += 0.35 * germinated`
  - sprout yield = `germinated * 2.6`, clipped to carrying-capacity headroom.
- Untended cultivation decays by `0.0005` per tick.
- Food growth toward capacity when `regenMult > 0`:
  - `baseRate = 0.006 * regenMult`
  - `growth = min(headroom, max(0.004 * regenMult, foodStock * baseRate + 0.008 * regenMult))`

### Decay, depletion, and renewability
- Winter food decay: `0.008` per tick; `harsh_winter` raises it to `0.015` per tick.
- Winter seed frost loss: `0.002` of `plantedSeeds` per tick (logged as `seedsLost`).
- Soil depletion under heavy cultivation (`cultivation > 0.15`): `soilFertility -= 0.00014 * cultivation` per tick, floor `MIN_SOIL_FERTILITY = 0.3`.
- Fallow recovery (`cultivation <= 0.15` and soil below biome baseline): `soilFertility += 0.0002` per tick, capped at the biome baseline.
- Wood regeneration toward initial `maxWoodStock` (when `regenMult > 0`): `min(headroom, 0.004 * regenMult + woodStock * 0.0015 * regenMult)` per tick.
- Stone is non-renewable: no regeneration path exists.
- Navigation constants:
  - `MAX_PLANTED_SEEDS = 3.0`
  - `MAX_TILE_CACHE_FOOD = 8.0`
  - `MAX_TILE_CACHE_WOOD = 6.0`
  - `MAX_TILE_CACHE_STONE = 4.0`
  - `MARKER_DECAY_PER_TICK = 0.00035`; when `markerStrength < 0.05`, it is set to 0 and `markerAgentId` is cleared.
- Physical cache spoilage: `cachedFood` loses `0.0004` per tick (`0.0007` under active `harsh_winter`), logged as `decayedFood`.
- Carried-food spoilage (`src/sim/agents/agent.ts`): `0.0025` per tick; halved to `0.00125` per tick if the agent knows `winter_caching`.
- `cachedWood` and `cachedStone` exist on tiles and are included in conservation totals, but currently have no deposit or withdraw actions; they start at 0 and never grow.

### Emergence bias / distortion
- The single `worldFertility` roll scales all continents equally, so worlds are globally rich or poor rather than regionally varied.
- Winter has zero regeneration and extra food decay, so winter survival depends heavily on autumn stockpiling and caches. This favors hoarding and plot defense.
- Stone cannot regenerate. Tool production and stone-based barter are therefore front-loaded and decline over long runs.
- Telemetry counts a tile as cultivated when `cultivation >= 0.15`; small starter plots are invisible to that readout until they cross the threshold.

---

## 2. Agent Biology, Bounds & Memory (`src/sim/agents/agent.ts`, `src/sim/agents/memory.ts`)

### Perception, inventory, and memory bounds
- `PERCEPTION_RADIUS = 4` Manhattan radius. `getAgentPerceptionRadius` adds `+1` when the agent stands on a `coast` tile and knows `coastal_scouting`.
- `BASE_MAX_INVENTORY_FOOD = 8.0`. `getMaxInventoryFood` adds `+2.0` when the agent knows `winter_caching`.
- `MAX_MEMORY_ENTRIES = 30`.
- `MEMORY_DECAY_FACTOR = 0.985` applied every tick where `tick % 5 === 0`.
- `MEMORY_MIN_STRENGTH = 0.05`; entries whose decayed strength falls below this are dropped.
- `recordMemory` updates an existing entry with the same `kind`, `x`, `y`, and `subjectId` by taking `max(existing.strength, strength)`. At capacity it evicts the single lowest-strength entry before pushing.
- `updateAgentMemoryFromPerception` uses a flat generation-stamped tile index:
  - Key formula: `(y * 512 + x) * 2 + kindCode` (0 = `resource_site`, 1 = `crop_plot`), index size 131072.
  - If the key is negative or out of range, insertion falls back to `recordMemory`.
  - On a stamp hit, the entry is verified with `existing.kind`, `existing.x`, `existing.y` before refresh to prevent coordinate aliasing on maps wider than 512.
  - At capacity, new `resource_site` and `crop_plot` observations evict the lowest-strength entry and clear its generation stamp.
- `MAX_TRUST_PEERS = 40`. When full, a new peer evicts the existing peer with the lowest `deadPenalty + |trust|`, where `deadPenalty = -10` if an `aliveSet` is supplied and the peer is dead.
- Founder ages: `prng.nextInt(22, 34)` years.
- Memory kinds: `resource_site`, `social_event`, `hazard`, `crop_plot`, `plot_claim`.

### Biology and mortality
- Hunger rises `1.15` per tick, multiplied by `1.85` in winter. Energy falls `0.3` per tick.
- Carried food spoils at `0.0025` per tick (`0.00125` with `winter_caching`).
- Starvation: `hunger >= 95` removes `7.5` health and records a `hazard` memory (valence -0.9); `hunger >= 78` removes `3.2` health.
- Winter exposure: winter and `hunger > 65` removes `0.45` health per tick.
- Old-age mortality starts at age 50:
  - ages 50–64: `annualProb = clamp(0.015 + (ageYears - 50) * 0.006, 0.015, 0.11)`
  - ages 65+: `annualProb = clamp(0.12 + (ageYears - 65) * 0.06, 0.12, 0.85)`
  - per tick: `1 - (1 - annualProb)^(1 / ticksPerYear)`

### Behavioral gates and Utility AI formulas
- `foodSecure = hunger < 48 && inventoryFood >= 3.8`.
- `autumnCaution = (season === 'autumn' && inventoryFood < 6.0) ? 0.2 : 1.0`.
- Utility scores (highest wins; ties keep the earlier action; `explore` is the default):
  - `eatScore = inventoryFood > 0.2 ? (hunger / 100) * 1.45 : 0`; selected only if `> 0.25`.
  - `restScore = ((100 - energy) / 100) * 1.15 + (health < 60 ? 0.25 : 0)`; selected only if `energy < 85`.
  - `forageHereScore = foodStock > 0.3 && inventoryFood < maxInv ? min(1, foodStock / 10) * (0.5 + (1 - inventoryFood / maxInv) * 0.7) * (1 + 0.55 * skills.foraging) : 0`.
  - `moveScore = 0.35 + (currentTile.foodStock < 1.5 ? 0.5 : 0) + curiosity * 0.25`.
  - `gatherWoodScore = foodSecure && woodStock >= 0.4 && inventoryWood < 6.0 ? ((1 - inventoryWood / 6.0) * 0.65 + (tools.length === 0 ? 0.35 : 0.08)) * (1 + 0.55 * skills.woodcutting) * (winter ? 0.25 : 1.0) * autumnCaution : 0`.
  - `gatherStoneScore = foodSecure && stoneStock >= 0.4 && inventoryStone < 4.0 ? ((1 - inventoryStone / 4.0) * 0.62 + (inventoryWood >= 0.8 && tools.length < 2 ? 0.38 : 0.08)) * (1 + 0.55 * skills.mining) * (winter ? 0.2 : 1.0) * autumnCaution : 0`.
  - `craftToolScore = foodSecure && craftCandidate ? (tools.length === 0 ? 0.92 : 0.22) * (1 + 0.55 * skills.crafting) * autumnCaution : 0`.
  - `tendPlotScore = foodSecure && season !== 'winter' && fertile && cultivation < 0.98 && (tileStarted || (canStartNewPlot && (hasCropKnowledge || curiosity > 0.45))) ? (0.5 + (cultivation < 0.4 ? 0.34 : 0.12) + (hasHoe ? 0.18 : 0) + curiosity * 0.14) * (1 + 0.55 * skills.farming) * autumnCaution : 0`.
  - `storeCacheScore = canStoreCache ? 0.58 + (winter ? 0.16 : 0.1) + min(0.2, (inventoryFood - 5.2) * 0.05) : 0`; requires hunger < 45, inventoryFood >= 5.2, 10 ticks since last store, `cachedFood < 7.5`, and marker absent/self/trusted (>= 0.35).
  - `withdrawCacheScore = canWithdrawAuthorized && maxInv - inventoryFood > 0.05 ? 0.62 + (hunger / 100) * 0.55 + (winter ? 0.12 : 0) : 0`; requires `cachedFood > 0.2`, hunger >= 50 or winter with food < 3.5, and marker absent/self/trusted/plot-claim.
  - `trespassUtility` (when eligible): `clamp((hunger - 45) / 55, 0, 1) * 0.55 + aggression * 0.3 + riskTolerance * 0.2 - normRespect * 0.55 - trust[owner] * 0.25`.
  - `trespassScore = trespassEligible && trespassUtility > 0.28 && maxInv - inventoryFood > 0.05 ? 0.5 + trespassUtility * 0.5 : 0`.
- Action yields:
  - eat consumes `min(inventoryFood, (hunger / 100) * 2.2 + 0.5)` and reduces hunger by `consumed * 11.8`.
  - forage: `min(capacity, foodStock, 0.55 * riverBonus * toolBonus * skillBonus * winterForage)`, where `riverBonus = 1.25` with `river_foraging` on river_valley, `toolBonus = 1.25` (stick) / `1.2` (blade), `skillBonus = 1 + 0.4 * foraging`, `winterForage = 0.18` in winter.
  - gather_wood: `min(cap, woodStock, 0.45 * toolBonus * (1 + 0.55 * woodcutting))`, blade toolBonus 1.4.
  - gather_stone: `min(cap, stoneStock, 0.4 * toolBonus * (1 + 0.55 * mining))`, blade toolBonus 1.2.
  - tend_plot: sows up to `min(0.25, seedCap, inventoryFood)` when inventoryFood >= 4.5 and plantedSeeds < 1.2; cultivation gain `0.08 * hoeBonus * skillKnowBonus * farmingBonus`, hoeBonus 1.6, skillKnowBonus 1.3 with `agriculture_tend`, farmingBonus `1 + 0.5 * farming`.
  - store_cache moves up to 1.5 food into the tile cache; withdraw_cache takes up to 2.5 food.
  - trespass takes up to `min(1.5, cap, cachedFood)` from cache, else `min(0.55, cap, foodStock)` from a cultivated plot.
- Emergency auto-eat at `hunger >= 78` consumes up to 1.5 carried food.

### Hardcoded discoveries (4)
These are the only discovery paths in the engine:
- `river_foraging`: chance `0.004 * curiosity` per tick while foraging on `river_valley`.
- `winter_caching`: chance `0.003 * curiosity` per tick in autumn/winter when `inventoryFood >= 2.5`.
- `coastal_scouting`: chance `0.004 * curiosity` per tick while exploring on `coast`.
- `agriculture_tend`: chance `0.06 * curiosity` per tick while `tend_plot` action runs on a fertile tile.

### Emergence bias / distortion
- The 30-entry memory cap plus 3% decay every 5 ticks means long-lived agents forget old plot claims and resource sites; property norms are short-memory phenomena unless reinforced.
- Discovery is strictly individual and random; no global unlock exists. Curiosity is the dominant multiplier.
- High-norm agents previously could pick an aborted trespass branch and idle; the v0.4.1 gate removes that option when utility <= 0.28.
- Fixed inventory caps bound surplus accumulation and force trade or waste at the cap.

---

## 3. Skills & Tools (`src/sim/agents/skills.ts`, `src/sim/agents/tools.ts`)

### Skills
- Fixed 5 skill keys: `foraging`, `woodcutting`, `mining`, `crafting`, `farming`.
- `SKILL_FLOOR = 0.02`; `SKILL_DECAY_FACTOR = 0.992` per season for unused skills.
- Initial skills (`createInitialSkills`):
  - foraging: `0.03 + curiosity * 0.04 + nextFloat(0, 0.05)`
  - woodcutting: `0.02 + riskTolerance * 0.04 + nextFloat(0, 0.05)`
  - mining: `0.02 + aggression * 0.04 + nextFloat(0, 0.05)`
  - crafting: `0.02 + (curiosity + cooperation) * 0.025 + nextFloat(0, 0.04)`
  - farming: `0.02 + cooperation * 0.045 + nextFloat(0, 0.045)`
  - each prior is clamped to `[SKILL_FLOOR, 0.12]`.
- Practice learning (`recordSkillPractice`): `gain = 0.025 * (1 - current) * (0.6 + 0.8 * curiosity)`, clamped to `[0, 1]`.
- `derivePrimaryFocus` is display-only: returns a focus only when the top skill exceeds the 5-skill mean by at least `0.12`; otherwise `generalist`.
- `computeSpecializationIndex` returns `0.65 * avgSpread + 0.35 * avgPairDiff`, with spread normalized by `0.8` and pair sample capped at 60 agents.

### Tools
- Tool kinds: `foraging_stick`, `stone_blade`, `digging_hoe`.
- `TOOL_RECIPES`:
  - `foraging_stick`: woodCost 1.0, stoneCost 0.0, maxDurability 20
  - `stone_blade`: woodCost 0.8, stoneCost 0.8, maxDurability 35
  - `digging_hoe`: woodCost 1.0, stoneCost 0.6, maxDurability 30
- `applyToolWear`: `rawWear = 0.16 * (1 - craftingSkill * 0.35)`, clamped to `[0.10, 0.25]`. Durability decremented; tool removed and reported broken at `<= 0`.
- `MAX_INVENTORY_WOOD = 6.0`, `MAX_INVENTORY_STONE = 4.0`, `MAX_TOOLS_PER_AGENT = 3`.
- Tool bonuses: forage 1.25 (stick) or 1.2 (blade); woodcut 1.4 (blade); mining 1.2 (blade); cultivation 1.6 (hoe).

### Emergence bias / distortion
- Skill specialization emerges only from repeated action practice; no role assignment or profession enum exists.
- Crafting skill slows wear, so tool longevity compounds; tool-poor agents stay tool-poor unless they trade.
- Stone is non-renewable, so tools decay permanently and stone-based specialization declines late.

---

## 4. Social, Norms, Barter & Exchange Mediums (`src/sim/interactions/interactions.ts`, `src/sim/interactions/barter.ts`, `src/sim/interactions/norms.ts`)

### Local interaction loop
- Interactions run once per tick between living pairs within Manhattan distance `<= 2`, using spatial buckets and a per-pair dedup key.
- Pair ostracism (`isOstracizedBy` either way) blocks barter, sharing, teaching, reproduction, coexistence trust growth, and avoids ostracized peers during exploration.

### Sharing
- `computeShareUtility = cooperation * 0.65 + trust * 0.55`.
- Requires giver `inventoryFood >= 2` and receiver `hunger >= 55`; executes if `utility > 0.28` and `prng.chance(clamp(utility, 0.05, 0.9))`.
- Transfer: `min(receiverFoodRoom, giver.inventoryFood - 1.0, 2.0)`, must be `> 0.10`.
- Trust: receiver -> giver `+0.25`, giver -> receiver `+0.08`. Memories: receiver valence `+0.75`, giver valence `+0.4`.

### Theft
- `computeStealUtility = clamp((hunger - 50) / 50, 0, 1) * 0.45 + aggression * 0.35 + riskTolerance * 0.2 - trust * 0.4`.
- Requires thief `hunger >= 65`, `inventoryFood < 1.2`, tile is scarce (`foodStock < 0.5` or winter), and victim `inventoryFood > 1.0`.
- Executes if `utility > 0.15` and `prng.chance(clamp(utility * 0.65, 0.08, 0.6))`.
- Stolen: `min(thiefFoodRoom, victim.inventoryFood * 0.45, 2.0)`, must be `> 0.10`.
- Victim health `-5`, victim trust in thief `-0.6`, memories `-0.9` (social_event) and `hazard -0.6`.
- Living witnesses within `PERCEPTION_RADIUS = 4` (excluding thief/victim): trust `-0.3`, memory valence `-0.6`.

### Coexistence, teaching, reproduction
- Coexistence: non-ostracized pair, both trust `>= -0.1`, both cooperation `> 0.3`, chance `0.08` per tick -> mutual trust `+0.08`.
- Teaching: `effTrust = max(learner.trust[teacher], teacher.trust[learner]) >= 0.3`; probability `clamp(0.04 * effTrust * learner.curiosity, 0.002, 0.12)` per tick; one random untaught discovery is transmitted.
- Reproduction: both ages 16–45, health `>= 70`, hunger `<= 35`, energy `>= 40`, inventoryFood `>= 1.0`, mutual trust `>= 0.25`, each `lastBirthTick` at least 2 years ago, chance `0.016` per tick.
  - Parents each contribute `min(inventoryFood, 1.0)` and lose 25 energy.
  - Child generation = `max(parent generations) + 1`; traits and `normRespect` are parent averages plus `nextFloat(-0.08, 0.08)`.
  - Child starts with hunger 15, health 95, energy 90, food equal to both contributions, empty memories/trust except mutual parent-child trust `0.55`.

### Barter & exchange mediums
- `tryExecuteBilateralBarter(a, b, season, minGain = 0.05, context?)`; interactions call it with `minGain = 0.18` and `{ useLiquidity: true }`, and only when both agents have been trade-free for 25 ticks.
- Minimum mutual trust to attempt: `min(a.trust[b], b.trust[a]) >= -0.2`.
- Bulk quantities tried: `0.5, 1.0, 1.5`; each side needs at least 0.5 stock and 0.5 cap room. Tools require durability `>= 5` and receiver under `MAX_TOOLS_PER_AGENT`; tool-for-bulk qty is `1.0` or `1.5`.
- Base subjective marginal utility (`computeBaseMarginalUtility`):
  - food: `(0.35 + (hunger / 100) * 1.4 + (winter ? 0.45 : 0)) / (1 + inventoryFood * 0.42)`
  - wood: `(0.35 + (winter ? 0.25 : 0) + crafting * 0.45) / (1 + inventoryWood * 0.55)`
  - stone: `(0.25 + (tools.length === 0 ? 0.45 : 0.1) + crafting * 0.4) / (1 + inventoryStone * 0.65)`
  - tool: `(tools.length === 0 ? 1.1 : 0.35) * (0.6 + max(foraging, woodcutting, farming))`
- Liquidity premium (bulk goods only): `goodLiquidity[good] * 0.42 * failures / (failures + 3)` where `failures = recentBarterFailures`.
- Barter success: both trust `+0.03`, memories valence `+0.55`, `recentBarterFailures *= 0.75`.
- Medium trade detection: if either side's base gain is `<= 0.18`, the trade is tagged `emergent_medium_trade`, the good with higher summed liquidity receives `+0.04` liquidity on both agents, and the trade counts toward `mediumTradesCount`.
- Barter friction: when a failed barter occurs while both hold complementary surpluses, each failure count increases by 1 (cap 20), and each agent adds `+0.035` liquidity to the good with the highest base marginal utility on the other side. If mutual trust `>= 0.25`, the pair averages their three liquidity values by 10%.
- Liquidity priors: food 0.25, wood 0.20, stone 0.15; clamped to `[0.05, 1.0]`. Each season transition: `liquidity = 0.97 * liquidity + 0.03 * prior`; `recentBarterFailures *= 0.85`.

### Norms, reputation, ostracism
- `computeLocalReputation(observer, targetId, nearbyLivingPeers) = clamp(0.7 * directTrust + 0.3 * gossipScore, -1, 1)`.
  - Gossip only counts living peers within radius 4 for which `observer.trust[peer] > 0.2`, weighted by that trust; `gossipScore = sum(weight * peer.trust[target]) / sum(weight)` or 0.
- `isOstracizedBy`: true when local reputation `<= -0.35`.
- `isLocallyOstracizedByPeers`: true when the average local reputation of target across living peers within radius 4 that hold a trust entry is `<= -0.35`.
- Telemetry `ostracizedCount` uses `isLocallyOstracizedByPeers` for each living agent at the agent's position.

### Property trespass (markers, caches, plot claims)
- Triggered in `stepAgentBiologyAndUtility` when the agent is on a fertile tile with `markerStrength >= 0.25`, marker owner exists and is not the agent, trust in owner `< 0.35`, tile has `cachedFood > 0.3` or (`cultivation >= 0.2` and `foodStock >= 0.5`), withdraw is unauthorized, `hunger >= 60`, and `inventoryFood < 2.0`.
- Execution guard: `trespassUtility > 0.28` and `prng.chance(clamp(trespassUtility * 0.5, 0.05, 0.65))`.
- Marker claims are reinforced when an agent harvests/rests on the same plot 2+ consecutive ticks (`reinforcePlotClaim`: marker strength `+0.18` up to 1 if unowned, self-owned, or strength `< 0.2`; records a `plot_claim` memory).
- Engine social consequences when the owner is present within radius 4: owner trust `-0.45`, owner memory valence `-0.85`.
- Witnesses within radius 4 (excluding trespasser and owner, living only): trust `-0.25 * (0.5 + witness.normRespect)`, memory valence `-0.55`. Witness penalties now apply even when the owner is absent or dead.
- A `norm` event with cause `property_trespass: marker=<source>, utility=<x>, normRespect=<x>, ownerPresent=<bool>, witnessCount=<n>` is logged whenever the owner or at least one witness is within radius 4. If neither is present, no social penalty and no event are recorded.

### Dispute resolution
- A victim holds a grievance when it has a `social_event` memory with `valence <= -0.55`, `strength >= 0.35`, `tick < current tick`, and `subjectId` of the offender.
- Cooldown: 20 ticks since `lastDisputeTick` for both victim and offender.
- Mediator criteria: living third agent within radius 4, mutual trust `>= 0.25` with both sides, cooperation `>= 0.45`; best score `cooperation * min(trustVictim, trustOffender)`.
- Mediated restitution: up to `0.8` food if offender has `>= 1.2` food, else up to `0.6` wood if offender has `>= 0.8` wood.
  - Trust: victim -> offender `+0.22`, offender -> victim `+0.10`, both -> mediator `+0.08`, nearby witnesses -> offender `+0.10`.
  - Grievance memories: valence `max(-0.15, valence + 0.65)`, strength `*= 0.4`.
  - Event: `norm` with `mediated_restitution:`, `isMediated: true`.
- Unmediated retaliation (victim aggression `> 0.55`): both lose 6 energy, offender loses 4 health, victim recovers up to `0.6` food from offender if available, trust -0.2 (victim -> offender) / -0.25 (offender -> victim), grievance strength `*= 0.5`. Event: `conflict`, `isRetaliation: true`, cause `unmediated_retaliation:`.
- Otherwise shunning: victim trust in offender `-0.10`; grievance valence `-0.05` (floor -1), strength `+0.05` (cap 1). If local reputation crosses from `> -0.35` to `<= -0.35`, a `norm` event with cause `informal_shunning:` is emitted.

### Settlement readouts (`src/sim/emergence/emergence.ts`, Layer 4, read-only)
- `findConnectedAgentClusters(living, maxDist = 3, minSize = 3)`: transitive DFS connected components with Manhattan distance `<= 3`, keeping components of size `>= 3`. Used by both `deriveSettlementClusters` and `trackSettlementClusters`.
- Centroid is the rounded mean position. `avgCooperation`, `avgNormRespect`, `avgLocalReputation` are component averages.
- Matching to prior settlements: overlap ratio `>= 0.4` or centroid distance `<= 5`; stable IDs persist; unmatched priors dissolve.
- Age increments once per year transition. Status precedence: `declining` when `peakMemberCount >= 5 && memberCount <= 0.6 * peakMemberCount`; else `emerging` when age `< 3`; else `established` when memberCount `>= 4`; otherwise `emerging`.
- Establishment event: prior age `< 3`, new age `>= 3`, memberCount `>= 4`.
- Nearby readout radius 5: `cultivatedTilesNearby` counts tiles with `cultivation >= 0.15`; `cachedFoodTotal` sums nearby `cachedFood`.
- `dominantFocus` is the plurality `derivePrimaryFocus` label. `dominantExchangeMedium` is set only when local medium-trade total `>= 5` and the top good holds `>= 45%` of those trades; otherwise `none`.

### Emergence bias / distortion
- Sharing/theft/barter all trigger on local pairs within distance 2; settlements form around dense clusters, not around formal boundaries.
- Ostracism is local: an agent can be ostracized near some peers and accepted near others. It blocks cooperation but leaves no global ban flag.
- Barter needs subjective gain above 0.18 on both sides. Liquidity priors and the friction premium are the only bootstrapping path to a shared medium, so medium emergence is sensitive to the exact scarcity pattern.
- Witness penalties without a present owner make public property norms enforceable by any bystander, but only within radius 4; remote theft goes unseen.

---

## 5. Architectural Constraints & Structural Biases

- **Headless core**: `src/sim/` has no DOM, canvas, or browser imports; randomness is only through `src/sim/prng.ts`, with serializable state captured in annual keyframes for byte-identical rewind.
- **No top-down structures**: no global property registry, border enum, police, courts, role enum, price table, currency unlock, or global discovery unlock. Norms, settlements, and exchange mediums are local/derived readouts only.
- **Unreachable lands**: `isWalkableBiome` rejects `ocean` and `mountain`. Founders spawn only on continent A walkable tiles. Continent B and the island are generated but have no land path from continent A, so they stay unreachable and unpopulated.
- **Local-only perception vs gossip**: agents perceive within radius 4 (5 on coast with `coastal_scouting`). Gossip also only uses peers within radius 4 and only through a trust link above 0.2. There is no long-range communication.
- **Fixed inventory caps**: food 8 (10 with `winter_caching`), wood 6, stone 4, tools 3. This caps surplus and forces trade, consumption, caching, or waste when full.
- **Bias toward compact settlements**: interactions need distance `<= 2`, clusters need distance `<= 3`, and settlement readouts need group size `>= 3`. Dispersed foragers cannot form visible settlements.
- **Bias against knowledge retention**: 4 hardcoded discoveries plus 30-memory cap and 3% decay mean knowledge loss events occur when all carriers die. Teaching requires trust `>= 0.3`, so isolated or ostracized lineages lose knowledge.
- **Bias around property**: markers decay in ~8 simulated years (from 1.0 at 0.00035 per tick), caches spoil slower than carried food, and trespass enforcement needs a nearby witness or owner. Property is therefore strongest in dense, occupied settlements.
- **Migration note to M5**: M5 (Generalized Learning, Experiential Knowledge & Property-Based Experimentation) will replace the 4 hardcoded discovery paths and fixed skill keys with generalized learning and experiential knowledge, and replace fixed property/claim assumptions with property-based experimentation. The constants above are the baseline that M5 must preserve or deliberately supersede.

## M5.4 Assumptions & Verified Limits (Appendix)

- **Hint-Only Observation**: `observeNearbyPeers` creates ZERO `KnowledgeEntry` records; only `peerHints` via `recordMetaKnowledge()` are updated. Directional trust `>= 0.30` required for teaching; reverse trust alone cannot authorize a hostile teacher. Ostracism & dead-agent guards enforced. `MAX_OBSERVATIONS_PER_OBSERVER_PER_TICK = 2` per tick.

- **Optional `refinementDepth?`**: Default `0` in logic so existing `KnowledgeEntry` literals remain type-compatible. Incremented by `createVariantMethod()`, copied unchanged by `transmitKnowledge()` only when defined. Protects verified entries from overwrite via `mergeTransmittedEntry()`.

- **Option A Cause Prefixes**: `HistoricalEvent.type` union (11 literals: `birth|death|discovery|trade|conflict|migration|catalyst|craft|agriculture|norm|settlement`) completely UNCHANGED in v0.5.0. Structured `HistoricalEvent.cause` prefixes used: `m5_experiment:`, `m5_dud:`, `m5_teach:`, `m5_observe:`, `m5_verify:`, `m5_warn:`, `m5_variant:`. No new `HistoricalEvent.type` literals added.

- **100-Year Keyframe Footprint**: Empirical measurement via `getKeyframeStats()` on Seeds `42` & `303` at 100 years shows keyframe MB within RFC budget `< 120 MB` worst case when `experimentalLearning: false`. With `experimentalLearning: true`, keyframe growth bounded by per-agent cognitive caps (`MAX_KNOWLEDGE_ENTRIES = 24`, `MAX_PEER_HINTS = 12`) and O(1) Welford stats. Stripping deferred unless JSON footprint exceeds budget.

- **Single-Write Verification Invariant**: `verifyPendingEntry` runs exactly once per unverified `taught` entry per tick. `verificationResolved = true` prevents double-counting/re-penalizing trust. First comparable match sets `independentlyVerified = true`, `observed.count === 1`, `attemptCount === 1`, `successCount === 1`, and bumps `trust[reportedByAgentId]` by `+0.04`. Mismatch cuts `trust[reportedByAgentId]` by `-0.10`.

- **Law 5 Instant Loss**: Killing all living carriers of a `methodKey` immediately empties both `getLivingActiveMethodKeys()` and `projectLegacyDiscoveries / getActiveKnowledgeTypes` on the same tick. Zero ghost provenance resurrection from dead agents, corpses, caches, plots, or tools.

- **M5.2 Loss-Key Union Fix**: `applyExpWearAndSalvage` now uses `Array.from(new Set([...Object.keys(wearRes.scrap), ...Object.keys(wearRes.loss)])).sort(...)` instead of `Object.keys(wearRes.scrap).sort()` to account for material keys present in `loss` but absent from `scrap`.

- **Experimental Learning Default**: `DEFAULT_WORLD_CONFIG.experimentalLearning` remains `false` for `v0.5.0`. A/B sweep of `experimentalLearning: false` vs `true` across 20-seed Y10 survival, winter survival, and 100-year keyframe MB/runtime numbers reported in the M5.4 final report. Default flag flip to `true` requires explicit sign-off per criteria in §7.2 of `docs/M5-4-EXPERIMENTS-PLAN.md`.
