import type { AgentState } from '../agents/agent.js';

const PERCEPTION_RADIUS_LOCAL = 4;

function clampRep(val: number, min: number, max: number): number {
  if (!Number.isFinite(val)) return 0;
  return Math.max(min, Math.min(max, val));
}

/**
 * Purely local reputation readout from direct trust plus trusted-peer gossip
 * within PERCEPTION_RADIUS. Never reads any global registry.
 */
export function computeLocalReputation(
  observer: AgentState,
  targetId: string,
  nearbyLivingPeers: readonly AgentState[]
): number {
  const directTrust = observer.trust[targetId] ?? 0;

  let gossipWeightSum = 0;
  let gossipWeightedScore = 0;
  for (const peer of nearbyLivingPeers) {
    if (peer.id === observer.id || peer.id === targetId || !peer.alive) continue;
    const dist = Math.abs(peer.x - observer.x) + Math.abs(peer.y - observer.y);
    if (dist > PERCEPTION_RADIUS_LOCAL) continue;
    const trustInPeer = observer.trust[peer.id] ?? 0;
    if (trustInPeer > 0.2) {
      const peerOpinion = peer.trust[targetId] ?? 0;
      gossipWeightSum += trustInPeer;
      gossipWeightedScore += trustInPeer * peerOpinion;
    }
  }

  const gossipScore = gossipWeightSum > 0 ? gossipWeightedScore / gossipWeightSum : 0;
  return clampRep(directTrust * 0.7 + gossipScore * 0.3, -1, 1);
}

/**
 * Purely local ostracism predicate: observer ostracizes target when the
 * local reputation readout crosses <= -0.35.
 */
export function isOstracizedBy(
  observer: AgentState,
  targetId: string,
  nearbyLivingPeers: readonly AgentState[]
): boolean {
  // Fast lower-bound check: even with worst-case gossip (-1), direct trust
  // above -0.0714 can never push local reputation to <= -0.35.
  const direct = observer.trust[targetId] ?? 0;
  if (0.7 * direct - 0.3 > -0.35) return false;
  return computeLocalReputation(observer, targetId, nearbyLivingPeers) <= -0.35;
}

/**
 * Derived readout: true when the average local reputation of targetId across
 * living peers within PERCEPTION_RADIUS (at least one peer with a trust entry)
 * is <= -0.35.
 */
export function isLocallyOstracizedByPeers(
  targetId: string,
  livingPeers: readonly AgentState[],
  targetX?: number,
  targetY?: number
): boolean {
  let sum = 0;
  let count = 0;
  for (const peer of livingPeers) {
    if (peer.id === targetId || !peer.alive) continue;
    if (!(targetId in peer.trust)) continue;
    if (targetX !== undefined && targetY !== undefined) {
      const dist = Math.abs(peer.x - targetX) + Math.abs(peer.y - targetY);
      if (dist > PERCEPTION_RADIUS_LOCAL) continue;
    }
    sum += computeLocalReputation(peer, targetId, livingPeers);
    count += 1;
  }
  return count > 0 && sum / count <= -0.35;
}
