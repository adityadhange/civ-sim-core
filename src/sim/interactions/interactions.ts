import {
  adjustPeerTrust,
  clamp,
  getMaxInventoryFood,
  PERCEPTION_RADIUS,
  setPeerTrust,
  type AgentState,
} from '../agents/agent.js';
import {
  shareNegativeWarning,
  TEACH_TRUST_THRESHOLD,
  tryProvenanceTeach,
} from '../agents/provenance.js';
import { recordMemory } from '../agents/memory.js';
import {
  createEmptyActionCounts,
  createEmptyUsedSkills,
  createInitialSkills,
} from '../agents/skills.js';
import { MAX_INVENTORY_WOOD } from '../agents/tools.js';
import type { Season } from '../contract.js';
import type { PRNG } from '../prng.js';
import { getTile, type WorldState } from '../world/world.js';
import {
  computeBaseMarginalUtility,
  tryExecuteBilateralBarter,
  type BarterSwapResult,
  type TradeGood,
} from './barter.js';
import { computeLocalReputation, isOstracizedBy } from './norms.js';

export { computeLocalReputation, isOstracizedBy } from './norms.js';

export interface InteractionEventData {
  type: 'trade' | 'conflict' | 'discovery' | 'birth' | 'norm';
  actorIds: string[];
  location: { x: number; y: number };
  summary: string;
  cause: string;
  newborn?: AgentState;
  isBarter?: boolean;
  isMediated?: boolean;
  isRetaliation?: boolean;
  isTheft?: boolean;
  isMediumTrade?: boolean;
  mediumGood?: 'food' | 'wood' | 'stone';
}

const BULK_GOOD_LIST: readonly ('food' | 'wood' | 'stone')[] = [
  'food',
  'wood',
  'stone',
];

function getBulkStockLocal(
  agent: AgentState,
  good: 'food' | 'wood' | 'stone'
): number {
  switch (good) {
    case 'food':
      return agent.inventoryFood;
    case 'wood':
      return agent.inventoryWood;
    case 'stone':
      return agent.inventoryStone;
  }
}

function computeBaseGains(
  a: AgentState,
  b: AgentState,
  swap: BarterSwapResult,
  season: Season
): { gainA: number; gainB: number } {
  const mu = (
    agent: AgentState,
    good: TradeGood
  ): number => computeBaseMarginalUtility(agent, good, season);
  const gainA = mu(a, swap.giveB) * swap.qtyB - mu(a, swap.giveA) * swap.qtyA;
  const gainB = mu(b, swap.giveA) * swap.qtyA - mu(b, swap.giveB) * swap.qtyB;
  return { gainA, gainB };
}

function findSurplusDesire(
  agent: AgentState,
  season: Season
): {
  surplus: 'food' | 'wood' | 'stone';
  desires: 'food' | 'wood' | 'stone';
  gap: number;
} | null {
  let best: {
    surplus: 'food' | 'wood' | 'stone';
    desires: 'food' | 'wood' | 'stone';
    gap: number;
  } | null = null;
  for (const surplus of BULK_GOOD_LIST) {
    if (getBulkStockLocal(agent, surplus) < 1.0) continue;
    const surplusMu = computeBaseMarginalUtility(agent, surplus, season);
    for (const desired of BULK_GOOD_LIST) {
      if (desired === surplus) continue;
      const gap =
        computeBaseMarginalUtility(agent, desired, season) - surplusMu;
      if (!best || gap > best.gap) {
        best = { surplus, desires: desired, gap };
      }
    }
  }
  if (best && best.gap >= 0.15) return best;
  return null;
}

function clampLiquidity(v: number): number {
  if (!Number.isFinite(v)) return 0.05;
  return Math.max(0.05, Math.min(1.0, v));
}

export function computeShareUtility(giver: AgentState, receiverId: string): number {
  const trust = giver.trust[receiverId] ?? 0;
  return giver.traits.cooperation * 0.65 + trust * 0.55;
}

export function computeStealUtility(thief: AgentState, victimId: string): number {
  const trust = thief.trust[victimId] ?? 0;
  const hungerFactor = clamp((thief.hunger - 50) / 50, 0, 1);
  return (
    hungerFactor * 0.45 +
    thief.traits.aggression * 0.35 +
    thief.traits.riskTolerance * 0.2 -
    trust * 0.4
  );
}

export function resolveLocalInteractions(
  agents: AgentState[],
  world: WorldState,
  season: Season,
  tick: number,
  prng: PRNG,
  nextAgentId: () => string,
  nextMemoryId: () => string,
  ticksPerYear: number,
  options?: { experimentalLearning?: boolean }
): InteractionEventData[] {
  const experimentalLearning = options?.experimentalLearning === true;
  const PROVENANCE_ATTEMPT_COOLDOWN = 30;
  const canAttemptProvenance = (learner: AgentState): boolean => {
    if (
      learner.lastTeachAttemptTick !== undefined &&
      tick - learner.lastTeachAttemptTick < PROVENANCE_ATTEMPT_COOLDOWN
    ) {
      return false;
    }
    learner.lastTeachAttemptTick = tick;
    return true;
  };
  const events: InteractionEventData[] = [];
  const living = agents.filter((a) => a.alive);
  const aliveSet = new Set(living.map((a) => a.id));

  // Precompute qualifying grievance targets once per tick (O(N * memory), not per pair)
  const grievanceOffenders = new Map<AgentState, Set<string>>();
  for (const a of living) {
    let set: Set<string> | null = null;
    for (const m of a.memories) {
      if (
        m.kind === 'social_event' &&
        m.valence <= -0.55 &&
        m.strength >= 0.35 &&
        m.tick < tick &&
        m.subjectId
      ) {
        if (!set) set = new Set();
        set.add(m.subjectId);
      }
    }
    if (set) grievanceOffenders.set(a, set);
  }

  const tryResolveDispute = (victim: AgentState, offender: AgentState): void => {
    const targets = grievanceOffenders.get(victim);
    if (!targets || !targets.has(offender.id)) return;
    if (tick - victim.lastDisputeTick < 20) return;
    if (tick - offender.lastDisputeTick < 20) return;
    const grievance = victim.memories.find(
      (m) =>
        m.kind === 'social_event' &&
        m.subjectId === offender.id &&
        m.valence <= -0.55 &&
        m.strength >= 0.35
    );
    if (!grievance) return;
    if (grievance.tick >= tick) return;

    let mediator: AgentState | null = null;
    let bestMediatorScore = -1;
    for (const m of living) {
      if (m.id === victim.id || m.id === offender.id || !m.alive) continue;
      const dist = Math.abs(m.x - victim.x) + Math.abs(m.y - victim.y);
      if (dist > PERCEPTION_RADIUS) continue;
      const tV = victim.trust[m.id] ?? 0;
      const tO = offender.trust[m.id] ?? 0;
      if (tV < 0.25 || tO < 0.25) continue;
      if (m.traits.cooperation < 0.45) continue;
      const score = m.traits.cooperation * Math.min(tV, tO);
      if (score > bestMediatorScore) {
        bestMediatorScore = score;
        mediator = m;
      }
    }

    if (mediator) {
      let restoredQty = 0;
      let restoredGood = 'none';
      const foodRoom = Math.max(
        0,
        getMaxInventoryFood(victim) - victim.inventoryFood
      );
      if (offender.inventoryFood >= 1.2 && foodRoom > 0.001) {
        const qty = Math.min(0.8, offender.inventoryFood - 0.5, foodRoom);
        if (qty > 0.001) {
          offender.inventoryFood -= qty;
          victim.inventoryFood += qty;
          restoredQty = qty;
          restoredGood = 'food';
        }
      } else if (offender.inventoryWood >= 0.8) {
        const woodRoom = Math.max(
          0,
          MAX_INVENTORY_WOOD - victim.inventoryWood
        );
        const qty = Math.min(0.6, offender.inventoryWood, woodRoom);
        if (qty > 0.001) {
          offender.inventoryWood -= qty;
          victim.inventoryWood += qty;
          restoredQty = qty;
          restoredGood = 'wood';
        }
      }

      adjustPeerTrust(victim, offender.id, 0.22, aliveSet);
      adjustPeerTrust(offender, victim.id, 0.1, aliveSet);
      adjustPeerTrust(victim, mediator.id, 0.08, aliveSet);
      adjustPeerTrust(offender, mediator.id, 0.08, aliveSet);
      for (const w of living) {
        if (
          !w.alive ||
          w.id === victim.id ||
          w.id === offender.id ||
          w.id === mediator.id
        ) {
          continue;
        }
        if (
          Math.abs(w.x - victim.x) + Math.abs(w.y - victim.y) >
          PERCEPTION_RADIUS
        ) {
          continue;
        }
        adjustPeerTrust(w, offender.id, 0.1, aliveSet);
      }
      for (const mem of victim.memories) {
        if (
          mem.kind === 'social_event' &&
          mem.subjectId === offender.id &&
          mem.valence <= -0.55
        ) {
          mem.valence = Math.max(-0.15, mem.valence + 0.65);
          mem.strength *= 0.4;
        }
      }
      victim.lastDisputeTick = tick;
      offender.lastDisputeTick = tick;
      events.push({
        type: 'norm',
        isMediated: true,
        actorIds: [victim.id, offender.id, mediator.id],
        location: { x: victim.x, y: victim.y },
        summary: `${mediator.id} mediated a dispute between ${victim.id} and ${offender.id}`,
        cause: `mediated_restitution: mediator=${mediator.id}, restored=${restoredQty.toFixed(2)}${restoredGood}`,
      });
      return;
    }

    if (victim.traits.aggression > 0.55) {
      victim.energy = clamp(victim.energy - 6, 0, 100);
      offender.energy = clamp(offender.energy - 6, 0, 100);
      offender.health = clamp(offender.health - 4, 0, 100);
      let recovered = 0;
      const room = Math.max(
        0,
        getMaxInventoryFood(victim) - victim.inventoryFood
      );
      if (offender.inventoryFood >= 0.8 && room > 0.001) {
        const qty = Math.min(0.6, offender.inventoryFood, room);
        if (qty > 0.001) {
          offender.inventoryFood -= qty;
          victim.inventoryFood += qty;
          recovered = qty;
        }
      }
      adjustPeerTrust(victim, offender.id, -0.2, aliveSet);
      adjustPeerTrust(offender, victim.id, -0.25, aliveSet);
      victim.lastDisputeTick = tick;
      offender.lastDisputeTick = tick;
      for (const mem of victim.memories) {
        if (
          mem.kind === 'social_event' &&
          mem.subjectId === offender.id &&
          mem.valence <= -0.55
        ) {
          mem.strength *= 0.5;
        }
      }
      events.push({
        type: 'conflict',
        isRetaliation: true,
        actorIds: [victim.id, offender.id],
        location: { x: victim.x, y: victim.y },
        summary: `${victim.id} retaliated against ${offender.id}`,
        cause: `unmediated_retaliation: aggression=${victim.traits.aggression.toFixed(2)}, recovered=${recovered.toFixed(2)}`,
      });
      return;
    }

    const prevRep = computeLocalReputation(victim, offender.id, living);
    adjustPeerTrust(victim, offender.id, -0.1, aliveSet);
    for (const mem of victim.memories) {
      if (
        mem.kind === 'social_event' &&
        mem.subjectId === offender.id &&
        mem.valence <= -0.55
      ) {
        mem.valence = Math.max(-1, mem.valence - 0.05);
        mem.strength = Math.min(1, mem.strength + 0.05);
      }
    }
    victim.lastDisputeTick = tick;
    offender.lastDisputeTick = tick;
    const newRep = computeLocalReputation(victim, offender.id, living);
    if (prevRep > -0.35 && newRep <= -0.35) {
      events.push({
        type: 'norm',
        actorIds: [victim.id, offender.id],
        location: { x: victim.x, y: victim.y },
        summary: `${victim.id} began shunning ${offender.id}`,
        cause: `informal_shunning: local_rep=${newRep.toFixed(2)}`,
      });
    }
  };

  // Spatial bucket by tile coordinate for O(N) local neighbor lookup
  const buckets = new Map<number, AgentState[]>();
  for (const agent of living) {
    const key = agent.y * world.width + agent.x;
    let list = buckets.get(key);
    if (!list) {
      list = [];
      buckets.set(key, list);
    }
    list.push(agent);
  }

  const seenPairs = new Set<number>();
  const livingCount = living.length;
  const indexById = new Map<string, number>();
  for (let i = 0; i < livingCount; i++) {
    indexById.set(living[i]!.id, i);
  }
  const canOstracize = new Set<AgentState>();
  for (const agent of living) {
    for (const key in agent.trust) {
      if (agent.trust[key]! <= -0.0714) {
        canOstracize.add(agent);
        break;
      }
    }
  }

  for (const a of living) {
    if (!a.alive) continue;

    // Collect peers within Manhattan distance <= 2
    for (let dy = -2; dy <= 2; dy++) {
      for (let dx = -2; dx <= 2; dx++) {
        if (Math.abs(dx) + Math.abs(dy) > 2) continue;
        const nx = a.x + dx;
        const ny = a.y + dy;
        if (nx < 0 || nx >= world.width || ny < 0 || ny >= world.height) continue;
        const neighbors = buckets.get(ny * world.width + nx);
        if (!neighbors) continue;

        for (const b of neighbors) {
          if (!b.alive || a.id === b.id) continue;
          const idxA = indexById.get(a.id)!;
          const idxB = indexById.get(b.id)!;
          const pairKey =
            idxA < idxB
              ? idxA * livingCount + idxB
              : idxB * livingCount + idxA;
          if (seenPairs.has(pairKey)) continue;
          seenPairs.add(pairKey);
          const pairOstracized =
            (canOstracize.has(a) && isOstracizedBy(a, b.id, living)) ||
            (canOstracize.has(b) && isOstracizedBy(b, a.id, living));

          // 0. Informal dispute resolution (no courts; grounded in negative memories)
          if (grievanceOffenders.size > 0) {
            tryResolveDispute(a, b);
            tryResolveDispute(b, a);
          }

          // 0b. Bilateral Barter via subjective marginal utility (no global price table)
          const barterEligible =
            !pairOstracized &&
            tick - a.lastTradeTick >= 25 &&
            tick - b.lastTradeTick >= 25;
          const barter = barterEligible
            ? tryExecuteBilateralBarter(a, b, season, 0.18, {
                useLiquidity: true,
              })
            : null;
          if (barter) {
            a.lastTradeTick = tick;
            b.lastTradeTick = tick;
            adjustPeerTrust(a, b.id, 0.03, aliveSet);
            adjustPeerTrust(b, a.id, 0.03, aliveSet);

            let isMediumTrade = false;
            let mediumGood: 'food' | 'wood' | 'stone' | undefined;
            const baseGains = computeBaseGains(a, b, barter, season);
            if (baseGains.gainA <= 0.18 || baseGains.gainB <= 0.18) {
              const candidates: ('food' | 'wood' | 'stone')[] = [];
              if (baseGains.gainA <= 0.18 && barter.giveB !== 'tool') {
                candidates.push(barter.giveB);
              }
              if (baseGains.gainB <= 0.18 && barter.giveA !== 'tool') {
                candidates.push(barter.giveA);
              }
              if (candidates.length > 0) {
                let bestGood = candidates[0]!;
                let bestLiq =
                  a.goodLiquidity[bestGood] + b.goodLiquidity[bestGood];
                for (let ci = 1; ci < candidates.length; ci++) {
                  const g = candidates[ci]!;
                  const liq = a.goodLiquidity[g] + b.goodLiquidity[g];
                  if (liq > bestLiq) {
                    bestLiq = liq;
                    bestGood = g;
                  }
                }
                isMediumTrade = true;
                mediumGood = bestGood;
                a.goodLiquidity[bestGood] = clampLiquidity(
                  a.goodLiquidity[bestGood] + 0.04
                );
                b.goodLiquidity[bestGood] = clampLiquidity(
                  b.goodLiquidity[bestGood] + 0.04
                );
              }
            }
            a.recentBarterFailures = clamp(a.recentBarterFailures * 0.75, 0, 20);
            b.recentBarterFailures = clamp(b.recentBarterFailures * 0.75, 0, 20);

            recordMemory(
              a.memories,
              {
                kind: 'social_event',
                tick,
                x: a.x,
                y: a.y,
                subjectId: b.id,
                valence: 0.55,
              },
              nextMemoryId
            );
            recordMemory(
              b.memories,
              {
                kind: 'social_event',
                tick,
                x: b.x,
                y: b.y,
                subjectId: a.id,
                valence: 0.55,
              },
              nextMemoryId
            );
            events.push({
              type: 'trade',
              isBarter: true,
              isMediumTrade,
              mediumGood,
              actorIds: [a.id, b.id],
              location: { x: a.x, y: a.y },
              summary: `${a.id} traded ${barter.qtyA} ${barter.giveA} for ${barter.qtyB} ${barter.giveB} with ${b.id}`,
              cause: isMediumTrade && mediumGood
                ? `emergent_medium_trade(${mediumGood}): ${a.id}(+${barter.gainA.toFixed(2)}) ${b.id}(+${barter.gainB.toFixed(2)})`
                : `bilateral_barter: ${a.id}(+${barter.gainA.toFixed(2)}) ${b.id}(+${barter.gainB.toFixed(2)})`,
            });
          } else {
            // Barter friction recorded when both hold complementary surpluses
            if (barterEligible) {
              const aInfo = findSurplusDesire(a, season);
              const bInfo = findSurplusDesire(b, season);
              if (
                aInfo &&
                bInfo &&
                !(
                  aInfo.desires === bInfo.surplus &&
                  bInfo.desires === aInfo.surplus
                )
              ) {
                a.recentBarterFailures = clamp(
                  a.recentBarterFailures + 1,
                  0,
                  20
                );
                b.recentBarterFailures = clamp(
                  b.recentBarterFailures + 1,
                  0,
                  20
                );

                let aLearned: 'food' | 'wood' | 'stone' = 'food';
                let aBestMu = computeBaseMarginalUtility(b, 'food', season);
                let bLearned: 'food' | 'wood' | 'stone' = 'food';
                let bBestMu = computeBaseMarginalUtility(a, 'food', season);
                for (const g of BULK_GOOD_LIST) {
                  const muB = computeBaseMarginalUtility(b, g, season);
                  if (muB > aBestMu) {
                    aBestMu = muB;
                    aLearned = g;
                  }
                  const muA = computeBaseMarginalUtility(a, g, season);
                  if (muA > bBestMu) {
                    bBestMu = muA;
                    bLearned = g;
                  }
                }
                a.goodLiquidity[aLearned] = clampLiquidity(
                  a.goodLiquidity[aLearned] + 0.035
                );
                b.goodLiquidity[bLearned] = clampLiquidity(
                  b.goodLiquidity[bLearned] + 0.035
                );

                if (
                  (a.trust[b.id] ?? 0) >= 0.25 &&
                  (b.trust[a.id] ?? 0) >= 0.25
                ) {
                  for (const g of BULK_GOOD_LIST) {
                    const mean = (a.goodLiquidity[g] + b.goodLiquidity[g]) / 2;
                    a.goodLiquidity[g] = clampLiquidity(
                      a.goodLiquidity[g] + (mean - a.goodLiquidity[g]) * 0.1
                    );
                    b.goodLiquidity[g] = clampLiquidity(
                      b.goodLiquidity[g] + (mean - b.goodLiquidity[g]) * 0.1
                    );
                  }
                }
              }
            }

            // 1. Share Food (blocked between ostracized pairs)
            if (!pairOstracized) {
              const tryShare = (giver: AgentState, receiver: AgentState): boolean => {
                if (giver.inventoryFood < 2 || receiver.hunger < 55) return false;
                const utility = computeShareUtility(giver, receiver.id);
                if (utility <= 0.28 || !prng.chance(clamp(utility, 0.05, 0.9))) return false;

                const receiverCap = Math.max(0, getMaxInventoryFood(receiver) - receiver.inventoryFood);
                const transfer = Math.min(receiverCap, giver.inventoryFood - 1.0, 2.0);
                if (transfer <= 0.1) return false;

                giver.inventoryFood -= transfer;
                receiver.inventoryFood += transfer;
                adjustPeerTrust(receiver, giver.id, 0.25, aliveSet);
                adjustPeerTrust(giver, receiver.id, 0.08, aliveSet);

                recordMemory(
                  receiver.memories,
                  {
                    kind: 'social_event',
                    tick,
                    x: receiver.x,
                    y: receiver.y,
                    subjectId: giver.id,
                    valence: 0.75,
                  },
                  nextMemoryId
                );
                recordMemory(
                  giver.memories,
                  {
                    kind: 'social_event',
                    tick,
                    x: giver.x,
                    y: giver.y,
                    subjectId: receiver.id,
                    valence: 0.4,
                  },
                  nextMemoryId
                );

                events.push({
                  type: 'trade',
                  isBarter: false,
                  actorIds: [giver.id, receiver.id],
                  location: { x: giver.x, y: giver.y },
                  summary: `${giver.id} shared ${transfer.toFixed(2)} food with ${receiver.id}`,
                  cause: `Cooperative sharing (utility=${utility.toFixed(2)}, trust=${(giver.trust[receiver.id] ?? 0).toFixed(2)})`,
                });
                return true;
              };

              if (!tryShare(a, b)) {
                tryShare(b, a);
              }
            }
          }

          // 2. Steal Food (hunger >= 65, low inventory, scarce tile or winter, neighbor carries food)
          const trySteal = (thief: AgentState, victim: AgentState): boolean => {
            const tile = getTile(world, thief.x, thief.y);
            const tileScarce = (tile ? tile.foodStock < 0.5 : true) || season === 'winter';
            if (
              thief.hunger < 65 ||
              thief.inventoryFood >= 1.2 ||
              !tileScarce ||
              victim.inventoryFood <= 1.0
            ) {
              return false;
            }
            const utility = computeStealUtility(thief, victim.id);
            if (utility <= 0.15 || !prng.chance(clamp(utility * 0.65, 0.08, 0.6))) {
              return false;
            }

            const thiefCap = Math.max(0, getMaxInventoryFood(thief) - thief.inventoryFood);
            const stolen = Math.min(thiefCap, victim.inventoryFood * 0.45, 2.0);
            if (stolen <= 0.1) return false;

            victim.inventoryFood -= stolen;
            thief.inventoryFood += stolen;
            victim.health = clamp(victim.health - 5, 0, 100);
            adjustPeerTrust(victim, thief.id, -0.6, aliveSet);

            recordMemory(
              victim.memories,
              {
                kind: 'social_event',
                tick,
                x: victim.x,
                y: victim.y,
                subjectId: thief.id,
                valence: -0.9,
              },
              nextMemoryId
            );
            recordMemory(
              victim.memories,
              {
                kind: 'hazard',
                tick,
                x: thief.x,
                y: thief.y,
                valence: -0.6,
              },
              nextMemoryId
            );

            // Nearby witnesses within perception radius drop trust in thief (-0.30)
            for (let wdy = -PERCEPTION_RADIUS; wdy <= PERCEPTION_RADIUS; wdy++) {
              for (let wdx = -PERCEPTION_RADIUS; wdx <= PERCEPTION_RADIUS; wdx++) {
                const wx = thief.x + wdx;
                const wy = thief.y + wdy;
                if (wx < 0 || wx >= world.width || wy < 0 || wy >= world.height) continue;
                const wDist = Math.abs(wdx) + Math.abs(wdy);
                if (wDist > PERCEPTION_RADIUS) continue;
                const bucket = buckets.get(wy * world.width + wx);
                if (!bucket) continue;
                for (const witness of bucket) {
                  if (witness.id === thief.id || witness.id === victim.id || !witness.alive) continue;
                  adjustPeerTrust(witness, thief.id, -0.3, aliveSet);
                  recordMemory(
                    witness.memories,
                    {
                      kind: 'social_event',
                      tick,
                      x: thief.x,
                      y: thief.y,
                      subjectId: thief.id,
                      valence: -0.6,
                    },
                    nextMemoryId
                  );
                }
              }
            }

            events.push({
              type: 'conflict',
              isTheft: true,
              actorIds: [thief.id, victim.id],
              location: { x: thief.x, y: thief.y },
              summary: `${thief.id} stole ${stolen.toFixed(2)} food from ${victim.id}`,
              cause: `Scarcity theft (utility=${utility.toFixed(2)}, hunger=${thief.hunger.toFixed(0)})`,
            });
            return true;
          };

          if (!trySteal(a, b)) {
            trySteal(b, a);
          }

          // 3. Friendly coexistence builds baseline trust between non-hostile peers
          const trustAB = a.trust[b.id] ?? 0;
          const trustBA = b.trust[a.id] ?? 0;
          if (
            !pairOstracized &&
            trustAB >= -0.1 &&
            trustBA >= -0.1 &&
            a.traits.cooperation > 0.3 &&
            b.traits.cooperation > 0.3 &&
            prng.chance(0.08)
          ) {
            adjustPeerTrust(a, b.id, 0.08, aliveSet);
            adjustPeerTrust(b, a.id, 0.08, aliveSet);
          }

          // 4. Social Transmission of Skills (trust >= 0.30)
          const tryTeach = (teacher: AgentState, learner: AgentState): void => {
            if (teacher.knownDiscoveries.length === 0) return;
            const learnerTrust = learner.trust[teacher.id] ?? 0;
            const teacherTrust = teacher.trust[learner.id] ?? 0;
            const effTrust = Math.max(learnerTrust, teacherTrust);
            if (effTrust < 0.3) return;

            const untaught = teacher.knownDiscoveries.filter(
              (s) => !learner.knownDiscoveries.includes(s)
            );
            if (untaught.length === 0) return;

            const prob = clamp(0.04 * effTrust * learner.traits.curiosity, 0.002, 0.12);
            if (prng.chance(prob)) {
              const skill = prng.pick(untaught);
              learner.knownDiscoveries.push(skill);
              events.push({
                type: 'discovery',
                actorIds: [learner.id, teacher.id],
                location: { x: learner.x, y: learner.y },
                summary: `${learner.id} learned ${skill} from ${teacher.id}`,
                cause: `transmitted_from:${teacher.id}`,
              });
            }
          };

          if (!pairOstracized) {
            if (experimentalLearning) {
              const tryProvenance = (
                teacher: AgentState,
                learner: AgentState
              ): void => {
                if (!(teacher.knowledge && teacher.knowledge.length > 0)) {
                  return;
                }
                if (
                  (learner.trust[teacher.id] ?? 0) < TEACH_TRUST_THRESHOLD
                ) {
                  return;
                }
                if (!canAttemptProvenance(learner)) return;
                const taught = tryProvenanceTeach(teacher, learner, tick, prng);
                if (taught.success && taught.transmittedEntry) {
                  events.push({
                    type: 'discovery',
                    actorIds: [learner.id, teacher.id],
                    location: { x: learner.x, y: learner.y },
                    summary: `${learner.id} learned method ${taught.transmittedEntry.methodKey} from ${teacher.id}`,
                    cause: `m5_teach: method=${taught.transmittedEntry.methodKey}, teacher=${teacher.id}, depth=${taught.transmittedEntry.transmissionDepth}`,
                  });
                }
                const warned = shareNegativeWarning(teacher, learner, tick, prng);
                if (warned.success && warned.warning) {
                  events.push({
                    type: 'discovery',
                    actorIds: [learner.id, teacher.id],
                    location: { x: learner.x, y: learner.y },
                    summary: `${learner.id} received warning ${warned.warning.methodKey} from ${teacher.id}`,
                    cause: `m5_warn: method=${warned.warning.methodKey}, teacher=${teacher.id}, depth=${warned.warning.transmissionDepth}`,
                  });
                }
              };
              tryProvenance(a, b);
              tryProvenance(b, a);
            } else {
              tryTeach(a, b);
              tryTeach(b, a);
            }
          }

          // 5. Reproduction (no scripted population caps; requires caloric surplus)
          const aAge = a.ageTicks / ticksPerYear;
          const bAge = b.ageTicks / ticksPerYear;
          const mutualTrust = Math.min(a.trust[b.id] ?? 0, b.trust[a.id] ?? 0);
          if (
            !pairOstracized &&
            aAge >= 16 &&
            aAge <= 45 &&
            bAge >= 16 &&
            bAge <= 45 &&
            a.health >= 70 &&
            b.health >= 70 &&
            a.hunger <= 35 &&
            b.hunger <= 35 &&
            a.energy >= 40 &&
            b.energy >= 40 &&
            a.inventoryFood >= 1.0 &&
            b.inventoryFood >= 1.0 &&
            mutualTrust >= 0.25 &&
            tick - a.lastBirthTick >= ticksPerYear * 2 &&
            tick - b.lastBirthTick >= ticksPerYear * 2 &&
            prng.chance(0.016)
          ) {
            const contribA = Math.min(a.inventoryFood, 1.0);
            const contribB = Math.min(b.inventoryFood, 1.0);
            a.inventoryFood -= contribA;
            b.inventoryFood -= contribB;
            a.energy = clamp(a.energy - 25, 0, 100);
            b.energy = clamp(b.energy - 25, 0, 100);
            a.lastBirthTick = tick;
            b.lastBirthTick = tick;

            const childId = nextAgentId();
            const childGen = Math.max(a.generation, b.generation) + 1;
            const childTraits = {
              curiosity: clamp(
                (a.traits.curiosity + b.traits.curiosity) / 2 +
                  prng.nextFloat(-0.08, 0.08),
                0,
                1
              ),
              cooperation: clamp(
                (a.traits.cooperation + b.traits.cooperation) / 2 +
                  prng.nextFloat(-0.08, 0.08),
                0,
                1
              ),
              aggression: clamp(
                (a.traits.aggression + b.traits.aggression) / 2 +
                  prng.nextFloat(-0.08, 0.08),
                0,
                1
              ),
              riskTolerance: clamp(
                (a.traits.riskTolerance + b.traits.riskTolerance) / 2 +
                  prng.nextFloat(-0.08, 0.08),
                0,
                1
              ),
            };
            const child: AgentState = {
              id: childId,
              x: a.x,
              y: a.y,
              ageTicks: 0,
              generation: childGen,
              parentIds: [a.id, b.id],
              lastBirthTick: tick,
              lastTradeTick: -30,
              alive: true,
              hunger: 15,
              health: 95,
              energy: 90,
              currentAction: 'idle',
              inventoryFood: contribA + contribB,
              inventoryWood: 0,
              inventoryStone: 0,
              tools: [],
              reputation: 0,
              trust: {},
              traits: childTraits,
              skills: createInitialSkills(prng, childTraits),
              actionCounts: createEmptyActionCounts(),
              usedSkillsThisSeason: createEmptyUsedSkills(),
              knownDiscoveries: [],
              memories: [],
              normRespect: clamp(
                (a.normRespect + b.normRespect) / 2 +
                  prng.nextFloat(-0.08, 0.08),
                0,
                1
              ),
              lastDisputeTick: -30,
              lastStoreTick: -20,
              recentBarterFailures: 0,
              goodLiquidity: {
                food: 0.25,
                wood: 0.20,
                stone: 0.15,
              },
              plotHarvestStreak: null,
            };

            // Kinship prior: +0.55 mutual trust between parents and child
            setPeerTrust(child, a.id, 0.55, aliveSet);
            setPeerTrust(child, b.id, 0.55, aliveSet);
            setPeerTrust(a, childId, 0.55, aliveSet);
            setPeerTrust(b, childId, 0.55, aliveSet);

            events.push({
              type: 'birth',
              actorIds: [childId, a.id, b.id],
              location: { x: a.x, y: a.y },
              summary: `${childId} (gen ${childGen}) born to ${a.id} and ${b.id}`,
              cause: `Mutual trust (${mutualTrust.toFixed(2)}) and parental health/energy surplus`,
              newborn: child,
            });
          }
        }
      }
    }
  }

  // Update each living agent's local reputation readout strictly from peers within PERCEPTION_RADIUS
  for (const agent of living) {
    if (!agent.alive) continue;
    const nearbyPeers: AgentState[] = [];
    for (let dy = -PERCEPTION_RADIUS; dy <= PERCEPTION_RADIUS; dy++) {
      for (let dx = -PERCEPTION_RADIUS; dx <= PERCEPTION_RADIUS; dx++) {
        if (dx * dx + dy * dy > PERCEPTION_RADIUS * PERCEPTION_RADIUS) continue;
        const nx = agent.x + dx;
        const ny = agent.y + dy;
        if (nx < 0 || nx >= world.width || ny < 0 || ny >= world.height) continue;
        const bucket = buckets.get(ny * world.width + nx);
        if (!bucket) continue;
        for (const p of bucket) {
          if (p.id !== agent.id && p.alive) {
            nearbyPeers.push(p);
          }
        }
      }
    }

    let sum = 0;
    let count = 0;
    for (const peer of nearbyPeers) {
      if (agent.id in peer.trust) {
        sum += computeLocalReputation(peer, agent.id, nearbyPeers);
        count += 1;
      }
    }
    agent.reputation = count > 0 ? clamp(sum / count, -1, 1) : 0;
  }

  return events;
}
