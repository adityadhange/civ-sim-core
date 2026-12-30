import {
  adjustPeerTrust,
  clamp,
  getMaxInventoryFood,
  PERCEPTION_RADIUS,
  setPeerTrust,
  type AgentState,
} from '../agents/agent.js';
import { recordMemory } from '../agents/memory.js';
import {
  createEmptyActionCounts,
  createEmptyUsedSkills,
  createInitialSkills,
} from '../agents/skills.js';
import type { Season } from '../contract.js';
import type { PRNG } from '../prng.js';
import { getTile, type WorldState } from '../world/world.js';
import { tryExecuteBilateralBarter } from './barter.js';

export interface InteractionEventData {
  type: 'trade' | 'conflict' | 'discovery' | 'birth';
  actorIds: string[];
  location: { x: number; y: number };
  summary: string;
  cause: string;
  newborn?: AgentState;
  isBarter?: boolean;
}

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
    if (dist > PERCEPTION_RADIUS) continue;
    const trustInPeer = observer.trust[peer.id] ?? 0;
    if (trustInPeer > 0.2) {
      const peerOpinion = peer.trust[targetId] ?? 0;
      gossipWeightSum += trustInPeer;
      gossipWeightedScore += trustInPeer * peerOpinion;
    }
  }

  const gossipScore = gossipWeightSum > 0 ? gossipWeightedScore / gossipWeightSum : 0;
  return clamp(directTrust * 0.7 + gossipScore * 0.3, -1, 1);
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
  ticksPerYear: number
): InteractionEventData[] {
  const events: InteractionEventData[] = [];
  const living = agents.filter((a) => a.alive);
  const aliveSet = new Set(living.map((a) => a.id));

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

  const seenPairs = new Set<string>();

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
          const pairKey = a.id < b.id ? `${a.id}|${b.id}` : `${b.id}|${a.id}`;
          if (seenPairs.has(pairKey)) continue;
          seenPairs.add(pairKey);

          // 0. Bilateral Barter via subjective marginal utility (no global price table)
          const barter =
            tick - a.lastTradeTick >= 25 && tick - b.lastTradeTick >= 25
              ? tryExecuteBilateralBarter(a, b, season, 0.18)
              : null;
          if (barter) {
            a.lastTradeTick = tick;
            b.lastTradeTick = tick;
            adjustPeerTrust(a, b.id, 0.03, aliveSet);
            adjustPeerTrust(b, a.id, 0.03, aliveSet);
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
              actorIds: [a.id, b.id],
              location: { x: a.x, y: a.y },
              summary: `${a.id} traded ${barter.qtyA} ${barter.giveA} for ${barter.qtyB} ${barter.giveB} with ${b.id}`,
              cause: `bilateral_barter: ${a.id}(+${barter.gainA.toFixed(2)}) ${b.id}(+${barter.gainB.toFixed(2)})`,
            });
          } else {
            // 1. Share Food (directed utility scaled by cooperation and trust)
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

          tryTeach(a, b);
          tryTeach(b, a);

          // 5. Reproduction (no scripted population caps; requires caloric surplus)
          const aAge = a.ageTicks / ticksPerYear;
          const bAge = b.ageTicks / ticksPerYear;
          const mutualTrust = Math.min(a.trust[b.id] ?? 0, b.trust[a.id] ?? 0);
          if (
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
