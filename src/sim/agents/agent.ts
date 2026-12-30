import type { AgentSnapshot, Season } from '../contract.js';
import type { PRNG } from '../prng.js';
import { getTile, isWalkableBiome, type TileState, type WorldState } from '../world/world.js';

export const PERCEPTION_RADIUS = 4;
export const MAX_MEMORY_SITES = 6;
export const MAX_INVENTORY_FOOD = 6;

export interface MemorySite {
  x: number;
  y: number;
  foodEstimate: number;
  lastSeenTick: number;
}

export interface AgentState {
  id: string;
  x: number;
  y: number;
  ageTicks: number;
  maxAgeYears: number;
  alive: boolean;
  hunger: number; // 0..100
  health: number; // 0..100
  energy: number; // 0..100
  currentAction: string;
  inventoryFood: number;
  reputation: number; // 0..1
  trustByAgent: Record<string, number>; // 0..1
  traits: {
    curiosity: number;
    cooperation: number;
    aggression: number;
    riskTolerance: number;
  };
  knownDiscoveries: string[];
  memorySites: MemorySite[];
  reproductionCooldown: number;
  deathCause?: 'starvation' | 'age' | 'conflict';
}

export function clamp(val: number, min: number, max: number): number {
  if (!Number.isFinite(val)) return min;
  return Math.max(min, Math.min(max, val));
}

export function createAgent(
  id: string,
  x: number,
  y: number,
  prng: PRNG,
  ageYears = 16,
  ticksPerYear = 360
): AgentState {
  return {
    id,
    x,
    y,
    ageTicks: Math.round(ageYears * ticksPerYear),
    maxAgeYears: prng.nextFloat(52, 76),
    alive: true,
    hunger: prng.nextFloat(10, 25),
    health: prng.nextFloat(85, 100),
    energy: prng.nextFloat(75, 100),
    currentAction: 'idle',
    inventoryFood: prng.nextFloat(3.5, 6.0),
    reputation: 0.5,
    trustByAgent: {},
    traits: {
      curiosity: prng.nextFloat(0.15, 0.95),
      cooperation: prng.nextFloat(0.15, 0.95),
      aggression: prng.nextFloat(0.05, 0.75),
      riskTolerance: prng.nextFloat(0.1, 0.9),
    },
    knownDiscoveries: [],
    memorySites: [],
    reproductionCooldown: 0,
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
    traits: {
      curiosity: Number(agent.traits.curiosity.toFixed(3)),
      cooperation: Number(agent.traits.cooperation.toFixed(3)),
      aggression: Number(agent.traits.aggression.toFixed(3)),
      riskTolerance: Number(agent.traits.riskTolerance.toFixed(3)),
    },
    knownDiscoveries: [...agent.knownDiscoveries],
  };
}

export function perceiveLocalTiles(world: WorldState, agent: AgentState): TileState[] {
  const visible: TileState[] = [];
  for (let dy = -PERCEPTION_RADIUS; dy <= PERCEPTION_RADIUS; dy++) {
    for (let dx = -PERCEPTION_RADIUS; dx <= PERCEPTION_RADIUS; dx++) {
      if (dx * dx + dy * dy > PERCEPTION_RADIUS * PERCEPTION_RADIUS) continue;
      const tile = getTile(world, agent.x + dx, agent.y + dy);
      if (tile) {
        tile.discovered = true;
        visible.push(tile);
      }
    }
  }
  return visible;
}

export function updateAgentMemory(
  agent: AgentState,
  visibleTiles: TileState[],
  tick: number
): void {
  // Decay existing memories and remove stale entries
  agent.memorySites = agent.memorySites.filter((m) => tick - m.lastSeenTick < 360);

  for (const tile of visibleTiles) {
    if (!isWalkableBiome(tile.biome) || tile.foodStock < 2) continue;
    const existing = agent.memorySites.find((m) => m.x === tile.x && m.y === tile.y);
    if (existing) {
      existing.foodEstimate = tile.foodStock;
      existing.lastSeenTick = tick;
    } else {
      agent.memorySites.push({
        x: tile.x,
        y: tile.y,
        foodEstimate: tile.foodStock,
        lastSeenTick: tick,
      });
    }
  }

  if (agent.memorySites.length > MAX_MEMORY_SITES) {
    agent.memorySites.sort((a, b) => b.foodEstimate - a.foodEstimate);
    agent.memorySites.length = MAX_MEMORY_SITES;
  }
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

  for (const c of candidates) {
    const t = getTile(world, c.x, c.y);
    if (t && isWalkableBiome(t.biome)) {
      agent.x = c.x;
      agent.y = c.y;
      return true;
    }
  }

  // Fallback: try any adjacent walkable tile
  const neighbors: TileState[] = [];
  for (let oy = -1; oy <= 1; oy++) {
    for (let ox = -1; ox <= 1; ox++) {
      if (ox === 0 && oy === 0) continue;
      const t = getTile(world, agent.x + ox, agent.y + oy);
      if (t && isWalkableBiome(t.biome)) neighbors.push(t);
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
  died?: { cause: 'starvation' | 'age' | 'conflict' };
}

export function stepAgentBiologyAndUtility(
  agent: AgentState,
  world: WorldState,
  season: Season,
  tick: number,
  ticksPerYear: number,
  prng: PRNG
): AgentTickOutcome {
  const outcome: AgentTickOutcome = {};
  if (!agent.alive) return outcome;

  agent.ageTicks += 1;
  if (agent.reproductionCooldown > 0) {
    agent.reproductionCooldown -= 1;
  }

  // Winter increases metabolic cost
  const winterPenalty = season === 'winter' ? 2.95 : 1.0;
  const shelterBonus = agent.knownDiscoveries.includes('shelter_craft') ? 0.68 : 1.0;

  agent.hunger = clamp(agent.hunger + 0.85 * winterPenalty * shelterBonus, 0, 100);
  agent.energy = clamp(agent.energy - 0.3, 0, 100);

  // Food preservation slows inventory spoilage; otherwise tiny natural decay
  if (agent.inventoryFood > 0) {
    const spoilageRate = agent.knownDiscoveries.includes('food_preservation')
      ? 0.0005
      : 0.0025;
    const spoiled = Math.min(agent.inventoryFood, agent.inventoryFood * spoilageRate);
    agent.inventoryFood = clamp(agent.inventoryFood - spoiled, 0, MAX_INVENTORY_FOOD);
    world.ledger.decayedFood += spoiled;
  }

  // Perceive local surroundings & update bounded memory
  const visibleTiles = perceiveLocalTiles(world, agent);
  updateAgentMemory(agent, visibleTiles, tick);
  const currentTile = getTile(world, agent.x, agent.y);

  // Utility AI scoring
  const eatScore =
    agent.inventoryFood > 0.2
      ? (agent.hunger / 100) * 1.45
      : 0;
  const restScore =
    ((100 - agent.energy) / 100) * 1.15 + (agent.health < 60 ? 0.25 : 0);
  const forageHereScore =
    currentTile && currentTile.foodStock > 0.3 && agent.inventoryFood < MAX_INVENTORY_FOOD
      ? Math.min(1, currentTile.foodStock / 10) *
        (0.5 + (1 - agent.inventoryFood / MAX_INVENTORY_FOOD) * 0.7)
      : 0;
  const moveScore =
    0.35 +
    (currentTile && currentTile.foodStock < 1.5 ? 0.5 : 0) +
    agent.traits.curiosity * 0.25;

  // Execute highest-utility action
  if (eatScore >= restScore && eatScore >= forageHereScore && eatScore >= moveScore && eatScore > 0.25) {
    agent.currentAction = 'eat';
    const needed = Math.min(agent.inventoryFood, (agent.hunger / 100) * 2.2 + 0.5);
    const consumed = clamp(needed, 0, agent.inventoryFood);
    agent.inventoryFood = clamp(agent.inventoryFood - consumed, 0, MAX_INVENTORY_FOOD);
    world.ledger.consumedFood += consumed;
    agent.hunger = clamp(agent.hunger - consumed * 20, 0, 100);
    if (agent.hunger < 40) {
      const healBoost = agent.knownDiscoveries.includes('herbal_remedy') ? 0.8 : 0.4;
      agent.health = clamp(agent.health + healBoost, 0, 100);
    }
  } else if (restScore >= forageHereScore && restScore >= moveScore && agent.energy < 85) {
    agent.currentAction = 'rest';
    agent.energy = clamp(agent.energy + 1.8, 0, 100);
    if (agent.hunger < 55) {
      agent.health = clamp(agent.health + 0.3, 0, 100);
    }
  } else if (forageHereScore >= moveScore && currentTile && currentTile.foodStock > 0.1) {
    agent.currentAction = 'forage';
    const toolBonus = agent.knownDiscoveries.includes('foraging_tools') ? 1.35 : 1.0;
    const winterForage = season === 'winter' ? 0.04 : 1.0;
    const capacity = MAX_INVENTORY_FOOD - agent.inventoryFood;
    const amount = Math.min(capacity, currentTile.foodStock, 0.55 * toolBonus * winterForage);
    if (amount > 0) {
      currentTile.foodStock -= amount;
      agent.inventoryFood = clamp(agent.inventoryFood + amount, 0, MAX_INVENTORY_FOOD);
      agent.energy = clamp(agent.energy - 0.35, 0, 100);
    }
  } else {
    agent.currentAction = 'explore';
    // Choose best visible food tile or remembered site, else random walkable neighbor
    let target: { x: number; y: number } | null = null;
    let bestScore = -1;

    for (const tile of visibleTiles) {
      if (!isWalkableBiome(tile.biome)) continue;
      if (tile.x === agent.x && tile.y === agent.y) continue;
      const dist = Math.abs(tile.x - agent.x) + Math.abs(tile.y - agent.y);
      const score = tile.foodStock / Math.max(1, dist);
      if (score > bestScore && tile.foodStock > 0.8) {
        bestScore = score;
        target = { x: tile.x, y: tile.y };
      }
    }

    if (!target && agent.memorySites.length > 0) {
      const mem = agent.memorySites[0]!;
      target = { x: mem.x, y: mem.y };
    }

    if (target) {
      stepToward(world, agent, target.x, target.y, prng);
    } else {
      const rx = agent.x + prng.nextInt(-2, 3);
      const ry = agent.y + prng.nextInt(-2, 3);
      stepToward(world, agent, rx, ry, prng);
    }
    agent.energy = clamp(agent.energy - 0.45, 0, 100);
  }

  // Emergency auto-eat if critically hungry and carrying food
  if (agent.hunger >= 78 && agent.inventoryFood > 0.1) {
    const consumed = Math.min(agent.inventoryFood, 1.5);
    agent.inventoryFood = clamp(agent.inventoryFood - consumed, 0, MAX_INVENTORY_FOOD);
    world.ledger.consumedFood += consumed;
    agent.hunger = clamp(agent.hunger - consumed * 20, 0, 100);
  }

  // Organic discovery chance driven by curiosity & local activity (no top-down unlocks)
  if (agent.knownDiscoveries.length < 4 && prng.chance(0.0018 * agent.traits.curiosity)) {
    const candidates = [
      {
        name: 'foraging_tools',
        cause: `Agent ${agent.id} improvised foraging tools while ${agent.currentAction} in ${currentTile?.biome ?? 'wild'}`,
      },
      {
        name: 'food_preservation',
        cause: `Agent ${agent.id} discovered food preservation under seasonal scarcity`,
      },
      {
        name: 'shelter_craft',
        cause: `Agent ${agent.id} crafted windbreak shelter in ${currentTile?.biome ?? 'wild'}`,
      },
      {
        name: 'herbal_remedy',
        cause: `Agent ${agent.id} identified medicinal herbs while foraging`,
      },
    ].filter((c) => !agent.knownDiscoveries.includes(c.name));

    if (candidates.length > 0) {
      const chosen = prng.pick(candidates);
      agent.knownDiscoveries.push(chosen.name);
      outcome.discovery = chosen;
    }
  }

  // Starvation, winter exposure, & old-age mortality
  if (agent.hunger >= 95) {
    agent.health = clamp(agent.health - 5.2, 0, 100);
  } else if (agent.hunger >= 75) {
    agent.health = clamp(agent.health - 2.2, 0, 100);
  }
  if (season === 'winter' && !agent.knownDiscoveries.includes('shelter_craft') && agent.hunger > 50) {
    agent.health = clamp(agent.health - 1.25, 0, 100);
  }

  const ageYears = agent.ageTicks / ticksPerYear;
  if (ageYears > agent.maxAgeYears) {
    agent.health = clamp(agent.health - 1.5, 0, 100);
    if (agent.health <= 0) {
      agent.alive = false;
      agent.deathCause = 'age';
      outcome.died = { cause: 'age' };
      return outcome;
    }
  }

  if (agent.health <= 0) {
    agent.alive = false;
    agent.deathCause = 'starvation';
    outcome.died = { cause: 'starvation' };
  }

  return outcome;
}
