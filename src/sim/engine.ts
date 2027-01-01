import {
  adjustPeerTrust,
  clamp,
  createAgent,
  PERCEPTION_RADIUS,
  stepAgentBiologyAndUtility,
  toAgentSnapshot,
  type AgentState,
  type AgentTickOutcome,
} from './agents/agent.js';
import {
  maybeCreateVariantCandidate,
  observeNearbyPeers,
  verifyPendingEntry,
  OBSERVE_COOLDOWN_TICKS,
  VERIFY_MIN_MATCH_TOLERANCE,
  VERIFY_RELATIVE_TOLERANCE,
  type PublicObservationRecord,
} from './agents/provenance.js';
import {
  buildArtifactShadowInputs,
  buildContextPredicate,
  buildInputSignatureFromAction,
  mapActionToPrimitive,
} from './agents/m5-bridge.js';
import {
  cloneKnowledgeEntry,
  computeKnowledgeEvictionScore,
  decayKnowledgeEntries,
  deriveDomainKey,
  deriveMethodKey,
  getLivingActiveMethodKeys,
  KNOWLEDGE_DECAY_FACTOR,
  KNOWLEDGE_MIN_STRENGTH,
  MAX_KNOWLEDGE_ENTRIES,
  recordKnowledgeOutcome,
  recordMetaKnowledge,
  transmitKnowledge,
  type ActionPrimitive,
  type ContextPredicate,
  type FailureClass,
  type InputSignature,
  type KnowledgeEntry,
  type MetaKnowledgeEntry,
} from './agents/knowledge.js';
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
  biomeBaseFertility,
  createWorld,
  getTile,
  isWalkableBiome,
  stepWorldEcology,
  type ResourceLedger,
  type TileState,
  type WorldState,
} from './world/world.js';
import {
  cloneArtifactMassLedger,
  createEmptyArtifactMassLedger,
  isExperimentalArtifact,
  selectBestArtifactByProperty,
  type ArtifactMassLedger,
} from './agents/experimentation.js';
import {
  cacheSpoilageFactor,
  combineMaterialsToArtifact,
  cultivationCoefficient,
  DEFAULT_MATERIAL_REGISTRY,
  extractStoneCoefficient,
  extractWoodCoefficient,
  forageCoefficient,
  type ArtifactState,
} from './world/materials.js';

export { selectBestArtifactByProperty };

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

interface PendingVerification {
  agent: AgentState;
  entry: KnowledgeEntry;
  actualDelta: number;
  context: ContextPredicate;
}

interface ShadowAfterTickResult {
  publicObservation?: PublicObservationRecord;
  pendingVerification?: PendingVerification;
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
  private nextArtifactSeq = 1;
  private deathsStarvation = 0;
  private deathsAge = 0;
  private birthsCount = 0;
  private sharesCount = 0;
  private barterTradesCount = 0;
  private theftsCount = 0;
  private toolsCrafted = 0;
  private toolsBroken = 0;
  private artifactsCrafted = 0;
  private artifactsBroken = 0;
  private experimentAttempts = 0;
  private experimentDuds = 0;
  private teachingCount = 0;
  private warningCount = 0;
  private observationCount = 0;
  private verificationMatches = 0;
  private verificationMismatches = 0;
  private variantCount = 0;
  private artifactMassLedger: ArtifactMassLedger = createEmptyArtifactMassLedger();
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
      nextArtifactSeq: this.nextArtifactSeq,
      deathsStarvation: this.deathsStarvation,
      deathsAge: this.deathsAge,
      birthsCount: this.birthsCount,
      sharesCount: this.sharesCount,
      barterTradesCount: this.barterTradesCount,
      theftsCount: this.theftsCount,
      toolsCrafted: this.toolsCrafted,
      toolsBroken: this.toolsBroken,
      artifactsCrafted: this.artifactsCrafted,
      artifactsBroken: this.artifactsBroken,
      experimentAttempts: this.experimentAttempts,
      experimentDuds: this.experimentDuds,
      teachingCount: this.teachingCount,
      warningCount: this.warningCount,
      observationCount: this.observationCount,
      verificationMatches: this.verificationMatches,
      verificationMismatches: this.verificationMismatches,
      variantCount: this.variantCount,
      artifactMassLedger: this.artifactMassLedger,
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
    const activeKnowledgeTypes = getActiveKnowledgeTypes(this.agents, {
      experimentalLearning: Boolean(this.config.experimentalLearning),
    });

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
    const publicObservations: PublicObservationRecord[] = [];
    const pendingVerifications: PendingVerification[] = [];
    for (const agent of this.agents) {
      if (!agent.alive) continue;
      const preTile = getTile(this.world, agent.x, agent.y);
      const preFood = agent.inventoryFood;
      const preWood = agent.inventoryWood;
      const preStone = agent.inventoryStone;
      const preCultivation = preTile?.cultivation ?? 0;
      const preCachedFood = preTile?.cachedFood ?? 0;
      const outcome = stepAgentBiologyAndUtility(
        agent,
        this.world,
        season,
        this.tick,
        this.ticksPerYear,
        this.prng,
        this.nextMemoryId,
        this.nextToolId,
        this.agents,
        Boolean(this.config.experimentalLearning),
        () => `exp_artifact_${this.nextArtifactSeq++}`
      );

      if (outcome.experimentEvent) {
        const exp = outcome.experimentEvent;
        this.experimentAttempts += 1;
        if (exp.isDud) this.experimentDuds += 1;
        else this.artifactsCrafted += 1;

        for (const [mat, qty] of Object.entries(exp.consumedMass)) {
          if (qty <= 0) continue;
          if (mat === 'food' || mat === 'wood' || mat === 'stone') {
            this.artifactMassLedger.input[mat] += qty;
            if (exp.isDud) {
              this.artifactMassLedger.dudLost[mat] += qty;
            }
          }
        }

        const matSummary = Object.entries(exp.consumedMass)
          .sort((a, b) => (a[0] < b[0] ? -1 : a[0] > b[0] ? 1 : 0))
          .map(([m, q]) => `${m}=${q.toFixed(2)}`)
          .join(',');
        this.history.recordEvent({
          tick: this.tick,
          year,
          season,
          type: 'craft',
          actorIds: [agent.id],
          location: { x: agent.x, y: agent.y },
          summary: exp.isDud
            ? `${agent.id} failed combine experiment (${matSummary})`
            : `${agent.id} crafted experimental artifact ${exp.artifactId ?? ''} (${matSummary})`,
          cause: exp.isDud
            ? `m5_dud: method=${exp.methodKey}, stability=${exp.stability.toFixed(2)}, desperation=${exp.isDesperation}`
            : `m5_experiment: method=${exp.methodKey}, stability=${exp.stability.toFixed(2)}, desperation=${exp.isDesperation}`,
        });
      }

      if (outcome.brokenExperimentalArtifacts) {
        const context = preTile
          ? buildContextPredicate(preTile, biomeBaseFertility(preTile.biome), season)
          : null;
        for (const broken of outcome.brokenExperimentalArtifacts) {
          this.artifactsBroken += 1;
          for (const [mat, qty] of Object.entries(broken.salvaged)) {
            if (qty > 0 && (mat === 'food' || mat === 'wood' || mat === 'stone')) {
              this.artifactMassLedger.salvaged[mat] += qty;
            }
          }
          for (const [mat, qty] of Object.entries(broken.lost)) {
            if (qty > 0 && (mat === 'food' || mat === 'wood' || mat === 'stone')) {
              this.artifactMassLedger.lost[mat] += qty;
            }
          }
          if (context) {
            const sig = buildInputSignatureFromAction(
              agent.currentAction,
              broken.artifact
            );
            this.recordShadowKnowledge(
              agent,
              'apply',
              sig,
              context,
              0.5,
              -1,
              false,
              'breakage'
            );
          }
        }
      }

      if (!outcome.died) {
        const shadowResult = this.applyShadowAfterTick(
          agent,
          outcome,
          preTile,
          preFood,
          preWood,
          preStone,
          preCultivation,
          preCachedFood,
          season
        );
        if (shadowResult?.publicObservation) {
          publicObservations.push(shadowResult.publicObservation);
        }
        if (shadowResult?.pendingVerification) {
          pendingVerifications.push(shadowResult.pendingVerification);
        }
      }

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
    const experimentalLearning = Boolean(this.config.experimentalLearning);
    const interactionEvents = resolveLocalInteractions(
      this.agents,
      this.world,
      season,
      this.tick,
      this.prng,
      this.nextAgentId,
      this.nextMemoryId,
      this.ticksPerYear,
      { experimentalLearning }
    );
    for (const evt of interactionEvents) {
      if (evt.newborn) {
        this.ensureShadowState(evt.newborn);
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

      if (evt.type === 'discovery' && evt.cause.startsWith('m5_teach:')) {
        this.teachingCount += 1;
      } else if (evt.type === 'discovery' && evt.cause.startsWith('m5_warn:')) {
        this.warningCount += 1;
      }

      if (
        !experimentalLearning &&
        evt.type === 'discovery' &&
        evt.cause.startsWith('transmitted_from:') &&
        evt.actorIds.length >= 2
      ) {
        this.applyShadowTransmission(evt.actorIds[0]!, evt.actorIds[1]!);
      }
    }

    if (experimentalLearning) {
      this.runProvenanceTick(
        year,
        season,
        publicObservations,
        pendingVerifications
      );
    }

    // Track knowledge mortality events (skills that vanish from all living agents)
    const currentSkills = getActiveKnowledgeTypes(this.agents, {
      experimentalLearning,
    });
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
          if (agent.knowledge && agent.knowledge.length > 0) {
            agent.knowledge = decayKnowledgeEntries(
              agent.knowledge,
              KNOWLEDGE_DECAY_FACTOR,
              KNOWLEDGE_MIN_STRENGTH,
              this.tick,
              this.ticksPerYear
            );
          }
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

  private ensureShadowState(agent: AgentState): void {
    if (!agent.knowledge) agent.knowledge = [];
    if (!agent.peerHints) agent.peerHints = [];
    if (!agent.artifacts) agent.artifacts = [];
  }

  private recordShadowKnowledge(
    agent: AgentState,
    action: ActionPrimitive,
    inputSignature: InputSignature,
    context: ContextPredicate,
    expectedDelta: number,
    observedDelta: number,
    success: boolean,
    failureClass: FailureClass | null
  ): void {
    const result = recordKnowledgeOutcome(agent.knowledge ?? [], {
      action,
      inputSignature,
      context,
      expectedDelta,
      observedDelta,
      success,
      origin: 'self_experiment',
      failureClass,
      tick: this.tick,
      ticksPerYear: this.ticksPerYear,
    });
    agent.knowledge = result.entries;
  }

  private applyShadowAfterTick(
    agent: AgentState,
    outcome: AgentTickOutcome,
    preTile: TileState | undefined,
    preFood: number,
    preWood: number,
    preStone: number,
    preCultivation: number,
    preCachedFood: number,
    season: Season
  ): ShadowAfterTickResult | null {
    this.ensureShadowState(agent);
    const baseFertility = preTile ? biomeBaseFertility(preTile.biome) : 0;
    const context = preTile
      ? buildContextPredicate(preTile, baseFertility, season)
      : null;
    const postTile = getTile(this.world, agent.x, agent.y) ?? preTile;

    let craftDudRecorded = false;
    let craftStability = 0;
    let craftedDudId: string | null = null;

    // 1. Artifact shadow sync (pure: never touches world.ledger).
    if (outcome.craftedTool) {
      const tool = outcome.craftedTool.tool;
      const shadowId = `shadow_${tool.id}`;
      const inputs = buildArtifactShadowInputs(tool.woodCost, tool.stoneCost);
      if (inputs.length > 0) {
        this.nextArtifactSeq += 1;
        const combined = combineMaterialsToArtifact(
          inputs,
          {},
          agent.skills.crafting,
          DEFAULT_MATERIAL_REGISTRY,
          shadowId,
          this.tick
        );
        craftStability = combined.isDud ? 0 : combined.stability;
        if (combined.artifact) {
          agent.artifacts = (agent.artifacts ?? []).filter(
            (a) => a.id !== shadowId
          );
          agent.artifacts.push(combined.artifact);
        } else {
          craftedDudId = shadowId;
          craftDudRecorded = true;
          if (context) {
            const sig = buildInputSignatureFromAction(
              'craft_tool',
              null,
              tool.woodCost,
              tool.stoneCost
            );
            this.recordShadowKnowledge(
              agent,
              'combine',
              sig,
              context,
              0.5,
              0,
              false,
              'waste'
            );
          }
        }
      }
    }

    if (outcome.brokenTools) {
      for (const bt of outcome.brokenTools) {
        const shadowId = `shadow_${bt.id}`;
        if (agent.artifacts) {
          agent.artifacts = agent.artifacts.filter((a) => a.id !== shadowId);
        }
        if (context) {
          const sig = buildInputSignatureFromAction(
            'craft_tool',
            null,
            bt.woodCost,
            bt.stoneCost
          );
          this.recordShadowKnowledge(
            agent,
            'apply',
            sig,
            context,
            0.5,
            -1,
            false,
            'breakage'
          );
        }
      }
    }

    const existingById = new Map<string, ArtifactState>();
    for (const art of agent.artifacts ?? []) existingById.set(art.id, art);
    const aligned: ArtifactState[] = (agent.artifacts ?? []).filter(
      isExperimentalArtifact
    );
    for (const tool of agent.tools) {
      const shadowId = `shadow_${tool.id}`;
      if (craftedDudId !== null && shadowId === craftedDudId) continue;
      const existing = existingById.get(shadowId);
      if (existing) {
        if (Number.isFinite(tool.durability)) {
          const ratio =
            tool.maxDurability > 0
              ? clamp(tool.durability / tool.maxDurability, 0, 1)
              : 0;
          existing.durability = ratio * existing.maxDurability;
        }
        aligned.push(existing);
      } else {
        const inputs = buildArtifactShadowInputs(tool.woodCost, tool.stoneCost);
        if (inputs.length > 0) {
          this.nextArtifactSeq += 1;
          const combined = combineMaterialsToArtifact(
            inputs,
            {},
            agent.skills.crafting,
            DEFAULT_MATERIAL_REGISTRY,
            shadowId,
            this.tick
          );
          if (combined.artifact) aligned.push(combined.artifact);
        }
      }
    }
    agent.artifacts = aligned;

    // 2. Action outcome shadow recording.
    if (!context) return null;
    if (this.config.experimentalLearning) agent.context = context;
    const actionName = agent.currentAction;
    const primitive = mapActionToPrimitive(actionName);
    if (!primitive) return null;

    let delta: number | null = null;
    if (actionName === 'forage') {
      delta = agent.inventoryFood - preFood;
    } else if (actionName === 'gather_wood') {
      delta = agent.inventoryWood - preWood;
    } else if (actionName === 'gather_stone') {
      delta = agent.inventoryStone - preStone;
    } else if (actionName === 'tend_plot') {
      delta = ((postTile?.cultivation ?? preCultivation) - preCultivation) * 5;
    } else if (actionName === 'store_cache') {
      delta = (postTile?.cachedFood ?? preCachedFood) - preCachedFood;
    } else if (actionName === 'withdraw_cache') {
      delta = preCachedFood - (postTile?.cachedFood ?? preCachedFood);
    } else if (actionName === 'craft_tool') {
      if (craftDudRecorded) {
        const primaryArtifact = selectBestArtifactByProperty(
          agent.artifacts ?? [],
          actionName
        );
        const inputSignature = buildInputSignatureFromAction(
          actionName,
          primaryArtifact,
          outcome.craftedTool ? outcome.craftedTool.tool.woodCost : undefined,
          outcome.craftedTool ? outcome.craftedTool.tool.stoneCost : undefined
        );
        return {
          publicObservation: {
            actorId: agent.id,
            action: primitive,
            inputSignature,
            observedSuccess: false,
          },
        };
      }
      delta = outcome.craftedTool ? craftStability : 0;
    }

    const primaryArtifact = selectBestArtifactByProperty(
      agent.artifacts ?? [],
      actionName
    );
    const inputSignature = buildInputSignatureFromAction(
      actionName,
      primaryArtifact,
      outcome.craftedTool ? outcome.craftedTool.tool.woodCost : undefined,
      outcome.craftedTool ? outcome.craftedTool.tool.stoneCost : undefined
    );
    const success = delta !== null && delta > 0.001;
    const publicObservation: PublicObservationRecord = {
      actorId: agent.id,
      action: primitive,
      inputSignature,
      observedSuccess: success,
    };
    if (actionName === 'explore' || delta === null) {
      return { publicObservation };
    }

    const expectedDelta = primitive === 'combine' ? 0.5 : 0.25;
    if (this.config.experimentalLearning) {
      const methodKey = deriveMethodKey(primitive, inputSignature, context);
      const taught = (agent.knowledge ?? []).find(
        (entry) =>
          entry.methodKey === methodKey &&
          entry.origin === 'taught' &&
          !entry.independentlyVerified &&
          !entry.verificationResolved
      );
      if (taught) {
        // Single-write verification: skip recordShadowKnowledge for this trial.
        return {
          publicObservation,
          pendingVerification: {
            agent,
            entry: taught,
            actualDelta: delta,
            context,
          },
        };
      }
    }

    this.recordShadowKnowledge(
      agent,
      primitive,
      inputSignature,
      context,
      expectedDelta,
      delta,
      success,
      success ? null : 'underperform'
    );
    return { publicObservation };
  }

  private applyShadowTransmission(learnerId: string, teacherId: string): void {
    const learner = this.agents.find((a) => a.id === learnerId);
    const teacher = this.agents.find((a) => a.id === teacherId);
    if (!learner || !teacher || !learner.alive || !teacher.alive) return;
    this.ensureShadowState(learner);

    const best = (teacher.knowledge ?? [])
      .filter((entry) => entry.valence > 0 && entry.strength > 0)
      .sort(
        (a, b) =>
          b.strength - a.strength ||
          b.confidence - a.confidence ||
          (a.methodKey < b.methodKey ? -1 : a.methodKey > b.methodKey ? 1 : 0)
      )[0];
    if (!best) return;

    const trust = learner.trust[teacher.id] ?? 0.3;
    const copy = transmitKnowledge(
      best,
      trust,
      learner.traits.curiosity,
      this.tick,
      undefined,
      0,
      teacher.id
    );

    const list = (learner.knowledge ?? []).slice();
    const existingIndex = list.findIndex(
      (e) => e.methodKey === copy.methodKey
    );
    if (existingIndex >= 0) {
      const existing = list[existingIndex]!;
      if (!existing.independentlyVerified && copy.confidence > existing.confidence) {
        list[existingIndex] = copy;
      }
    } else {
      while (list.length >= MAX_KNOWLEDGE_ENTRIES) {
        let weakestIndex = 0;
        let weakestScore = computeKnowledgeEvictionScore(list[0]!);
        for (let i = 1; i < list.length; i++) {
          const score = computeKnowledgeEvictionScore(list[i]!);
          const current = list[weakestIndex]!;
          if (
            score < weakestScore ||
            (score === weakestScore &&
              (list[i]!.createdTick < current.createdTick ||
                (list[i]!.createdTick === current.createdTick &&
                  list[i]!.methodKey < current.methodKey)))
          ) {
            weakestIndex = i;
            weakestScore = score;
          }
        }
        list.splice(weakestIndex, 1);
      }
      list.push(copy);
    }
    learner.knowledge = list;

    const domainKey = deriveDomainKey(best.action, best.inputSignature);
    learner.peerHints = recordMetaKnowledge(learner.peerHints ?? [], {
      peerId: teacher.id,
      domainKey,
      perceivedReliability: clamp(best.confidence, 0, 1),
      observedTick: this.tick,
      strength: 1,
    });
  }

  private cloneShadowArtifact(art: ArtifactState): ArtifactState {
    return {
      ...art,
      inputMassBreakdown: { ...art.inputMassBreakdown },
      properties: { ...art.properties },
    };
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
          return toAgentSnapshot(a, this.ticksPerYear, ostracizedLocally, {
            experimentalLearning: Boolean(this.config.experimentalLearning),
          });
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
    this.nextArtifactSeq = frame.nextArtifactSeq;
    this.deathsStarvation = frame.deathsStarvation;
    this.deathsAge = frame.deathsAge;
    this.birthsCount = frame.birthsCount;
    this.sharesCount = frame.sharesCount;
    this.barterTradesCount = frame.barterTradesCount;
    this.theftsCount = frame.theftsCount;
    this.toolsCrafted = frame.toolsCrafted;
    this.toolsBroken = frame.toolsBroken;
    this.artifactsCrafted = frame.artifactsCrafted;
    this.artifactsBroken = frame.artifactsBroken;
    this.experimentAttempts = frame.experimentAttempts;
    this.experimentDuds = frame.experimentDuds;
    this.teachingCount = frame.teachingCount;
    this.warningCount = frame.warningCount;
    this.observationCount = frame.observationCount;
    this.verificationMatches = frame.verificationMatches;
    this.verificationMismatches = frame.verificationMismatches;
    this.variantCount = frame.variantCount;
    this.artifactMassLedger = cloneArtifactMassLedger(frame.artifactMassLedger);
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

  /** Read-only shadow readout: strictly living carriers only (Law 5). */
  public getShadowLivingMethodKeys(): string[] {
    return getLivingActiveMethodKeys(this.agents);
  }

  /** Deterministic serialized view of all agents' shadow state for rewind checks. */
  public getShadowStateDigest(): {
    nextArtifactSeq: number;
    agents: Array<{
      id: string;
      alive: boolean;
      knowledge: KnowledgeEntry[];
      peerHints: MetaKnowledgeEntry[];
      artifacts: ArtifactState[];
    }>;
  } {
    return {
      nextArtifactSeq: this.nextArtifactSeq,
      agents: this.agents.map((agent) => ({
        id: agent.id,
        alive: agent.alive,
        knowledge: (agent.knowledge ?? []).map((entry) =>
          cloneKnowledgeEntry(entry)
        ),
        peerHints: (agent.peerHints ?? []).map((hint) => ({ ...hint })),
        artifacts: (agent.artifacts ?? []).map((art) =>
          this.cloneShadowArtifact(art)
        ),
      })),
    };
  }

  /** Measures real serialized keyframe JSON sizes for Decision 6 monitoring. */
  public getKeyframeStats(): {
    count: number;
    totalEstimatedJsonBytes: number;
    maxKeyframeBytes: number;
    avgAgentShadowBytes: number;
  } {
    const frames = Array.from(this.history.keyframes.values());
    let totalEstimatedJsonBytes = 0;
    let maxKeyframeBytes = 0;
    let shadowBytesSum = 0;
    let agentCount = 0;
    for (const frame of frames) {
      const bytes = utf8ByteLength(JSON.stringify(frame));
      totalEstimatedJsonBytes += bytes;
      if (bytes > maxKeyframeBytes) maxKeyframeBytes = bytes;
      for (const agent of frame.agents) {
        shadowBytesSum += utf8ByteLength(
          JSON.stringify({
            knowledge: agent.knowledge ?? [],
            peerHints: agent.peerHints ?? [],
            artifacts: agent.artifacts ?? [],
          })
        );
        agentCount += 1;
      }
    }
    return {
      count: frames.length,
      totalEstimatedJsonBytes,
      maxKeyframeBytes,
      avgAgentShadowBytes: agentCount > 0 ? shadowBytesSum / agentCount : 0,
    };
  }

  /** Read-only M5.3 provenance counters. Never mutates simulation state. */
  public getProvenanceMetrics(): {
    enabled: boolean;
    teachingCount: number;
    warningCount: number;
    observationCount: number;
    verificationMatches: number;
    verificationMismatches: number;
    variantCount: number;
  } {
    return {
      enabled: Boolean(this.config.experimentalLearning),
      teachingCount: this.teachingCount,
      warningCount: this.warningCount,
      observationCount: this.observationCount,
      verificationMatches: this.verificationMatches,
      verificationMismatches: this.verificationMismatches,
      variantCount: this.variantCount,
    };
  }

  /** Engine-tick M5.3 hooks: observation, single-write verification, variants. */
  private runProvenanceTick(
    year: number,
    season: Season,
    publicObservations: readonly PublicObservationRecord[],
    pendingVerifications: readonly PendingVerification[]
  ): void {
    // Skip observers that are still inside the 30-tick observation cooldown.
    const eligibleObservers = this.agents.filter(
      (agent) =>
        agent.alive &&
        (agent.lastObserveTick === undefined ||
          this.tick - agent.lastObserveTick >= OBSERVE_COOLDOWN_TICKS)
    );
    const buckets = new Map<number, AgentState[]>();
    if (eligibleObservers.length > 0) {
      for (const agent of this.agents) {
        if (!agent.alive) continue;
        const key = agent.y * this.world.width + agent.x;
        const list = buckets.get(key);
        if (list) list.push(agent);
        else buckets.set(key, [agent]);
      }
    }

    for (const observer of eligibleObservers) {
      const candidates: AgentState[] = [];
      const scanRadius = PERCEPTION_RADIUS + 1;
      for (let dy = -scanRadius; dy <= scanRadius; dy++) {
        for (let dx = -scanRadius; dx <= scanRadius; dx++) {
          if (Math.abs(dx) + Math.abs(dy) > scanRadius) continue;
          const nx = observer.x + dx;
          const ny = observer.y + dy;
          if (
            nx < 0 ||
            nx >= this.world.width ||
            ny < 0 ||
            ny >= this.world.height
          ) {
            continue;
          }
          const bucket = buckets.get(ny * this.world.width + nx);
          if (!bucket) continue;
          for (const peer of bucket) candidates.push(peer);
        }
      }
      const obsResult = observeNearbyPeers(
        observer,
        candidates,
        this.tick,
        publicObservations,
        {
          experimentalLearning: true,
          biomeClass: observer.context?.biomeClass,
        }
      );
      if (obsResult.hintsWritten > 0) {
        this.observationCount += obsResult.hintsWritten;
        if (obsResult.newHints > 0) {
          this.history.recordEvent({
            tick: this.tick,
            year,
            season,
            type: 'discovery',
            actorIds: [observer.id],
            location: { x: observer.x, y: observer.y },
            summary: `${observer.id} observed ${obsResult.hintsWritten} nearby peer action(s)`,
            cause: `m5_observe: observer=${observer.id}, hints=${obsResult.hintsWritten}`,
          });
        }
      }
    }

    const aliveIds = new Set(
      this.agents.filter((agent) => agent.alive).map((agent) => agent.id)
    );
    for (const pending of pendingVerifications) {
      const agent = pending.agent;
      if (!agent.alive) continue;
      const entry = (agent.knowledge ?? []).find(
        (candidate) =>
          candidate.methodKey === pending.entry.methodKey &&
          candidate.origin === 'taught' &&
          !candidate.independentlyVerified &&
          !candidate.verificationResolved
      );
      if (!entry) continue;
      const tolerance = Math.max(
        VERIFY_MIN_MATCH_TOLERANCE,
        VERIFY_RELATIVE_TOLERANCE * Math.abs(entry.expectedDelta)
      );
      const result = verifyPendingEntry(
        agent,
        entry,
        pending.actualDelta,
        tolerance,
        this.tick,
        pending.context,
        aliveIds,
        this.nextMemoryId
      );
      if (!result.resolved) continue;
      if (result.verified) this.verificationMatches += 1;
      else this.verificationMismatches += 1;
      this.history.recordEvent({
        tick: this.tick,
        year,
        season,
        type: 'discovery',
        actorIds:
          entry.reportedByAgentId !== undefined
            ? [agent.id, entry.reportedByAgentId]
            : [agent.id],
        location: { x: agent.x, y: agent.y },
        summary: `${agent.id} ${result.verified ? 'verified' : 'rejected'} method ${entry.methodKey}`,
        cause: `m5_verify: method=${entry.methodKey}, result=${result.verified ? 'match' : 'mismatch'}, context=comparable`,
      });
    }

    for (const agent of this.agents) {
      if (!agent.alive) continue;
      const result = maybeCreateVariantCandidate(
        agent,
        this.tick,
        this.prng
      );
      if (result.variantEmitted && result.candidate) {
        this.variantCount += 1;
        this.history.recordEvent({
          tick: this.tick,
          year,
          season,
          type: 'discovery',
          actorIds: [agent.id],
          location: { x: agent.x, y: agent.y },
          summary: `${agent.id} refined method ${result.candidate.methodKey}`,
          cause: `m5_variant: parent=${result.candidate.parentMethodKey ?? 'none'}, child=${result.candidate.methodKey}, depth=${result.candidate.refinementDepth ?? 0}`,
        });
      }
    }
  }

  /** Read-only M5.2 experimentation & artifact mass conservation metrics. */
  public getExperimentationMetrics(): {
    enabled: boolean;
    attempts: number;
    duds: number;
    artifactsCrafted: number;
    artifactsBroken: number;
    livingMethodKeys: string[];
    failedEntryCount: number;
    avgKnowledgeConfidence: number;
    artifactMassCheck: {
      food: { embodied: number; expected: number; delta: number };
      wood: { embodied: number; expected: number; delta: number };
      stone: { embodied: number; expected: number; delta: number };
    };
  } {
    const livingKeys = new Set<string>();
    let failedEntryCount = 0;
    let confSum = 0;
    let confCount = 0;
    const embodied = { food: 0, wood: 0, stone: 0 };

    for (const agent of this.agents) {
      for (const art of agent.artifacts ?? []) {
        if (!isExperimentalArtifact(art)) continue;
        embodied.food += art.inputMassBreakdown.food ?? 0;
        embodied.wood += art.inputMassBreakdown.wood ?? 0;
        embodied.stone += art.inputMassBreakdown.stone ?? 0;
      }
      if (!agent.alive) continue;
      for (const entry of agent.knowledge ?? []) {
        livingKeys.add(entry.methodKey);
        if (entry.valence < 0 || entry.failureCount > 0) {
          failedEntryCount += 1;
        }
        confSum += entry.confidence;
        confCount += 1;
      }
    }

    const l = this.artifactMassLedger;
    const makeCheck = (mat: 'food' | 'wood' | 'stone') => {
      const expected =
        l.input[mat] - l.dudLost[mat] - l.salvaged[mat] - l.lost[mat];
      return {
        embodied: embodied[mat],
        expected,
        delta: embodied[mat] - expected,
      };
    };

    return {
      enabled: Boolean(this.config.experimentalLearning),
      attempts: this.experimentAttempts,
      duds: this.experimentDuds,
      artifactsCrafted: this.artifactsCrafted,
      artifactsBroken: this.artifactsBroken,
      livingMethodKeys: Array.from(livingKeys).sort(),
      failedEntryCount,
      avgKnowledgeConfidence: confCount > 0 ? confSum / confCount : 0,
      artifactMassCheck: {
        food: makeCheck('food'),
        wood: makeCheck('wood'),
        stone: makeCheck('stone'),
      },
    };
  }
}

function utf8ByteLength(text: string): number {
  let bytes = 0;
  for (let i = 0; i < text.length; i++) {
    const code = text.charCodeAt(i);
    if (code < 0x80) {
      bytes += 1;
    } else if (code < 0x800) {
      bytes += 2;
    } else if (code >= 0xd800 && code <= 0xdbff) {
      bytes += 4;
      i += 1;
    } else {
      bytes += 3;
    }
  }
  return bytes;
}
