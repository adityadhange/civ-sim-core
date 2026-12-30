import type { AgentSnapshot, Season } from '../contract.js';
import type { PRNG } from '../prng.js';
import { getTile, isWalkableBiome, type TileState, type WorldState } from '../world/world.js';
import {
  decayMemories,
  findStrongestResourceMemory,
  hasRecentHazardAt,
  recordMemory,
  type MemoryEntry,
} from './memory.js';

export const PERCEPTION_RADIUS = 4;
export const BASE_MAX_INVENTORY_FOOD = 8.0;
export const MAX_TRUST_PEERS = 40;

export const SKILL_RIVER_FORAGING = 'river_foraging';
export const SKILL_WINTER_CACHING = 'winter_caching';
export const SKILL_COASTAL_SCOUTING = 'coastal_scouting';

export interface AgentState {
  id: string;
  x: number;
  y: number;
  ageTicks: number;
  generation: number;
  parentIds: string[];
  lastBirthTick: number;
  alive: boolean;
  hunger: number; // 0..100
  health: number; // 0..100
  energy: number; // 0..100
  currentAction: string;
  inventoryFood: number;
  reputation: number; // [-1, 1]
  trust: Record<string, number>; // [-1, 1], max 40 peers
  traits: {
    curiosity: number;
    cooperation: number;
    aggression: number;
    riskTolerance: number;
  };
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
  return {
    id,
    x,
    y,
    ageTicks: Math.round(ageYears * ticksPerYear),
    generation,
    parentIds,
    lastBirthTick: -ticksPerYear * 2,
    alive: true,
    hunger: prng.nextFloat(10, 25),
    health: prng.nextFloat(85, 100),
    energy: prng.nextFloat(75, 100),
    currentAction: 'idle',
    inventoryFood: prng.nextFloat(3.5, 5.5),
    reputation: 0,
    trust: {},
    traits: {
      curiosity: prng.nextFloat(0.15, 0.95),
      cooperation: prng.nextFloat(0.15, 0.95),
      aggression: prng.nextFloat(0.05, 0.75),
      riskTolerance: prng.nextFloat(0.1, 0.9),
    },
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
    traits: {
      curiosity: Number(agent.traits.curiosity.toFixed(3)),
      cooperation: Number(agent.traits.cooperation.toFixed(3)),
      aggression: Number(agent.traits.aggression.toFixed(3)),
      riskTolerance: Number(agent.traits.riskTolerance.toFixed(3)),
    },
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
    if (!isWalkableBiome(tile.biome) || tile.foodStock < 2.5) continue;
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
}

export function stepAgentBiologyAndUtility(
  agent: AgentState,
  world: WorldState,
  season: Season,
  tick: number,
  ticksPerYear: number,
  prng: PRNG,
  nextMemoryId: () => string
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

  // Utility AI scoring
  const eatScore =
    agent.inventoryFood > 0.2 ? (agent.hunger / 100) * 1.45 : 0;
  const restScore =
    ((100 - agent.energy) / 100) * 1.15 + (agent.health < 60 ? 0.25 : 0);
  const forageHereScore =
    currentTile && currentTile.foodStock > 0.3 && agent.inventoryFood < maxInv
      ? Math.min(1, currentTile.foodStock / 10) *
        (0.5 + (1 - agent.inventoryFood / maxInv) * 0.7)
      : 0;
  const moveScore =
    0.35 +
    (currentTile && currentTile.foodStock < 1.5 ? 0.5 : 0) +
    agent.traits.curiosity * 0.25;

  if (
    eatScore >= restScore &&
    eatScore >= forageHereScore &&
    eatScore >= moveScore &&
    eatScore > 0.25
  ) {
    agent.currentAction = 'eat';
    const needed = Math.min(agent.inventoryFood, (agent.hunger / 100) * 2.2 + 0.5);
    const consumed = clamp(needed, 0, agent.inventoryFood);
    agent.inventoryFood = clamp(agent.inventoryFood - consumed, 0, maxInv);
    world.ledger.consumedFood += consumed;
    agent.hunger = clamp(agent.hunger - consumed * 11.2, 0, 100);
    if (agent.hunger < 40) {
      agent.health = clamp(agent.health + 0.4, 0, 100);
    }
  } else if (restScore >= forageHereScore && restScore >= moveScore && agent.energy < 85) {
    agent.currentAction = 'rest';
    agent.energy = clamp(agent.energy + 1.8, 0, 100);
    if (agent.hunger < 55) {
      agent.health = clamp(agent.health + 0.3, 0, 100);
    }
  } else if (forageHereScore >= moveScore && currentTile && currentTile.foodStock > 0.1) {
    agent.currentAction = 'forage';
    const riverBonus =
      currentTile.biome === 'river_valley' &&
      agent.knownDiscoveries.includes(SKILL_RIVER_FORAGING)
        ? 1.25
        : 1.0;
    const winterForage = season === 'winter' ? 0.18 : 1.0;
    const capacity = maxInv - agent.inventoryFood;
    const amount = Math.min(capacity, currentTile.foodStock, 0.55 * riverBonus * winterForage);
    if (amount > 0) {
      currentTile.foodStock -= amount;
      agent.inventoryFood = clamp(agent.inventoryFood + amount, 0, maxInv);
      agent.energy = clamp(agent.energy - 0.35, 0, 100);
    }
  } else {
    agent.currentAction = 'explore';
    let target: { x: number; y: number } | null = null;
    let bestScore = -1;
    const starving = agent.hunger >= 75;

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
    agent.inventoryFood = clamp(agent.inventoryFood - consumed, 0, maxInv);
    world.ledger.consumedFood += consumed;
    agent.hunger = clamp(agent.hunger - consumed * 11.2, 0, 100);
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
