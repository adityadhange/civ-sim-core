import {
  createAgent,
  stepAgentBiologyAndUtility,
  toAgentSnapshot,
  type AgentState,
} from './agents/agent.js';
import type {
  CatalystType,
  HistoricalEvent,
  ISimulationEngine,
  Season,
  WorldConfig,
  WorldSnapshot,
} from './contract.js';
import { getActiveKnowledgeTypes } from './emergence/emergence.js';
import { cloneAgents, cloneWorldState, HistoryLedger } from './history/history.js';
import { resolveLocalInteractions } from './interactions/interactions.js';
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

export class SimulationEngine implements ISimulationEngine {
  private readonly config: WorldConfig;
  private readonly prng: PRNG;
  private world: WorldState;
  private agents: AgentState[] = [];
  private history: HistoryLedger;

  private tick = 0;
  private nextAgentSeq = 1;
  private nextMemorySeq = 1;
  private deathsStarvation = 0;
  private deathsAge = 0;
  private birthsCount = 0;
  private sharesCount = 0;
  private theftsCount = 0;
  private knowledgeLossesCount = 0;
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
      deathsStarvation: this.deathsStarvation,
      deathsAge: this.deathsAge,
      birthsCount: this.birthsCount,
      sharesCount: this.sharesCount,
      theftsCount: this.theftsCount,
      knowledgeLossesCount: this.knowledgeLossesCount,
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
    const avgHealth =
      living.length > 0
        ? living.reduce((s, a) => s + a.health, 0) / living.length
        : 0;
    const avgGeneration =
      living.length > 0
        ? living.reduce((s, a) => s + a.generation, 0) / living.length
        : 0;
    const activeKnowledgeTypes = getActiveKnowledgeTypes(this.agents);

    this.history.recordTelemetry({
      year: this.currentYear,
      season: this.currentSeason,
      population: living.length,
      totalFoodStock: Number(totalFoodStock.toFixed(2)),
      avgHealth: Number(avgHealth.toFixed(2)),
      deathsStarvation: this.deathsStarvation,
      deathsAge: this.deathsAge,
      discoveriesCount: activeKnowledgeTypes.length,
      births: this.birthsCount,
      avgGeneration: Number(avgGeneration.toFixed(2)),
      activeKnowledgeTypes,
      sharesCount: this.sharesCount,
      theftsCount: this.theftsCount,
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

    // Layer 1: Ecology
    stepWorldEcology(this.world, season);

    // Layer 2: Agent biology, bounded memory & Utility AI
    for (const agent of this.agents) {
      if (!agent.alive) continue;
      const outcome = stepAgentBiologyAndUtility(
        agent,
        this.world,
        season,
        this.tick,
        this.ticksPerYear,
        this.prng,
        this.nextMemoryId
      );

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

    // Layer 3: Directed social graphs, sharing, theft, teaching, reproduction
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
      if (evt.type === 'trade') this.sharesCount += 1;
      if (evt.type === 'conflict') this.theftsCount += 1;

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

    // Seasonal telemetry & annual keyframe
    if (season !== prevSeason) {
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
      })),
      agents: this.agents.map((a) => toAgentSnapshot(a, this.ticksPerYear)),
      recentEvents: this.history.events.slice(-50),
      telemetry: [...this.history.telemetry],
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
    this.deathsStarvation = frame.deathsStarvation;
    this.deathsAge = frame.deathsAge;
    this.birthsCount = frame.birthsCount;
    this.sharesCount = frame.sharesCount;
    this.theftsCount = frame.theftsCount;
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
   * Internal conservation & telemetry helpers for invariant verification.
   */
  public getResourceConservationTotals(): {
    ledger: ResourceLedger;
    worldFood: number;
    agentFood: number;
  } {
    const worldFood = this.world.tiles.reduce((s, t) => s + t.foodStock, 0);
    const agentFood = this.agents.reduce((s, a) => s + a.inventoryFood, 0);
    return {
      ledger: { ...this.world.ledger },
      worldFood,
      agentFood,
    };
  }

  public getKnowledgeLossesCount(): number {
    return this.knowledgeLossesCount;
  }

  public getInternalAgents(): AgentState[] {
    return this.agents;
  }
}
