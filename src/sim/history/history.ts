import type { AgentState } from '../agents/agent.js';
import {
  cloneArtifactMassLedger,
  type ArtifactMassLedger,
} from '../agents/experimentation.js';
import { cloneKnowledgeEntry } from '../agents/knowledge.js';
import type {
  HistoricalEvent,
  SettlementSnapshot,
  TelemetryPoint,
} from '../contract.js';
import type { ArtifactState } from '../world/materials.js';
import type { WorldState } from '../world/world.js';

export interface AnnualKeyframe {
  year: number;
  tick: number;
  prngState: number;
  nextAgentSeq: number;
  nextEventSeq: number;
  nextMemorySeq: number;
  nextToolSeq: number;
  nextArtifactSeq: number;
  deathsStarvation: number;
  deathsAge: number;
  birthsCount: number;
  sharesCount: number;
  barterTradesCount: number;
  theftsCount: number;
  toolsCrafted: number;
  toolsBroken: number;
  artifactsCrafted: number;
  artifactsBroken: number;
  experimentAttempts: number;
  experimentDuds: number;
  teachingCount: number;
  warningCount: number;
  observationCount: number;
  verificationMatches: number;
  verificationMismatches: number;
  variantCount: number;
  artifactMassLedger: ArtifactMassLedger;
  agricultureEventsCount: number;
  knowledgeLossesCount: number;
  mediatedDisputesCount: number;
  retaliationsCount: number;
  trespassEventsCount: number;
  mediumTradesCount: number;
  mediumUsageCounts: { food: number; wood: number; stone: number };
  settlements: SettlementSnapshot[];
  nextSettlementSeq: number;
  previousActiveSkills: string[];
  world: WorldState;
  agents: AgentState[];
  eventsLength: number;
  telemetryLength: number;
}

export function cloneWorldState(world: WorldState): WorldState {
  return {
    width: world.width,
    height: world.height,
    tiles: world.tiles.map((t) => ({ ...t })),
    ledger: { ...world.ledger },
    activeCatalyst: world.activeCatalyst ? { ...world.activeCatalyst } : null,
  };
}

function cloneArtifact(artifact: ArtifactState): ArtifactState {
  return {
    ...artifact,
    inputMassBreakdown: { ...artifact.inputMassBreakdown },
    properties: { ...artifact.properties },
  };
}

export function cloneAgents(agents: AgentState[]): AgentState[] {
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
    memories: a.memories.map((m) => ({ ...m })),
    goodLiquidity: { ...a.goodLiquidity },
    plotHarvestStreak: a.plotHarvestStreak ? { ...a.plotHarvestStreak } : null,
    knowledge: a.knowledge
      ? a.knowledge.map((entry) => cloneKnowledgeEntry(entry))
      : [],
    peerHints: a.peerHints ? a.peerHints.map((hint) => ({ ...hint })) : [],
    artifacts: a.artifacts ? a.artifacts.map((art) => cloneArtifact(art)) : [],
    ...(a.context ? { context: { ...a.context } } : {}),
    ...(a.teachCooldowns ? { teachCooldowns: { ...a.teachCooldowns } } : {}),
    ...(a.observeCooldowns
      ? { observeCooldowns: { ...a.observeCooldowns } }
      : {}),
  }));
}

export function cloneSettlements(
  settlements: readonly SettlementSnapshot[]
): SettlementSnapshot[] {
  return settlements.map((s) => ({ ...s, memberIds: [...s.memberIds] }));
}

export class HistoryLedger {
  public events: HistoricalEvent[] = [];
  public telemetry: TelemetryPoint[] = [];
  public keyframes: Map<number, AnnualKeyframe> = new Map();
  public nextEventSeq = 1;

  public recordEvent(event: Omit<HistoricalEvent, 'id'>): HistoricalEvent {
    const full: HistoricalEvent = {
      ...event,
      id: `evt_${this.nextEventSeq++}`,
    };
    this.events.push(full);
    return full;
  }

  public recordTelemetry(point: TelemetryPoint): void {
    this.telemetry.push(point);
  }

  public saveKeyframe(frame: AnnualKeyframe): void {
    this.keyframes.set(frame.year, {
      ...frame,
      artifactMassLedger: cloneArtifactMassLedger(frame.artifactMassLedger),
      previousActiveSkills: [...frame.previousActiveSkills],
      mediumUsageCounts: { ...frame.mediumUsageCounts },
      settlements: cloneSettlements(frame.settlements),
      world: cloneWorldState(frame.world),
      agents: cloneAgents(frame.agents),
    });
  }

  public getAvailableKeyframeYears(): number[] {
    return Array.from(this.keyframes.keys()).sort((a, b) => a - b);
  }
}
