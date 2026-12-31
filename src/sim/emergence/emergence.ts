import type { AgentState } from '../agents/agent.js';
import { projectLegacyDiscoveries } from '../agents/legacy-projection.js';

export interface ActiveKnowledgeOptions {
  experimentalLearning?: boolean;
}

export function getActiveKnowledgeTypes(
  agents: readonly AgentState[],
  options?: ActiveKnowledgeOptions
): string[] {
  const set = new Set<string>();
  if (options?.experimentalLearning) {
    for (const agent of agents) {
      if (!agent.alive) continue;
      for (const label of projectLegacyDiscoveries(agent)) {
        set.add(label);
      }
    }
    return Array.from(set).sort((a, b) => (a < b ? -1 : a > b ? 1 : 0));
  }

  for (const agent of agents) {
    if (!agent.alive) continue;
    for (const d of agent.knownDiscoveries) {
      set.add(d);
    }
  }
  return Array.from(set).sort((a, b) => (a < b ? -1 : a > b ? 1 : 0));
}
