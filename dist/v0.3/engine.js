// src/sim/world/world.ts
var MAX_PLANTED_SEEDS = 3;
var MIN_SOIL_FERTILITY = 0.3;
function biomeBaseFertility(biome) {
  switch (biome) {
    case "river_valley":
      return 1;
    case "grassland":
    case "coast":
      return 0.85;
    case "forest":
      return 0.75;
    case "hills":
      return 0.5;
    case "ocean":
    case "mountain":
      return 0;
  }
}
function isFertileBiome(biome) {
  return biome === "river_valley" || biome === "grassland" || biome === "coast" || biome === "forest";
}
function recomputeTileMaxFoodStock(tile, ledger) {
  if (tile.baseMaxFoodStock <= 0) return;
  const baseFert = biomeBaseFertility(tile.biome);
  if (baseFert <= 0) return;
  const fertilityRatio = tile.soilFertility / baseFert;
  const nextMax = Math.max(
    0,
    tile.baseMaxFoodStock * (1 + 0.65 * tile.cultivation) * fertilityRatio
  );
  tile.maxFoodStock = nextMax;
  if (tile.foodStock > nextMax) {
    const excess = tile.foodStock - nextMax;
    tile.foodStock = nextMax;
    ledger.decayedFood += excess;
  }
}
function hash2D(x, y, seed) {
  let h = x * 374761393 + y * 668265263 + seed * 1442695041 | 0;
  h = Math.imul(h ^ h >>> 13, 1274126177);
  return ((h ^ h >>> 16) >>> 0) / 4294967296;
}
function smoothNoise(x, y, seed, scale) {
  const sx = x / scale;
  const sy = y / scale;
  const x0 = Math.floor(sx);
  const y0 = Math.floor(sy);
  const fx = sx - x0;
  const fy = sy - y0;
  const ux = fx * fx * (3 - 2 * fx);
  const uy = fy * fy * (3 - 2 * fy);
  const n00 = hash2D(x0, y0, seed);
  const n10 = hash2D(x0 + 1, y0, seed);
  const n01 = hash2D(x0, y0 + 1, seed);
  const n11 = hash2D(x0 + 1, y0 + 1, seed);
  const nx0 = n00 + ux * (n10 - n00);
  const nx1 = n01 + ux * (n11 - n01);
  return nx0 + uy * (nx1 - nx0);
}
function continentPotential(nx, ny, cx, cy, rx, ry) {
  const dx = (nx - cx) / rx;
  const dy = (ny - cy) / ry;
  return Math.max(0, 1 - (dx * dx + dy * dy));
}
function classifyBiome(elevation, moisture, isCoast) {
  if (elevation < 0.28) return "ocean";
  if (isCoast && elevation < 0.38) return "coast";
  if (elevation > 0.78) return "mountain";
  if (elevation > 0.64) return "hills";
  if (moisture > 0.66 && elevation < 0.52) return "river_valley";
  if (moisture > 0.5) return "forest";
  return "grassland";
}
function baseResourcesForBiome(biome, prng) {
  switch (biome) {
    case "ocean":
      return { food: 0, maxFood: 0, wood: 0, stone: 0 };
    case "coast": {
      const maxFood = prng.nextFloat(8, 14);
      return {
        food: maxFood * prng.nextFloat(0.45, 0.7),
        maxFood,
        wood: prng.nextFloat(2, 6),
        stone: prng.nextFloat(2, 5)
      };
    }
    case "river_valley": {
      const maxFood = prng.nextFloat(16, 26);
      return {
        food: maxFood * prng.nextFloat(0.5, 0.75),
        maxFood,
        wood: prng.nextFloat(8, 16),
        stone: prng.nextFloat(2, 6)
      };
    }
    case "grassland": {
      const maxFood = prng.nextFloat(10, 18);
      return {
        food: maxFood * prng.nextFloat(0.45, 0.7),
        maxFood,
        wood: prng.nextFloat(4, 10),
        stone: prng.nextFloat(1, 4)
      };
    }
    case "forest": {
      const maxFood = prng.nextFloat(11, 19);
      return {
        food: maxFood * prng.nextFloat(0.45, 0.7),
        maxFood,
        wood: prng.nextFloat(20, 40),
        stone: prng.nextFloat(2, 6)
      };
    }
    case "hills": {
      const maxFood = prng.nextFloat(5, 10);
      return {
        food: maxFood * prng.nextFloat(0.4, 0.65),
        maxFood,
        wood: prng.nextFloat(6, 14),
        stone: prng.nextFloat(15, 30)
      };
    }
    case "mountain":
      return {
        food: 0,
        maxFood: 0,
        wood: 0,
        stone: prng.nextFloat(25, 50)
      };
  }
}
function createWorld(width, height, seed, prng) {
  const elevations = new Array(width * height);
  const moistures = new Array(width * height);
  const continents = new Array(width * height);
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const idx = y * width + x;
      const nx = x / Math.max(1, width - 1);
      const ny = y / Math.max(1, height - 1);
      const potA = continentPotential(nx, ny, 0.28, 0.48, 0.26, 0.38);
      const potB = continentPotential(nx, ny, 0.74, 0.48, 0.24, 0.36);
      const potI = continentPotential(nx, ny, 0.5, 0.76, 0.12, 0.15);
      const maxPot = Math.max(potA, potB, potI);
      let cont = "A";
      if (potB >= potA && potB >= potI) cont = "B";
      else if (potI > potA && potI > potB) cont = "island";
      const detail = smoothNoise(x, y, seed, 6) * 0.32 + smoothNoise(x, y, seed + 101, 3) * 0.14;
      const edgeFade = Math.min(nx, 1 - nx, ny, 1 - ny) < 0.05 ? 0.15 : 1;
      const elev = Math.max(0, Math.min(1, (maxPot * 0.72 + detail) * edgeFade));
      const moist = Math.max(
        0,
        Math.min(
          1,
          smoothNoise(x, y, seed + 503, 7) * 0.65 + smoothNoise(x, y, seed + 997, 3) * 0.35
        )
      );
      elevations[idx] = elev;
      moistures[idx] = moist;
      continents[idx] = cont;
    }
  }
  const worldFertility = prng.nextFloat(0.35, 1.35);
  const tiles = new Array(width * height);
  let initialFood = 0;
  let initialWood = 0;
  let initialStone = 0;
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const idx = y * width + x;
      const elev = elevations[idx];
      const moist = moistures[idx];
      let nearOcean = false;
      for (let dy = -1; dy <= 1 && !nearOcean; dy++) {
        for (let dx = -1; dx <= 1; dx++) {
          const xx = x + dx;
          const yy = y + dy;
          if (xx >= 0 && xx < width && yy >= 0 && yy < height) {
            if (elevations[yy * width + xx] < 0.28) {
              nearOcean = true;
              break;
            }
          }
        }
      }
      const biome = classifyBiome(elev, moist, nearOcean);
      const res = baseResourcesForBiome(biome, prng);
      res.food *= worldFertility;
      res.maxFood *= worldFertility;
      initialFood += res.food;
      initialWood += res.wood;
      initialStone += res.stone;
      tiles[idx] = {
        x,
        y,
        biome,
        continent: continents[idx],
        discovered: false,
        foodStock: res.food,
        maxFoodStock: res.maxFood,
        baseMaxFoodStock: res.maxFood,
        woodStock: res.wood,
        maxWoodStock: res.wood,
        stoneStock: res.stone,
        plantedSeeds: 0,
        cultivation: 0,
        soilFertility: biomeBaseFertility(biome),
        elevation: elev,
        moisture: moist
      };
    }
  }
  return {
    width,
    height,
    tiles,
    ledger: {
      initialFood,
      regeneratedFood: 0,
      consumedFood: 0,
      decayedFood: 0,
      initialWood,
      regeneratedWood: 0,
      consumedWood: 0,
      decayedWood: 0,
      initialStone,
      consumedStone: 0,
      seedsDropped: 0,
      seedsSown: 0,
      seedsSprouted: 0,
      seedsLost: 0
    },
    activeCatalyst: null
  };
}
function getTile(world, x, y) {
  if (x < 0 || x >= world.width || y < 0 || y >= world.height) return void 0;
  return world.tiles[y * world.width + x];
}
function isWalkableBiome(biome) {
  return biome !== "ocean" && biome !== "mountain";
}
function seasonRegenMultiplier(season, catalyst) {
  let mult;
  switch (season) {
    case "spring":
      mult = 1.15;
      break;
    case "summer":
      mult = 0.85;
      break;
    case "autumn":
      mult = 0.35;
      break;
    case "winter":
      mult = 0;
      break;
  }
  if (catalyst) {
    if (catalyst.type === "harsh_winter" && season === "winter") {
      mult *= 0.25;
    } else if (catalyst.type === "drought") {
      mult *= 0.4;
    } else if (catalyst.type === "bountiful_spring") {
      mult *= 1.6;
    }
  }
  return mult;
}
function stepWorldEcology(world, season) {
  const regenMult = seasonRegenMultiplier(season, world.activeCatalyst);
  for (let i = 0; i < world.tiles.length; i++) {
    const tile = world.tiles[i];
    if (season === "winter" && tile.plantedSeeds > 0) {
      const loss = Math.min(tile.plantedSeeds, tile.plantedSeeds * 2e-3);
      tile.plantedSeeds -= loss;
      world.ledger.seedsLost += loss;
    }
    let sproutYield = 0;
    if ((season === "spring" || season === "summer") && tile.plantedSeeds >= 0.05 && tile.soilFertility > 0.35 && regenMult > 0) {
      const germinated = Math.min(
        tile.plantedSeeds,
        0.015 * regenMult * tile.soilFertility * (1 + 0.8 * tile.cultivation)
      );
      tile.plantedSeeds -= germinated;
      world.ledger.seedsSprouted += germinated;
      tile.cultivation = Math.min(1, tile.cultivation + 0.35 * germinated);
      sproutYield = germinated * 2.6;
    }
    if (tile.cultivation > 0) {
      tile.cultivation = Math.max(0, tile.cultivation - 5e-4);
    }
    const baseFert = biomeBaseFertility(tile.biome);
    if (baseFert > 0) {
      if (tile.cultivation > 0.15) {
        tile.soilFertility = Math.max(
          MIN_SOIL_FERTILITY,
          tile.soilFertility - 14e-5 * tile.cultivation
        );
      } else if (tile.soilFertility < baseFert) {
        tile.soilFertility = Math.min(baseFert, tile.soilFertility + 2e-4);
      }
    }
    if (tile.baseMaxFoodStock > 0) {
      recomputeTileMaxFoodStock(tile, world.ledger);
      if (sproutYield > 0) {
        const sproutHeadroom = Math.max(0, tile.maxFoodStock - tile.foodStock);
        const actualSprout = Math.min(sproutHeadroom, sproutYield);
        if (actualSprout > 0) {
          tile.foodStock += actualSprout;
          world.ledger.regeneratedFood += actualSprout;
        }
      }
      if (season === "winter") {
        const decayRate = world.activeCatalyst?.type === "harsh_winter" ? 0.015 : 8e-3;
        const decay = Math.min(tile.foodStock, tile.foodStock * decayRate);
        tile.foodStock -= decay;
        world.ledger.decayedFood += decay;
      }
      if (tile.foodStock < tile.maxFoodStock && regenMult > 0) {
        const baseRate = 6e-3 * regenMult;
        const headRoom = tile.maxFoodStock - tile.foodStock;
        const growth = Math.min(
          headRoom,
          Math.max(4e-3 * regenMult, tile.foodStock * baseRate + 8e-3 * regenMult)
        );
        const actualGrowth = Math.min(headRoom, growth);
        tile.foodStock += actualGrowth;
        world.ledger.regeneratedFood += actualGrowth;
      }
    }
    if (tile.maxWoodStock > 0 && tile.woodStock < tile.maxWoodStock && regenMult > 0) {
      const woodHeadroom = tile.maxWoodStock - tile.woodStock;
      const woodGrowth = Math.min(
        woodHeadroom,
        4e-3 * regenMult + tile.woodStock * 15e-4 * regenMult
      );
      tile.woodStock += woodGrowth;
      world.ledger.regeneratedWood += woodGrowth;
    }
  }
  if (world.activeCatalyst) {
    world.activeCatalyst.remainingTicks -= 1;
    if (world.activeCatalyst.remainingTicks <= 0) {
      world.activeCatalyst = null;
    }
  }
}

// src/sim/agents/memory.ts
var MAX_MEMORY_ENTRIES = 30;
var MEMORY_DECAY_FACTOR = 0.985;
var MEMORY_MIN_STRENGTH = 0.05;
function clampVal(v, min, max) {
  if (!Number.isFinite(v)) return min;
  return Math.max(min, Math.min(max, v));
}
function decayMemories(memories, factor = MEMORY_DECAY_FACTOR) {
  const kept = [];
  for (let i = 0; i < memories.length; i++) {
    const m = memories[i];
    const nextStrength = m.strength * factor;
    if (nextStrength >= MEMORY_MIN_STRENGTH) {
      m.strength = clampVal(nextStrength, 0, 1);
      kept.push(m);
    }
  }
  return kept;
}
function recordMemory(memories, next, nextMemoryId) {
  const valence = clampVal(next.valence, -1, 1);
  const strength = clampVal(next.strength ?? 1, 0, 1);
  const existing = memories.find(
    (m) => m.kind === next.kind && m.x === next.x && m.y === next.y && m.subjectId === next.subjectId
  );
  if (existing) {
    existing.tick = next.tick;
    existing.valence = valence;
    existing.strength = Math.max(existing.strength, strength);
    return;
  }
  if (memories.length >= MAX_MEMORY_ENTRIES) {
    let lowestIdx = 0;
    for (let i = 1; i < memories.length; i++) {
      if (memories[i].strength < memories[lowestIdx].strength) {
        lowestIdx = i;
      }
    }
    memories.splice(lowestIdx, 1);
  }
  memories.push({
    id: nextMemoryId(),
    kind: next.kind,
    tick: next.tick,
    x: next.x,
    y: next.y,
    subjectId: next.subjectId,
    valence,
    strength
  });
}
function findStrongestResourceMemory(memories) {
  let best = null;
  let bestScore = 0;
  for (const m of memories) {
    if (m.kind !== "resource_site" || m.valence <= 0) continue;
    const score = m.valence * m.strength;
    if (score > bestScore) {
      bestScore = score;
      best = m;
    }
  }
  return best;
}
function findStrongestCropPlotMemory(memories) {
  let best = null;
  let bestScore = 0;
  for (const m of memories) {
    if (m.kind !== "crop_plot" || m.valence <= 0) continue;
    const score = m.valence * m.strength;
    if (score > bestScore) {
      bestScore = score;
      best = m;
    }
  }
  return best;
}
function hasRecentHazardAt(memories, x, y) {
  return memories.some(
    (m) => m.kind === "hazard" && m.x === x && m.y === y && m.strength >= 0.25
  );
}

// src/sim/agents/skills.ts
var SKILL_KEYS = [
  "foraging",
  "woodcutting",
  "mining",
  "crafting",
  "farming"
];
var SKILL_FLOOR = 0.02;
var SKILL_DECAY_FACTOR = 0.992;
function clamp01(val) {
  if (!Number.isFinite(val)) return 0;
  return Math.max(0, Math.min(1, val));
}
function clampPrior(val) {
  if (!Number.isFinite(val)) return SKILL_FLOOR;
  return Math.max(SKILL_FLOOR, Math.min(0.12, val));
}
function createInitialSkills(prng, traits) {
  return {
    foraging: clampPrior(0.03 + traits.curiosity * 0.04 + prng.nextFloat(0, 0.05)),
    woodcutting: clampPrior(0.02 + traits.riskTolerance * 0.04 + prng.nextFloat(0, 0.05)),
    mining: clampPrior(0.02 + traits.aggression * 0.04 + prng.nextFloat(0, 0.05)),
    crafting: clampPrior(0.02 + (traits.curiosity + traits.cooperation) * 0.025 + prng.nextFloat(0, 0.04)),
    farming: clampPrior(0.02 + traits.cooperation * 0.045 + prng.nextFloat(0, 0.045))
  };
}
function createEmptyActionCounts() {
  return {
    foraging: 0,
    woodcutting: 0,
    mining: 0,
    crafting: 0,
    farming: 0
  };
}
function createEmptyUsedSkills() {
  return {
    foraging: false,
    woodcutting: false,
    mining: false,
    crafting: false,
    farming: false
  };
}
function recordSkillPractice(skills, actionCounts, usedThisSeason, key, curiosity) {
  const current = skills[key];
  const gain = 0.025 * (1 - current) * (0.6 + 0.8 * curiosity);
  skills[key] = clamp01(current + gain);
  actionCounts[key] += 1;
  usedThisSeason[key] = true;
}
function decayUnusedSkills(skills, usedThisSeason) {
  for (const key of SKILL_KEYS) {
    if (!usedThisSeason[key]) {
      skills[key] = Math.max(SKILL_FLOOR, skills[key] * SKILL_DECAY_FACTOR);
    }
    usedThisSeason[key] = false;
  }
}
function derivePrimaryFocus(skills) {
  const mean = (skills.foraging + skills.woodcutting + skills.mining + skills.crafting + skills.farming) / 5;
  let bestKey = "foraging";
  let bestVal = skills.foraging;
  for (const key of SKILL_KEYS) {
    if (skills[key] > bestVal) {
      bestVal = skills[key];
      bestKey = key;
    }
  }
  if (bestVal - mean < 0.12) {
    return "generalist";
  }
  switch (bestKey) {
    case "foraging":
      return "forager";
    case "woodcutting":
      return "woodcutter";
    case "mining":
      return "miner";
    case "crafting":
      return "crafter";
    case "farming":
      return "farmer";
  }
}
function computeSpecializationIndex(agents) {
  const living = agents.filter((a) => a.alive);
  if (living.length === 0) return 0;
  let spreadSum = 0;
  for (const agent of living) {
    const s = agent.skills;
    const mean = (s.foraging + s.woodcutting + s.mining + s.crafting + s.farming) / 5;
    const top = Math.max(
      s.foraging,
      s.woodcutting,
      s.mining,
      s.crafting,
      s.farming
    );
    spreadSum += clamp01((top - mean) / 0.8);
  }
  const avgSpread = spreadSum / living.length;
  let avgPairDiff = 0;
  const sampleCount = Math.min(living.length, 60);
  if (sampleCount >= 2) {
    let diffSum = 0;
    let pairs = 0;
    for (let i = 0; i < sampleCount; i++) {
      const a = living[i].skills;
      for (let j = i + 1; j < sampleCount; j++) {
        const b = living[j].skills;
        const l1 = Math.abs(a.foraging - b.foraging) + Math.abs(a.woodcutting - b.woodcutting) + Math.abs(a.mining - b.mining) + Math.abs(a.crafting - b.crafting) + Math.abs(a.farming - b.farming);
        diffSum += l1 / 5;
        pairs += 1;
      }
    }
    avgPairDiff = pairs > 0 ? clamp01(diffSum / pairs) : 0;
  }
  return clamp01(avgSpread * 0.65 + avgPairDiff * 0.35);
}

// src/sim/agents/tools.ts
var MAX_INVENTORY_WOOD = 6;
var MAX_INVENTORY_STONE = 4;
var MAX_TOOLS_PER_AGENT = 3;
var TOOL_RECIPES = {
  foraging_stick: {
    woodCost: 1,
    stoneCost: 0,
    maxDurability: 20
  },
  stone_blade: {
    woodCost: 0.8,
    stoneCost: 0.8,
    maxDurability: 35
  },
  digging_hoe: {
    woodCost: 1,
    stoneCost: 0.6,
    maxDurability: 30
  }
};
function canCraftTool(inventoryWood, inventoryStone, tools, kind) {
  if (tools.length >= MAX_TOOLS_PER_AGENT) return false;
  const recipe = TOOL_RECIPES[kind];
  return inventoryWood >= recipe.woodCost && inventoryStone >= recipe.stoneCost;
}
function craftToolItem(id, kind) {
  const recipe = TOOL_RECIPES[kind];
  return {
    id,
    kind,
    durability: recipe.maxDurability,
    maxDurability: recipe.maxDurability,
    woodCost: recipe.woodCost,
    stoneCost: recipe.stoneCost
  };
}
function findBestToolFor(tools, kinds) {
  let best = null;
  for (const tool of tools) {
    if (!kinds.includes(tool.kind) || tool.durability <= 0) continue;
    if (!best || tool.durability > best.durability) {
      best = tool;
    }
  }
  return best;
}
function applyToolWear(tools, tool, craftingSkill) {
  const safeSkill = Number.isFinite(craftingSkill) ? craftingSkill : 0;
  const rawWear = 0.16 * (1 - safeSkill * 0.35);
  const wear = Math.max(0.1, Math.min(0.25, Number.isFinite(rawWear) ? rawWear : 0.16));
  tool.durability -= wear;
  if (tool.durability <= 0) {
    tool.durability = 0;
    const idx = tools.findIndex((t) => t.id === tool.id);
    if (idx !== -1) {
      tools.splice(idx, 1);
    }
    return { broke: true, brokenTool: tool };
  }
  return { broke: false };
}
function computeAvgToolDurability(tools) {
  if (tools.length === 0) return 0;
  let ratioSum = 0;
  for (const tool of tools) {
    ratioSum += tool.maxDurability > 0 ? Math.max(0, Math.min(1, tool.durability / tool.maxDurability)) : 0;
  }
  return Number((ratioSum / tools.length).toFixed(3));
}

// src/sim/agents/agent.ts
var PERCEPTION_RADIUS = 4;
var BASE_MAX_INVENTORY_FOOD = 8;
var MAX_TRUST_PEERS = 40;
var SKILL_RIVER_FORAGING = "river_foraging";
var SKILL_WINTER_CACHING = "winter_caching";
var SKILL_COASTAL_SCOUTING = "coastal_scouting";
var SKILL_AGRICULTURE_TEND = "agriculture_tend";
function clamp(val, min, max) {
  if (!Number.isFinite(val)) return min;
  return Math.max(min, Math.min(max, val));
}
function getMaxInventoryFood(agent) {
  return BASE_MAX_INVENTORY_FOOD + (agent.knownDiscoveries.includes(SKILL_WINTER_CACHING) ? 2 : 0);
}
function setPeerTrust(agent, peerId, newValue, aliveSet) {
  const clamped = clamp(newValue, -1, 1);
  if (!(peerId in agent.trust) && Object.keys(agent.trust).length >= MAX_TRUST_PEERS) {
    let victimKey = null;
    let lowestScore = Infinity;
    for (const [k, v] of Object.entries(agent.trust)) {
      const deadPenalty = aliveSet && !aliveSet.has(k) ? -10 : 0;
      const score = deadPenalty + Math.abs(v);
      if (score < lowestScore) {
        lowestScore = score;
        victimKey = k;
      }
    }
    if (victimKey !== null) {
      delete agent.trust[victimKey];
    }
  }
  agent.trust[peerId] = clamped;
}
function adjustPeerTrust(agent, peerId, delta, aliveSet) {
  const current = agent.trust[peerId] ?? 0;
  setPeerTrust(agent, peerId, current + delta, aliveSet);
}
function createAgent(id, x, y, prng, ageYears = 18, ticksPerYear = 360, generation = 1, parentIds = []) {
  const traits = {
    curiosity: prng.nextFloat(0.15, 0.95),
    cooperation: prng.nextFloat(0.15, 0.95),
    aggression: prng.nextFloat(0.05, 0.75),
    riskTolerance: prng.nextFloat(0.1, 0.9)
  };
  return {
    id,
    x,
    y,
    ageTicks: Math.round(ageYears * ticksPerYear),
    generation,
    parentIds,
    lastBirthTick: -ticksPerYear * 2,
    lastTradeTick: -30,
    alive: true,
    hunger: prng.nextFloat(10, 25),
    health: prng.nextFloat(85, 100),
    energy: prng.nextFloat(75, 100),
    currentAction: "idle",
    inventoryFood: prng.nextFloat(3.5, 5.5),
    inventoryWood: 0,
    inventoryStone: 0,
    tools: [],
    reputation: 0,
    trust: {},
    traits,
    skills: createInitialSkills(prng, traits),
    actionCounts: createEmptyActionCounts(),
    usedSkillsThisSeason: createEmptyUsedSkills(),
    knownDiscoveries: [],
    memories: []
  };
}
function toAgentSnapshot(agent, ticksPerYear) {
  return {
    id: agent.id,
    x: agent.x,
    y: agent.y,
    ageYears: Number((agent.ageTicks / ticksPerYear).toFixed(2)),
    alive: agent.alive,
    hunger: Number(agent.hunger.toFixed(2)),
    health: Number(agent.health.toFixed(2)),
    energy: Number(agent.energy.toFixed(2)),
    currentAction: agent.currentAction,
    inventoryFood: Number(agent.inventoryFood.toFixed(3)),
    inventoryWood: Number(agent.inventoryWood.toFixed(3)),
    inventoryStone: Number(agent.inventoryStone.toFixed(3)),
    toolCount: agent.tools.length,
    avgToolDurability: computeAvgToolDurability(agent.tools),
    traits: {
      curiosity: Number(agent.traits.curiosity.toFixed(3)),
      cooperation: Number(agent.traits.cooperation.toFixed(3)),
      aggression: Number(agent.traits.aggression.toFixed(3)),
      riskTolerance: Number(agent.traits.riskTolerance.toFixed(3))
    },
    skills: {
      foraging: Number(agent.skills.foraging.toFixed(3)),
      woodcutting: Number(agent.skills.woodcutting.toFixed(3)),
      mining: Number(agent.skills.mining.toFixed(3)),
      crafting: Number(agent.skills.crafting.toFixed(3)),
      farming: Number(agent.skills.farming.toFixed(3))
    },
    primaryFocus: derivePrimaryFocus(agent.skills),
    knownDiscoveries: [...agent.knownDiscoveries],
    generation: agent.generation,
    parentIds: [...agent.parentIds],
    reputation: Number(agent.reputation.toFixed(3)),
    memoryCount: agent.memories.length
  };
}
function getAgentPerceptionRadius(world, agent) {
  const currentTile = getTile(world, agent.x, agent.y);
  const coastBonus = currentTile?.biome === "coast" && agent.knownDiscoveries.includes(SKILL_COASTAL_SCOUTING) ? 1 : 0;
  return PERCEPTION_RADIUS + coastBonus;
}
function perceiveLocalTiles(world, agent) {
  const radius = getAgentPerceptionRadius(world, agent);
  const visible = [];
  for (let dy = -radius; dy <= radius; dy++) {
    for (let dx = -radius; dx <= radius; dx++) {
      if (dx * dx + dy * dy > radius * radius) continue;
      const tile = getTile(world, agent.x + dx, agent.y + dy);
      if (tile) {
        tile.discovered = true;
        visible.push(tile);
      }
    }
  }
  return visible;
}
function updateAgentMemoryFromPerception(agent, visibleTiles, tick, nextMemoryId) {
  if (tick % 5 === 0) {
    agent.memories = decayMemories(agent.memories);
  }
  for (const tile of visibleTiles) {
    if (!isWalkableBiome(tile.biome)) continue;
    if (tile.foodStock >= 2.5) {
      const valence = clamp(tile.foodStock / Math.max(1, tile.maxFoodStock), 0.1, 1);
      recordMemory(
        agent.memories,
        {
          kind: "resource_site",
          tick,
          x: tile.x,
          y: tile.y,
          valence
        },
        nextMemoryId
      );
    }
    if (isFertileBiome(tile.biome) && (tile.plantedSeeds >= 0.05 || tile.cultivation >= 0.08)) {
      const baseFert = Math.max(0.1, biomeBaseFertility(tile.biome));
      const valence = clamp(
        0.25 + tile.cultivation * 0.5 + tile.soilFertility / baseFert * 0.25,
        0.2,
        1
      );
      recordMemory(
        agent.memories,
        {
          kind: "crop_plot",
          tick,
          x: tile.x,
          y: tile.y,
          valence
        },
        nextMemoryId
      );
    }
  }
}
function tryAccidentalSeedDrop(agent, tile, world, prng) {
  if (!tile || !isFertileBiome(tile.biome)) return;
  if (agent.inventoryFood < 3.2 || tile.plantedSeeds >= MAX_PLANTED_SEEDS) return;
  const prob = tile.plantedSeeds === 0 ? 0.015 : 8e-3;
  if (!prng.chance(prob)) return;
  const seedCap = Math.max(0, MAX_PLANTED_SEEDS - tile.plantedSeeds);
  const drop = Math.min(0.15, seedCap, agent.inventoryFood);
  if (drop > 1e-3) {
    agent.inventoryFood -= drop;
    world.ledger.decayedFood += drop;
    tile.plantedSeeds += drop;
    world.ledger.seedsDropped += drop;
  }
}
function selectCraftCandidate(agent, currentTile) {
  if (agent.tools.length >= 1 && agent.inventoryWood < 1.8) {
    return null;
  }
  const hasHoe = agent.tools.some((t) => t.kind === "digging_hoe" && t.durability > 0);
  const hasBlade = agent.tools.some((t) => t.kind === "stone_blade" && t.durability > 0);
  const hasStick = agent.tools.some((t) => t.kind === "foraging_stick" && t.durability > 0);
  const nearFertile = currentTile ? isFertileBiome(currentTile.biome) : false;
  const order = nearFertile ? ["digging_hoe", "stone_blade", "foraging_stick"] : ["stone_blade", "foraging_stick", "digging_hoe"];
  for (const kind of order) {
    const alreadyHas = kind === "digging_hoe" && hasHoe || kind === "stone_blade" && hasBlade || kind === "foraging_stick" && hasStick;
    if (!alreadyHas && canCraftTool(agent.inventoryWood, agent.inventoryStone, agent.tools, kind)) {
      return kind;
    }
  }
  return null;
}
function stepToward(world, agent, targetX, targetY, prng) {
  const dx = Math.sign(targetX - agent.x);
  const dy = Math.sign(targetY - agent.y);
  const candidates = [];
  if (dx !== 0) candidates.push({ x: agent.x + dx, y: agent.y });
  if (dy !== 0) candidates.push({ x: agent.x, y: agent.y + dy });
  if (dx !== 0 && dy !== 0) candidates.push({ x: agent.x + dx, y: agent.y + dy });
  const starving = agent.hunger >= 75;
  for (const c of candidates) {
    const t = getTile(world, c.x, c.y);
    if (t && isWalkableBiome(t.biome)) {
      if (!starving && hasRecentHazardAt(agent.memories, c.x, c.y)) {
        continue;
      }
      agent.x = c.x;
      agent.y = c.y;
      return true;
    }
  }
  const neighbors = [];
  for (let oy = -1; oy <= 1; oy++) {
    for (let ox = -1; ox <= 1; ox++) {
      if (ox === 0 && oy === 0) continue;
      const t = getTile(world, agent.x + ox, agent.y + oy);
      if (t && isWalkableBiome(t.biome)) {
        if (starving || !hasRecentHazardAt(agent.memories, t.x, t.y)) {
          neighbors.push(t);
        }
      }
    }
  }
  if (neighbors.length > 0) {
    const chosen = prng.pick(neighbors);
    agent.x = chosen.x;
    agent.y = chosen.y;
    return true;
  }
  return false;
}
function stepAgentBiologyAndUtility(agent, world, season, tick, ticksPerYear, prng, nextMemoryId, nextToolId = () => `tool_tmp_${tick}`) {
  const outcome = {};
  if (!agent.alive) return outcome;
  agent.ageTicks += 1;
  const maxInv = getMaxInventoryFood(agent);
  const winterPenalty = season === "winter" ? 1.85 : 1;
  agent.hunger = clamp(agent.hunger + 1.15 * winterPenalty, 0, 100);
  agent.energy = clamp(agent.energy - 0.3, 0, 100);
  if (agent.inventoryFood > 0) {
    const spoilageRate = agent.knownDiscoveries.includes(SKILL_WINTER_CACHING) ? 125e-5 : 25e-4;
    const spoiled = Math.min(agent.inventoryFood, agent.inventoryFood * spoilageRate);
    agent.inventoryFood = clamp(agent.inventoryFood - spoiled, 0, maxInv);
    world.ledger.decayedFood += spoiled;
  }
  const visibleTiles = perceiveLocalTiles(world, agent);
  updateAgentMemoryFromPerception(agent, visibleTiles, tick, nextMemoryId);
  const currentTile = getTile(world, agent.x, agent.y);
  const foodSecure = agent.hunger < 48 && agent.inventoryFood >= 3.8;
  const autumnCaution = season === "autumn" && agent.inventoryFood < 6 ? 0.2 : 1;
  const eatScore = agent.inventoryFood > 0.2 ? agent.hunger / 100 * 1.45 : 0;
  const restScore = (100 - agent.energy) / 100 * 1.15 + (agent.health < 60 ? 0.25 : 0);
  const forageHereScore = currentTile && currentTile.foodStock > 0.3 && agent.inventoryFood < maxInv ? Math.min(1, currentTile.foodStock / 10) * (0.5 + (1 - agent.inventoryFood / maxInv) * 0.7) * (1 + 0.55 * agent.skills.foraging) : 0;
  const moveScore = 0.35 + (currentTile && currentTile.foodStock < 1.5 ? 0.5 : 0) + agent.traits.curiosity * 0.25;
  const gatherWoodScore = foodSecure && currentTile && currentTile.woodStock >= 0.4 && agent.inventoryWood < MAX_INVENTORY_WOOD ? ((1 - agent.inventoryWood / MAX_INVENTORY_WOOD) * 0.65 + (agent.tools.length === 0 ? 0.35 : 0.08)) * (1 + 0.55 * agent.skills.woodcutting) * (season === "winter" ? 0.25 : 1) * autumnCaution : 0;
  const gatherStoneScore = foodSecure && currentTile && currentTile.stoneStock >= 0.4 && agent.inventoryStone < MAX_INVENTORY_STONE ? ((1 - agent.inventoryStone / MAX_INVENTORY_STONE) * 0.62 + (agent.inventoryWood >= 0.8 && agent.tools.length < 2 ? 0.38 : 0.08)) * (1 + 0.55 * agent.skills.mining) * (season === "winter" ? 0.2 : 1) * autumnCaution : 0;
  const craftCandidate = foodSecure ? selectCraftCandidate(agent, currentTile) : null;
  const craftToolScore = craftCandidate !== null ? (agent.tools.length === 0 ? 0.92 : 0.22) * (1 + 0.55 * agent.skills.crafting) * autumnCaution : 0;
  const hasCropKnowledge = agent.knownDiscoveries.includes(SKILL_AGRICULTURE_TEND) || findStrongestCropPlotMemory(agent.memories) !== null;
  const hasNearbyCropPlotMemory = agent.memories.some(
    (m) => m.kind === "crop_plot" && currentTile && Math.abs(m.x - currentTile.x) + Math.abs(m.y - currentTile.y) <= PERCEPTION_RADIUS * 2
  );
  const tileStarted = currentTile !== void 0 && (currentTile.plantedSeeds >= 0.05 || currentTile.cultivation >= 0.05);
  const canStartNewPlot = currentTile !== void 0 && agent.inventoryFood >= 4.5 && !hasNearbyCropPlotMemory && currentTile.soilFertility >= 0.75 * biomeBaseFertility(currentTile.biome) && currentTile.foodStock < currentTile.maxFoodStock * 0.85;
  const hasHoe = agent.tools.some((t) => t.kind === "digging_hoe");
  const tendPlotScore = foodSecure && season !== "winter" && currentTile && isFertileBiome(currentTile.biome) && currentTile.cultivation < 0.98 && (tileStarted || canStartNewPlot && (hasCropKnowledge || agent.traits.curiosity > 0.45)) ? (0.5 + (currentTile.cultivation < 0.4 ? 0.34 : 0.12) + (hasHoe ? 0.18 : 0) + agent.traits.curiosity * 0.14) * (1 + 0.55 * agent.skills.farming) * autumnCaution : 0;
  let bestAction = "explore";
  let bestUtility = moveScore;
  if (eatScore > 0.25 && eatScore >= bestUtility) {
    bestAction = "eat";
    bestUtility = eatScore;
  }
  if (restScore > bestUtility && agent.energy < 85) {
    bestAction = "rest";
    bestUtility = restScore;
  }
  if (forageHereScore > bestUtility && currentTile && currentTile.foodStock > 0.1) {
    bestAction = "forage";
    bestUtility = forageHereScore;
  }
  if (gatherWoodScore > bestUtility && currentTile && currentTile.woodStock >= 0.1) {
    bestAction = "gather_wood";
    bestUtility = gatherWoodScore;
  }
  if (gatherStoneScore > bestUtility && currentTile && currentTile.stoneStock >= 0.1) {
    bestAction = "gather_stone";
    bestUtility = gatherStoneScore;
  }
  if (craftToolScore > bestUtility && craftCandidate !== null) {
    bestAction = "craft_tool";
    bestUtility = craftToolScore;
  }
  if (tendPlotScore > bestUtility && currentTile) {
    bestAction = "tend_plot";
    bestUtility = tendPlotScore;
  }
  const recordBreak = (tool) => {
    if (!outcome.brokenTools) outcome.brokenTools = [];
    outcome.brokenTools.push(tool);
  };
  if (bestAction === "eat") {
    agent.currentAction = "eat";
    const needed = Math.min(agent.inventoryFood, agent.hunger / 100 * 2.2 + 0.5);
    const consumed = Math.min(agent.inventoryFood, Math.max(0, needed));
    agent.inventoryFood -= consumed;
    world.ledger.consumedFood += consumed;
    agent.hunger = clamp(agent.hunger - consumed * 11.8, 0, 100);
    if (agent.hunger < 40) {
      agent.health = clamp(agent.health + 0.4, 0, 100);
    }
    tryAccidentalSeedDrop(agent, currentTile, world, prng);
  } else if (bestAction === "rest") {
    agent.currentAction = "rest";
    agent.energy = clamp(agent.energy + 1.8, 0, 100);
    if (agent.hunger < 55) {
      agent.health = clamp(agent.health + 0.3, 0, 100);
    }
  } else if (bestAction === "forage" && currentTile) {
    agent.currentAction = "forage";
    const riverBonus = currentTile.biome === "river_valley" && agent.knownDiscoveries.includes(SKILL_RIVER_FORAGING) ? 1.25 : 1;
    const tool = findBestToolFor(agent.tools, ["foraging_stick", "stone_blade"]);
    const toolBonus = tool?.kind === "foraging_stick" ? 1.25 : tool?.kind === "stone_blade" ? 1.2 : 1;
    const skillBonus = 1 + 0.4 * agent.skills.foraging;
    const winterForage = season === "winter" ? 0.18 : 1;
    const capacity = Math.max(0, maxInv - agent.inventoryFood);
    const amount = Math.min(
      capacity,
      currentTile.foodStock,
      0.55 * riverBonus * toolBonus * skillBonus * winterForage
    );
    if (amount > 0) {
      currentTile.foodStock -= amount;
      agent.inventoryFood += amount;
      agent.energy = clamp(agent.energy - 0.35, 0, 100);
      if (tool) {
        const res = applyToolWear(agent.tools, tool, agent.skills.crafting);
        if (res.broke && res.brokenTool) recordBreak(res.brokenTool);
      }
      recordSkillPractice(
        agent.skills,
        agent.actionCounts,
        agent.usedSkillsThisSeason,
        "foraging",
        agent.traits.curiosity
      );
      tryAccidentalSeedDrop(agent, currentTile, world, prng);
    }
  } else if (bestAction === "gather_wood" && currentTile) {
    agent.currentAction = "gather_wood";
    const tool = findBestToolFor(agent.tools, ["stone_blade"]);
    const toolBonus = tool ? 1.4 : 1;
    const skillBonus = 1 + 0.55 * agent.skills.woodcutting;
    const cap = Math.max(0, MAX_INVENTORY_WOOD - agent.inventoryWood);
    const amount = Math.min(cap, currentTile.woodStock, 0.45 * toolBonus * skillBonus);
    if (amount > 0) {
      currentTile.woodStock -= amount;
      agent.inventoryWood += amount;
      agent.energy = clamp(agent.energy - 0.45, 0, 100);
      if (tool) {
        const res = applyToolWear(agent.tools, tool, agent.skills.crafting);
        if (res.broke && res.brokenTool) recordBreak(res.brokenTool);
      }
      recordSkillPractice(
        agent.skills,
        agent.actionCounts,
        agent.usedSkillsThisSeason,
        "woodcutting",
        agent.traits.curiosity
      );
    }
  } else if (bestAction === "gather_stone" && currentTile) {
    agent.currentAction = "gather_stone";
    const tool = findBestToolFor(agent.tools, ["stone_blade"]);
    const toolBonus = tool ? 1.2 : 1;
    const skillBonus = 1 + 0.55 * agent.skills.mining;
    const cap = Math.max(0, MAX_INVENTORY_STONE - agent.inventoryStone);
    const amount = Math.min(cap, currentTile.stoneStock, 0.4 * toolBonus * skillBonus);
    if (amount > 0) {
      currentTile.stoneStock -= amount;
      agent.inventoryStone += amount;
      agent.energy = clamp(agent.energy - 0.5, 0, 100);
      if (tool) {
        const res = applyToolWear(agent.tools, tool, agent.skills.crafting);
        if (res.broke && res.brokenTool) recordBreak(res.brokenTool);
      }
      recordSkillPractice(
        agent.skills,
        agent.actionCounts,
        agent.usedSkillsThisSeason,
        "mining",
        agent.traits.curiosity
      );
    }
  } else if (bestAction === "craft_tool" && craftCandidate !== null) {
    agent.currentAction = "craft_tool";
    const recipe = TOOL_RECIPES[craftCandidate];
    agent.inventoryWood = Math.max(0, agent.inventoryWood - recipe.woodCost);
    agent.inventoryStone = Math.max(0, agent.inventoryStone - recipe.stoneCost);
    world.ledger.consumedWood += recipe.woodCost;
    world.ledger.consumedStone += recipe.stoneCost;
    const crafted = craftToolItem(nextToolId(), craftCandidate);
    agent.tools.push(crafted);
    agent.energy = clamp(agent.energy - 0.55, 0, 100);
    recordSkillPractice(
      agent.skills,
      agent.actionCounts,
      agent.usedSkillsThisSeason,
      "crafting",
      agent.traits.curiosity
    );
    outcome.craftedTool = { tool: crafted };
  } else if (bestAction === "tend_plot" && currentTile) {
    agent.currentAction = "tend_plot";
    const prevCultivation = currentTile.cultivation;
    let sown = 0;
    if (agent.inventoryFood >= 4.5 && currentTile.plantedSeeds < 1.2) {
      const seedCap = Math.max(0, MAX_PLANTED_SEEDS - currentTile.plantedSeeds);
      sown = Math.min(0.25, seedCap, agent.inventoryFood);
      if (sown > 1e-3) {
        agent.inventoryFood -= sown;
        world.ledger.consumedFood += sown;
        currentTile.plantedSeeds += sown;
        world.ledger.seedsSown += sown;
      }
    }
    const tool = findBestToolFor(agent.tools, ["digging_hoe"]);
    const hoeBonus = tool ? 1.6 : 1;
    const skillKnowBonus = agent.knownDiscoveries.includes(SKILL_AGRICULTURE_TEND) ? 1.3 : 1;
    const farmingBonus = 1 + 0.5 * agent.skills.farming;
    currentTile.cultivation = Math.min(
      1,
      currentTile.cultivation + 0.08 * hoeBonus * skillKnowBonus * farmingBonus
    );
    recomputeTileMaxFoodStock(currentTile, world.ledger);
    if (tool) {
      const res = applyToolWear(agent.tools, tool, agent.skills.crafting);
      if (res.broke && res.brokenTool) recordBreak(res.brokenTool);
    }
    agent.energy = clamp(agent.energy - 0.45, 0, 100);
    recordSkillPractice(
      agent.skills,
      agent.actionCounts,
      agent.usedSkillsThisSeason,
      "farming",
      agent.traits.curiosity
    );
    recordMemory(
      agent.memories,
      {
        kind: "crop_plot",
        tick,
        x: currentTile.x,
        y: currentTile.y,
        valence: clamp(0.4 + currentTile.cultivation * 0.6, 0.4, 1)
      },
      nextMemoryId
    );
    if (prevCultivation < 0.2 && currentTile.cultivation >= 0.2) {
      outcome.agricultureEvent = {
        x: currentTile.x,
        y: currentTile.y,
        cultivation: currentTile.cultivation,
        sown
      };
    }
  } else {
    agent.currentAction = "explore";
    let target = null;
    let bestScore = -1;
    const starving = agent.hunger >= 75;
    if (!starving && season !== "winter" && agent.inventoryFood >= 3.5 && agent.hunger < 45) {
      const plotMem = findStrongestCropPlotMemory(agent.memories);
      if (plotMem && (plotMem.x !== agent.x || plotMem.y !== agent.y)) {
        target = { x: plotMem.x, y: plotMem.y };
      }
    }
    if (!target) {
      for (const tile of visibleTiles) {
        if (!isWalkableBiome(tile.biome)) continue;
        if (tile.x === agent.x && tile.y === agent.y) continue;
        if (!starving && hasRecentHazardAt(agent.memories, tile.x, tile.y)) continue;
        const dist = Math.abs(tile.x - agent.x) + Math.abs(tile.y - agent.y);
        const score = tile.foodStock / Math.max(1, dist);
        if (score > bestScore && tile.foodStock > 0.8) {
          bestScore = score;
          target = { x: tile.x, y: tile.y };
        }
      }
    }
    if (!target) {
      const mem = findStrongestResourceMemory(agent.memories);
      if (mem) {
        target = { x: mem.x, y: mem.y };
      }
    }
    if (target) {
      stepToward(world, agent, target.x, target.y, prng);
    } else {
      const rx = agent.x + prng.nextInt(-2, 3);
      const ry = agent.y + prng.nextInt(-2, 3);
      stepToward(world, agent, rx, ry, prng);
    }
    const postTile = getTile(world, agent.x, agent.y);
    const coastCost = postTile?.biome === "coast" && agent.knownDiscoveries.includes(SKILL_COASTAL_SCOUTING) ? 0.22 : 0.45;
    agent.energy = clamp(agent.energy - coastCost, 0, 100);
  }
  if (agent.hunger >= 78 && agent.inventoryFood > 0.1) {
    const consumed = Math.min(agent.inventoryFood, 1.5);
    agent.inventoryFood -= consumed;
    world.ledger.consumedFood += consumed;
    agent.hunger = clamp(agent.hunger - consumed * 11.8, 0, 100);
  }
  const tileAfter = getTile(world, agent.x, agent.y);
  if (agent.currentAction === "forage" && tileAfter?.biome === "river_valley" && !agent.knownDiscoveries.includes(SKILL_RIVER_FORAGING) && prng.chance(4e-3 * agent.traits.curiosity)) {
    agent.knownDiscoveries.push(SKILL_RIVER_FORAGING);
    outcome.discovery = { name: SKILL_RIVER_FORAGING, cause: "experimentation" };
  } else if ((season === "autumn" || season === "winter") && agent.inventoryFood >= 2.5 && !agent.knownDiscoveries.includes(SKILL_WINTER_CACHING) && prng.chance(3e-3 * agent.traits.curiosity)) {
    agent.knownDiscoveries.push(SKILL_WINTER_CACHING);
    outcome.discovery = { name: SKILL_WINTER_CACHING, cause: "experimentation" };
  } else if (agent.currentAction === "explore" && tileAfter?.biome === "coast" && !agent.knownDiscoveries.includes(SKILL_COASTAL_SCOUTING) && prng.chance(4e-3 * agent.traits.curiosity)) {
    agent.knownDiscoveries.push(SKILL_COASTAL_SCOUTING);
    outcome.discovery = { name: SKILL_COASTAL_SCOUTING, cause: "experimentation" };
  } else if (agent.currentAction === "tend_plot" && tileAfter && isFertileBiome(tileAfter.biome) && !agent.knownDiscoveries.includes(SKILL_AGRICULTURE_TEND) && prng.chance(0.06 * agent.traits.curiosity)) {
    agent.knownDiscoveries.push(SKILL_AGRICULTURE_TEND);
    outcome.discovery = { name: SKILL_AGRICULTURE_TEND, cause: "experimentation" };
  }
  if (agent.hunger >= 95) {
    agent.health = clamp(agent.health - 7.5, 0, 100);
    recordMemory(
      agent.memories,
      { kind: "hazard", tick, x: agent.x, y: agent.y, valence: -0.9 },
      nextMemoryId
    );
  } else if (agent.hunger >= 78) {
    agent.health = clamp(agent.health - 3.2, 0, 100);
  }
  if (season === "winter" && agent.hunger > 65) {
    agent.health = clamp(agent.health - 0.45, 0, 100);
  }
  if (agent.health <= 0) {
    agent.alive = false;
    agent.deathCause = "starvation";
    outcome.died = { cause: "starvation" };
    return outcome;
  }
  const ageYears = agent.ageTicks / ticksPerYear;
  if (ageYears >= 50) {
    const annualProb = ageYears >= 65 ? clamp(0.12 + (ageYears - 65) * 0.06, 0.12, 0.85) : clamp(0.015 + (ageYears - 50) * 6e-3, 0.015, 0.11);
    const perTickProb = 1 - Math.pow(1 - annualProb, 1 / ticksPerYear);
    if (prng.chance(perTickProb)) {
      agent.alive = false;
      agent.health = 0;
      agent.deathCause = "old_age";
      outcome.died = { cause: "old_age" };
    }
  }
  return outcome;
}

// src/sim/emergence/emergence.ts
function getActiveKnowledgeTypes(agents) {
  const known = /* @__PURE__ */ new Set();
  for (const agent of agents) {
    if (!agent.alive) continue;
    for (const d of agent.knownDiscoveries) {
      known.add(d);
    }
  }
  return Array.from(known).sort();
}

// src/sim/history/history.ts
function cloneWorldState(world) {
  return {
    width: world.width,
    height: world.height,
    tiles: world.tiles.map((t) => ({ ...t })),
    ledger: { ...world.ledger },
    activeCatalyst: world.activeCatalyst ? { ...world.activeCatalyst } : null
  };
}
function cloneAgents(agents) {
  return agents.map((a) => ({
    ...a,
    parentIds: [...a.parentIds],
    tools: a.tools.map((t) => ({ ...t })),
    trust: { ...a.trust },
    traits: { ...a.traits },
    skills: { ...a.skills },
    actionCounts: { ...a.actionCounts },
    usedSkillsThisSeason: { ...a.usedSkillsThisSeason },
    knownDiscoveries: [...a.knownDiscoveries],
    memories: a.memories.map((m) => ({ ...m }))
  }));
}
var HistoryLedger = class {
  events = [];
  telemetry = [];
  keyframes = /* @__PURE__ */ new Map();
  nextEventSeq = 1;
  recordEvent(event) {
    const full = {
      ...event,
      id: `evt_${this.nextEventSeq++}`
    };
    this.events.push(full);
    return full;
  }
  recordTelemetry(point) {
    this.telemetry.push(point);
  }
  saveKeyframe(frame) {
    this.keyframes.set(frame.year, {
      ...frame,
      previousActiveSkills: [...frame.previousActiveSkills],
      world: cloneWorldState(frame.world),
      agents: cloneAgents(frame.agents)
    });
  }
  getAvailableKeyframeYears() {
    return Array.from(this.keyframes.keys()).sort((a, b) => a - b);
  }
};

// src/sim/interactions/barter.ts
var BULK_GOODS = ["food", "wood", "stone"];
var BULK_QTYS = [0.5, 1, 1.5];
function computeMarginalUtility(agent, good, season) {
  switch (good) {
    case "food":
      return (0.35 + agent.hunger / 100 * 1.4 + (season === "winter" ? 0.45 : 0)) / (1 + agent.inventoryFood * 0.42);
    case "wood":
      return (0.35 + (season === "winter" ? 0.25 : 0) + agent.skills.crafting * 0.45) / (1 + agent.inventoryWood * 0.55);
    case "stone":
      return (0.25 + (agent.tools.length === 0 ? 0.45 : 0.1) + agent.skills.crafting * 0.4) / (1 + agent.inventoryStone * 0.65);
    case "tool":
      return (agent.tools.length === 0 ? 1.1 : 0.35) * (0.6 + Math.max(
        agent.skills.foraging,
        agent.skills.woodcutting,
        agent.skills.farming
      ));
  }
}
function getBulkStock(agent, good) {
  switch (good) {
    case "food":
      return agent.inventoryFood;
    case "wood":
      return agent.inventoryWood;
    case "stone":
      return agent.inventoryStone;
  }
}
function getBulkCap(agent, good) {
  switch (good) {
    case "food":
      return getMaxInventoryFood(agent);
    case "wood":
      return MAX_INVENTORY_WOOD;
    case "stone":
      return MAX_INVENTORY_STONE;
  }
}
function addBulkStock(agent, good, delta) {
  switch (good) {
    case "food":
      agent.inventoryFood += delta;
      break;
    case "wood":
      agent.inventoryWood += delta;
      break;
    case "stone":
      agent.inventoryStone += delta;
      break;
  }
}
function findTradeableTool(agent) {
  for (const tool of agent.tools) {
    if (tool.durability >= 5) return tool;
  }
  return null;
}
function tryExecuteBilateralBarter(a, b, season, minGain = 0.05) {
  const mutualMinTrust = Math.min(a.trust[b.id] ?? 0, b.trust[a.id] ?? 0);
  if (mutualMinTrust < -0.2) return null;
  const muA = {
    food: computeMarginalUtility(a, "food", season),
    wood: computeMarginalUtility(a, "wood", season),
    stone: computeMarginalUtility(a, "stone", season),
    tool: computeMarginalUtility(a, "tool", season)
  };
  const muB = {
    food: computeMarginalUtility(b, "food", season),
    wood: computeMarginalUtility(b, "wood", season),
    stone: computeMarginalUtility(b, "stone", season),
    tool: computeMarginalUtility(b, "tool", season)
  };
  let best = null;
  let bestScore = -1;
  for (const giveA of BULK_GOODS) {
    const haveA = getBulkStock(a, giveA);
    const capB = getBulkCap(b, giveA) - getBulkStock(b, giveA);
    if (haveA < 0.5 || capB < 0.5) continue;
    for (const giveB of BULK_GOODS) {
      if (giveA === giveB) continue;
      const haveB = getBulkStock(b, giveB);
      const capA = getBulkCap(a, giveB) - getBulkStock(a, giveB);
      if (haveB < 0.5 || capA < 0.5) continue;
      for (const qtyA of BULK_QTYS) {
        if (qtyA > haveA || qtyA > capB) continue;
        for (const qtyB of BULK_QTYS) {
          if (qtyB > haveB || qtyB > capA) continue;
          const gainA = muA[giveB] * qtyB - muA[giveA] * qtyA;
          const gainB = muB[giveA] * qtyA - muB[giveB] * qtyB;
          if (gainA > minGain && gainB > minGain) {
            const combined = gainA + gainB;
            if (combined > bestScore) {
              bestScore = combined;
              best = { giveA, qtyA, giveB, qtyB, gainA, gainB };
            }
          }
        }
      }
    }
  }
  const toolA = b.tools.length < MAX_TOOLS_PER_AGENT ? findTradeableTool(a) : null;
  if (toolA) {
    for (const giveB of BULK_GOODS) {
      const haveB = getBulkStock(b, giveB);
      const capA = getBulkCap(a, giveB) - getBulkStock(a, giveB);
      for (const qtyB of [1, 1.5]) {
        if (qtyB > haveB || qtyB > capA) continue;
        const gainA = muA[giveB] * qtyB - muA.tool;
        const gainB = muB.tool - muB[giveB] * qtyB;
        if (gainA > minGain && gainB > minGain) {
          const combined = gainA + gainB;
          if (combined > bestScore) {
            bestScore = combined;
            best = {
              giveA: "tool",
              qtyA: 1,
              giveB,
              qtyB,
              gainA,
              gainB,
              toolId: toolA.id
            };
          }
        }
      }
    }
  }
  const toolB = a.tools.length < MAX_TOOLS_PER_AGENT ? findTradeableTool(b) : null;
  if (toolB) {
    for (const giveA of BULK_GOODS) {
      const haveA = getBulkStock(a, giveA);
      const capB = getBulkCap(b, giveA) - getBulkStock(b, giveA);
      for (const qtyA of [1, 1.5]) {
        if (qtyA > haveA || qtyA > capB) continue;
        const gainA = muA.tool - muA[giveA] * qtyA;
        const gainB = muB[giveA] * qtyA - muB.tool;
        if (gainA > minGain && gainB > minGain) {
          const combined = gainA + gainB;
          if (combined > bestScore) {
            bestScore = combined;
            best = {
              giveA,
              qtyA,
              giveB: "tool",
              qtyB: 1,
              gainA,
              gainB,
              toolId: toolB.id
            };
          }
        }
      }
    }
  }
  if (!best) return null;
  if (best.giveA === "tool" && best.giveB !== "tool" && best.toolId) {
    const idx = a.tools.findIndex((t) => t.id === best.toolId);
    if (idx === -1) return null;
    const [movedTool] = a.tools.splice(idx, 1);
    if (!movedTool) return null;
    b.tools.push(movedTool);
    addBulkStock(b, best.giveB, -best.qtyB);
    addBulkStock(a, best.giveB, best.qtyB);
  } else if (best.giveB === "tool" && best.giveA !== "tool" && best.toolId) {
    const idx = b.tools.findIndex((t) => t.id === best.toolId);
    if (idx === -1) return null;
    const [movedTool] = b.tools.splice(idx, 1);
    if (!movedTool) return null;
    a.tools.push(movedTool);
    addBulkStock(a, best.giveA, -best.qtyA);
    addBulkStock(b, best.giveA, best.qtyA);
  } else if (best.giveA !== "tool" && best.giveB !== "tool") {
    addBulkStock(a, best.giveA, -best.qtyA);
    addBulkStock(b, best.giveA, best.qtyA);
    addBulkStock(b, best.giveB, -best.qtyB);
    addBulkStock(a, best.giveB, best.qtyB);
  } else {
    return null;
  }
  return best;
}

// src/sim/interactions/interactions.ts
function computeLocalReputation(observer, targetId, nearbyLivingPeers) {
  const directTrust = observer.trust[targetId] ?? 0;
  let gossipWeightSum = 0;
  let gossipWeightedScore = 0;
  for (const peer of nearbyLivingPeers) {
    if (peer.id === observer.id || peer.id === targetId || !peer.alive) continue;
    const dist = Math.abs(peer.x - observer.x) + Math.abs(peer.y - observer.y);
    if (dist > PERCEPTION_RADIUS) continue;
    const trustInPeer = observer.trust[peer.id] ?? 0;
    if (trustInPeer > 0.2) {
      const peerOpinion = peer.trust[targetId] ?? 0;
      gossipWeightSum += trustInPeer;
      gossipWeightedScore += trustInPeer * peerOpinion;
    }
  }
  const gossipScore = gossipWeightSum > 0 ? gossipWeightedScore / gossipWeightSum : 0;
  return clamp(directTrust * 0.7 + gossipScore * 0.3, -1, 1);
}
function computeShareUtility(giver, receiverId) {
  const trust = giver.trust[receiverId] ?? 0;
  return giver.traits.cooperation * 0.65 + trust * 0.55;
}
function computeStealUtility(thief, victimId) {
  const trust = thief.trust[victimId] ?? 0;
  const hungerFactor = clamp((thief.hunger - 50) / 50, 0, 1);
  return hungerFactor * 0.45 + thief.traits.aggression * 0.35 + thief.traits.riskTolerance * 0.2 - trust * 0.4;
}
function resolveLocalInteractions(agents, world, season, tick, prng, nextAgentId, nextMemoryId, ticksPerYear) {
  const events = [];
  const living = agents.filter((a) => a.alive);
  const aliveSet = new Set(living.map((a) => a.id));
  const buckets = /* @__PURE__ */ new Map();
  for (const agent of living) {
    const key = agent.y * world.width + agent.x;
    let list = buckets.get(key);
    if (!list) {
      list = [];
      buckets.set(key, list);
    }
    list.push(agent);
  }
  const seenPairs = /* @__PURE__ */ new Set();
  for (const a of living) {
    if (!a.alive) continue;
    for (let dy = -2; dy <= 2; dy++) {
      for (let dx = -2; dx <= 2; dx++) {
        if (Math.abs(dx) + Math.abs(dy) > 2) continue;
        const nx = a.x + dx;
        const ny = a.y + dy;
        if (nx < 0 || nx >= world.width || ny < 0 || ny >= world.height) continue;
        const neighbors = buckets.get(ny * world.width + nx);
        if (!neighbors) continue;
        for (const b of neighbors) {
          if (!b.alive || a.id === b.id) continue;
          const pairKey = a.id < b.id ? `${a.id}|${b.id}` : `${b.id}|${a.id}`;
          if (seenPairs.has(pairKey)) continue;
          seenPairs.add(pairKey);
          const barter = tick - a.lastTradeTick >= 25 && tick - b.lastTradeTick >= 25 ? tryExecuteBilateralBarter(a, b, season, 0.18) : null;
          if (barter) {
            a.lastTradeTick = tick;
            b.lastTradeTick = tick;
            adjustPeerTrust(a, b.id, 0.03, aliveSet);
            adjustPeerTrust(b, a.id, 0.03, aliveSet);
            recordMemory(
              a.memories,
              {
                kind: "social_event",
                tick,
                x: a.x,
                y: a.y,
                subjectId: b.id,
                valence: 0.55
              },
              nextMemoryId
            );
            recordMemory(
              b.memories,
              {
                kind: "social_event",
                tick,
                x: b.x,
                y: b.y,
                subjectId: a.id,
                valence: 0.55
              },
              nextMemoryId
            );
            events.push({
              type: "trade",
              isBarter: true,
              actorIds: [a.id, b.id],
              location: { x: a.x, y: a.y },
              summary: `${a.id} traded ${barter.qtyA} ${barter.giveA} for ${barter.qtyB} ${barter.giveB} with ${b.id}`,
              cause: `bilateral_barter: ${a.id}(+${barter.gainA.toFixed(2)}) ${b.id}(+${barter.gainB.toFixed(2)})`
            });
          } else {
            const tryShare = (giver, receiver) => {
              if (giver.inventoryFood < 2 || receiver.hunger < 55) return false;
              const utility = computeShareUtility(giver, receiver.id);
              if (utility <= 0.28 || !prng.chance(clamp(utility, 0.05, 0.9))) return false;
              const receiverCap = Math.max(0, getMaxInventoryFood(receiver) - receiver.inventoryFood);
              const transfer = Math.min(receiverCap, giver.inventoryFood - 1, 2);
              if (transfer <= 0.1) return false;
              giver.inventoryFood -= transfer;
              receiver.inventoryFood += transfer;
              adjustPeerTrust(receiver, giver.id, 0.25, aliveSet);
              adjustPeerTrust(giver, receiver.id, 0.08, aliveSet);
              recordMemory(
                receiver.memories,
                {
                  kind: "social_event",
                  tick,
                  x: receiver.x,
                  y: receiver.y,
                  subjectId: giver.id,
                  valence: 0.75
                },
                nextMemoryId
              );
              recordMemory(
                giver.memories,
                {
                  kind: "social_event",
                  tick,
                  x: giver.x,
                  y: giver.y,
                  subjectId: receiver.id,
                  valence: 0.4
                },
                nextMemoryId
              );
              events.push({
                type: "trade",
                isBarter: false,
                actorIds: [giver.id, receiver.id],
                location: { x: giver.x, y: giver.y },
                summary: `${giver.id} shared ${transfer.toFixed(2)} food with ${receiver.id}`,
                cause: `Cooperative sharing (utility=${utility.toFixed(2)}, trust=${(giver.trust[receiver.id] ?? 0).toFixed(2)})`
              });
              return true;
            };
            if (!tryShare(a, b)) {
              tryShare(b, a);
            }
          }
          const trySteal = (thief, victim) => {
            const tile = getTile(world, thief.x, thief.y);
            const tileScarce = (tile ? tile.foodStock < 0.5 : true) || season === "winter";
            if (thief.hunger < 65 || thief.inventoryFood >= 1.2 || !tileScarce || victim.inventoryFood <= 1) {
              return false;
            }
            const utility = computeStealUtility(thief, victim.id);
            if (utility <= 0.15 || !prng.chance(clamp(utility * 0.65, 0.08, 0.6))) {
              return false;
            }
            const thiefCap = Math.max(0, getMaxInventoryFood(thief) - thief.inventoryFood);
            const stolen = Math.min(thiefCap, victim.inventoryFood * 0.45, 2);
            if (stolen <= 0.1) return false;
            victim.inventoryFood -= stolen;
            thief.inventoryFood += stolen;
            victim.health = clamp(victim.health - 5, 0, 100);
            adjustPeerTrust(victim, thief.id, -0.6, aliveSet);
            recordMemory(
              victim.memories,
              {
                kind: "social_event",
                tick,
                x: victim.x,
                y: victim.y,
                subjectId: thief.id,
                valence: -0.9
              },
              nextMemoryId
            );
            recordMemory(
              victim.memories,
              {
                kind: "hazard",
                tick,
                x: thief.x,
                y: thief.y,
                valence: -0.6
              },
              nextMemoryId
            );
            for (let wdy = -PERCEPTION_RADIUS; wdy <= PERCEPTION_RADIUS; wdy++) {
              for (let wdx = -PERCEPTION_RADIUS; wdx <= PERCEPTION_RADIUS; wdx++) {
                const wx = thief.x + wdx;
                const wy = thief.y + wdy;
                if (wx < 0 || wx >= world.width || wy < 0 || wy >= world.height) continue;
                const wDist = Math.abs(wdx) + Math.abs(wdy);
                if (wDist > PERCEPTION_RADIUS) continue;
                const bucket = buckets.get(wy * world.width + wx);
                if (!bucket) continue;
                for (const witness of bucket) {
                  if (witness.id === thief.id || witness.id === victim.id || !witness.alive) continue;
                  adjustPeerTrust(witness, thief.id, -0.3, aliveSet);
                  recordMemory(
                    witness.memories,
                    {
                      kind: "social_event",
                      tick,
                      x: thief.x,
                      y: thief.y,
                      subjectId: thief.id,
                      valence: -0.6
                    },
                    nextMemoryId
                  );
                }
              }
            }
            events.push({
              type: "conflict",
              actorIds: [thief.id, victim.id],
              location: { x: thief.x, y: thief.y },
              summary: `${thief.id} stole ${stolen.toFixed(2)} food from ${victim.id}`,
              cause: `Scarcity theft (utility=${utility.toFixed(2)}, hunger=${thief.hunger.toFixed(0)})`
            });
            return true;
          };
          if (!trySteal(a, b)) {
            trySteal(b, a);
          }
          const trustAB = a.trust[b.id] ?? 0;
          const trustBA = b.trust[a.id] ?? 0;
          if (trustAB >= -0.1 && trustBA >= -0.1 && a.traits.cooperation > 0.3 && b.traits.cooperation > 0.3 && prng.chance(0.08)) {
            adjustPeerTrust(a, b.id, 0.08, aliveSet);
            adjustPeerTrust(b, a.id, 0.08, aliveSet);
          }
          const tryTeach = (teacher, learner) => {
            if (teacher.knownDiscoveries.length === 0) return;
            const learnerTrust = learner.trust[teacher.id] ?? 0;
            const teacherTrust = teacher.trust[learner.id] ?? 0;
            const effTrust = Math.max(learnerTrust, teacherTrust);
            if (effTrust < 0.3) return;
            const untaught = teacher.knownDiscoveries.filter(
              (s) => !learner.knownDiscoveries.includes(s)
            );
            if (untaught.length === 0) return;
            const prob = clamp(0.04 * effTrust * learner.traits.curiosity, 2e-3, 0.12);
            if (prng.chance(prob)) {
              const skill = prng.pick(untaught);
              learner.knownDiscoveries.push(skill);
              events.push({
                type: "discovery",
                actorIds: [learner.id, teacher.id],
                location: { x: learner.x, y: learner.y },
                summary: `${learner.id} learned ${skill} from ${teacher.id}`,
                cause: `transmitted_from:${teacher.id}`
              });
            }
          };
          tryTeach(a, b);
          tryTeach(b, a);
          const aAge = a.ageTicks / ticksPerYear;
          const bAge = b.ageTicks / ticksPerYear;
          const mutualTrust = Math.min(a.trust[b.id] ?? 0, b.trust[a.id] ?? 0);
          if (aAge >= 16 && aAge <= 45 && bAge >= 16 && bAge <= 45 && a.health >= 70 && b.health >= 70 && a.hunger <= 35 && b.hunger <= 35 && a.energy >= 40 && b.energy >= 40 && a.inventoryFood >= 1 && b.inventoryFood >= 1 && mutualTrust >= 0.25 && tick - a.lastBirthTick >= ticksPerYear * 2 && tick - b.lastBirthTick >= ticksPerYear * 2 && prng.chance(0.016)) {
            const contribA = Math.min(a.inventoryFood, 1);
            const contribB = Math.min(b.inventoryFood, 1);
            a.inventoryFood -= contribA;
            b.inventoryFood -= contribB;
            a.energy = clamp(a.energy - 25, 0, 100);
            b.energy = clamp(b.energy - 25, 0, 100);
            a.lastBirthTick = tick;
            b.lastBirthTick = tick;
            const childId = nextAgentId();
            const childGen = Math.max(a.generation, b.generation) + 1;
            const childTraits = {
              curiosity: clamp(
                (a.traits.curiosity + b.traits.curiosity) / 2 + prng.nextFloat(-0.08, 0.08),
                0,
                1
              ),
              cooperation: clamp(
                (a.traits.cooperation + b.traits.cooperation) / 2 + prng.nextFloat(-0.08, 0.08),
                0,
                1
              ),
              aggression: clamp(
                (a.traits.aggression + b.traits.aggression) / 2 + prng.nextFloat(-0.08, 0.08),
                0,
                1
              ),
              riskTolerance: clamp(
                (a.traits.riskTolerance + b.traits.riskTolerance) / 2 + prng.nextFloat(-0.08, 0.08),
                0,
                1
              )
            };
            const child = {
              id: childId,
              x: a.x,
              y: a.y,
              ageTicks: 0,
              generation: childGen,
              parentIds: [a.id, b.id],
              lastBirthTick: tick,
              lastTradeTick: -30,
              alive: true,
              hunger: 15,
              health: 95,
              energy: 90,
              currentAction: "idle",
              inventoryFood: contribA + contribB,
              inventoryWood: 0,
              inventoryStone: 0,
              tools: [],
              reputation: 0,
              trust: {},
              traits: childTraits,
              skills: createInitialSkills(prng, childTraits),
              actionCounts: createEmptyActionCounts(),
              usedSkillsThisSeason: createEmptyUsedSkills(),
              knownDiscoveries: [],
              memories: []
            };
            setPeerTrust(child, a.id, 0.55, aliveSet);
            setPeerTrust(child, b.id, 0.55, aliveSet);
            setPeerTrust(a, childId, 0.55, aliveSet);
            setPeerTrust(b, childId, 0.55, aliveSet);
            events.push({
              type: "birth",
              actorIds: [childId, a.id, b.id],
              location: { x: a.x, y: a.y },
              summary: `${childId} (gen ${childGen}) born to ${a.id} and ${b.id}`,
              cause: `Mutual trust (${mutualTrust.toFixed(2)}) and parental health/energy surplus`,
              newborn: child
            });
          }
        }
      }
    }
  }
  for (const agent of living) {
    if (!agent.alive) continue;
    const nearbyPeers = [];
    for (let dy = -PERCEPTION_RADIUS; dy <= PERCEPTION_RADIUS; dy++) {
      for (let dx = -PERCEPTION_RADIUS; dx <= PERCEPTION_RADIUS; dx++) {
        if (dx * dx + dy * dy > PERCEPTION_RADIUS * PERCEPTION_RADIUS) continue;
        const nx = agent.x + dx;
        const ny = agent.y + dy;
        if (nx < 0 || nx >= world.width || ny < 0 || ny >= world.height) continue;
        const bucket = buckets.get(ny * world.width + nx);
        if (!bucket) continue;
        for (const p of bucket) {
          if (p.id !== agent.id && p.alive) {
            nearbyPeers.push(p);
          }
        }
      }
    }
    let sum = 0;
    let count = 0;
    for (const peer of nearbyPeers) {
      if (agent.id in peer.trust) {
        sum += computeLocalReputation(peer, agent.id, nearbyPeers);
        count += 1;
      }
    }
    agent.reputation = count > 0 ? clamp(sum / count, -1, 1) : 0;
  }
  return events;
}

// src/sim/prng.ts
function createPRNG(seed) {
  let state = seed >>> 0 || 1;
  function next() {
    state = state + 1831565813 >>> 0;
    let t = Math.imul(state ^ state >>> 15, 1 | state);
    t = t + Math.imul(t ^ t >>> 7, 61 | t) ^ t;
    return ((t ^ t >>> 14) >>> 0) / 4294967296;
  }
  function nextInt(minInclusive, maxExclusive) {
    if (maxExclusive <= minInclusive) return minInclusive;
    return minInclusive + Math.floor(next() * (maxExclusive - minInclusive));
  }
  function nextFloat(min, max) {
    return min + next() * (max - min);
  }
  function chance(probability) {
    if (probability <= 0) return false;
    if (probability >= 1) return true;
    return next() < probability;
  }
  function pick(items) {
    if (items.length === 0) {
      throw new Error("Cannot pick from an empty array");
    }
    return items[nextInt(0, items.length)];
  }
  return {
    next,
    nextInt,
    nextFloat,
    chance,
    pick,
    getState: () => state,
    setState: (s) => {
      state = s >>> 0 || 1;
    }
  };
}

// src/sim/engine.ts
var SEASONS = ["spring", "summer", "autumn", "winter"];
var DEFAULT_WORLD_CONFIG = {
  seed: 42,
  width: 48,
  height: 32,
  initialFounders: 12,
  ticksPerSeason: 90
};
var SimulationEngine = class {
  config;
  prng;
  world;
  agents = [];
  history;
  tick = 0;
  nextAgentSeq = 1;
  nextMemorySeq = 1;
  nextToolSeq = 1;
  deathsStarvation = 0;
  deathsAge = 0;
  birthsCount = 0;
  sharesCount = 0;
  barterTradesCount = 0;
  theftsCount = 0;
  toolsCrafted = 0;
  toolsBroken = 0;
  agricultureEventsCount = 0;
  knowledgeLossesCount = 0;
  previousActiveSkills = [];
  constructor(config) {
    this.config = { ...DEFAULT_WORLD_CONFIG, ...config };
    this.prng = createPRNG(this.config.seed);
    this.world = createWorld(
      this.config.width,
      this.config.height,
      this.config.seed,
      this.prng
    );
    this.history = new HistoryLedger();
    this.spawnInitialFounders();
    this.recordCurrentTelemetry();
    this.saveAnnualKeyframe(0);
  }
  get ticksPerYear() {
    return this.config.ticksPerSeason * 4;
  }
  get currentYear() {
    return Math.floor(this.tick / this.ticksPerYear);
  }
  get currentSeason() {
    const seasonIdx = Math.floor(this.tick / this.config.ticksPerSeason) % SEASONS.length;
    return SEASONS[seasonIdx];
  }
  nextAgentId = () => {
    return `agent_${this.nextAgentSeq++}`;
  };
  nextMemoryId = () => {
    return `mem_${this.nextMemorySeq++}`;
  };
  nextToolId = () => {
    return `tool_${this.nextToolSeq++}`;
  };
  spawnInitialFounders() {
    const candidates = this.world.tiles.filter(
      (t) => t.continent === "A" && isWalkableBiome(t.biome) && (t.biome === "river_valley" || t.biome === "grassland" || t.biome === "coast")
    );
    const pool = candidates.length > 0 ? candidates : this.world.tiles.filter((t) => isWalkableBiome(t.biome));
    if (pool.length === 0) {
      throw new Error("World generated with zero walkable tiles");
    }
    const anchor = this.prng.pick(pool);
    const nearby = pool.filter(
      (t) => Math.abs(t.x - anchor.x) <= 6 && Math.abs(t.y - anchor.y) <= 6
    );
    const spawnPool = nearby.length >= 4 ? nearby : pool;
    for (let i = 0; i < this.config.initialFounders; i++) {
      const tile = this.prng.pick(spawnPool);
      const ageYears = this.prng.nextInt(22, 34);
      const agent = createAgent(
        this.nextAgentId(),
        tile.x,
        tile.y,
        this.prng,
        ageYears,
        this.ticksPerYear,
        1,
        []
      );
      tile.discovered = true;
      this.world.ledger.initialFood += agent.inventoryFood;
      this.agents.push(agent);
    }
  }
  saveAnnualKeyframe(year) {
    this.history.saveKeyframe({
      year,
      tick: this.tick,
      prngState: this.prng.getState(),
      nextAgentSeq: this.nextAgentSeq,
      nextEventSeq: this.history.nextEventSeq,
      nextMemorySeq: this.nextMemorySeq,
      nextToolSeq: this.nextToolSeq,
      deathsStarvation: this.deathsStarvation,
      deathsAge: this.deathsAge,
      birthsCount: this.birthsCount,
      sharesCount: this.sharesCount,
      barterTradesCount: this.barterTradesCount,
      theftsCount: this.theftsCount,
      toolsCrafted: this.toolsCrafted,
      toolsBroken: this.toolsBroken,
      agricultureEventsCount: this.agricultureEventsCount,
      knowledgeLossesCount: this.knowledgeLossesCount,
      previousActiveSkills: this.previousActiveSkills,
      world: this.world,
      agents: this.agents,
      eventsLength: this.history.events.length,
      telemetryLength: this.history.telemetry.length
    });
  }
  recordCurrentTelemetry() {
    const living = this.agents.filter((a) => a.alive);
    const totalFoodStock = this.world.tiles.reduce((s, t) => s + t.foodStock, 0);
    const totalWoodStock = this.world.tiles.reduce((s, t) => s + t.woodStock, 0);
    const totalStoneStock = this.world.tiles.reduce((s, t) => s + t.stoneStock, 0);
    let cultivatedTilesCount = 0;
    let soilSum = 0;
    let soilCount = 0;
    for (const tile of this.world.tiles) {
      if (tile.cultivation >= 0.15) cultivatedTilesCount += 1;
      if (tile.baseMaxFoodStock > 0) {
        soilSum += tile.soilFertility;
        soilCount += 1;
      }
    }
    const avgSoilFertility = soilCount > 0 ? soilSum / soilCount : 0;
    const avgHealth = living.length > 0 ? living.reduce((s, a) => s + a.health, 0) / living.length : 0;
    const avgGeneration = living.length > 0 ? living.reduce((s, a) => s + a.generation, 0) / living.length : 0;
    const activeKnowledgeTypes = getActiveKnowledgeTypes(this.agents);
    this.history.recordTelemetry({
      year: this.currentYear,
      season: this.currentSeason,
      population: living.length,
      totalFoodStock: Number(totalFoodStock.toFixed(2)),
      totalWoodStock: Number(totalWoodStock.toFixed(2)),
      totalStoneStock: Number(totalStoneStock.toFixed(2)),
      avgHealth: Number(avgHealth.toFixed(2)),
      deathsStarvation: this.deathsStarvation,
      deathsAge: this.deathsAge,
      discoveriesCount: activeKnowledgeTypes.length,
      births: this.birthsCount,
      avgGeneration: Number(avgGeneration.toFixed(2)),
      activeKnowledgeTypes,
      sharesCount: this.sharesCount,
      barterTradesCount: this.barterTradesCount,
      theftsCount: this.theftsCount,
      cultivatedTilesCount,
      avgSoilFertility: Number(avgSoilFertility.toFixed(3)),
      toolsCrafted: this.toolsCrafted,
      toolsBroken: this.toolsBroken,
      specializationIndex: Number(computeSpecializationIndex(this.agents).toFixed(3))
    });
  }
  step(ticks = 1) {
    const steps = Math.max(0, Math.floor(ticks));
    for (let s = 0; s < steps; s++) {
      this.stepSingleTick();
    }
  }
  stepSingleTick() {
    const prevSeason = this.currentSeason;
    const prevYear = this.currentYear;
    this.tick += 1;
    const year = this.currentYear;
    const season = this.currentSeason;
    stepWorldEcology(this.world, season);
    for (const agent of this.agents) {
      if (!agent.alive) continue;
      const outcome = stepAgentBiologyAndUtility(
        agent,
        this.world,
        season,
        this.tick,
        this.ticksPerYear,
        this.prng,
        this.nextMemoryId,
        this.nextToolId
      );
      if (outcome.discovery) {
        this.history.recordEvent({
          tick: this.tick,
          year,
          season,
          type: "discovery",
          actorIds: [agent.id],
          location: { x: agent.x, y: agent.y },
          summary: `${agent.id} discovered ${outcome.discovery.name}`,
          cause: outcome.discovery.cause
        });
      }
      if (outcome.craftedTool) {
        this.toolsCrafted += 1;
        this.history.recordEvent({
          tick: this.tick,
          year,
          season,
          type: "craft",
          actorIds: [agent.id],
          location: { x: agent.x, y: agent.y },
          summary: `${agent.id} crafted ${outcome.craftedTool.tool.kind}`,
          cause: `material_craft: wood=${outcome.craftedTool.tool.woodCost}, stone=${outcome.craftedTool.tool.stoneCost}`
        });
      }
      if (outcome.brokenTools) {
        this.toolsBroken += outcome.brokenTools.length;
      }
      if (outcome.agricultureEvent) {
        this.agricultureEventsCount += 1;
        this.history.recordEvent({
          tick: this.tick,
          year,
          season,
          type: "agriculture",
          actorIds: [agent.id],
          location: {
            x: outcome.agricultureEvent.x,
            y: outcome.agricultureEvent.y
          },
          summary: `${agent.id} established cultivated plot at (${outcome.agricultureEvent.x}, ${outcome.agricultureEvent.y})`,
          cause: `emergent_cultivation: cultivation=${outcome.agricultureEvent.cultivation.toFixed(2)}, sown=${outcome.agricultureEvent.sown.toFixed(2)}`
        });
      }
      if (outcome.died) {
        if (outcome.died.cause === "starvation") this.deathsStarvation += 1;
        if (outcome.died.cause === "old_age") this.deathsAge += 1;
        this.history.recordEvent({
          tick: this.tick,
          year,
          season,
          type: "death",
          actorIds: [agent.id],
          location: { x: agent.x, y: agent.y },
          summary: `${agent.id} died (${outcome.died.cause})`,
          cause: outcome.died.cause
        });
      }
    }
    const interactionEvents = resolveLocalInteractions(
      this.agents,
      this.world,
      season,
      this.tick,
      this.prng,
      this.nextAgentId,
      this.nextMemoryId,
      this.ticksPerYear
    );
    for (const evt of interactionEvents) {
      if (evt.newborn) {
        this.agents.push(evt.newborn);
        this.birthsCount += 1;
      }
      if (evt.type === "trade") {
        if (evt.isBarter) {
          this.barterTradesCount += 1;
        } else {
          this.sharesCount += 1;
        }
      }
      if (evt.type === "conflict") this.theftsCount += 1;
      this.history.recordEvent({
        tick: this.tick,
        year,
        season,
        type: evt.type,
        actorIds: evt.actorIds,
        location: evt.location,
        summary: evt.summary,
        cause: evt.cause
      });
    }
    const currentSkills = getActiveKnowledgeTypes(this.agents);
    for (const prevSkill of this.previousActiveSkills) {
      if (!currentSkills.includes(prevSkill)) {
        this.knowledgeLossesCount += 1;
      }
    }
    this.previousActiveSkills = currentSkills;
    if (season !== prevSeason) {
      for (const agent of this.agents) {
        if (agent.alive) {
          decayUnusedSkills(agent.skills, agent.usedSkillsThisSeason);
        }
      }
      this.recordCurrentTelemetry();
    }
    if (year !== prevYear) {
      this.saveAnnualKeyframe(year);
    }
  }
  getSnapshot() {
    return {
      seed: this.config.seed,
      tick: this.tick,
      year: this.currentYear,
      season: this.currentSeason,
      width: this.world.width,
      height: this.world.height,
      tiles: this.world.tiles.map((t) => ({
        x: t.x,
        y: t.y,
        biome: t.biome,
        continent: t.continent,
        discovered: t.discovered,
        foodStock: Number(t.foodStock.toFixed(3)),
        maxFoodStock: Number(t.maxFoodStock.toFixed(3)),
        woodStock: Number(t.woodStock.toFixed(3)),
        stoneStock: Number(t.stoneStock.toFixed(3)),
        plantedSeeds: Number(t.plantedSeeds.toFixed(3)),
        cultivation: Number(t.cultivation.toFixed(3)),
        soilFertility: Number(t.soilFertility.toFixed(3))
      })),
      agents: this.agents.map((a) => toAgentSnapshot(a, this.ticksPerYear)),
      recentEvents: this.history.events.slice(-50),
      telemetry: [...this.history.telemetry],
      availableKeyframeYears: this.history.getAvailableKeyframeYears()
    };
  }
  getEvents(sinceTick = 0) {
    return this.history.events.filter((e) => e.tick >= sinceTick);
  }
  rewindToYear(year) {
    const frame = this.history.keyframes.get(year);
    if (!frame) return false;
    this.tick = frame.tick;
    this.prng.setState(frame.prngState);
    this.nextAgentSeq = frame.nextAgentSeq;
    this.history.nextEventSeq = frame.nextEventSeq;
    this.nextMemorySeq = frame.nextMemorySeq;
    this.nextToolSeq = frame.nextToolSeq;
    this.deathsStarvation = frame.deathsStarvation;
    this.deathsAge = frame.deathsAge;
    this.birthsCount = frame.birthsCount;
    this.sharesCount = frame.sharesCount;
    this.barterTradesCount = frame.barterTradesCount;
    this.theftsCount = frame.theftsCount;
    this.toolsCrafted = frame.toolsCrafted;
    this.toolsBroken = frame.toolsBroken;
    this.agricultureEventsCount = frame.agricultureEventsCount;
    this.knowledgeLossesCount = frame.knowledgeLossesCount;
    this.previousActiveSkills = [...frame.previousActiveSkills];
    this.world = cloneWorldState(frame.world);
    this.agents = cloneAgents(frame.agents);
    this.history.events.length = frame.eventsLength;
    this.history.telemetry.length = frame.telemetryLength;
    for (const ky of this.history.keyframes.keys()) {
      if (ky > year) {
        this.history.keyframes.delete(ky);
      }
    }
    return true;
  }
  applyCatalyst(type) {
    this.world.activeCatalyst = {
      type,
      remainingTicks: this.config.ticksPerSeason
    };
    const living = this.agents.filter((a) => a.alive);
    const loc = living.length > 0 ? { x: living[0].x, y: living[0].y } : {
      x: Math.floor(this.world.width / 2),
      y: Math.floor(this.world.height / 2)
    };
    this.history.recordEvent({
      tick: this.tick,
      year: this.currentYear,
      season: this.currentSeason,
      type: "catalyst",
      actorIds: [],
      location: loc,
      summary: `Environmental catalyst triggered: ${type}`,
      cause: `User/scenario catalyst ${type} applied for ${this.config.ticksPerSeason} ticks`
    });
  }
  exportStateJson() {
    return JSON.stringify(this.getSnapshot());
  }
  /**
   * Internal conservation readout for Milestone 1 & 2 invariant verification.
   */
  getResourceConservationTotals() {
    const worldFood = this.world.tiles.reduce((s, t) => s + t.foodStock, 0);
    const agentFood = this.agents.reduce((s, a) => s + a.inventoryFood, 0);
    return {
      ledger: { ...this.world.ledger },
      worldFood,
      agentFood
    };
  }
  /**
   * Internal multi-resource conservation readout for Milestone 3 verification.
   */
  getMultiResourceConservationTotals() {
    const l = this.world.ledger;
    const worldFood = this.world.tiles.reduce((s, t) => s + t.foodStock, 0);
    const worldWood = this.world.tiles.reduce((s, t) => s + t.woodStock, 0);
    const worldStone = this.world.tiles.reduce((s, t) => s + t.stoneStock, 0);
    const worldSeeds = this.world.tiles.reduce((s, t) => s + t.plantedSeeds, 0);
    const agentFood = this.agents.reduce((s, a) => s + a.inventoryFood, 0);
    const agentWood = this.agents.reduce((s, a) => s + a.inventoryWood, 0);
    const agentStone = this.agents.reduce((s, a) => s + a.inventoryStone, 0);
    const totalTools = this.agents.reduce((s, a) => s + a.tools.length, 0);
    const foodActual = worldFood + agentFood;
    const foodExpected = l.initialFood + l.regeneratedFood - l.consumedFood - l.decayedFood;
    const woodActual = worldWood + agentWood;
    const woodExpected = l.initialWood + l.regeneratedWood - l.consumedWood - l.decayedWood;
    const stoneActual = worldStone + agentStone;
    const stoneExpected = l.initialStone - l.consumedStone;
    const seedsExpected = l.seedsDropped + l.seedsSown - l.seedsSprouted - l.seedsLost;
    const toolsExpected = this.toolsCrafted - this.toolsBroken;
    return {
      ledger: { ...l },
      food: { actual: foodActual, expected: foodExpected, delta: foodActual - foodExpected },
      wood: { actual: woodActual, expected: woodExpected, delta: woodActual - woodExpected },
      stone: { actual: stoneActual, expected: stoneExpected, delta: stoneActual - stoneExpected },
      seeds: { actual: worldSeeds, expected: seedsExpected, delta: worldSeeds - seedsExpected },
      tools: { actual: totalTools, expected: toolsExpected, delta: totalTools - toolsExpected }
    };
  }
  getKnowledgeLossesCount() {
    return this.knowledgeLossesCount;
  }
  getInternalAgents() {
    return this.agents;
  }
};
export {
  DEFAULT_WORLD_CONFIG,
  SimulationEngine
};
//# sourceMappingURL=engine.js.map
