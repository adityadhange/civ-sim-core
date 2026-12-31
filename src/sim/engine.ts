import {
  adjustPeerTrust,
  clamp,
  createAgent,
  PERCEPTION_RADIUS,
  stepAgentBiologyAndUtility,
  toAgentSnapshot,
  type AgentState,
} from './agents/agent.js';
import { recordMemory } from './agents/memory.js';
import {
  computeSpecializationIndex,
  decayUnusedSkills,
} from './agents/skills.js';
import type {
  CatalystType,
  HistoricalEvent,
  ISimulationEngine,
  Season,
  SettlementSnapshot,
  WorldConfig,
  WorldSnapshot,
} from './contract.js';
import {
  getActiveKnowledgeTypes,
  trackSettlementClusters,
} from './emergence/emergence.js';
import {
  cloneAgents,
  cloneSettlements,
  cloneWorldState,
  HistoryLedger,
} from './history/history.js';
import { resolveLocalInteractions } from './interactions/interactions.js';
import { isLocallyOstracizedByPeers } from './interactions/norms.js';
import { createPRNG, type PRNG } from './prng.js';
import {
  createWorld,
  isWalkableBiome,
  stepWorldEcology,
  type ResourceLedger,
  type WorldState,
} from './world/world.js';

const SEASONS: readonly Season[] = ['spring', 'summer', 'autumn', 'winter'];

export const DEFAULT_WORLD_CONFIG: WorldConfig = {
  seed: 42,
  width: 48,
  height: 32,
  initialFounders: 12,
  ticksPerSeason: 90,
};

export interface ConservationCheck {
  actual: number;
  expected: number;
  delta: number;
}

export interface MultiResourceConservationTotals {
  ledger: ResourceLedger;
  food: ConservationCheck;
  wood: ConservationCheck;
  stone: ConservationCheck;
  seeds: ConservationCheck;
  tools: ConservationCheck;
}

export class SimulationEngine implements ISimulationEngine {
  private readonly config: WorldConfig;
  private readonly prng: PRNG;
  private world: WorldState;
  private agents: AgentState[] = [];
  private history: HistoryLedger;

  private tick = 0;
  private nextAgentSeq = 1;
  private nextMemorySeq = 1;
  private nextToolSeq = 1;
  private deathsStarvation = 0;
  private deathsAge = 0;
  private birthsCount = 0;
  private sharesCount = 0;
  private barterTradesCount = 0;
  private theftsCount = 0;
  private toolsCrafted = 0;
  private toolsBroken = 0;
  private agricultureEventsCount = 0;
  private knowledgeLossesCount = 0;
  private mediatedDisputesCount = 0;
  private retaliationsCount = 0;
  private trespassEventsCount = 0;
  private mediumTradesCount = 0;
  private mediumUsageCounts: { food: number; wood: number; stone: number } = {
    food: 0,
    wood: 0,
    stone: 0,
  };
  private settlements: SettlementSnapshot[] = [];
  private nextSettlementSeq = 1;
  private recentMediumTradesByLocation: Record<
    string,
    { food: number; wood: number; stone: number }
  > = {};
  private previousActiveSkills: string[] = [];

  constructor(config?: Partial<WorldConfig>) {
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

  private get ticksPerYear(): number {
    return this.config.ticksPerSeason * 4;
  }

  private get currentYear(): number {
    return Math.floor(this.tick / this.ticksPerYear);
  }

  private get currentSeason(): Season {
    const seasonIdx =
      Math.floor(this.tick / this.config.ticksPerSeason) % SEASONS.length;
    return SEASONS[seasonIdx]!;
  }

  private nextAgentId = (): string => {
    return `agent_${this.nextAgentSeq++}`;
  };

  private nextMemoryId = (): string => {
    return `mem_${this.nextMemorySeq++}`;
  };

  private nextToolId = (): string => {
    return `tool_${this.nextToolSeq++}`;
  };

  private spawnInitialFounders(): void {
    const candidates = this.world.tiles.filter(
      (t) =>
        t.continent === 'A' &&
        isWalkableBiome(t.biome) &&
        (t.biome === 'river_valley' || t.biome === 'grassland' || t.biome === 'coast')
    );
    const pool =
      candidates.length > 0
        ? candidates
        : this.world.tiles.filter((t) => isWalkableBiome(t.biome));

    if (pool.length === 0) {
      throw new Error('World generated with zero walkable tiles');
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

  private saveAnnualKeyframe(year: number): void {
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
      mediatedDisputesCount: this.mediatedDisputesCount,
      retaliationsCount: this.retaliationsCount,
      trespassEventsCount: this.trespassEventsCount,
      mediumTradesCount: this.mediumTradesCount,
      mediumUsageCounts: { ...this.mediumUsageCounts },
      settlements: cloneSettlements(this.settlements),
      nextSettlementSeq: this.nextSettlementSeq,
      previousActiveSkills: this.previousActiveSkills,
      world: this.world,
      agents: this.agents,
      eventsLength: this.history.events.length,
      telemetryLength: this.history.telemetry.length,
    });
  }

  private recordCurrentTelemetry(): void {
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

    const avgHealth =
      living.length > 0
        ? living.reduce((s, a) => s + a.health, 0) / living.length
        : 0;
    const avgGeneration =
      living.length > 0
        ? living.reduce((s, a) => s + a.generation, 0) / living.length
        : 0;
    const activeKnowledgeTypes = getActiveKnowledgeTypes(this.agents);

    const cachedFoodTotal = this.world.tiles.reduce(
      (s, t) => s + t.cachedFood,
      0
    );
    let ostracizedCount = 0;
    for (const a of living) {
      if (isLocallyOstracizedByPeers(a.id, living, a.x, a.y)) {
        ostracizedCount += 1;
      }
    }
    let largestSettlementSize = 0;
    let longestSettlementAgeYears = 0;
    for (const s of this.settlements) {
      if (s.memberCount > largestSettlementSize) {
        largestSettlementSize = s.memberCount;
      }
      if (s.ageYears > longestSettlementAgeYears) {
        longestSettlementAgeYears = s.ageYears;
      }
    }
    const mediumTotal =
      this.mediumUsageCounts.food +
      this.mediumUsageCounts.wood +
      this.mediumUsageCounts.stone;
    let dominantExchangeMedium: 'none' | 'food' | 'wood' | 'stone' = 'none';
    if (mediumTotal >= 5) {
      const goods: readonly ('food' | 'wood' | 'stone')[] = [
        'food',
        'wood',
        'stone',
      ];
      let topGood: 'food' | 'wood' | 'stone' = 'food';
      let topCount = -1;
      for (const g of goods) {
        if (this.mediumUsageCounts[g] > topCount) {
          topCount = this.mediumUsageCounts[g];
          topGood = g;
        }
      }
      if (topCount / mediumTotal >= 0.45) {
        dominantExchangeMedium = topGood;
      }
    }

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
      specializationIndex: Number(computeSpecializationIndex(this.agents).toFixed(3)),
      cachedFoodTotal: Number(cachedFoodTotal.toFixed(3)),
      trespassEventsCount: this.trespassEventsCount,
      mediatedDisputesCount: this.mediatedDisputesCount,
      retaliationsCount: this.retaliationsCount,
      ostracizedCount,
      settlementCount: this.settlements.length,
      largestSettlementSize,
      longestSettlementAgeYears,
      mediumTradesCount: this.mediumTradesCount,
      dominantExchangeMedium,
    });
  }

  public step(ticks = 1): void {
    const steps = Math.max(0, Math.floor(ticks));
    for (let s = 0; s < steps; s++) {
      this.stepSingleTick();
    }
  }

  private stepSingleTick(): void {
    const prevSeason = this.currentSeason;
    const prevYear = this.currentYear;

    this.tick += 1;
    const year = this.currentYear;
    const season = this.currentSeason;

    // Layer 1: Ecology, germination, soil depletion/fallow recovery, wood regen
    stepWorldEcology(this.world, season);

    // Layer 2: Agent biology, bounded memory, skills, tools & Utility AI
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
        this.nextToolId,
        this.agents
      );

      if (outcome.trespassEvent) {
        this.trespassEventsCount += 1;
        const ev = outcome.trespassEvent;
        const owner = this.agents.find((a) => a.id === ev.ownerId);
        const ownerPresent = Boolean(
          owner &&
            owner.alive &&
            Math.abs(owner.x - ev.x) + Math.abs(owner.y - ev.y) <=
              PERCEPTION_RADIUS
        );
        const witnesses: AgentState[] = [];
        for (const w of this.agents) {
          if (!w.alive || w.id === agent.id || w.id === ev.ownerId) continue;
          if (
            Math.abs(w.x - ev.x) + Math.abs(w.y - ev.y) <=
            PERCEPTION_RADIUS
          ) {
            witnesses.push(w);
          }
        }
        if (ownerPresent || witnesses.length > 0) {
          const aliveSet = new Set(
            this.agents.filter((a) => a.alive).map((a) => a.id)
          );
          if (ownerPresent && owner) {
            adjustPeerTrust(owner, agent.id, -0.45, aliveSet);
            recordMemory(
              owner.memories,
              {
                kind: 'social_event',
                tick: this.tick,
                x: ev.x,
                y: ev.y,
                subjectId: agent.id,
                valence: -0.85,
              },
              this.nextMemoryId
            );
          }
          for (const w of witnesses) {
            adjustPeerTrust(
              w,
              agent.id,
              -0.25 * (0.5 + w.normRespect),
              aliveSet
            );
            recordMemory(
              w.memories,
              {
                kind: 'social_event',
                tick: this.tick,
                x: ev.x,
                y: ev.y,
                subjectId: agent.id,
                valence: -0.55,
              },
              this.nextMemoryId
            );
          }
          this.history.recordEvent({
            tick: this.tick,
            year,
            season,
            type: 'norm',
            actorIds: [agent.id, ev.ownerId],
            location: { x: ev.x, y: ev.y },
            summary: `${agent.id} trespassed on ${ev.ownerId}'s plot at (${ev.x}, ${ev.y}) and took ${ev.taken.toFixed(2)} food`,
            cause: `property_trespass: marker=${ev.source}, utility=${ev.utility.toFixed(2)}, normRespect=${ev.normRespect.toFixed(2)}, ownerPresent=${ownerPresent}, witnessCount=${witnesses.length}`,
          });
        }
      }

      if (outcome.discovery) {
        this.history.recordEvent({
          tick: this.tick,
          year,
          season,
          type: 'discovery',
          actorIds: [agent.id],
          location: { x: agent.x, y: agent.y },
          summary: `${agent.id} discovered ${outcome.discovery.name}`,
          cause: outcome.discovery.cause,
        });
      }

      if (outcome.craftedTool) {
        this.toolsCrafted += 1;
        this.history.recordEvent({
          tick: this.tick,
          year,
          season,
          type: 'craft',
          actorIds: [agent.id],
          location: { x: agent.x, y: agent.y },
          summary: `${agent.id} crafted ${outcome.craftedTool.tool.kind}`,
          cause: `material_craft: wood=${outcome.craftedTool.tool.woodCost}, stone=${outcome.craftedTool.tool.stoneCost}`,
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
          type: 'agriculture',
          actorIds: [agent.id],
          location: {
            x: outcome.agricultureEvent.x,
            y: outcome.agricultureEvent.y,
          },
          summary: `${agent.id} established cultivated plot at (${outcome.agricultureEvent.x}, ${outcome.agricultureEvent.y})`,
          cause: `emergent_cultivation: cultivation=${outcome.agricultureEvent.cultivation.toFixed(2)}, sown=${outcome.agricultureEvent.sown.toFixed(2)}`,
        });
      }

      if (outcome.died) {
        if (outcome.died.cause === 'starvation') this.deathsStarvation += 1;
        if (outcome.died.cause === 'old_age') this.deathsAge += 1;

        this.history.recordEvent({
          tick: this.tick,
          year,
          season,
          type: 'death',
          actorIds: [agent.id],
          location: { x: agent.x, y: agent.y },
          summary: `${agent.id} died (${outcome.died.cause})`,
          cause: outcome.died.cause,
        });
      }
    }

    // Layer 3: Directed social graphs, bilateral barter, sharing, theft, teaching, reproduction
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
      if (evt.type === 'trade') {
        if (evt.isBarter) {
          this.barterTradesCount += 1;
        } else {
          this.sharesCount += 1;
        }
        if (evt.isMediumTrade && evt.mediumGood) {
          this.mediumTradesCount += 1;
          this.mediumUsageCounts[evt.mediumGood] += 1;
          const key = `${evt.location.x},${evt.location.y}`;
          const counts = this.recentMediumTradesByLocation[key] ?? {
            food: 0,
            wood: 0,
            stone: 0,
          };
          counts[evt.mediumGood] += 1;
          this.recentMediumTradesByLocation[key] = counts;
        }
      }
      if (evt.type === 'conflict') {
        if (evt.isRetaliation) {
          this.retaliationsCount += 1;
        } else {
          this.theftsCount += 1;
        }
      }
      if (evt.isMediated) this.mediatedDisputesCount += 1;

      this.history.recordEvent({
        tick: this.tick,
        year,
        season,
        type: evt.type,
        actorIds: evt.actorIds,
        location: evt.location,
        summary: evt.summary,
        cause: evt.cause,
      });
    }

    // Track knowledge mortality events (skills that vanish from all living agents)
    const currentSkills = getActiveKnowledgeTypes(this.agents);
    for (const prevSkill of this.previousActiveSkills) {
      if (!currentSkills.includes(prevSkill)) {
        this.knowledgeLossesCount += 1;
      }
    }
    this.previousActiveSkills = currentSkills;

    // Seasonal skill decay, exchange-medium decay, derived settlements, telemetry & keyframe
    if (season !== prevSeason) {
      const baseLiquidity = { food: 0.25, wood: 0.2, stone: 0.15 } as const;
      for (const agent of this.agents) {
        if (agent.alive) {
          decayUnusedSkills(agent.skills, agent.usedSkillsThisSeason);
          for (const g of ['food', 'wood', 'stone'] as const) {
            agent.goodLiquidity[g] =
              0.97 * agent.goodLiquidity[g] + 0.03 * baseLiquidity[g];
          }
          agent.recentBarterFailures = clamp(
            agent.recentBarterFailures * 0.85,
            0,
            20
          );
        }
      }

      const yearChanged = year !== prevYear;
      const tracked = trackSettlementClusters(
        this.agents,
        this.world,
        this.settlements,
        this.nextSettlementSeq,
        yearChanged,
        this.recentMediumTradesByLocation
      );
      for (const id of tracked.newlyEstablishedIds) {
        const s = tracked.settlements.find((st) => st.id === id);
        if (!s) continue;
        this.history.recordEvent({
          tick: this.tick,
          year,
          season,
          type: 'settlement',
          actorIds: [...s.memberIds],
          location: { x: s.x, y: s.y },
          summary: `${s.id} became established at (${s.x}, ${s.y}) with ${s.memberCount} members`,
          cause: `emergent_settlement: age=${s.ageYears}y, members=${s.memberCount}, focus=${s.dominantFocus}`,
        });
      }
      for (const id of tracked.dissolvedIds) {
        const prior = this.settlements.find((st) => st.id === id);
        if (!prior || prior.status !== 'established') continue;
        this.history.recordEvent({
          tick: this.tick,
          year,
          season,
          type: 'settlement',
          actorIds: [...prior.memberIds],
          location: { x: prior.x, y: prior.y },
          summary: `${prior.id} dissolved at (${prior.x}, ${prior.y})`,
          cause: `settlement_dissolved: age=${prior.ageYears}y, peak=${prior.peakMemberCount}`,
        });
      }
      this.settlements = tracked.settlements;
      this.nextSettlementSeq = tracked.nextSettlementSeq;
      this.recentMediumTradesByLocation = {};

      this.recordCurrentTelemetry();
    }
    if (year !== prevYear) {
      this.saveAnnualKeyframe(year);
    }
  }

  public getSnapshot(): WorldSnapshot {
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
        soilFertility: Number(t.soilFertility.toFixed(3)),
        markerStrength: Number(t.markerStrength.toFixed(4)),
        markerAgentId: t.markerAgentId,
        cachedFood: Number(t.cachedFood.toFixed(3)),
        cachedWood: Number(t.cachedWood.toFixed(3)),
        cachedStone: Number(t.cachedStone.toFixed(3)),
      })),
      agents: (() => {
        const living = this.agents.filter((o) => o.alive);
        return this.agents.map((a) => {
          const ostracizedLocally =
            a.alive && isLocallyOstracizedByPeers(a.id, living, a.x, a.y);
          return toAgentSnapshot(a, this.ticksPerYear, ostracizedLocally);
        });
      })(),
      recentEvents: this.history.events.slice(-50),
      telemetry: [...this.history.telemetry],
      settlements: cloneSettlements(this.settlements),
      availableKeyframeYears: this.history.getAvailableKeyframeYears(),
    };
  }

  public getEvents(sinceTick = 0): HistoricalEvent[] {
    return this.history.events.filter((e) => e.tick >= sinceTick);
  }

  public rewindToYear(year: number): boolean {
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
    this.mediatedDisputesCount = frame.mediatedDisputesCount;
    this.retaliationsCount = frame.retaliationsCount;
    this.trespassEventsCount = frame.trespassEventsCount;
    this.mediumTradesCount = frame.mediumTradesCount;
    this.mediumUsageCounts = { ...frame.mediumUsageCounts };
    this.settlements = cloneSettlements(frame.settlements);
    this.nextSettlementSeq = frame.nextSettlementSeq;
    this.recentMediumTradesByLocation = {};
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

  public applyCatalyst(type: CatalystType): void {
    this.world.activeCatalyst = {
      type,
      remainingTicks: this.config.ticksPerSeason,
    };

    const living = this.agents.filter((a) => a.alive);
    const loc =
      living.length > 0
        ? { x: living[0]!.x, y: living[0]!.y }
        : {
            x: Math.floor(this.world.width / 2),
            y: Math.floor(this.world.height / 2),
          };

    this.history.recordEvent({
      tick: this.tick,
      year: this.currentYear,
      season: this.currentSeason,
      type: 'catalyst',
      actorIds: [],
      location: loc,
      summary: `Environmental catalyst triggered: ${type}`,
      cause: `User/scenario catalyst ${type} applied for ${this.config.ticksPerSeason} ticks`,
    });
  }

  public exportStateJson(): string {
    return JSON.stringify(this.getSnapshot());
  }

  /**
   * Internal conservation readout for Milestone 1 & 2 invariant verification.
   */
  public getResourceConservationTotals(): {
    ledger: ResourceLedger;
    worldFood: number;
    agentFood: number;
  } {
    const worldFood = this.world.tiles.reduce(
      (s, t) => s + t.foodStock + t.cachedFood,
      0
    );
    const agentFood = this.agents.reduce((s, a) => s + a.inventoryFood, 0);
    return {
      ledger: { ...this.world.ledger },
      worldFood,
      agentFood,
    };
  }

  /**
   * Internal multi-resource conservation readout for Milestone 3 verification.
   */
  public getMultiResourceConservationTotals(): MultiResourceConservationTotals {
    const l = this.world.ledger;
    const worldFood = this.world.tiles.reduce(
      (s, t) => s + t.foodStock + t.cachedFood,
      0
    );
    const worldWood = this.world.tiles.reduce(
      (s, t) => s + t.woodStock + t.cachedWood,
      0
    );
    const worldStone = this.world.tiles.reduce(
      (s, t) => s + t.stoneStock + t.cachedStone,
      0
    );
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
      tools: { actual: totalTools, expected: toolsExpected, delta: totalTools - toolsExpected },
    };
  }

  public getKnowledgeLossesCount(): number {
    return this.knowledgeLossesCount;
  }

  public getInternalAgents(): AgentState[] {
    return this.agents;
  }

  public getInternalWorld(): WorldState {
    return this.world;
  }
}
