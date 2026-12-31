import type { AgentState } from '../agents/agent.js';
import { projectLegacyDiscoveries } from '../agents/legacy-projection.js';
import { derivePrimaryFocus } from '../agents/skills.js';
import type { SettlementSnapshot } from '../contract.js';
import type { WorldState } from '../world/world.js';

export interface DerivedSettlement {
  x: number;
  y: number;
  memberIds: string[];
  avgCooperation: number;
}

/**
 * Pure read-only transitive connected components of living agents
 * (Manhattan distance <= maxDist, component size >= minSize).
 * Uses DFS; never mutates AgentState or TileState.
 */
export function findConnectedAgentClusters(
  living: readonly AgentState[],
  maxDist = 3,
  minSize = 3
): AgentState[][] {
  const n = living.length;
  const adjacency: number[][] = Array.from({ length: n }, () => []);
  for (let i = 0; i < n; i++) {
    for (let j = i + 1; j < n; j++) {
      const a = living[i]!;
      const b = living[j]!;
      const dist = Math.abs(a.x - b.x) + Math.abs(a.y - b.y);
      if (dist <= maxDist) {
        adjacency[i]!.push(j);
        adjacency[j]!.push(i);
      }
    }
  }

  const visited = new Array<boolean>(n).fill(false);
  const clusters: AgentState[][] = [];
  for (let i = 0; i < n; i++) {
    if (visited[i]) continue;
    const group: AgentState[] = [];
    const stack = [i];
    visited[i] = true;
    while (stack.length > 0) {
      const cur = stack.pop()!;
      group.push(living[cur]!);
      for (const nb of adjacency[cur]!) {
        if (!visited[nb]) {
          visited[nb] = true;
          stack.push(nb);
        }
      }
    }
    if (group.length >= minSize) {
      clusters.push(group);
    }
  }
  return clusters;
}

/**
 * Layer 4: Purely derived readouts of emergent spatial clusters and living knowledge.
 * Never mutates simulation rules or unlocks top-down capabilities.
 */
export function deriveSettlementClusters(agents: AgentState[]): DerivedSettlement[] {
  const living = agents.filter((a) => a.alive);
  const clusters: DerivedSettlement[] = [];

  for (const group of findConnectedAgentClusters(living, 3, 3)) {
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

  return clusters;
}

export interface TrackedSettlementsResult {
  settlements: SettlementSnapshot[];
  nextSettlementSeq: number;
  newlyEstablishedIds: string[];
  dissolvedIds: string[];
}

export type MediumTradeCounts = { food: number; wood: number; stone: number };

function deriveSettlementStatus(
  ageYears: number,
  memberCount: number,
  peakMemberCount: number
): SettlementSnapshot['status'] {
  if (peakMemberCount >= 5 && memberCount <= peakMemberCount * 0.6) {
    return 'declining';
  }
  if (ageYears < 3) return 'emerging';
  if (memberCount >= 4) return 'established';
  return 'emerging';
}

/**
 * Layer 4: Purely derived, read-only settlement cluster tracker.
 * Never mutates AgentState, TileState, or gates simulation actions.
 */
export function trackSettlementClusters(
  agents: readonly AgentState[],
  world: WorldState,
  previousClusters: readonly SettlementSnapshot[],
  nextSettlementSeq: number,
  yearTick: boolean,
  recentMediumTradesByLocation: Readonly<Record<string, MediumTradeCounts>>
): TrackedSettlementsResult {
  const living = agents.filter((a) => a.alive);
  const clusters = findConnectedAgentClusters(living, 3, 3);

  const unmatchedPrior = new Set<number>(
    previousClusters.map((_, idx) => idx)
  );
  const settlements: SettlementSnapshot[] = [];
  const newlyEstablishedIds: string[] = [];
  let seq = nextSettlementSeq;

  for (const group of clusters) {
    const memberIds = group.map((a) => a.id).sort();
    const memberCount = group.length;
    const cxRaw = group.reduce((s, a) => s + a.x, 0) / memberCount;
    const cyRaw = group.reduce((s, a) => s + a.y, 0) / memberCount;
    const cx = Math.round(cxRaw);
    const cy = Math.round(cyRaw);

    let matchedIdx = -1;
    let bestOverlap = -1;
    let bestDist = Infinity;
    for (const idx of unmatchedPrior) {
      const prior = previousClusters[idx]!;
      const priorSet = new Set(prior.memberIds);
      let overlap = 0;
      for (const id of memberIds) {
        if (priorSet.has(id)) overlap += 1;
      }
      const overlapRatio = overlap / Math.max(1, memberCount);
      const dist = Math.abs(prior.x - cx) + Math.abs(prior.y - cy);
      const qualifies = overlapRatio >= 0.4 || dist <= 5;
      if (!qualifies) continue;
      if (
        overlapRatio > bestOverlap ||
        (overlapRatio === bestOverlap && dist < bestDist)
      ) {
        bestOverlap = overlapRatio;
        bestDist = dist;
        matchedIdx = idx;
      }
    }

    const prior = matchedIdx >= 0 ? previousClusters[matchedIdx]! : null;
    if (matchedIdx >= 0) unmatchedPrior.delete(matchedIdx);

    const id = prior ? prior.id : `settlement_${seq++}`;
    const ageYears = prior
      ? prior.ageYears + (yearTick ? 1 : 0)
      : 0;
    const peakMemberCount = prior
      ? Math.max(prior.peakMemberCount, memberCount)
      : memberCount;
    const status = deriveSettlementStatus(ageYears, memberCount, peakMemberCount);

    const avgCooperation =
      group.reduce((s, a) => s + a.traits.cooperation, 0) / memberCount;
    const avgNormRespect =
      group.reduce((s, a) => s + a.normRespect, 0) / memberCount;
    const avgLocalReputation =
      group.reduce((s, a) => s + a.reputation, 0) / memberCount;

    let cultivatedTilesNearby = 0;
    let cachedFoodTotal = 0;
    for (const tile of world.tiles) {
      const dist = Math.abs(tile.x - cx) + Math.abs(tile.y - cy);
      if (dist > 5) continue;
      if (tile.cultivation >= 0.15) cultivatedTilesNearby += 1;
      cachedFoodTotal += tile.cachedFood;
    }

    const focusCounts = new Map<string, number>();
    for (const a of group) {
      const focus = derivePrimaryFocus(a.skills);
      focusCounts.set(focus, (focusCounts.get(focus) ?? 0) + 1);
    }
    let dominantFocus = 'generalist';
    let bestFocusCount = -1;
    for (const [focus, count] of focusCounts) {
      if (count > bestFocusCount) {
        bestFocusCount = count;
        dominantFocus = focus;
      }
    }

    const mediumTotals: MediumTradeCounts = { food: 0, wood: 0, stone: 0 };
    for (const [key, counts] of Object.entries(recentMediumTradesByLocation)) {
      const parts = key.split(',');
      const tx = Number(parts[0]);
      const ty = Number(parts[1]);
      if (!Number.isFinite(tx) || !Number.isFinite(ty)) continue;
      if (Math.abs(tx - cx) + Math.abs(ty - cy) > 5) continue;
      mediumTotals.food += counts.food;
      mediumTotals.wood += counts.wood;
      mediumTotals.stone += counts.stone;
    }
    const mediumTotal = mediumTotals.food + mediumTotals.wood + mediumTotals.stone;
    let dominantExchangeMedium: SettlementSnapshot['dominantExchangeMedium'] = 'none';
    if (mediumTotal >= 5) {
      const goods: readonly ('food' | 'wood' | 'stone')[] = ['food', 'wood', 'stone'];
      let topGood: 'food' | 'wood' | 'stone' = 'food';
      let topCount = -1;
      for (const g of goods) {
        if (mediumTotals[g] > topCount) {
          topCount = mediumTotals[g];
          topGood = g;
        }
      }
      if (topCount / mediumTotal >= 0.45) {
        dominantExchangeMedium = topGood;
      }
    }

    settlements.push({
      id,
      x: cx,
      y: cy,
      ageYears,
      status,
      memberIds,
      memberCount,
      peakMemberCount,
      avgCooperation: Number(avgCooperation.toFixed(3)),
      avgNormRespect: Number(avgNormRespect.toFixed(3)),
      avgLocalReputation: Number(avgLocalReputation.toFixed(3)),
      cultivatedTilesNearby,
      cachedFoodTotal: Number(cachedFoodTotal.toFixed(3)),
      dominantFocus,
      dominantExchangeMedium,
    });

    if (prior && prior.ageYears < 3 && ageYears >= 3 && memberCount >= 4) {
      newlyEstablishedIds.push(id);
    }
  }

  const dissolvedIds: string[] = [];
  for (const idx of unmatchedPrior) {
    dissolvedIds.push(previousClusters[idx]!.id);
  }

  return { settlements, nextSettlementSeq: seq, newlyEstablishedIds, dissolvedIds };
}

export function getActiveKnowledgeTypes(
  agents: readonly AgentState[],
  options?: { experimentalLearning?: boolean }
): string[] {
  const known = new Set<string>();
  if (options?.experimentalLearning === true) {
    // Strict Law 5: derive legacy labels only from living agents' verified knowledge.
    for (const agent of agents) {
      if (agent.alive !== true) continue;
      for (const d of projectLegacyDiscoveries(agent)) {
        known.add(d);
      }
    }
  } else {
    for (const agent of agents) {
      if (!agent.alive) continue;
      for (const d of agent.knownDiscoveries) {
        known.add(d);
      }
    }
  }
  return Array.from(known).sort((a, b) => (a < b ? -1 : a > b ? 1 : 0));
}

export function countDistinctLivingDiscoveries(
  agents: readonly AgentState[],
  options?: { experimentalLearning?: boolean }
): number {
  return getActiveKnowledgeTypes(agents, options).length;
}
