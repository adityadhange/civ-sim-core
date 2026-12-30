import type { AgentSkillsSnapshot } from '../contract.js';
import type { PRNG } from '../prng.js';

export type SkillKey = 'foraging' | 'woodcutting' | 'mining' | 'crafting' | 'farming';
export type AgentSkills = AgentSkillsSnapshot;
export type UsedSkillsFlags = Record<SkillKey, boolean>;
export type PrimaryFocusLabel =
  | 'generalist'
  | 'forager'
  | 'woodcutter'
  | 'miner'
  | 'crafter'
  | 'farmer';

export const SKILL_KEYS: readonly SkillKey[] = [
  'foraging',
  'woodcutting',
  'mining',
  'crafting',
  'farming',
];

export const SKILL_FLOOR = 0.02;
export const SKILL_DECAY_FACTOR = 0.992;

function clamp01(val: number): number {
  if (!Number.isFinite(val)) return 0;
  return Math.max(0, Math.min(1, val));
}

function clampPrior(val: number): number {
  if (!Number.isFinite(val)) return SKILL_FLOOR;
  return Math.max(SKILL_FLOOR, Math.min(0.12, val));
}

export function createInitialSkills(
  prng: PRNG,
  traits: {
    curiosity: number;
    cooperation: number;
    aggression: number;
    riskTolerance: number;
  }
): AgentSkills {
  return {
    foraging: clampPrior(0.03 + traits.curiosity * 0.04 + prng.nextFloat(0, 0.05)),
    woodcutting: clampPrior(0.02 + traits.riskTolerance * 0.04 + prng.nextFloat(0, 0.05)),
    mining: clampPrior(0.02 + traits.aggression * 0.04 + prng.nextFloat(0, 0.05)),
    crafting: clampPrior(0.02 + (traits.curiosity + traits.cooperation) * 0.025 + prng.nextFloat(0, 0.04)),
    farming: clampPrior(0.02 + traits.cooperation * 0.045 + prng.nextFloat(0, 0.045)),
  };
}

export function createEmptyActionCounts(): AgentSkills {
  return {
    foraging: 0,
    woodcutting: 0,
    mining: 0,
    crafting: 0,
    farming: 0,
  };
}

export function createEmptyUsedSkills(): UsedSkillsFlags {
  return {
    foraging: false,
    woodcutting: false,
    mining: false,
    crafting: false,
    farming: false,
  };
}

export function recordSkillPractice(
  skills: AgentSkills,
  actionCounts: AgentSkills,
  usedThisSeason: UsedSkillsFlags,
  key: SkillKey,
  curiosity: number
): void {
  const current = skills[key];
  const gain = 0.025 * (1 - current) * (0.6 + 0.8 * curiosity);
  skills[key] = clamp01(current + gain);
  actionCounts[key] += 1;
  usedThisSeason[key] = true;
}

export function decayUnusedSkills(
  skills: AgentSkills,
  usedThisSeason: UsedSkillsFlags
): void {
  for (const key of SKILL_KEYS) {
    if (!usedThisSeason[key]) {
      skills[key] = Math.max(SKILL_FLOOR, skills[key] * SKILL_DECAY_FACTOR);
    }
    usedThisSeason[key] = false;
  }
}

/**
 * Display-only derived readout. Never branch simulation logic on primaryFocus.
 */
export function derivePrimaryFocus(skills: AgentSkills): PrimaryFocusLabel {
  const mean =
    (skills.foraging +
      skills.woodcutting +
      skills.mining +
      skills.crafting +
      skills.farming) /
    5;

  let bestKey: SkillKey = 'foraging';
  let bestVal = skills.foraging;
  for (const key of SKILL_KEYS) {
    if (skills[key] > bestVal) {
      bestVal = skills[key];
      bestKey = key;
    }
  }

  if (bestVal - mean < 0.12) {
    return 'generalist';
  }

  switch (bestKey) {
    case 'foraging':
      return 'forager';
    case 'woodcutting':
      return 'woodcutter';
    case 'mining':
      return 'miner';
    case 'crafting':
      return 'crafter';
    case 'farming':
      return 'farmer';
  }
}

/**
 * Measures living population skill specialization in [0, 1].
 * Returns 0 if no agents are alive or all agents share identical flat skills.
 */
export function computeSpecializationIndex(
  agents: readonly { alive: boolean; skills: AgentSkills }[]
): number {
  const living = agents.filter((a) => a.alive);
  if (living.length === 0) return 0;

  let spreadSum = 0;
  for (const agent of living) {
    const s = agent.skills;
    const mean =
      (s.foraging + s.woodcutting + s.mining + s.crafting + s.farming) / 5;
    const top = Math.max(
      s.foraging,
      s.woodcutting,
      s.mining,
      s.crafting,
      s.farming
    );
    spreadSum += clamp01((top - mean) / 0.8);
  }
  const avgSpread = spreadSum / living.length;

  let avgPairDiff = 0;
  const sampleCount = Math.min(living.length, 60);
  if (sampleCount >= 2) {
    let diffSum = 0;
    let pairs = 0;
    for (let i = 0; i < sampleCount; i++) {
      const a = living[i]!.skills;
      for (let j = i + 1; j < sampleCount; j++) {
        const b = living[j]!.skills;
        const l1 =
          Math.abs(a.foraging - b.foraging) +
          Math.abs(a.woodcutting - b.woodcutting) +
          Math.abs(a.mining - b.mining) +
          Math.abs(a.crafting - b.crafting) +
          Math.abs(a.farming - b.farming);
        diffSum += l1 / 5;
        pairs += 1;
      }
    }
    avgPairDiff = pairs > 0 ? clamp01(diffSum / pairs) : 0;
  }

  return clamp01(avgSpread * 0.65 + avgPairDiff * 0.35);
}
