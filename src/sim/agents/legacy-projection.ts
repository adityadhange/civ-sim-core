/**
 * Compatibility adapter: projectLegacyDiscoveries.
 * Isolates all 4 legacy discovery string literals strictly here.
 * Read-only compatibility projection for v0.5 only (scheduled for removal in v0.6).
 * Never read by gameplay branches when experimentalLearning === true.
 */

import { KNOWLEDGE_MIN_STRENGTH } from './knowledge.js';
import type { AgentState } from './agent.js';

export function projectLegacyDiscoveries(
  agent: Pick<AgentState, 'alive' | 'knowledge'>
): string[] {
  if (!agent.alive) return [];

  const knowledge = agent.knowledge;
  if (!knowledge || knowledge.length === 0) return [];

  const set = new Set<string>();
  for (const entry of knowledge) {
    if (
      !entry.independentlyVerified ||
      entry.valence <= 0 ||
      entry.strength < KNOWLEDGE_MIN_STRENGTH
    ) {
      continue;
    }
    if (entry.action === 'gather' && entry.context.biomeClass === 'wet_lowland') {
      set.add('river_foraging');
    }
    if (entry.action === 'store') {
      set.add('winter_caching');
    }
    if (entry.action === 'traverse' && entry.context.biomeClass === 'coast') {
      set.add('coastal_scouting');
    }
    if (entry.action === 'tend') {
      set.add('agriculture_tend');
    }
  }

  return Array.from(set).sort((a, b) => (a < b ? -1 : a > b ? 1 : 0));
}
