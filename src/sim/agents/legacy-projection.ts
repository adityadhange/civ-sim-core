/**
 * Compatibility adapter: projectLegacyDiscoveries.
 * Isolates all 4 legacy discovery string literals strictly here.
 * Read-only compatibility projection for v0.5 only (scheduled for removal in v0.6).
 * Never read by gameplay branches when experimentalLearning === true.
 */

import { KNOWLEDGE_MIN_STRENGTH } from './knowledge.js';
import type { AgentState } from './agent.js';

export const SKILL_RIVER_FORAGING = 'river_foraging';
export const SKILL_WINTER_CACHING = 'winter_caching';
export const SKILL_COASTAL_SCOUTING = 'coastal_scouting';
export const SKILL_AGRICULTURE_TEND = 'agriculture_tend';

/** Export pure projectLegacyDiscoveries(agent): string[].
 * - Returns [] immediately when !agent.alive (strict Law 5).
 * - Maps only living carrier's independentlyVerified === true && valence > 0 &&
 *   strength >= KNOWLEDGE_MIN_STRENGTH entries.
 * - Deduplicated, ASCII-sorted string[]. */
export function projectLegacyDiscoveries(
  agent: Pick<AgentState, 'alive' | 'knowledge'>
): string[] {
  if (!agent.alive) return []; // Strict Law 5: instant disappearance on death.

  const legacyTypes = new Set<string>();
  const knowledge = agent.knowledge;
  if (!knowledge) return [];

  for (let i = 0; i < knowledge.length; i++) {
    const entry = knowledge[i]!;
    if (
      entry.independentlyVerified &&
      entry.valence > 0 &&
      entry.strength >= KNOWLEDGE_MIN_STRENGTH
    ) {
      if (
        entry.action === 'gather' &&
        entry.context.biomeClass === 'wet_lowland'
      ) {
        legacyTypes.add(SKILL_RIVER_FORAGING);
      }
      if (entry.action === 'store') {
        legacyTypes.add(SKILL_WINTER_CACHING);
      }
      if (
        entry.action === 'traverse' &&
        entry.context.biomeClass === 'coast'
      ) {
        legacyTypes.add(SKILL_COASTAL_SCOUTING);
      }
      if (entry.action === 'tend') {
        legacyTypes.add(SKILL_AGRICULTURE_TEND);
      }
    }
  }

  // Deduplicated, ASCII-sorted return.
  return Array.from(legacyTypes).sort((a, b) => (a < b ? -1 : a > b ? 1 : 0));
}
