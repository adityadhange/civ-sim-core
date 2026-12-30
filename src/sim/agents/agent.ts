import type { AgentSnapshot, Season } from '../contract.js';
import type { PRNG } from '../prng.js';
import {
  biomeBaseFertility,
  getTile,
  isFertileBiome,
  isWalkableBiome,
  MAX_PLANTED_SEEDS,
  recomputeTileMaxFoodStock,
  type TileState,
  type WorldState,
} from '../world/world.js';
import {
  decayMemories,
  findStrongestCropPlotMemory,
  findStrongestResourceMemory,
  hasRecentHazardAt,
  recordMemory,
  type MemoryEntry,
} from './memory.js';
import {
  createEmptyActionCounts,
  createEmptyUsedSkills,
  createInitialSkills,
  derivePrimaryFocus,
  recordSkillPractice,
  type AgentSkills,
  type UsedSkillsFlags,
} from './skills.js';
import {
  applyToolWear,
  canCraftTool,
  computeAvgToolDurability,
  craftToolItem,
  findBestToolFor,
  MAX_INVENTORY_STONE,
  MAX_INVENTORY_WOOD,
  TOOL_RECIPES,
  type ToolItem,
  type ToolKind,
} from './tools.js';

export const PERCEPTION_RADIUS = 4;
export const BASE_MAX_INVENTORY_FOOD = 8.0;
export const MAX_TRUST_PEERS = 40;

export const SKILL_RIVER_FORAGING = 'river_foraging';
export const SKILL_WINTER_CACHING = 'winter_caching';
export const SKILL_COASTAL_SCOUTING = 'coastal_scouting';
export const SKILL_AGRICULTURE_TEND = 'agriculture_tend';

export interface AgentState {
  id: string;
  x: number;
  y: number;
  ageTicks: number;
  generation: number;
  parentIds: string[];
  lastBirthTick: number;
  lastTradeTick: number;
  alive: boolean;
  hunger: number; // 0..100
  health: number; // 0..100
  energy: number; // 0..100
  currentAction: string;
  inventoryFood: number;
  inventoryWood: number;
  inventoryStone: number;
  tools: ToolItem[];
  reputation: number; // [-1, 1]
  trust: Record<string, number>; // [-1, 1], max 40 peers
  traits: {
    curiosity: number;
    cooperation: number;
    aggression: number;
    riskTolerance: number;
  };
  skills: AgentSkills;
  actionCounts: AgentSkills;
  usedSkillsThisSeason: UsedSkillsFlags;
  knownDiscoveries: string[];
  memories: MemoryEntry[];
  deathCause?: 'starvation' | 'old_age' | 'conflict';
}

export function clamp(val: number, min: number, max: number): number {
  if (!Number.isFinite(val)) return min;
  return Math.max(min, Math.min(max, val));
}

export function getMaxInventoryFood(agent: Pick<AgentState, 'knownDiscoveries'>): number {
  return (
    BASE_MAX_INVENTORY_FOOD +
    (agent.knownDiscoveries.includes(SKILL_WINTER_CACHING) ? 2.0 : 0)
  );
}

export function setPeerTrust(
  agent: AgentState,
  peerId: string,
  newValue: number,
  aliveSet?: ReadonlySet<string>
): void {
  const clamped = clamp(newValue, -1, 1);
  if (!(peerId in agent.trust) && Object.keys(agent.trust).length >= MAX_TRUST_PEERS) {
    let victimKey: string | null = null;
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

export function adjustPeerTrust(
  agent: AgentState,
  peerId: string,
  delta: number,
  aliveSet?: ReadonlySet<string>
): void {
  const current = agent.trust[peerId] ?? 0;
  setPeerTrust(agent, peerId, current + delta, aliveSet);
}

export function createAgent(
  id: string,
  x: number,
  y: number,
  prng: PRNG,
  ageYears = 18,
  ticksPerYear = 360,
  generation = 1,
  parentIds: string[] = []
): AgentState {
  const traits = {
    curiosity: prng.nextFloat(0.15, 0.95),
    cooperation: prng.nextFloat(0.15, 0.95),
    aggression: prng.nextFloat(0.05, 0.75),
    riskTolerance: prng.nextFloat(0.1, 0.9),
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
    currentAction: 'idle',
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
    memories: [],
  };
}

export function toAgentSnapshot(agent: AgentState, ticksPerYear: number): AgentSnapshot {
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
      riskTolerance: Number(agent.traits.riskTolerance.toFixed(3)),
    },
    skills: {
      foraging: Number(agent.skills.foraging.toFixed(3)),
      woodcutting: Number(agent.skills.woodcutting.toFixed(3)),
      mining: Number(agent.skills.mining.toFixed(3)),
      crafting: Number(agent.skills.crafting.toFixed(3)),
      farming: Number(agent.skills.farming.toFixed(3)),
    },
    primaryFocus: derivePrimaryFocus(agent.skills),
    knownDiscoveries: [...agent.knownDiscoveries],
    generation: agent.generation,
    parentIds: [...agent.parentIds],
    reputation: Number(agent.reputation.toFixed(3)),
    memoryCount: agent.memories.length,
  };
}

export function getAgentPerceptionRadius(
  world: WorldState,
  agent: AgentState
): number {
  const currentTile = getTile(world, agent.x, agent.y);
  const coastBonus =
    currentTile?.biome === 'coast' &&
    agent.knownDiscoveries.includes(SKILL_COASTAL_SCOUTING)
      ? 1
      : 0;
  return PERCEPTION_RADIUS + coastBonus;
}

export function perceiveLocalTiles(world: WorldState, agent: AgentState): TileState[] {
  const radius = getAgentPerceptionRadius(world, agent);
  const visible: TileState[] = [];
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

export function updateAgentMemoryFromPerception(
  agent: AgentState,
  visibleTiles: TileState[],
  tick: number,
  nextMemoryId: () => string
): void {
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
          kind: 'resource_site',
          tick,
          x: tile.x,
          y: tile.y,
          valence,
        },
        nextMemoryId
      );
    }

    if (
      isFertileBiome(tile.biome) &&
      (tile.plantedSeeds >= 0.05 || tile.cultivation >= 0.08)
    ) {
      const baseFert = Math.max(0.1, biomeBaseFertility(tile.biome));
      const valence = clamp(
        0.25 + tile.cultivation * 0.5 + (tile.soilFertility / baseFert) * 0.25,
        0.2,
        1.0
      );
      recordMemory(
        agent.memories,
        {
          kind: 'crop_plot',
          tick,
          x: tile.x,
          y: tile.y,
          valence,
        },
        nextMemoryId
      );
    }
  }
}

function tryAccidentalSeedDrop(
  agent: AgentState,
  tile: TileState | undefined,
  world: WorldState,
  prng: PRNG
): void {
  if (!tile || !isFertileBiome(tile.biome)) return;
  if (agent.inventoryFood < 3.2 || tile.plantedSeeds >= MAX_PLANTED_SEEDS) return;
  const prob = tile.plantedSeeds === 0 ? 0.015 : 0.008;
  if (!prng.chance(prob)) return;

  const seedCap = Math.max(0, MAX_PLANTED_SEEDS - tile.plantedSeeds);
  const drop = Math.min(0.15, seedCap, agent.inventoryFood);
  if (drop > 0.001) {
    agent.inventoryFood -= drop;
    world.ledger.decayedFood += drop;
    tile.plantedSeeds += drop;
    world.ledger.seedsDropped += drop;
  }
}

function selectCraftCandidate(
  agent: AgentState,
  currentTile: TileState | undefined
): ToolKind | null {
  if (agent.tools.length >= 1 && agent.inventoryWood < 1.8) {
    return null;
  }

  const hasHoe = agent.tools.some((t) => t.kind === 'digging_hoe' && t.durability > 0);
  const hasBlade = agent.tools.some((t) => t.kind === 'stone_blade' && t.durability > 0);
  const hasStick = agent.tools.some((t) => t.kind === 'foraging_stick' && t.durability > 0);
  const nearFertile = currentTile ? isFertileBiome(currentTile.biome) : false;

  const order: ToolKind[] = nearFertile
    ? ['digging_hoe', 'stone_blade', 'foraging_stick']
    : ['stone_blade', 'foraging_stick', 'digging_hoe'];

  for (const kind of order) {
    const alreadyHas =
      (kind === 'digging_hoe' && hasHoe) ||
      (kind === 'stone_blade' && hasBlade) ||
      (kind === 'foraging_stick' && hasStick);
    if (
      !alreadyHas &&
      canCraftTool(agent.inventoryWood, agent.inventoryStone, agent.tools, kind)
    ) {
      return kind;
    }
  }

  return null;
}

function stepToward(
  world: WorldState,
  agent: AgentState,
  targetX: number,
  targetY: number,
  prng: PRNG
): boolean {
  const dx = Math.sign(targetX - agent.x);
  const dy = Math.sign(targetY - agent.y);
  const candidates: Array<{ x: number; y: number }> = [];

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

  const neighbors: TileState[] = [];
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

export interface AgentTickOutcome {
  discovery?: { name: string; cause: string };
  died?: { cause: 'starvation' | 'old_age' | 'conflict' };
  craftedTool?: { tool: ToolItem };
  brokenTools?: ToolItem[];
  agricultureEvent?: { x: number; y: number; cultivation: number; sown: number };
}

export function stepAgentBiologyAndUtility(
  agent: AgentState,
  world: WorldState,
  season: Season,
  tick: number,
  ticksPerYear: number,
  prng: PRNG,
  nextMemoryId: () => string,
  nextToolId: () => string = () => `tool_tmp_${tick}`
): AgentTickOutcome {
  const outcome: AgentTickOutcome = {};
  if (!agent.alive) return outcome;

  agent.ageTicks += 1;
  const maxInv = getMaxInventoryFood(agent);

  // Winter increases metabolic cost
  const winterPenalty = season === 'winter' ? 1.85 : 1.0;
  agent.hunger = clamp(agent.hunger + 1.15 * winterPenalty, 0, 100);
  agent.energy = clamp(agent.energy - 0.3, 0, 100);

  // winter_caching halves carried-food spoilage
  if (agent.inventoryFood > 0) {
    const spoilageRate = agent.knownDiscoveries.includes(SKILL_WINTER_CACHING)
      ? 0.00125
      : 0.0025;
    const spoiled = Math.min(agent.inventoryFood, agent.inventoryFood * spoilageRate);
    agent.inventoryFood = clamp(agent.inventoryFood - spoiled, 0, maxInv);
    world.ledger.decayedFood += spoiled;
  }

  // Perceive local surroundings & update bounded decaying memory
  const visibleTiles = perceiveLocalTiles(world, agent);
  updateAgentMemoryFromPerception(agent, visibleTiles, tick, nextMemoryId);
  const currentTile = getTile(world, agent.x, agent.y);

  // Utility AI scoring (Maslow hierarchy: food security gates non-food labor)
  const foodSecure = agent.hunger < 48 && agent.inventoryFood >= 3.8;
  const autumnCaution = season === 'autumn' && agent.inventoryFood < 6.0 ? 0.2 : 1.0;

  const eatScore = agent.inventoryFood > 0.2 ? (agent.hunger / 100) * 1.45 : 0;
  const restScore =
    ((100 - agent.energy) / 100) * 1.15 + (agent.health < 60 ? 0.25 : 0);
  const forageHereScore =
    currentTile && currentTile.foodStock > 0.3 && agent.inventoryFood < maxInv
      ? Math.min(1, currentTile.foodStock / 10) *
        (0.5 + (1 - agent.inventoryFood / maxInv) * 0.7) *
        (1 + 0.55 * agent.skills.foraging)
      : 0;
  const moveScore =
    0.35 +
    (currentTile && currentTile.foodStock < 1.5 ? 0.5 : 0) +
    agent.traits.curiosity * 0.25;

  const gatherWoodScore =
    foodSecure &&
    currentTile &&
    currentTile.woodStock >= 0.4 &&
    agent.inventoryWood < MAX_INVENTORY_WOOD
      ? ((1 - agent.inventoryWood / MAX_INVENTORY_WOOD) * 0.65 +
          (agent.tools.length === 0 ? 0.35 : 0.08)) *
        (1 + 0.55 * agent.skills.woodcutting) *
        (season === 'winter' ? 0.25 : 1.0) *
        autumnCaution
      : 0;

  const gatherStoneScore =
    foodSecure &&
    currentTile &&
    currentTile.stoneStock >= 0.4 &&
    agent.inventoryStone < MAX_INVENTORY_STONE
      ? ((1 - agent.inventoryStone / MAX_INVENTORY_STONE) * 0.62 +
          (agent.inventoryWood >= 0.8 && agent.tools.length < 2 ? 0.38 : 0.08)) *
        (1 + 0.55 * agent.skills.mining) *
        (season === 'winter' ? 0.2 : 1.0) *
        autumnCaution
      : 0;

  const craftCandidate = foodSecure ? selectCraftCandidate(agent, currentTile) : null;
  const craftToolScore =
    craftCandidate !== null
      ? (agent.tools.length === 0 ? 0.92 : 0.22) *
        (1 + 0.55 * agent.skills.crafting) *
        autumnCaution
      : 0;

  const hasCropKnowledge =
    agent.knownDiscoveries.includes(SKILL_AGRICULTURE_TEND) ||
    findStrongestCropPlotMemory(agent.memories) !== null;
  const hasNearbyCropPlotMemory = agent.memories.some(
    (m) =>
      m.kind === 'crop_plot' &&
      currentTile &&
      Math.abs(m.x - currentTile.x) + Math.abs(m.y - currentTile.y) <= PERCEPTION_RADIUS * 2
  );
  const tileStarted =
    currentTile !== undefined &&
    (currentTile.plantedSeeds >= 0.05 || currentTile.cultivation >= 0.05);
  const canStartNewPlot =
    currentTile !== undefined &&
    agent.inventoryFood >= 4.5 &&
    !hasNearbyCropPlotMemory &&
    currentTile.soilFertility >= 0.75 * biomeBaseFertility(currentTile.biome) &&
    currentTile.foodStock < currentTile.maxFoodStock * 0.85;
  const hasHoe = agent.tools.some((t) => t.kind === 'digging_hoe');
  const tendPlotScore =
    foodSecure &&
    season !== 'winter' &&
    currentTile &&
    isFertileBiome(currentTile.biome) &&
    currentTile.cultivation < 0.98 &&
    (tileStarted || (canStartNewPlot && (hasCropKnowledge || agent.traits.curiosity > 0.45)))
      ? (0.5 +
          (currentTile.cultivation < 0.4 ? 0.34 : 0.12) +
          (hasHoe ? 0.18 : 0) +
          agent.traits.curiosity * 0.14) *
        (1 + 0.55 * agent.skills.farming) *
        autumnCaution
      : 0;

  // Select highest-utility action
  type ActionChoice =
    | 'eat'
    | 'rest'
    | 'forage'
    | 'gather_wood'
    | 'gather_stone'
    | 'craft_tool'
    | 'tend_plot'
    | 'explore';

  let bestAction: ActionChoice = 'explore';
  let bestUtility = moveScore;

  if (eatScore > 0.25 && eatScore >= bestUtility) {
    bestAction = 'eat';
    bestUtility = eatScore;
  }
  if (restScore > bestUtility && agent.energy < 85) {
    bestAction = 'rest';
    bestUtility = restScore;
  }
  if (
    forageHereScore > bestUtility &&
    currentTile &&
    currentTile.foodStock > 0.1
  ) {
    bestAction = 'forage';
    bestUtility = forageHereScore;
  }
  if (gatherWoodScore > bestUtility && currentTile && currentTile.woodStock >= 0.1) {
    bestAction = 'gather_wood';
    bestUtility = gatherWoodScore;
  }
  if (gatherStoneScore > bestUtility && currentTile && currentTile.stoneStock >= 0.1) {
    bestAction = 'gather_stone';
    bestUtility = gatherStoneScore;
  }
  if (craftToolScore > bestUtility && craftCandidate !== null) {
    bestAction = 'craft_tool';
    bestUtility = craftToolScore;
  }
  if (tendPlotScore > bestUtility && currentTile) {
    bestAction = 'tend_plot';
    bestUtility = tendPlotScore;
  }

  const recordBreak = (tool: ToolItem): void => {
    if (!outcome.brokenTools) outcome.brokenTools = [];
    outcome.brokenTools.push(tool);
  };

  if (bestAction === 'eat') {
    agent.currentAction = 'eat';
    const needed = Math.min(agent.inventoryFood, (agent.hunger / 100) * 2.2 + 0.5);
    const consumed = Math.min(agent.inventoryFood, Math.max(0, needed));
    agent.inventoryFood -= consumed;
    world.ledger.consumedFood += consumed;
    agent.hunger = clamp(agent.hunger - consumed * 11.8, 0, 100);
    if (agent.hunger < 40) {
      agent.health = clamp(agent.health + 0.4, 0, 100);
    }
    tryAccidentalSeedDrop(agent, currentTile, world, prng);
  } else if (bestAction === 'rest') {
    agent.currentAction = 'rest';
    agent.energy = clamp(agent.energy + 1.8, 0, 100);
    if (agent.hunger < 55) {
      agent.health = clamp(agent.health + 0.3, 0, 100);
    }
  } else if (bestAction === 'forage' && currentTile) {
    agent.currentAction = 'forage';
    const riverBonus =
      currentTile.biome === 'river_valley' &&
      agent.knownDiscoveries.includes(SKILL_RIVER_FORAGING)
        ? 1.25
        : 1.0;
    const tool = findBestToolFor(agent.tools, ['foraging_stick', 'stone_blade']);
    const toolBonus =
      tool?.kind === 'foraging_stick'
        ? 1.25
        : tool?.kind === 'stone_blade'
          ? 1.2
          : 1.0;
    const skillBonus = 1 + 0.4 * agent.skills.foraging;
    const winterForage = season === 'winter' ? 0.18 : 1.0;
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
        'foraging',
        agent.traits.curiosity
      );
      tryAccidentalSeedDrop(agent, currentTile, world, prng);
    }
  } else if (bestAction === 'gather_wood' && currentTile) {
    agent.currentAction = 'gather_wood';
    const tool = findBestToolFor(agent.tools, ['stone_blade']);
    const toolBonus = tool ? 1.4 : 1.0;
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
        'woodcutting',
        agent.traits.curiosity
      );
    }
  } else if (bestAction === 'gather_stone' && currentTile) {
    agent.currentAction = 'gather_stone';
    const tool = findBestToolFor(agent.tools, ['stone_blade']);
    const toolBonus = tool ? 1.2 : 1.0;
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
        'mining',
        agent.traits.curiosity
      );
    }
  } else if (bestAction === 'craft_tool' && craftCandidate !== null) {
    agent.currentAction = 'craft_tool';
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
      'crafting',
      agent.traits.curiosity
    );
    outcome.craftedTool = { tool: crafted };
  } else if (bestAction === 'tend_plot' && currentTile) {
    agent.currentAction = 'tend_plot';
    const prevCultivation = currentTile.cultivation;
    let sown = 0;

    if (agent.inventoryFood >= 4.5 && currentTile.plantedSeeds < 1.2) {
      const seedCap = Math.max(0, MAX_PLANTED_SEEDS - currentTile.plantedSeeds);
      sown = Math.min(0.25, seedCap, agent.inventoryFood);
      if (sown > 0.001) {
        agent.inventoryFood -= sown;
        world.ledger.consumedFood += sown;
        currentTile.plantedSeeds += sown;
        world.ledger.seedsSown += sown;
      }
    }

    const tool = findBestToolFor(agent.tools, ['digging_hoe']);
    const hoeBonus = tool ? 1.6 : 1.0;
    const skillKnowBonus = agent.knownDiscoveries.includes(SKILL_AGRICULTURE_TEND)
      ? 1.3
      : 1.0;
    const farmingBonus = 1 + 0.5 * agent.skills.farming;
    currentTile.cultivation = Math.min(
      1.0,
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
      'farming',
      agent.traits.curiosity
    );
    recordMemory(
      agent.memories,
      {
        kind: 'crop_plot',
        tick,
        x: currentTile.x,
        y: currentTile.y,
        valence: clamp(0.4 + currentTile.cultivation * 0.6, 0.4, 1.0),
      },
      nextMemoryId
    );

    if (prevCultivation < 0.2 && currentTile.cultivation >= 0.2) {
      outcome.agricultureEvent = {
        x: currentTile.x,
        y: currentTile.y,
        cultivation: currentTile.cultivation,
        sown,
      };
    }
  } else {
    agent.currentAction = 'explore';
    let target: { x: number; y: number } | null = null;
    let bestScore = -1;
    const starving = agent.hunger >= 75;

    // Well-fed agents may return to remembered crop plots
    if (!starving && season !== 'winter' && agent.inventoryFood >= 3.5 && agent.hunger < 45) {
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
    const coastCost =
      postTile?.biome === 'coast' &&
      agent.knownDiscoveries.includes(SKILL_COASTAL_SCOUTING)
        ? 0.22
        : 0.45;
    agent.energy = clamp(agent.energy - coastCost, 0, 100);
  }

  // Emergency auto-eat if critically hungry and carrying food
  if (agent.hunger >= 78 && agent.inventoryFood > 0.1) {
    const consumed = Math.min(agent.inventoryFood, 1.5);
    agent.inventoryFood -= consumed;
    world.ledger.consumedFood += consumed;
    agent.hunger = clamp(agent.hunger - consumed * 11.8, 0, 100);
  }

  // Independent skill discovery (strictly per-agent, no global unlocks)
  const tileAfter = getTile(world, agent.x, agent.y);
  if (
    agent.currentAction === 'forage' &&
    tileAfter?.biome === 'river_valley' &&
    !agent.knownDiscoveries.includes(SKILL_RIVER_FORAGING) &&
    prng.chance(0.004 * agent.traits.curiosity)
  ) {
    agent.knownDiscoveries.push(SKILL_RIVER_FORAGING);
    outcome.discovery = { name: SKILL_RIVER_FORAGING, cause: 'experimentation' };
  } else if (
    (season === 'autumn' || season === 'winter') &&
    agent.inventoryFood >= 2.5 &&
    !agent.knownDiscoveries.includes(SKILL_WINTER_CACHING) &&
    prng.chance(0.003 * agent.traits.curiosity)
  ) {
    agent.knownDiscoveries.push(SKILL_WINTER_CACHING);
    outcome.discovery = { name: SKILL_WINTER_CACHING, cause: 'experimentation' };
  } else if (
    agent.currentAction === 'explore' &&
    tileAfter?.biome === 'coast' &&
    !agent.knownDiscoveries.includes(SKILL_COASTAL_SCOUTING) &&
    prng.chance(0.004 * agent.traits.curiosity)
  ) {
    agent.knownDiscoveries.push(SKILL_COASTAL_SCOUTING);
    outcome.discovery = { name: SKILL_COASTAL_SCOUTING, cause: 'experimentation' };
  } else if (
    agent.currentAction === 'tend_plot' &&
    tileAfter &&
    isFertileBiome(tileAfter.biome) &&
    !agent.knownDiscoveries.includes(SKILL_AGRICULTURE_TEND) &&
    prng.chance(0.06 * agent.traits.curiosity)
  ) {
    agent.knownDiscoveries.push(SKILL_AGRICULTURE_TEND);
    outcome.discovery = { name: SKILL_AGRICULTURE_TEND, cause: 'experimentation' };
  }

  // Starvation & winter exposure hazard
  if (agent.hunger >= 95) {
    agent.health = clamp(agent.health - 7.5, 0, 100);
    recordMemory(
      agent.memories,
      { kind: 'hazard', tick, x: agent.x, y: agent.y, valence: -0.9 },
      nextMemoryId
    );
  } else if (agent.hunger >= 78) {
    agent.health = clamp(agent.health - 3.2, 0, 100);
  }
  if (season === 'winter' && agent.hunger > 65) {
    agent.health = clamp(agent.health - 0.45, 0, 100);
  }

  if (agent.health <= 0) {
    agent.alive = false;
    agent.deathCause = 'starvation';
    outcome.died = { cause: 'starvation' };
    return outcome;
  }

  // Smooth per-year age mortality after ageYears >= 50 (increasing sharply past 65)
  const ageYears = agent.ageTicks / ticksPerYear;
  if (ageYears >= 50) {
    const annualProb =
      ageYears >= 65
        ? clamp(0.12 + (ageYears - 65) * 0.06, 0.12, 0.85)
        : clamp(0.015 + (ageYears - 50) * 0.006, 0.015, 0.11);
    const perTickProb = 1 - Math.pow(1 - annualProb, 1 / ticksPerYear);
    if (prng.chance(perTickProb)) {
      agent.alive = false;
      agent.health = 0;
      agent.deathCause = 'old_age';
      outcome.died = { cause: 'old_age' };
    }
  }

  return outcome;
}
