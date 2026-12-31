import type { AgentSnapshot, Season } from '../contract.js';
import type { PRNG } from '../prng.js';
import {
  biomeBaseFertility,
  getTile,
  isFertileBiome,
  isWalkableBiome,
  MAX_PLANTED_SEEDS,
  MAX_TILE_CACHE_FOOD,
  recomputeTileMaxFoodStock,
  type TileState,
  type WorldState,
} from '../world/world.js';
import {
  decayMemories,
  findStrongestCropPlotMemory,
  findStrongestResourceMemory,
  hasPlotClaimAt,
  hasRecentHazardAt,
  MAX_MEMORY_ENTRIES,
  recordMemory,
  type MemoryEntry,
} from './memory.js';
import { isOstracizedBy } from '../interactions/norms.js';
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
import {
  applyArtifactWear,
  carriedSpoilageRate,
  cultivationCoefficient,
  DEFAULT_MATERIAL_REGISTRY,
  extractStoneCoefficient,
  extractWoodCoefficient,
  forageCoefficient,
  movementEnergyCoefficient,
  type ArtifactState,
} from '../world/materials.js';
import {
  computeKnowledgeUtilityModifier,
  DESPERATION_EXPERIMENT_CHANCE,
  evaluateExperimentGate,
  executeCombineExperiment,
  ROUTINE_EXPERIMENT_CHANCE,
  selectBestArtifactByProperty,
  selectExperimentCandidate,
} from './experimentation.js';
import {
  KNOWLEDGE_MIN_STRENGTH,
  recordKnowledgeOutcome,
  type ActionPrimitive,
  type BiomeClass,
  type ContextPredicate,
  type KnowledgeEntry,
  type MetaKnowledgeEntry,
} from './knowledge.js';
import {
  projectLegacyDiscoveries,
  SKILL_AGRICULTURE_TEND,
  SKILL_COASTAL_SCOUTING,
  SKILL_RIVER_FORAGING,
  SKILL_WINTER_CACHING,
} from './legacy-projection.js';
import {
  buildContextPredicate,
  buildInputSignatureFromAction,
} from './m5-bridge.js';

export {
  SKILL_AGRICULTURE_TEND,
  SKILL_COASTAL_SCOUTING,
  SKILL_RIVER_FORAGING,
  SKILL_WINTER_CACHING,
};

export const PERCEPTION_RADIUS = 4;
export const BASE_MAX_INVENTORY_FOOD = 8.0;
export const MAX_TRUST_PEERS = 40;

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
  normRespect: number; // [0, 1]
  lastDisputeTick: number;
  lastStoreTick: number;
  recentBarterFailures: number; // [0, 20]
  goodLiquidity: { food: number; wood: number; stone: number }; // [0.05, 1.0]
  plotHarvestStreak: { x: number; y: number; count: number } | null;
  deathCause?: 'starvation' | 'old_age' | 'conflict';
  /** M5 shadow cognition; optional until M5.2/M5.3 make it required. */
  knowledge?: KnowledgeEntry[];
  peerHints?: MetaKnowledgeEntry[];
  artifacts?: ArtifactState[];
  lastExperimentTick?: number;
  /** M5.3 teach cooldown (last tick a provenance teach or warning was accepted). */
  lastTeachTick?: number;
  /** M5.3 pair-loop attempt throttle (one provenance attempt per learner per 30 ticks). */
  lastTeachAttemptTick?: number;
  /** M5.3 observe cooldown (last tick observation wrote at least one hint). */
  lastObserveTick?: number;
  /** M5.3 variant generation cooldown (last tick a variant was created). */
  lastVariantTick?: number;
  /** Bounded per-pair/per-domain teach and warning cooldown timestamps. */
  teachCooldowns?: Record<string, number>;
  /** Bounded per-peer/per-domain observation cooldown timestamps. */
  observeCooldowns?: Record<string, number>;
  /** Quantized context of the agent's last executed tile (M5.3 observation radius). */
  context?: ContextPredicate;
}

export const BASE_GOOD_LIQUIDITY = { food: 0.25, wood: 0.20, stone: 0.15 } as const;

export function clamp(val: number, min: number, max: number): number {
  if (!Number.isFinite(val)) return min;
  return Math.max(min, Math.min(max, val));
}

function clamp01(val: number): number {
  return clamp(val, 0, 1);
}

/** ASCII-sorted union of scrap and loss material keys for wear accounting. */
export function getWearAccountingKeys(
  scrap: Readonly<Record<string, number>>,
  loss: Readonly<Record<string, number>>
): string[] {
  return Array.from(
    new Set([...Object.keys(scrap), ...Object.keys(loss)])
  ).sort((a, b) => (a < b ? -1 : a > b ? 1 : 0));
}

export function getMaxInventoryFood(agent: Pick<AgentState, 'knownDiscoveries'>): number {
  return (
    BASE_MAX_INVENTORY_FOOD +
    (agent.knownDiscoveries.includes(SKILL_WINTER_CACHING) ? 2.0 : 0)
  );
}

/** Continuous verified-context bonus from M5 knowledge entries.
 * Reads agent.knowledge only (independentlyVerified && valence > 0 &&
 * strength >= KNOWLEDGE_MIN_STRENGTH). Returns [0,1] bonus. */
export function getVerifiedContextBonus(
  agent: AgentState,
  action: ActionPrimitive,
  biomeClass?: BiomeClass
): number {
  const knowledge = agent.knowledge;
  if (!knowledge) return 0;

  // Filter entries that are independently verified, positive valence, and sufficient strength.
  const viable = knowledge.filter(
    (e) =>
      e.independentlyVerified && e.valence > 0 && e.strength >= KNOWLEDGE_MIN_STRENGTH
  );

  if (viable.length === 0) return 0;

  // Match by action and optional biomeClass.
  const matching = viable.filter(
    (e) =>
      e.action === action && (!biomeClass || e.context.biomeClass === biomeClass)
  );

  if (matching.length === 0) {
    // Still give a small bonus based on the best viable entry's confidence.
    const best = viable.reduce(
      (a, b) => (a.confidence > b.confidence ? a : b),
      viable[0]!
    );
    return clamp01(best.confidence);
  }

  // Average confidence of matching entries, clamped to [0,1].
  const avgConfidence =
    matching.reduce((sum, e) => sum + e.confidence, 0) / matching.length;
  return clamp01(avgConfidence);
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
    normRespect: prng.nextFloat(0.2, 0.9),
    lastDisputeTick: -30,
    lastStoreTick: -20,
    recentBarterFailures: 0,
    goodLiquidity: {
      food: BASE_GOOD_LIQUIDITY.food,
      wood: BASE_GOOD_LIQUIDITY.wood,
      stone: BASE_GOOD_LIQUIDITY.stone,
    },
    plotHarvestStreak: null,
    knowledge: [],
    peerHints: [],
    artifacts: [],
    lastExperimentTick: -50,
  };
}

export function toAgentSnapshot(
  agent: AgentState,
  ticksPerYear: number,
  ostracizedLocally = false,
  options?: { experimentalLearning?: boolean }
): AgentSnapshot {
  const expLearning = options?.experimentalLearning ?? false;
  const legacyDiscoveries = expLearning
    ? projectLegacyDiscoveries(agent)
    : [...agent.knownDiscoveries];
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
    knownDiscoveries: legacyDiscoveries,
    generation: agent.generation,
    parentIds: [...agent.parentIds],
    reputation: Number(agent.reputation.toFixed(3)),
    memoryCount: agent.memories.length,
    normRespect: Number(agent.normRespect.toFixed(3)),
    ostracizedLocally,
    recentBarterFailures: Number(agent.recentBarterFailures.toFixed(3)),
    goodLiquidity: {
      food: Number(agent.goodLiquidity.food.toFixed(3)),
      wood: Number(agent.goodLiquidity.wood.toFixed(3)),
      stone: Number(agent.goodLiquidity.stone.toFixed(3)),
    },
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

const TILE_INDEX_SIZE = 131072;
const tileIndexEntries: (MemoryEntry | undefined)[] = new Array(TILE_INDEX_SIZE);
const tileIndexStamps = new Int32Array(TILE_INDEX_SIZE);
let tileIndexGeneration = 0;

function tileMemKey(x: number, y: number, kindCode: number): number {
  const key = (y * 512 + x) * 2 + kindCode;
  if (key < 0 || key >= TILE_INDEX_SIZE) return -1;
  return key;
}

/**
 * Evicts the lowest-strength memory to mirror recordMemory() capacity semantics.
 * Clears the evicted entry's generation stamp so no stale tile index reference remains.
 */
function evictLowestStrengthMemory(agent: AgentState, gen: number): void {
  let lowestIdx = 0;
  for (let i = 1; i < agent.memories.length; i++) {
    if (agent.memories[i]!.strength < agent.memories[lowestIdx]!.strength) {
      lowestIdx = i;
    }
  }
  const evicted = agent.memories[lowestIdx]!;
  if (evicted.subjectId === undefined) {
    let evictedKey = -1;
    if (evicted.kind === 'resource_site') {
      evictedKey = tileMemKey(evicted.x, evicted.y, 0);
    } else if (evicted.kind === 'crop_plot') {
      evictedKey = tileMemKey(evicted.x, evicted.y, 1);
    }
    if (
      evictedKey >= 0 &&
      tileIndexEntries[evictedKey] === evicted &&
      tileIndexStamps[evictedKey] === gen
    ) {
      tileIndexStamps[evictedKey] = 0;
      tileIndexEntries[evictedKey] = undefined;
    }
  }
  agent.memories.splice(lowestIdx, 1);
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

  // Generation-stamped flat index: O(memory) build, O(1) per visible tile.
  tileIndexGeneration += 1;
  if (tileIndexGeneration >= 0x7fffffff) {
    tileIndexStamps.fill(0);
    tileIndexGeneration = 1;
  }
  const gen = tileIndexGeneration;
  for (let i = 0; i < agent.memories.length; i++) {
    const m = agent.memories[i]!;
    if (m.subjectId === undefined) {
      if (m.kind === 'resource_site') {
        const key = tileMemKey(m.x, m.y, 0);
        if (key >= 0) {
          tileIndexEntries[key] = m;
          tileIndexStamps[key] = gen;
        }
      } else if (m.kind === 'crop_plot') {
        const key = tileMemKey(m.x, m.y, 1);
        if (key >= 0) {
          tileIndexEntries[key] = m;
          tileIndexStamps[key] = gen;
        }
      }
    }
  }

  for (let ti = 0; ti < visibleTiles.length; ti++) {
    const tile = visibleTiles[ti]!;
    if (!isWalkableBiome(tile.biome)) continue;

    if (tile.foodStock >= 2.5) {
      const valence = clamp(tile.foodStock / Math.max(1, tile.maxFoodStock), 0.1, 1);
      const key = tileMemKey(tile.x, tile.y, 0);
      const existing =
        key >= 0 && tileIndexStamps[key] === gen
          ? tileIndexEntries[key]
          : undefined;
      if (
        existing &&
        existing.kind === 'resource_site' &&
        existing.x === tile.x &&
        existing.y === tile.y
      ) {
        existing.tick = tick;
        existing.valence = valence;
        existing.strength = 1.0;
      } else if (key < 0) {
        recordMemory(
          agent.memories,
          {
            kind: 'resource_site',
            tick,
            x: tile.x,
            y: tile.y,
            valence,
            strength: 1.0,
          },
          nextMemoryId
        );
      } else {
        if (agent.memories.length >= MAX_MEMORY_ENTRIES) {
          evictLowestStrengthMemory(agent, gen);
        }
        const entry: MemoryEntry = {
          id: nextMemoryId(),
          kind: 'resource_site',
          tick,
          x: tile.x,
          y: tile.y,
          subjectId: undefined,
          valence,
          strength: 1.0,
        };
        agent.memories.push(entry);
        tileIndexEntries[key] = entry;
        tileIndexStamps[key] = gen;
      }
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
      const key = tileMemKey(tile.x, tile.y, 1);
      const existing =
        key >= 0 && tileIndexStamps[key] === gen
          ? tileIndexEntries[key]
          : undefined;
      if (
        existing &&
        existing.kind === 'crop_plot' &&
        existing.x === tile.x &&
        existing.y === tile.y
      ) {
        existing.tick = tick;
        existing.valence = valence;
        existing.strength = 1.0;
      } else if (key < 0) {
        recordMemory(
          agent.memories,
          {
            kind: 'crop_plot',
            tick,
            x: tile.x,
            y: tile.y,
            valence,
            strength: 1.0,
          },
          nextMemoryId
        );
      } else {
        if (agent.memories.length >= MAX_MEMORY_ENTRIES) {
          evictLowestStrengthMemory(agent, gen);
        }
        const entry: MemoryEntry = {
          id: nextMemoryId(),
          kind: 'crop_plot',
          tick,
          x: tile.x,
          y: tile.y,
          subjectId: undefined,
          valence,
          strength: 1.0,
        };
        agent.memories.push(entry);
        tileIndexEntries[key] = entry;
        tileIndexStamps[key] = gen;
      }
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
  trespassEvent?: {
    ownerId: string;
    x: number;
    y: number;
    taken: number;
    source: 'cache' | 'plot';
    utility: number;
    normRespect: number;
  };
  experimentEvent?: {
    isDud: boolean;
    stability: number;
    isDesperation: boolean;
    consumedMass: Record<string, number>;
    methodKey: string;
    artifactId?: string;
  };
  brokenExperimentalArtifacts?: Array<{
    artifact: ArtifactState;
    salvaged: Record<string, number>;
    lost: Record<string, number>;
  }>;
  /** M5.3: public coarse observation metadata (actorId, action, inputSignature, observedSuccess). */
  observationEvent?: {
    actorId: string;
    action: ActionPrimitive;
    inputSignature: import('./knowledge.js').InputSignature;
    observedSuccess: boolean;
  };
}

function reinforcePlotClaim(
  agent: AgentState,
  tile: TileState,
  tick: number,
  nextMemoryId: () => string
): void {
  if (!isFertileBiome(tile.biome)) return;
  const valence = clamp(
    0.45 + tile.cultivation * 0.45 + (tile.cachedFood > 0 ? 0.2 : 0),
    0.4,
    1.0
  );
  recordMemory(
    agent.memories,
    {
      kind: 'plot_claim',
      tick,
      x: tile.x,
      y: tile.y,
      valence,
    },
    nextMemoryId
  );
  if (
    tile.markerAgentId === null ||
    tile.markerAgentId === agent.id ||
    tile.markerStrength < 0.2
  ) {
    tile.markerAgentId = agent.id;
    tile.markerStrength = Math.min(1, tile.markerStrength + 0.18);
    tile.markerTick = tick;
  }
}

function notePlotHarvestOrRest(
  agent: AgentState,
  tile: TileState | undefined,
  tick: number,
  nextMemoryId: () => string
): void {
  if (!tile || !isFertileBiome(tile.biome)) {
    agent.plotHarvestStreak = null;
    return;
  }
  if (!(tile.cultivation >= 0.1 || tile.cachedFood > 0)) {
    agent.plotHarvestStreak = null;
    return;
  }
  if (
    agent.plotHarvestStreak &&
    agent.plotHarvestStreak.x === tile.x &&
    agent.plotHarvestStreak.y === tile.y
  ) {
    agent.plotHarvestStreak.count += 1;
  } else {
    agent.plotHarvestStreak = { x: tile.x, y: tile.y, count: 1 };
  }
  if (agent.plotHarvestStreak.count >= 2) {
    reinforcePlotClaim(agent, tile, tick, nextMemoryId);
  }
}

export function stepAgentBiologyAndUtility(
  agent: AgentState,
  world: WorldState,
  season: Season,
  tick: number,
  ticksPerYear: number,
  prng: PRNG,
  nextMemoryId: () => string,
  nextToolId: () => string = () => `tool_tmp_${tick}`,
  allAgents: readonly AgentState[] = [],
  experimentalLearning = false,
  nextExpArtifactId?: () => string
): AgentTickOutcome {
  const outcome: AgentTickOutcome = {};
  if (!agent.alive) return outcome;

  agent.ageTicks += 1;
  const maxInv = getMaxInventoryFood(agent);

  // Winter increases metabolic cost
  const winterPenalty = season === 'winter' ? 1.85 : 1.0;
  agent.hunger = clamp(agent.hunger + 1.15 * winterPenalty, 0, 100);
  agent.energy = clamp(agent.energy - 0.3, 0, 100);

  // Winter caching (or insulated experimental artifact) reduces carried-food spoilage
  if (agent.inventoryFood > 0) {
    let spoilageRate = agent.knownDiscoveries.includes(SKILL_WINTER_CACHING)
      ? 0.00125
      : 0.0025;
    if (experimentalLearning) {
      const bestInsulated = selectBestArtifactByProperty(
        agent.artifacts ?? [],
        'carried_spoilage',
        { experimentalOnly: true }
      );
      if (bestInsulated) {
        spoilageRate = Math.min(spoilageRate, carriedSpoilageRate(bestInsulated));
      }
    }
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

  const expContext =
    experimentalLearning && currentTile
      ? buildContextPredicate(
          currentTile,
          biomeBaseFertility(currentTile.biome),
          season
        )
      : null;

  const knowledgeMult = (actionName: string, primitive: 'gather' | 'tend'): number => {
    if (!experimentalLearning || !expContext) return 1;
    const primaryArt = selectBestArtifactByProperty(
      agent.artifacts ?? [],
      actionName,
      { experimentalOnly: true }
    );
    const sig = buildInputSignatureFromAction(actionName, primaryArt);
    const mod = computeKnowledgeUtilityModifier(
      agent.knowledge ?? [],
      primitive,
      sig,
      expContext,
      agent.traits.riskTolerance,
      tick
    );
    return clamp(1 + mod, 0.35, 1.4);
  };

  const eatScore = agent.inventoryFood > 0.2 ? (agent.hunger / 100) * 1.45 : 0;
  const restScore =
    ((100 - agent.energy) / 100) * 1.15 + (agent.health < 60 ? 0.25 : 0);
  const forageHereScore =
    currentTile && currentTile.foodStock > 0.3 && agent.inventoryFood < maxInv
      ? Math.min(1, currentTile.foodStock / 10) *
        (0.5 + (1 - agent.inventoryFood / maxInv) * 0.7) *
        (1 + 0.55 * agent.skills.foraging) *
        knowledgeMult('forage', 'gather')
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
        autumnCaution *
        knowledgeMult('gather_wood', 'gather')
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
        autumnCaution *
        knowledgeMult('gather_stone', 'gather')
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
        autumnCaution *
        knowledgeMult('tend_plot', 'tend')
      : 0;

  // Memory-backed property cache affordances (no ownership locks)
  const canStoreCache =
    currentTile !== undefined &&
    isFertileBiome(currentTile.biome) &&
    agent.hunger < 45 &&
    agent.inventoryFood >= 5.2 &&
    tick - agent.lastStoreTick >= 10 &&
    currentTile.cachedFood < MAX_TILE_CACHE_FOOD - 0.5 &&
    (currentTile.markerAgentId === null ||
      currentTile.markerAgentId === agent.id ||
      (agent.trust[currentTile.markerAgentId] ?? 0) >= 0.35);
  const storeCacheScore = canStoreCache
    ? 0.58 +
      (season === 'winter' ? 0.16 : 0.1) +
      Math.min(0.2, (agent.inventoryFood - 5.2) * 0.05)
    : 0;

  const canWithdrawAuthorized =
    currentTile !== undefined &&
    isFertileBiome(currentTile.biome) &&
    currentTile.cachedFood > 0.2 &&
    (agent.hunger >= 50 ||
      (season === 'winter' && agent.inventoryFood < 3.5)) &&
    (currentTile.markerAgentId === null ||
      currentTile.markerAgentId === agent.id ||
      (agent.trust[currentTile.markerAgentId] ?? 0) >= 0.35 ||
      hasPlotClaimAt(agent.memories, currentTile.x, currentTile.y));
  const withdrawCacheScore =
    canWithdrawAuthorized && maxInv - agent.inventoryFood > 0.05
      ? 0.62 + (agent.hunger / 100) * 0.55 + (season === 'winter' ? 0.12 : 0)
      : 0;

  const ownerIdForTrespass =
    currentTile && currentTile.markerAgentId !== null
      ? currentTile.markerAgentId
      : null;
  const trespassEligible =
    currentTile !== undefined &&
    isFertileBiome(currentTile.biome) &&
    currentTile.markerStrength >= 0.25 &&
    ownerIdForTrespass !== null &&
    ownerIdForTrespass !== agent.id &&
    (agent.trust[ownerIdForTrespass] ?? 0) < 0.35 &&
    (currentTile.cachedFood > 0.3 ||
      (currentTile.cultivation >= 0.2 && currentTile.foodStock >= 0.5)) &&
    !canWithdrawAuthorized &&
    agent.hunger >= 60 &&
    agent.inventoryFood < 2.0;
  const trespassUtility = trespassEligible
    ? clamp((agent.hunger - 45) / 55, 0, 1) * 0.55 +
      agent.traits.aggression * 0.3 +
      agent.traits.riskTolerance * 0.2 -
      agent.normRespect * 0.55 -
      (agent.trust[ownerIdForTrespass!] ?? 0) * 0.25
    : 0;
  const trespassScore =
    trespassEligible &&
    trespassUtility > 0.28 &&
    maxInv - agent.inventoryFood > 0.05
      ? 0.5 + trespassUtility * 0.5
      : 0;

  let expCandidate: ReturnType<typeof selectExperimentCandidate> = null;
  let experimentScore = 0;
  if (experimentalLearning) {
    const expGate = evaluateExperimentGate(agent, season, tick);
    if (expGate !== null) {
      const expProb =
        expGate === 'routine'
          ? ROUTINE_EXPERIMENT_CHANCE * (0.4 + 0.6 * agent.traits.curiosity)
          : DESPERATION_EXPERIMENT_CHANCE * (0.3 + 0.7 * agent.traits.riskTolerance);
      if (prng.chance(expProb)) {
        expCandidate = selectExperimentCandidate(
          agent,
          currentTile,
          season,
          expGate,
          DEFAULT_MATERIAL_REGISTRY,
          prng,
          tick
        );
        if (expCandidate !== null) {
          experimentScore =
            expGate === 'desperation' && currentTile && currentTile.foodStock < 1.0
              ? 0.9
              : 0.85;
        }
      }
    }
  }

  // Select highest-utility action
  type ActionChoice =
    | 'eat'
    | 'rest'
    | 'forage'
    | 'gather_wood'
    | 'gather_stone'
    | 'craft_tool'
    | 'tend_plot'
    | 'store_cache'
    | 'withdraw_cache'
    | 'trespass'
    | 'experiment'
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
  if (storeCacheScore > bestUtility && canStoreCache && currentTile) {
    bestAction = 'store_cache';
    bestUtility = storeCacheScore;
  }
  if (withdrawCacheScore > bestUtility && canWithdrawAuthorized && currentTile) {
    bestAction = 'withdraw_cache';
    bestUtility = withdrawCacheScore;
  }
  if (trespassScore > bestUtility && trespassEligible && currentTile) {
    bestAction = 'trespass';
    bestUtility = trespassScore;
  }
  if (experimentScore > bestUtility && expCandidate !== null) {
    bestAction = 'experiment';
    bestUtility = experimentScore;
  }

  const recordBreak = (tool: ToolItem): void => {
    if (!outcome.brokenTools) outcome.brokenTools = [];
    outcome.brokenTools.push(tool);
  };

  const applyExpWearAndSalvage = (
    expArt: ArtifactState,
    loadIntensity: number
  ): void => {
    const wearRes = applyArtifactWear(expArt, loadIntensity, agent.skills.crafting);
    const list = agent.artifacts ?? [];
    const idx = list.findIndex((a) => a.id === expArt.id);
    if (!wearRes.broken) {
      if (idx !== -1) list[idx] = wearRes.artifact;
      return;
    }

    if (idx !== -1) list.splice(idx, 1);
    const salvaged: Record<string, number> = {};
    const lost: Record<string, number> = {};
    // Use the deduplicated ASCII-sorted union of Object.keys(wearRes.scrap) and
    // Object.keys(wearRes.loss) so that a material key present in loss but not scrap
    // is also accounted for (lost mass that isn't salvaged).
    const keys = getWearAccountingKeys(wearRes.scrap, wearRes.loss);
    for (const mat of keys) {
      const scrapQty = wearRes.scrap[mat] ?? 0;
      const baseLoss = wearRes.loss[mat] ?? 0;
      let recovered = 0;
      if (mat === 'food') {
        const capRoom = Math.max(0, maxInv - agent.inventoryFood);
        recovered = Math.min(scrapQty, capRoom);
        agent.inventoryFood += recovered;
        world.ledger.consumedFood -= recovered;
      } else if (mat === 'wood') {
        const capRoom = Math.max(0, MAX_INVENTORY_WOOD - agent.inventoryWood);
        recovered = Math.min(scrapQty, capRoom);
        agent.inventoryWood += recovered;
        world.ledger.consumedWood -= recovered;
      } else if (mat === 'stone') {
        const capRoom = Math.max(0, MAX_INVENTORY_STONE - agent.inventoryStone);
        recovered = Math.min(scrapQty, capRoom);
        agent.inventoryStone += recovered;
        world.ledger.consumedStone -= recovered;
      }
      const overflow = scrapQty - recovered;
      salvaged[mat] = recovered;
      lost[mat] = baseLoss + overflow;
    }
    if (!outcome.brokenExperimentalArtifacts) {
      outcome.brokenExperimentalArtifacts = [];
    }
    outcome.brokenExperimentalArtifacts.push({
      artifact: expArt,
      salvaged,
      lost,
    });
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
    notePlotHarvestOrRest(agent, currentTile, tick, nextMemoryId);
  } else if (bestAction === 'forage' && currentTile) {
    agent.currentAction = 'forage';
    const riverBonus =
      currentTile.biome === 'river_valley' &&
      agent.knownDiscoveries.includes(SKILL_RIVER_FORAGING)
        ? 1.25
        : 1.0;
    const expArt = experimentalLearning
      ? selectBestArtifactByProperty(agent.artifacts ?? [], 'forage', {
          experimentalOnly: true,
        })
      : null;
    const tool = expArt
      ? null
      : findBestToolFor(agent.tools, ['foraging_stick', 'stone_blade']);
    const toolBonus = expArt
      ? forageCoefficient(expArt)
      : tool?.kind === 'foraging_stick'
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
      if (expArt) {
        applyExpWearAndSalvage(expArt, 0.5);
      } else if (tool) {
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
      notePlotHarvestOrRest(agent, currentTile, tick, nextMemoryId);
      tryAccidentalSeedDrop(agent, currentTile, world, prng);
    }
  } else if (bestAction === 'gather_wood' && currentTile) {
    agent.currentAction = 'gather_wood';
    const expArt = experimentalLearning
      ? selectBestArtifactByProperty(agent.artifacts ?? [], 'gather_wood', {
          experimentalOnly: true,
        })
      : null;
    const tool = expArt ? null : findBestToolFor(agent.tools, ['stone_blade']);
    const toolBonus = expArt
      ? extractWoodCoefficient(expArt)
      : tool
        ? 1.4
        : 1.0;
    const skillBonus = 1 + 0.55 * agent.skills.woodcutting;
    const cap = Math.max(0, MAX_INVENTORY_WOOD - agent.inventoryWood);
    const amount = Math.min(cap, currentTile.woodStock, 0.45 * toolBonus * skillBonus);
    if (amount > 0) {
      currentTile.woodStock -= amount;
      agent.inventoryWood += amount;
      agent.energy = clamp(agent.energy - 0.45, 0, 100);
      if (expArt) {
        applyExpWearAndSalvage(expArt, 0.8);
      } else if (tool) {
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
    const expArt = experimentalLearning
      ? selectBestArtifactByProperty(agent.artifacts ?? [], 'gather_stone', {
          experimentalOnly: true,
        })
      : null;
    const tool = expArt ? null : findBestToolFor(agent.tools, ['stone_blade']);
    const toolBonus = expArt
      ? extractStoneCoefficient(expArt)
      : tool
        ? 1.2
        : 1.0;
    const skillBonus = 1 + 0.55 * agent.skills.mining;
    const cap = Math.max(0, MAX_INVENTORY_STONE - agent.inventoryStone);
    const amount = Math.min(cap, currentTile.stoneStock, 0.4 * toolBonus * skillBonus);
    if (amount > 0) {
      currentTile.stoneStock -= amount;
      agent.inventoryStone += amount;
      agent.energy = clamp(agent.energy - 0.5, 0, 100);
      if (expArt) {
        applyExpWearAndSalvage(expArt, 1.0);
      } else if (tool) {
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

    const expArt = experimentalLearning
      ? selectBestArtifactByProperty(agent.artifacts ?? [], 'tend_plot', {
          experimentalOnly: true,
        })
      : null;
    const tool = expArt ? null : findBestToolFor(agent.tools, ['digging_hoe']);
    const hoeBonus = expArt
      ? cultivationCoefficient(expArt)
      : tool
        ? 1.6
        : 1.0;
    const skillKnowBonus = agent.knownDiscoveries.includes(SKILL_AGRICULTURE_TEND)
      ? 1.3
      : 1.0;
    const farmingBonus = 1 + 0.5 * agent.skills.farming;
    currentTile.cultivation = Math.min(
      1.0,
      currentTile.cultivation + 0.08 * hoeBonus * skillKnowBonus * farmingBonus
    );
    recomputeTileMaxFoodStock(currentTile, world.ledger);

    if (expArt) {
      applyExpWearAndSalvage(expArt, 0.75);
    } else if (tool) {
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

    reinforcePlotClaim(agent, currentTile, tick, nextMemoryId);

    if (prevCultivation < 0.2 && currentTile.cultivation >= 0.2) {
      outcome.agricultureEvent = {
        x: currentTile.x,
        y: currentTile.y,
        cultivation: currentTile.cultivation,
        sown,
      };
    }
  } else if (bestAction === 'store_cache' && currentTile) {
    agent.currentAction = 'store_cache';
    const amount = Math.min(
      1.5,
      agent.inventoryFood - 4.0,
      MAX_TILE_CACHE_FOOD - currentTile.cachedFood
    );
    if (amount > 0.001) {
      agent.inventoryFood -= amount;
      currentTile.cachedFood += amount;
      reinforcePlotClaim(agent, currentTile, tick, nextMemoryId);
      agent.lastStoreTick = tick;
      agent.energy = clamp(agent.energy - 0.2, 0, 100);
    }
  } else if (bestAction === 'withdraw_cache' && currentTile) {
    agent.currentAction = 'withdraw_cache';
    const cap = Math.max(0, maxInv - agent.inventoryFood);
    const amount = Math.min(cap, currentTile.cachedFood, 2.5);
    if (amount > 0.001) {
      currentTile.cachedFood -= amount;
      agent.inventoryFood += amount;
      agent.energy = clamp(agent.energy - 0.1, 0, 100);
    }
  } else if (bestAction === 'trespass' && currentTile && ownerIdForTrespass) {
    agent.currentAction = 'idle';
    if (
      trespassUtility > 0.28 &&
      prng.chance(clamp(trespassUtility * 0.5, 0.05, 0.65))
    ) {
      const cap = Math.max(0, maxInv - agent.inventoryFood);
      let amount = 0;
      let source: 'cache' | 'plot' = 'cache';
      if (currentTile.cachedFood > 0.3) {
        amount = Math.min(1.5, cap, currentTile.cachedFood);
        source = 'cache';
        if (amount > 0.001) {
          currentTile.cachedFood -= amount;
          agent.inventoryFood += amount;
        }
      } else if (
        currentTile.cultivation >= 0.2 &&
        currentTile.foodStock >= 0.5
      ) {
        amount = Math.min(0.55, cap, currentTile.foodStock);
        source = 'plot';
        if (amount > 0.001) {
          currentTile.foodStock -= amount;
          agent.inventoryFood += amount;
        }
      }
      if (amount > 0.001) {
        agent.currentAction = 'trespass';
        agent.energy = clamp(agent.energy - 0.4, 0, 100);
        outcome.trespassEvent = {
          ownerId: ownerIdForTrespass,
          x: currentTile.x,
          y: currentTile.y,
          taken: amount,
          source,
          utility: trespassUtility,
          normRespect: agent.normRespect,
        };
      }
    }
  } else if (bestAction === 'experiment' && expCandidate !== null) {
    agent.currentAction = 'experiment';
    agent.lastExperimentTick = tick;
    const artId = nextExpArtifactId
      ? nextExpArtifactId()
      : `exp_artifact_${tick}`;
    const expRes = executeCombineExperiment(
      expCandidate,
      agent,
      DEFAULT_MATERIAL_REGISTRY,
      artId,
      tick
    );

    const consumedEntries = Object.entries(expRes.consumedMass).sort((a, b) =>
      a[0] < b[0] ? -1 : a[0] > b[0] ? 1 : 0
    );
    for (const [mat, qty] of consumedEntries) {
      if (qty <= 0) continue;
      if (mat === 'food') {
        agent.inventoryFood = Math.max(0, agent.inventoryFood - qty);
        world.ledger.consumedFood += qty;
      } else if (mat === 'wood') {
        agent.inventoryWood = Math.max(0, agent.inventoryWood - qty);
        world.ledger.consumedWood += qty;
      } else if (mat === 'stone') {
        agent.inventoryStone = Math.max(0, agent.inventoryStone - qty);
        world.ledger.consumedStone += qty;
      }
    }

    if (expRes.combined.artifact) {
      if (!agent.artifacts) agent.artifacts = [];
      agent.artifacts.push(expRes.combined.artifact);
    }

    const rec = recordKnowledgeOutcome(agent.knowledge ?? [], {
      action: 'combine',
      inputSignature: expCandidate.inputSignature,
      context: expCandidate.context,
      expectedDelta: expCandidate.expectedDelta,
      observedDelta: expRes.observedDelta,
      success: expRes.success,
      origin: 'self_experiment',
      tick,
      failureClass: expRes.failureClass,
    });
    agent.knowledge = rec.entries;
    agent.energy = clamp(agent.energy - 0.55, 0, 100);

    outcome.experimentEvent = {
      isDud: expRes.combined.isDud,
      stability: expRes.combined.stability,
      isDesperation: expCandidate.isDesperation,
      consumedMass: expRes.consumedMass,
      methodKey: expCandidate.methodKey,
      artifactId: expRes.combined.artifact?.id,
    };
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

    // Mild temporary avoidance bias away from perceived ostracized peers
    let mayOstracize = false;
    if (!starving && allAgents.length > 0) {
      for (const key in agent.trust) {
        if (agent.trust[key]! <= -0.0714) {
          mayOstracize = true;
          break;
        }
      }
    }
    if (mayOstracize) {
      let avoidPeer: AgentState | null = null;
      let avoidDist = Infinity;
      for (const peer of allAgents) {
        if (!peer.alive || peer.id === agent.id) continue;
        const dist = Math.abs(peer.x - agent.x) + Math.abs(peer.y - agent.y);
        if (dist > 2 || dist >= avoidDist) continue;
        if (isOstracizedBy(agent, peer.id, allAgents)) {
          avoidDist = dist;
          avoidPeer = peer;
        }
      }
      if (avoidPeer) {
        let dx = Math.sign(agent.x - avoidPeer.x);
        let dy = Math.sign(agent.y - avoidPeer.y);
        if (dx === 0 && dy === 0) {
          dx = prng.nextInt(-1, 2);
          if (dx === 0) dy = prng.nextInt(-1, 2);
          if (dx === 0 && dy === 0) dx = 1;
        }
        target = { x: agent.x + dx, y: agent.y + dy };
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
    const heaviestExp = experimentalLearning
      ? selectBestArtifactByProperty(agent.artifacts ?? [], 'heaviest', {
          experimentalOnly: true,
        })
      : null;
    const moveMassMult = heaviestExp ? movementEnergyCoefficient(heaviestExp) : 1.0;
    agent.energy = clamp(agent.energy - coastCost * moveMassMult, 0, 100);
  }

  // Emergency auto-eat if critically hungry and carrying food
  if (agent.hunger >= 78 && agent.inventoryFood > 0.1) {
    const consumed = Math.min(agent.inventoryFood, 1.5);
    agent.inventoryFood -= consumed;
    world.ledger.consumedFood += consumed;
    agent.hunger = clamp(agent.hunger - consumed * 11.8, 0, 100);
  }

  // Independent skill discovery (strictly per-agent, no global unlocks).
  // Disabled under experimentalLearning: true so legacy labels stay projection-only.
  const tileAfter = getTile(world, agent.x, agent.y);
  if (!experimentalLearning) {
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
