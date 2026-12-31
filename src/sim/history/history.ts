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

export interface AnnualKeyframe {
  year: number;
  tick: number;
  prngState: number;
  nextAgentSeq: number;
  nextMemorySeq: number;
  nextEventSeq: number;
  nextSettlementSeq: number;
  nextToolSeq: number;
  nextArtifactSeq: number;
  birthsCount: number;
  deathsCount: number;
  starvationDeaths: number;
  disputesCount: number;
  ostracismsCount: number;
  theftsCount: number;
  toolsCrafted: number;
  toolsBroken: number;
  artifactsCrafted: number;
  artifactsBroken: number;
  experimentAttempts: number;
  experimentDuds: number;
  artifactMassLedger: ArtifactMassLedger;
  teachingCount: number;
  warningCount: number;
  observationCount: number;
  verificationMatches: number;
  verificationMismatches: number;
  variantCount: number;
  agricultureEventsCount: number;
  knowledgeLossesCount: number;
  mediatedDisputesCount: number;
  mediumTradesCount: number;
  previousActiveSkills: string[];
  mediumUsageCounts: Record<string, number>;
  settlements: SettlementSnapshot[];
  eventsCountAtYear: number;
  telemetryCountAtYear: number;
  agents: AgentState[];
}

function cloneRecordNumbers(
  src: Record<string, number> | undefined
): Record<string, number> | undefined {
  if (!src) return undefined;
  const out: Record<string, number> = {};
  for (const key of Object.keys(src).sort((a, b) => (a < b ? -1 : a > b ? 1 : 0))) {
    out[key] = src[key]!;
  }
  return out;
}

export function cloneAgents(agents: readonly AgentState[]): AgentState[] {
  return agents.map((a) => ({
    ...a,
    parentIds: [...a.parentIds],
    trust: { ...a.trust },
    traits: { ...a.traits },
    skills: { ...a.skills },
    actionCounts: { ...a.actionCounts },
    usedSkillsThisSeason: { ...a.usedSkillsThisSeason },
    knownDiscoveries: [...a.knownDiscoveries],
    memories: a.memories.map((m) => ({ ...m })),
    goodLiquidity: { ...a.goodLiquidity },
    plotHarvestStreak: a.plotHarvestStreak ? { ...a.plotHarvestStreak } : null,
    knowledge: a.knowledge ? a.knowledge.map(cloneKnowledgeEntry) : [],
    peerHints: a.peerHints ? a.peerHints.map((h) => ({ ...h })) : [],
    artifacts: a.artifacts
      ? a.artifacts.map((art) => ({
          ...art,
          inputMassBreakdown: { ...art.inputMassBreakdown },
          properties: { ...art.properties },
        }))
      : [],
    teachCooldowns: cloneRecordNumbers(a.teachCooldowns),
    warnCooldowns: cloneRecordNumbers(a.warnCooldowns),
  }));
}

function cloneSettlements(
  settlements: readonly SettlementSnapshot[]
): SettlementSnapshot[] {
  return settlements.map((s) => ({
    ...s,
    memberIds: [...s.memberIds],
    resourceTotals: { ...s.resourceTotals },
    primaryRoles: [...s.primaryRoles],
  }));
}

export class HistoryLedger {
  public readonly events: HistoricalEvent[] = [];
  public readonly telemetry: TelemetryPoint[] = [];
  public readonly keyframes = new Map<number, AnnualKeyframe>();
  private readonly maxEvents: number;

  public constructor(maxEvents = 1200) {
    this.maxEvents = maxEvents;
  }

  public recordEvent(event: HistoricalEvent): void {
    this.events.push(event);
    if (this.events.length > this.maxEvents) {
      this.events.splice(0, this.events.length - this.maxEvents);
    }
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
      agents: cloneAgents(frame.agents),
    });
  }

  public getKeyframe(year: number): AnnualKeyframe | undefined {
    return this.keyframes.get(year);
  }

  public truncateTo(eventsCount: number, telemetryCount: number): void {
    this.events.length = Math.max(0, Math.min(eventsCount, this.events.length));
    this.telemetry.length = Math.max(
      0,
      Math.min(telemetryCount, this.telemetry.length)
    );
  }

  public clear(): void {
    this.events.length = 0;
    this.telemetry.length = 0;
    this.keyframes.clear();
  }
}
