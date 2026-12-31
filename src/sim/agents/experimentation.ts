import type { Season } from '../contract.js';
import type { PRNG } from '../prng.js';
import {
  BASE_CARRIED_SPOILAGE_RATE,
  cacheSpoilageFactor,
  carriedSpoilageRate,
  combineMaterialsToArtifact,
  cultivationCoefficient,
  DUD_STABILITY_THRESHOLD,
  extractStoneCoefficient,
  extractWoodCoefficient,
  forageCoefficient,
  getMaterialSpec,
  type ArtifactCombinationResult,
  type ArtifactState,
  type CombinationParams,
  type MaterialInput,
  type MaterialSpec,
} from '../world/materials.js';

export type MaterialRegistry = Readonly<Record<string, MaterialSpec>>;
import { biomeBaseFertility, type TileState } from '../world/world.js';
import type { AgentState } from './agent.js';
import {
  deriveMethodKey,
  shouldRetryMethod,
  type ActionPrimitive,
  type ContextPredicate,
  type FailureClass,
  type InputPropertySignature,
  type InputSignature,
  type KnowledgeEntry,
} from './knowledge.js';
import {
  buildContextPredicate,
  quantizePropertyBand,
  quantizeQuantityBand,
} from './m5-bridge.js';

export const MAX_ARTIFACTS_PER_AGENT = 3;
export const ROUTINE_EXPERIMENT_COOLDOWN = 40;
export const DESPERATION_EXPERIMENT_COOLDOWN = 25;
export const DESPERATION_HUNGER_THRESHOLD = 70;
export const ROUTINE_EXPERIMENT_CHANCE = 0.04;
export const DESPERATION_EXPERIMENT_CHANCE = 0.025;

export type ExperimentGateMode = 'routine' | 'desperation' | null;

export interface ArtifactMassLedger {
  input: { food: number; wood: number; stone: number };
  dudLost: { food: number; wood: number; stone: number };
  salvaged: { food: number; wood: number; stone: number };
  lost: { food: number; wood: number; stone: number };
}

export function createEmptyArtifactMassLedger(): ArtifactMassLedger {
  return {
    input: { food: 0, wood: 0, stone: 0 },
    dudLost: { food: 0, wood: 0, stone: 0 },
    salvaged: { food: 0, wood: 0, stone: 0 },
    lost: { food: 0, wood: 0, stone: 0 },
  };
}

export function cloneArtifactMassLedger(
  ledger: ArtifactMassLedger
): ArtifactMassLedger {
  return {
    input: { ...ledger.input },
    dudLost: { ...ledger.dudLost },
    salvaged: { ...ledger.salvaged },
    lost: { ...ledger.lost },
  };
}

function clamp(val: number, min: number, max: number): number {
  if (!Number.isFinite(val)) return min;
  return Math.max(min, Math.min(max, val));
}

export function isExperimentalArtifact(art: ArtifactState): boolean {
  return art.id.startsWith('exp_artifact_');
}

export function evaluateExperimentGate(
  agent: Pick<AgentState, 'hunger' | 'inventoryFood' | 'lastExperimentTick'>,
  season: Season,
  tick: number
): ExperimentGateMode {
  const lastTick = agent.lastExperimentTick ?? -50;
  const autumnBlock = season === 'autumn' && agent.inventoryFood < 6.0;
  if (
    agent.hunger < 48 &&
    agent.inventoryFood >= 3.8 &&
    !autumnBlock &&
    tick - lastTick >= ROUTINE_EXPERIMENT_COOLDOWN
  ) {
    return 'routine';
  }
  if (
    agent.hunger >= DESPERATION_HUNGER_THRESHOLD &&
    agent.inventoryFood < 2.5 &&
    tick - lastTick >= DESPERATION_EXPERIMENT_COOLDOWN
  ) {
    return 'desperation';
  }
  return null;
}

export function computeKnowledgeUtilityModifier(
  knowledge: readonly KnowledgeEntry[],
  action: ActionPrimitive,
  inputSignature: InputSignature,
  currentContext: ContextPredicate,
  riskTolerance: number,
  currentTick: number
): number {
  const methodKey = deriveMethodKey(action, inputSignature, currentContext);
  let matched: KnowledgeEntry | null = null;
  let matchWeight = 0;

  for (const entry of knowledge) {
    if (entry.methodKey === methodKey) {
      matched = entry;
      matchWeight = 1.0;
      break;
    }
  }

  if (!matched) {
    let bestScore = -1;
    for (const entry of knowledge) {
      if (
        entry.action === action &&
        entry.inputSignature.primary.material === inputSignature.primary.material &&
        entry.context.biomeClass === currentContext.biomeClass
      ) {
        const recency = entry.lastTestedTick >= currentTick - 720 ? 1 : 0.6;
        const score = entry.confidence * entry.strength * recency;
        if (
          score > bestScore ||
          (score === bestScore &&
            matched !== null &&
            entry.methodKey < matched.methodKey)
        ) {
          bestScore = score;
          matched = entry;
          matchWeight = 0.35;
        }
      }
    }
  }

  if (!matched || matchWeight <= 0) return 0;

  const risk = clamp(Number.isFinite(riskTolerance) ? riskTolerance : 0, 0, 1);
  if (matched.valence > 0 && matched.confidence > 0) {
    return clamp(0.35 * matched.valence * matched.confidence * matchWeight, 0, 0.35);
  }
  if (matched.valence < 0) {
    const penalty =
      0.55 *
      Math.abs(matched.valence) *
      matched.confidence *
      (1 - 0.35 * risk) *
      matchWeight;
    return -clamp(penalty, 0, 0.55);
  }
  return 0;
}

export function isActionBlockedByFailureCooldown(
  knowledge: readonly KnowledgeEntry[],
  methodKey: string,
  currentTick: number,
  currentContext: ContextPredicate,
  riskTolerance: number
): boolean {
  const entry = knowledge.find((e) => e.methodKey === methodKey);
  if (!entry) return false;
  return !shouldRetryMethod(entry, currentTick, currentContext, riskTolerance);
}

export function selectBestArtifactByProperty(
  artifacts: readonly ArtifactState[],
  actionName: string,
  options?: { experimentalOnly?: boolean }
): ArtifactState | null {
  const minimize =
    actionName === 'store_cache' ||
    actionName === 'withdraw_cache' ||
    actionName === 'carried_spoilage';
  let best: ArtifactState | null = null;
  let bestScore =
    actionName === 'carried_spoilage'
      ? BASE_CARRIED_SPOILAGE_RATE
      : minimize
        ? 1
        : actionName === 'heaviest'
          ? 0
          : 1;

  for (const art of artifacts) {
    if (options?.experimentalOnly && !isExperimentalArtifact(art)) continue;
    if (art.durability <= 0) continue;
    let score: number;
    let active: boolean;
    let better = false;

    switch (actionName) {
      case 'forage':
        score = forageCoefficient(art);
        active = score > 1;
        better = active && (best === null || score > bestScore);
        break;
      case 'gather_wood':
        score = extractWoodCoefficient(art);
        active = score > 1;
        better = active && (best === null || score > bestScore);
        break;
      case 'gather_stone':
        score = extractStoneCoefficient(art);
        active = score > 1;
        better = active && (best === null || score > bestScore);
        break;
      case 'tend_plot':
        score = cultivationCoefficient(art);
        active = score > 1;
        better = active && (best === null || score > bestScore);
        break;
      case 'store_cache':
      case 'withdraw_cache':
        score = cacheSpoilageFactor(art);
        active = score < 1;
        better = active && (best === null || score < bestScore);
        break;
      case 'carried_spoilage':
        score = carriedSpoilageRate(art);
        active = score < BASE_CARRIED_SPOILAGE_RATE;
        better = active && (best === null || score < bestScore);
        break;
      case 'heaviest':
        score = art.properties.mass;
        active = score > 0;
        better = active && (best === null || score > bestScore);
        break;
      case 'craft_tool':
      default:
        return null;
    }

    if (
      better ||
      (active && best !== null && score === bestScore && art.id < best.id)
    ) {
      best = art;
      bestScore = score;
    }
  }

  return best;
}

export interface ExperimentCandidate {
  inputs: MaterialInput[];
  methodParams: CombinationParams;
  inputSignature: InputSignature;
  context: ContextPredicate;
  methodKey: string;
  expectedDelta: number;
  isDesperation: boolean;
}

export interface CombineExperimentOutcome {
  combined: ArtifactCombinationResult;
  consumedMass: Record<string, number>;
  observedDelta: number;
  success: boolean;
  failureClass: FailureClass | null;
}

function getAgentMaterialStock(agent: AgentState, material: string): number {
  switch (material) {
    case 'food':
      return agent.inventoryFood;
    case 'wood':
      return agent.inventoryWood;
    case 'stone':
      return agent.inventoryStone;
    default:
      return 0;
  }
}

export function selectExperimentCandidate(
  agent: AgentState,
  tile: TileState | undefined,
  season: Season,
  gate: Exclude<ExperimentGateMode, null>,
  registry: MaterialRegistry,
  prng: PRNG,
  tick: number
): ExperimentCandidate | null {
  if (!tile) return null;
  const expCount = (agent.artifacts ?? []).filter(isExperimentalArtifact).length;
  if (expCount >= MAX_ARTIFACTS_PER_AGENT) return null;

  const isDesperation = gate === 'desperation';
  const minStake = isDesperation ? 0.25 : 0.5;
  const maxStake = isDesperation ? 0.4 : 1.0;

  const available: Array<{ material: string; available: number }> = [];
  const registryKeys = Object.keys(registry).sort();

  for (const mat of registryKeys) {
    const stock = getAgentMaterialStock(agent, mat);
    const reserve = mat === 'food' ? (isDesperation ? 0.4 : 2.0) : 0;
    const spendable = stock - reserve;
    if (spendable >= minStake) {
      available.push({ material: mat, available: spendable });
    }
  }

  if (available.length === 0) return null;

  // Desperation prefers non-food materials when available.
  if (isDesperation) {
    const nonFood = available.filter((a) => a.material !== 'food');
    if (nonFood.length > 0) {
      available.length = 0;
      for (const nf of nonFood) available.push(nf);
    }
  }

  const baseFertility = biomeBaseFertility(tile.biome);
  const context = buildContextPredicate(tile, baseFertility, season);

  const primaryChoice = prng.pick(available);
  const qty1 = clamp(
    prng.nextFloat(minStake, Math.min(maxStake, primaryChoice.available)),
    minStake,
    primaryChoice.available
  );
  const inputs: MaterialInput[] = [{ material: primaryChoice.material, quantity: qty1 }];

  const others = available.filter((a) => a.material !== primaryChoice.material);
  if (others.length > 0 && prng.chance(0.65)) {
    const secondaryChoice = prng.pick(others);
    const qty2 = clamp(
      prng.nextFloat(minStake, Math.min(maxStake, secondaryChoice.available)),
      minStake,
      secondaryChoice.available
    );
    inputs.push({ material: secondaryChoice.material, quantity: qty2 });
  }

  const methodParams: CombinationParams = {
    blendBias: prng.nextFloat(-0.5, 0.5),
    shaping: prng.nextFloat(0.1, 0.7),
    compaction: prng.nextFloat(0.1, 0.7),
  };

  const makePropSig = (inp: MaterialInput): InputPropertySignature => {
    const spec = getMaterialSpec(registry, inp.material);
    const workability = spec ? spec.properties.workability : 0.3;
    return {
      material: inp.material,
      propertyBand: quantizePropertyBand(workability),
      quantityBand: quantizeQuantityBand(inp.quantity),
    };
  };

  const inputSignature: InputSignature = {
    primary: makePropSig(inputs[0]!),
    secondary: inputs[1] ? makePropSig(inputs[1]) : null,
  };
  const methodKey = deriveMethodKey('combine', inputSignature, context);

  const existing = (agent.knowledge ?? []).find((e) => e.methodKey === methodKey);
  if (
    existing &&
    !shouldRetryMethod(existing, tick, context, agent.traits.riskTolerance)
  ) {
    return null;
  }

  return {
    inputs,
    methodParams,
    inputSignature,
    context,
    methodKey,
    expectedDelta: 0.35,
    isDesperation,
  };
}

export function executeCombineExperiment(
  candidate: ExperimentCandidate,
  agent: Pick<AgentState, 'skills'>,
  registry: MaterialRegistry,
  nextArtifactId: string,
  tick: number
): CombineExperimentOutcome {
  const combined = combineMaterialsToArtifact(
    candidate.inputs,
    candidate.methodParams,
    agent.skills.crafting,
    registry,
    nextArtifactId,
    tick
  );

  let totalConsumed = 0;
  for (const qty of Object.values(combined.consumedMass)) {
    if (Number.isFinite(qty) && qty > 0) totalConsumed += qty;
  }

  if (combined.isDud || !combined.artifact) {
    return {
      combined,
      consumedMass: combined.consumedMass,
      observedDelta: -totalConsumed * 0.5,
      success: false,
      failureClass: 'waste',
    };
  }

  return {
    combined,
    consumedMass: combined.consumedMass,
    observedDelta: combined.stability - 0.35,
    success: combined.stability >= DUD_STABILITY_THRESHOLD,
    failureClass: null,
  };
}
