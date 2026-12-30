import {
  clamp,
  MAX_INVENTORY_FOOD,
  type AgentState,
} from '../agents/agent.js';
import type { PRNG } from '../prng.js';
import type { ResourceLedger } from '../world/world.js';

export interface InteractionEventData {
  type: 'trade' | 'conflict' | 'discovery' | 'birth';
  actorIds: string[];
  location: { x: number; y: number };
  summary: string;
  cause: string;
  newborn?: AgentState;
}

export function resolveLocalInteractions(
  agents: AgentState[],
  worldWidth: number,
  ledger: ResourceLedger,
  prng: PRNG,
  nextAgentId: () => string,
  ticksPerYear: number
): InteractionEventData[] {
  const events: InteractionEventData[] = [];
  const living = agents.filter((a) => a.alive);

  // Spatial bucket by tile coordinate for O(N) local neighbor lookup
  const buckets = new Map<number, AgentState[]>();
  for (const agent of living) {
    const key = agent.y * worldWidth + agent.x;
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

    for (let dy = -1; dy <= 1; dy++) {
      for (let dx = -1; dx <= 1; dx++) {
        if (Math.abs(dx) + Math.abs(dy) > 1) continue;
        const nx = a.x + dx;
        const ny = a.y + dy;
        if (nx < 0 || nx >= worldWidth || ny < 0) continue;
        const neighbors = buckets.get(ny * worldWidth + nx);
        if (!neighbors) continue;

        for (const b of neighbors) {
          if (!b.alive || a.id === b.id) continue;
          const pairKey = a.id < b.id ? `${a.id}|${b.id}` : `${b.id}|${a.id}`;
          if (seenPairs.has(pairKey)) continue;
          seenPairs.add(pairKey);

          // 1. Cooperative food sharing / bilateral transfer (zero creation/duplication)
          if (a.inventoryFood > 6 && b.hunger > 55 && b.inventoryFood < 2 && a.traits.cooperation > 0.4) {
            const capacity = MAX_INVENTORY_FOOD - b.inventoryFood;
            const gift = Math.min(capacity, a.inventoryFood - 4, 2.0);
            if (gift > 0.1) {
              a.inventoryFood = clamp(a.inventoryFood - gift, 0, MAX_INVENTORY_FOOD);
              b.inventoryFood = clamp(b.inventoryFood + gift, 0, MAX_INVENTORY_FOOD);
              a.trustByAgent[b.id] = clamp((a.trustByAgent[b.id] ?? 0.5) + 0.08, 0, 1);
              b.trustByAgent[a.id] = clamp((b.trustByAgent[a.id] ?? 0.5) + 0.12, 0, 1);
              events.push({
                type: 'trade',
                actorIds: [a.id, b.id],
                location: { x: a.x, y: a.y },
                summary: `${a.id} shared ${gift.toFixed(1)} food with ${b.id}`,
                cause: `Cooperative sharing (cooperation=${a.traits.cooperation.toFixed(2)}, recipient hunger=${b.hunger.toFixed(0)})`,
              });
            }
          } else if (b.inventoryFood > 6 && a.hunger > 55 && a.inventoryFood < 2 && b.traits.cooperation > 0.4) {
            const capacity = MAX_INVENTORY_FOOD - a.inventoryFood;
            const gift = Math.min(capacity, b.inventoryFood - 4, 2.0);
            if (gift > 0.1) {
              b.inventoryFood = clamp(b.inventoryFood - gift, 0, MAX_INVENTORY_FOOD);
              a.inventoryFood = clamp(a.inventoryFood + gift, 0, MAX_INVENTORY_FOOD);
              b.trustByAgent[a.id] = clamp((b.trustByAgent[a.id] ?? 0.5) + 0.08, 0, 1);
              a.trustByAgent[b.id] = clamp((a.trustByAgent[b.id] ?? 0.5) + 0.12, 0, 1);
              events.push({
                type: 'trade',
                actorIds: [b.id, a.id],
                location: { x: b.x, y: b.y },
                summary: `${b.id} shared ${gift.toFixed(1)} food with ${a.id}`,
                cause: `Cooperative sharing (cooperation=${b.traits.cooperation.toFixed(2)}, recipient hunger=${a.hunger.toFixed(0)})`,
              });
            }
          }

          // 2. Knowledge transmission (teaching)
          if (a.traits.cooperation > 0.3 && a.knownDiscoveries.length > 0 && prng.chance(0.06)) {
            const untaught = a.knownDiscoveries.filter((d) => !b.knownDiscoveries.includes(d));
            if (untaught.length > 0) {
              const skill = prng.pick(untaught);
              b.knownDiscoveries.push(skill);
              events.push({
                type: 'discovery',
                actorIds: [a.id, b.id],
                location: { x: a.x, y: a.y },
                summary: `${a.id} taught ${skill} to ${b.id}`,
                cause: `Direct knowledge transmission between adjacent agents`,
              });
            }
          }

          // 3. Desperation conflict / theft (strictly conserving food)
          if (
            a.hunger > 75 &&
            b.inventoryFood > 2.5 &&
            a.traits.aggression > 0.55 &&
            prng.chance(0.05)
          ) {
            const capacity = MAX_INVENTORY_FOOD - a.inventoryFood;
            const stolen = Math.min(capacity, b.inventoryFood * 0.4, 2.0);
            if (stolen > 0.1) {
              b.inventoryFood = clamp(b.inventoryFood - stolen, 0, MAX_INVENTORY_FOOD);
              a.inventoryFood = clamp(a.inventoryFood + stolen, 0, MAX_INVENTORY_FOOD);
              b.health = clamp(b.health - 6, 0, 100);
              b.trustByAgent[a.id] = clamp((b.trustByAgent[a.id] ?? 0.5) - 0.3, 0, 1);
              events.push({
                type: 'conflict',
                actorIds: [a.id, b.id],
                location: { x: a.x, y: a.y },
                summary: `${a.id} seized ${stolen.toFixed(1)} food from ${b.id}`,
                cause: `Hunger-driven conflict (hunger=${a.hunger.toFixed(0)}, aggression=${a.traits.aggression.toFixed(2)})`,
              });
            }
          }

          // 4. Local biological reproduction (no global population triggers)
          const aAge = a.ageTicks / ticksPerYear;
          const bAge = b.ageTicks / ticksPerYear;
          if (
            aAge >= 16 &&
            bAge >= 16 &&
            a.reproductionCooldown === 0 &&
            b.reproductionCooldown === 0 &&
            a.hunger < 35 &&
            b.hunger < 35 &&
            a.health > 75 &&
            b.health > 75 &&
            a.inventoryFood >= 4.8 &&
            b.inventoryFood >= 4.8 &&
            prng.chance(0.006)
          ) {
            const childFood = 2.0;
            const gestationCost = 2.0; // 1.0 each consumed in gestation
            a.inventoryFood = clamp(a.inventoryFood - 2.0, 0, MAX_INVENTORY_FOOD);
            b.inventoryFood = clamp(b.inventoryFood - 2.0, 0, MAX_INVENTORY_FOOD);
            ledger.consumedFood += gestationCost;
            a.energy = clamp(a.energy - 25, 0, 100);
            b.energy = clamp(b.energy - 25, 0, 100);
            a.reproductionCooldown = ticksPerYear * 3;
            b.reproductionCooldown = ticksPerYear * 3;

            const childId = nextAgentId();
            const child: AgentState = {
              id: childId,
              x: a.x,
              y: a.y,
              ageTicks: 0,
              maxAgeYears: prng.nextFloat(54, 78),
              alive: true,
              hunger: 15,
              health: 95,
              energy: 90,
              currentAction: 'idle',
              inventoryFood: childFood,
              reputation: 0.5,
              trustByAgent: { [a.id]: 0.9, [b.id]: 0.9 },
              traits: {
                curiosity: clamp((a.traits.curiosity + b.traits.curiosity) / 2 + prng.nextFloat(-0.1, 0.1), 0.05, 0.98),
                cooperation: clamp((a.traits.cooperation + b.traits.cooperation) / 2 + prng.nextFloat(-0.1, 0.1), 0.05, 0.98),
                aggression: clamp((a.traits.aggression + b.traits.aggression) / 2 + prng.nextFloat(-0.1, 0.1), 0.05, 0.98),
                riskTolerance: clamp((a.traits.riskTolerance + b.traits.riskTolerance) / 2 + prng.nextFloat(-0.1, 0.1), 0.05, 0.98),
              },
              knownDiscoveries: [],
              memorySites: [],
              reproductionCooldown: ticksPerYear * 16,
            };

            events.push({
              type: 'birth',
              actorIds: [a.id, b.id, childId],
              location: { x: a.x, y: a.y },
              summary: `${childId} born to ${a.id} and ${b.id}`,
              cause: `Local parental surplus (food: ${a.inventoryFood.toFixed(1)} & ${b.inventoryFood.toFixed(1)})`,
              newborn: child,
            });
          }
        }
      }
    }
  }

  return events;
}
