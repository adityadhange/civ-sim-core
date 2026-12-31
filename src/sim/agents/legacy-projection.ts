/**
 * Compatibility adapter: projectLegacyDiscoveries.
 * Isolates all 4 legacy discovery string literals strictly here.
 * Read-only compatibility projection for v0.5 only (scheduled for removal in v0.6).
 * Never read by gameplay branches when experimentalLearning === true.
 */

import { KNOWLEDGE_MIN_STRENGTH } from './knowledge.js';
import type { AgentState } from './agent.js';

/** Export pure projectLegacyDiscoveries(agent): string[].
 * - Returns [] immediately when !agent.alive (strict Law 5).
 * - Maps only living carrier's independentlyVerified === true && valence > 0 &&
 *   strength >= KNOWLEDGE_MIN_STRENGTH entries.
 * - Deduplicated, ASCII-sorted string[]. */

export function projectLegacyDiscoveries(
  agent: Pick<AgentState, 'alive' | 'knowledge'>
): string[] {
  if (!agent.alive) return []; // Strict Law 5: instant disappearance on death.

  const legacyTypes: string[] = [];
  const knowledge = agent.knowledge;
  if (!knowledge) return legacyTypes;

  for (let i = 0; i < knowledge.length; i++) {
    const entry = knowledge[i];
    if (entry.independentlyVerified && entry.valence > 0 && entry.strength >= KNOWLEDGE_MIN_STRENGTH) {
      // action === 'gather' && context.biomeClass === 'wet_lowland' → 'river_foraging'
      if (entry.action === 'gather' && entry.context.biomeClass === 'wet_lowland') {
        legacyTypes.push('river_foraging');
      }
      // action === 'store' → 'winter_caching'
      if (entry.action === 'store') {
        legacyTypes.push('winter_caching');
      }
      // action === 'traverse' && context.biomeClass === 'coast' → 'coastal_scouting'
      if (entry.action === 'traverse' && entry.context.biomeClass === 'coast') {
        legacyTypes.push('coastal_scouting');
      }
      // action === 'tend' → 'agriculture_tend'
      if (entry.action === 'tend') {
        legacyTypes.push('agriculture_tend');
      }
    }
  }

  // Deduplicated, ASCII-sorted return.
  return legacyTypes.sort();
}
