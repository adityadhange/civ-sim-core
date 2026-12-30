import type { AgentState } from '../agents/agent.js';

export interface DerivedSettlement {
  x: number;
  y: number;
  memberIds: string[];
  avgCooperation: number;
}

/**
 * Layer 4: Purely derived readouts of emergent spatial clusters and shared discoveries.
 * Never mutates simulation rules or unlocks top-down capabilities.
 */
export function deriveSettlementClusters(agents: AgentState[]): DerivedSettlement[] {
  const living = agents.filter((a) => a.alive);
  const visited = new Set<string>();
  const clusters: DerivedSettlement[] = [];

  for (const seedAgent of living) {
    if (visited.has(seedAgent.id)) continue;
    const group: AgentState[] = [seedAgent];
    visited.add(seedAgent.id);

    for (const other of living) {
      if (visited.has(other.id)) continue;
      const dist = Math.abs(other.x - seedAgent.x) + Math.abs(other.y - seedAgent.y);
      if (dist <= 3) {
        group.push(other);
        visited.add(other.id);
      }
    }

    if (group.length >= 3) {
      const cx = Math.round(group.reduce((s, a) => s + a.x, 0) / group.length);
      const cy = Math.round(group.reduce((s, a) => s + a.y, 0) / group.length);
      const avgCoop = group.reduce((s, a) => s + a.traits.cooperation, 0) / group.length;
      clusters.push({
        x: cx,
        y: cy,
        memberIds: group.map((a) => a.id),
        avgCooperation: avgCoop,
      });
    }
  }

  return clusters;
}

export function countDistinctLivingDiscoveries(agents: AgentState[]): number {
  const known = new Set<string>();
  for (const agent of agents) {
    if (!agent.alive) continue;
    for (const d of agent.knownDiscoveries) {
      known.add(d);
    }
  }
  return known.size;
}
