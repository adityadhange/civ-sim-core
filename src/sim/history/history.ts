import type { AgentState } from '../agents/agent.js';
import type { HistoricalEvent, TelemetryPoint } from '../contract.js';
import type { WorldState } from '../world/world.js';

export interface AnnualKeyframe {
  year: number;
  tick: number;
  prngState: number;
  nextAgentSeq: number;
  nextEventSeq: number;
  deathsStarvation: number;
  deathsAge: number;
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

export function cloneAgents(agents: AgentState[]): AgentState[] {
  return agents.map((a) => ({
    ...a,
    trustByAgent: { ...a.trustByAgent },
    traits: { ...a.traits },
    knownDiscoveries: [...a.knownDiscoveries],
    memorySites: a.memorySites.map((m) => ({ ...m })),
  }));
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
      world: cloneWorldState(frame.world),
      agents: cloneAgents(frame.agents),
    });
  }

  public getAvailableKeyframeYears(): number[] {
    return Array.from(this.keyframes.keys()).sort((a, b) => a - b);
  }
}
