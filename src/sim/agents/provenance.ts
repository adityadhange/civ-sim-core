/**
 * Pure provenance teaching, hint-only passive observation,
 * single-write verification & direct-teacher debunking,
 * negative warning sharing, and variant refinement for Milestone 5.3.
 *
 * No legacy discovery strings, no ToolKind, no Math.random,
 * no localeCompare, no DOM/Node imports.
 */

import type { PRNG } from '../prng.js';
import type { BiomeClass, Season } from '../contract.js';
import type { AgentState } from './agent.js';
import { PERCEPTION_RADIUS } from './agent.js';
import {
  clamp01,
  contextsMatch,
  createVariantMethod,
  DEFAULT_INFO_DRIFT_RADIUS,
  deriveDomainKey,
  KNOWLEDGE_MIN_STRENGTH,
  MAX_KNOWLEDGE_ENTRIES,
  MAX_PEER_HINTS,
  MAX_TRUST_PEERS,
  mergeTransmittedEntry,
  recordMetaKnowledge,
  transmitKnowledge,
  verifyTransmittedKnowledge,
  type ActionPrimitive,
  type Band3,
  type ContextPredicate,
  type InputSignature,
  type KnowledgeEntry,
  type MetaKnowledgeInput,
  type VariantPerturbation,
} from './knowledge.js';
import { recordMemory } from './memory.js';
import { DEFAULT_MATERIAL_REGISTRY } from '../world/materials.js';
import { biomeBaseFertility, type TileState } from '../world/world.js';

export const TEACH_DISTANCE = 2;
export const TEACH_TRUST_THRESHOLD = 0.30;
export const WARN_TRUST_THRESHOLD = 0.35;
export const TEACH_COOLDOWN_TICKS = 60;
export const OBSERVE_COOLDOWN_TICKS = 30;
export const MAX_OBSERVATIONS_PER_OBSERVER_PER_TICK = 2;
export const VERIFY_MIN_MATCH_TOLERANCE = 0.15;
export const VERIFY_RELATIVE_TOLERANCE = 0.35;
export const CONTEXT_MISMATCH_CONFIDENCE_FACTOR = 0.85;
export const DEBUNK_MEMORY_VALENCE = -0.25;
export const VARIANT_MIN_CONFIDENCE = 0.60;
export const VARIANT_COOLDOWN_TICKS = 120;
export const VARIANT_BASE_CHANCE = 0.03;
export const MAX_REFINEMENT_DEPTH = 8;
export const MAX_PAIR_COOLDOWNS_PER_AGENT = 24;

export interface PublicObservationRecord {
  actorId: string;
  x: number;
  y: number;
  action: ActionPrimitive;
  inputSignature: InputSignature;
  observedSuccess: boolean;
}

export interface ProvenanceTeachResult {
  success: boolean;
  transmittedEntry?: KnowledgeEntry;
  domainKey?: string;
  peerHintsUpdated: boolean;
}

export interface ProvenanceWarnResult {
  success: boolean;
  warningEntry?: KnowledgeEntry;
  domainKey?: string;
}

export interface ObservationResult {
  peerHintsUpdated: boolean;
  hintsWritten: number;
  observedActorIds: string[];
}

export interface VerifyPendingResult {
  verified: boolean;
  comparable: boolean;
  trustDelta: number;
  targetPeerId?: string;
  entry: KnowledgeEntry;
}

export interface VariantCandidateResult {
  variantEmitted: boolean;
  candidate?: KnowledgeEntry;
  parentMethodKey?: string;
}

function asciiCompare(a: string, b: string): number {
  return a < b ? -1 : a > b ? 1 : 0;
}

function manhattanDistance(
  a: Pick<AgentState, 'x' | 'y'>,
  b: Pick<AgentState, 'x' | 'y'>
): number {
  return Math.abs(a.x - b.x) + Math.abs(a.y - b.y);
}

function isOstracizedBy(learner: AgentState, teacherId: string): boolean {
  const trust = learner.trust[teacherId];
  if (trust !== undefined && trust <= -0.6) return true;
  return learner.normRespect < 0.15 && (trust ?? 0) < 0.1;
}

function trimCooldownMap(
  map: Record<string, number> | undefined,
  maxEntries: number
): Record<string, number> {
  const next: Record<string, number> = { ...(map ?? {}) };
  const keys = Object.keys(next).sort(asciiCompare);
  while (keys.length > maxEntries) {
    let oldestKey = keys[0]!;
    let oldestTick = next[oldestKey] ?? 0;
    for (let i = 1; i < keys.length; i++) {
      const k = keys[i]!;
      const t = next[k] ?? 0;
      if (t < oldestTick || (t === oldestTick && asciiCompare(k, oldestKey) < 0)) {
        oldestKey = k;
        oldestTick = t;
      }
    }
    delete next[oldestKey];
    keys.splice(keys.indexOf(oldestKey), 1);
  }
  return next;
}

function selectBestTeachableEntry(
  teacher: AgentState,
  learner: AgentState
): KnowledgeEntry | null {
  const list = teacher.knowledge ?? [];
  let best: KnowledgeEntry | null = null;
  for (const entry of list) {
    if (entry.valence <= 0 || entry.strength < KNOWLEDGE_MIN_STRENGTH) continue;
    if (!entry.independentlyVerified && entry.confidence < 0.4) continue;
    if (!best) {
      best = entry;
      continue;
    }
    const entryBiomeMatch = entry.context.biomeClass === learner.context?.biomeClass ? 1 : 0;
    const bestBiomeMatch = best.context.biomeClass === learner.context?.biomeClass ? 1 : 0;
    if (
      entryBiomeMatch !== bestBiomeMatch
        ? entryBiomeMatch > bestBiomeMatch
        : entry.confidence !== best.confidence
          ? entry.confidence > best.confidence
          : entry.strength !== best.strength
            ? entry.strength > best.strength
            : asciiCompare(entry.methodKey, best.methodKey) < 0
    ) {
      best = entry;
    }
  }
  return best;
}

export function tryProvenanceTeach(
  teacher: AgentState,
  learner: AgentState,
  tick: number,
  prng: Pick<PRNG, 'next' | 'nextFloat' | 'chance'>
): ProvenanceTeachResult {
  if (!teacher.alive || !learner.alive || teacher.id === learner.id) {
    return { success: false, peerHintsUpdated: false };
  }
  if (manhattanDistance(teacher, learner) > TEACH_DISTANCE) {
    return { success: false, peerHintsUpdated: false };
  }
  if (isOstracizedBy(learner, teacher.id)) {
    return { success: false, peerHintsUpdated: false };
  }

  const learnerTrust = learner.trust[teacher.id] ?? 0;
  if (learnerTrust < TEACH_TRUST_THRESHOLD) {
    return { success: false, peerHintsUpdated: false };
  }

  const cooldowns = trimCooldownMap(learner.teachCooldowns, MAX_PAIR_COOLDOWNS_PER_AGENT);
  const pairKey = `${teacher.id}:${learner.id}`;
  const lastPairTick = cooldowns[pairKey];
  if (lastPairTick !== undefined && tick - lastPairTick < TEACH_COOLDOWN_TICKS) {
    return { success: false, peerHintsUpdated: false };
  }
  if (learner.lastTeachTick !== undefined && tick - learner.lastTeachTick < 15) {
    return { success: false, peerHintsUpdated: false };
  }

  const best = selectBestTeachableEntry(teacher, learner);
  if (!best) {
    return { success: false, peerHintsUpdated: false };
  }

  const transmitted = transmitKnowledge(
    best,
    learnerTrust,
    learner.traits.curiosity,
    tick,
    prng,
    DEFAULT_INFO_DRIFT_RADIUS,
    teacher.id
  );

  const merged = mergeTransmittedEntry(
    learner.knowledge ?? [],
    transmitted,
    MAX_KNOWLEDGE_ENTRIES
  );
  learner.knowledge = merged.entries;

  cooldowns[pairKey] = tick;
  learner.teachCooldowns = trimCooldownMap(cooldowns, MAX_PAIR_COOLDOWNS_PER_AGENT);
  learner.lastTeachTick = tick;

  const domainKey = deriveDomainKey(best.action, best.inputSignature);
  const hintInput: MetaKnowledgeInput = {
    peerId: teacher.id,
    domainKey,
    perceivedReliability: clamp01(best.confidence * learnerTrust),
    observedTick: tick,
    strength: clamp01(best.strength),
  };
  learner.peerHints = recordMetaKnowledge(
    learner.peerHints ?? [],
    hintInput,
    MAX_PEER_HINTS
  );

  return {
    success: true,
    transmittedEntry: merged.entry,
    domainKey,
    peerHintsUpdated: true,
  };
}

export function tryShareNegativeWarning(
  teacher: AgentState,
  learner: AgentState,
  tick: number,
  prng: Pick<PRNG, 'next' | 'nextFloat' | 'chance'>
): ProvenanceWarnResult {
  if (!teacher.alive || !learner.alive || teacher.id === learner.id) {
    return { success: false };
  }
  if (manhattanDistance(teacher, learner) > TEACH_DISTANCE) {
    return { success: false };
  }
  if (isOstracizedBy(learner, teacher.id)) {
    return { success: false };
  }

  const trust = learner.trust[teacher.id] ?? 0;
  if (trust < WARN_TRUST_THRESHOLD) {
    return { success: false };
  }

  const failureEntry = (teacher.knowledge ?? [])
    .filter(
      (e) =>
        e.valence < -0.15 &&
        e.failureClass !== null &&
        e.confidence >= 0.35
    )
    .sort(
      (a, b) =>
        b.confidence - a.confidence ||
        a.valence - b.valence ||
        asciiCompare(a.methodKey, b.methodKey)
    )[0];
  if (!failureEntry) {
    return { success: false };
  }

  if (!prng.chance(clamp01(0.25 + 0.55 * trust))) {
    return { success: false };
  }

  const warnCooldowns = trimCooldownMap(
    learner.warnCooldowns,
    MAX_PAIR_COOLDOWNS_PER_AGENT
  );
  const key = `${teacher.id}:${failureEntry.methodKey}`;
  const lastWarn = warnCooldowns[key];
  if (lastWarn !== undefined && tick - lastWarn < TEACH_COOLDOWN_TICKS) {
    return { success: false };
  }

  const warningEntry = transmitKnowledge(
    failureEntry,
    trust,
    learner.traits.curiosity,
    tick,
    prng,
    0,
    teacher.id
  );
  warningEntry.independentlyVerified = false;
  warningEntry.verificationResolved = false;
  warningEntry.expectedDelta = Math.min(-0.15, failureEntry.expectedDelta);
  warningEntry.valence = clamp01(Math.abs(failureEntry.valence)) * -0.5;

  const merged = mergeTransmittedEntry(
    learner.knowledge ?? [],
    warningEntry,
    MAX_KNOWLEDGE_ENTRIES
  );
  learner.knowledge = merged.entries;

  warnCooldowns[key] = tick;
  learner.warnCooldowns = trimCooldownMap(
    warnCooldowns,
    MAX_PAIR_COOLDOWNS_PER_AGENT
  );

  const domainKey = deriveDomainKey(
    failureEntry.action,
    failureEntry.inputSignature
  );
  learner.peerHints = recordMetaKnowledge(
    learner.peerHints ?? [],
    {
      peerId: teacher.id,
      domainKey,
      perceivedReliability: clamp01(1 - failureEntry.confidence * 0.5),
      observedTick: tick,
      strength: clamp01(failureEntry.strength),
    },
    MAX_PEER_HINTS
  );

  return {
    success: true,
    warningEntry: merged.entry,
    domainKey,
  };
}

export function computeObservationRadius(
  observer: AgentState,
  currentTile?: TileState
): number {
  const isCoast =
    currentTile?.biome === 'coast' || observer.context?.biomeClass === 'coast';
  if (!isCoast) return PERCEPTION_RADIUS;
  const hasVerifiedCoastTraverse = (observer.knowledge ?? []).some(
    (e) =>
      e.action === 'traverse' &&
      e.context.biomeClass === 'coast' &&
      e.independentlyVerified &&
      e.valence > 0 &&
      e.strength >= KNOWLEDGE_MIN_STRENGTH
  );
  return hasVerifiedCoastTraverse ? PERCEPTION_RADIUS + 1 : PERCEPTION_RADIUS;
}

export function observeNearbyPeers(
  observer: AgentState,
  observations: readonly PublicObservationRecord[],
  tick: number,
  currentTile?: TileState
): ObservationResult {
  if (!observer.alive) {
    return { peerHintsUpdated: false, hintsWritten: 0, observedActorIds: [] };
  }
  if (
    observer.lastObserveTick !== undefined &&
    tick - observer.lastObserveTick < OBSERVE_COOLDOWN_TICKS
  ) {
    return { peerHintsUpdated: false, hintsWritten: 0, observedActorIds: [] };
  }

  const radius = computeObservationRadius(observer, currentTile);
  const candidates = observations
    .filter(
      (obs) =>
        obs.actorId !== observer.id &&
        manhattanDistance(observer, obs) <= radius
    )
    .sort((a, b) => asciiCompare(a.actorId, b.actorId));

  const seenPeers = new Set<string>();
  let hintsWritten = 0;
  const observedActorIds: string[] = [];

  for (const obs of candidates) {
    if (hintsWritten >= MAX_OBSERVATIONS_PER_OBSERVER_PER_TICK) break;
    if (seenPeers.has(obs.actorId)) continue;
    seenPeers.add(obs.actorId);

    const domainKey = deriveDomainKey(obs.action, obs.inputSignature);
    observer.peerHints = recordMetaKnowledge(
      observer.peerHints ?? [],
      {
        peerId: obs.actorId,
        domainKey,
        perceivedReliability: obs.observedSuccess ? 0.65 : 0.35,
        observedTick: tick,
        strength: 0.65,
      },
      MAX_PEER_HINTS
    );
    hintsWritten += 1;
    observedActorIds.push(obs.actorId);
  }

  if (hintsWritten > 0) {
    observer.lastObserveTick = tick;
    return { peerHintsUpdated: true, hintsWritten, observedActorIds };
  }
  return { peerHintsUpdated: false, hintsWritten: 0, observedActorIds: [] };
}

export function verifyPendingEntry(
  learner: AgentState,
  entry: KnowledgeEntry,
  actualDelta: number,
  currentContext: ContextPredicate,
  aliveIds: ReadonlySet<string>,
  tick: number
): VerifyPendingResult {
  if (!contextsMatch(entry.context, currentContext)) {
    const softened: KnowledgeEntry = {
      ...entry,
      confidence: clamp01(entry.confidence * CONTEXT_MISMATCH_CONFIDENCE_FACTOR),
      lastTestedTick: tick,
    };
    return {
      verified: entry.independentlyVerified,
      comparable: false,
      trustDelta: 0,
      entry: softened,
    };
  }

  const tolerance = Math.max(
    VERIFY_MIN_MATCH_TOLERANCE,
    VERIFY_RELATIVE_TOLERANCE * Math.abs(entry.expectedDelta)
  );
  const verifiedRes = verifyTransmittedKnowledge(
    entry,
    actualDelta,
    tolerance,
    tick
  );
  const updated = verifiedRes.entry;

  const directPeerId = entry.reportedByAgentId;
  let trustDelta = 0;

  if (
    entry.origin === 'taught' &&
    !entry.verificationResolved &&
    directPeerId !== undefined &&
    aliveIds.has(directPeerId) &&
    Object.prototype.hasOwnProperty.call(learner.trust, directPeerId)
  ) {
    const currentTrust = learner.trust[directPeerId] ?? 0;
    if (verifiedRes.verified) {
      trustDelta = 0.04;
      learner.trust[directPeerId] = Math.max(-1, Math.min(1, currentTrust + trustDelta));
    } else {
      trustDelta = -0.10;
      learner.trust[directPeerId] = Math.max(-1, Math.min(1, currentTrust + trustDelta));
      recordMemory(
        learner,
        'social_event',
        learner.x,
        learner.y,
        tick,
        DEBUNK_MEMORY_VALENCE,
        0.5,
        directPeerId,
        `debunked:${entry.methodKey}`
      );
    }

    const domainKey = deriveDomainKey(entry.action, entry.inputSignature);
    const hints = learner.peerHints ?? [];
    for (const h of hints) {
      if (h.peerId === directPeerId && h.domainKey === domainKey) {
        h.perceivedReliability = clamp01(
          h.perceivedReliability + (verifiedRes.verified ? 0.05 : -0.15)
        );
        h.observedTick = tick;
      }
    }
  }

  if (Object.keys(learner.trust).length > MAX_TRUST_PEERS) {
    const keys = Object.keys(learner.trust).sort(asciiCompare);
    while (keys.length > MAX_TRUST_PEERS) {
      const oldest = keys.shift()!;
      delete learner.trust[oldest];
    }
  }

  return {
    verified: verifiedRes.verified,
    comparable: true,
    trustDelta,
    targetPeerId: directPeerId,
    entry: updated,
  };
}

export function maybeCreateVariantCandidate(
  agent: AgentState,
  currentTile: TileState | undefined,
  season: Season,
  tick: number,
  prng: Pick<PRNG, 'next' | 'nextFloat' | 'chance'>
): VariantCandidateResult {
  if (!agent.alive) return { variantEmitted: false };

  const lastVariant = agent.lastVariantTick ?? -VARIANT_COOLDOWN_TICKS;
  if (tick - lastVariant < VARIANT_COOLDOWN_TICKS) {
    return { variantEmitted: false };
  }

  const foodSecure = agent.hunger < 48 && agent.inventoryFood >= 3.8;
  const desperation = agent.hunger >= 70;
  if (!foodSecure && !desperation) {
    return { variantEmitted: false };
  }

  const chance = VARIANT_BASE_CHANCE * (0.35 + 0.65 * agent.traits.curiosity);
  if (!prng.chance(chance)) {
    return { variantEmitted: false };
  }

  const parent = (agent.knowledge ?? [])
    .filter(
      (e) =>
        e.independentlyVerified &&
        e.valence > 0 &&
        e.confidence >= VARIANT_MIN_CONFIDENCE &&
        (e.refinementDepth ?? 0) < MAX_REFINEMENT_DEPTH
    )
    .sort(
      (a, b) =>
        b.confidence - a.confidence ||
        b.strength - a.strength ||
        asciiCompare(a.methodKey, b.methodKey)
    )[0];
  if (!parent) {
    return { variantEmitted: false };
  }

  const step = prng.chance(0.5) ? 1 : -1;
  const nextQtyBand = Math.max(
    0,
    Math.min(2, parent.inputSignature.primary.quantityBand + step)
  ) as Band3;

  const materials = Object.keys(DEFAULT_MATERIAL_REGISTRY).sort(asciiCompare);
  const secondaryMat =
    parent.inputSignature.secondary?.material ??
    materials.find((m) => m !== parent.inputSignature.primary.material) ??
    null;

  const tileFertilityBand: Band3 = currentTile
    ? (Math.max(
        0,
        Math.min(2, Math.round(biomeBaseFertility(currentTile.biome) * 2))
      ) as Band3)
    : parent.context.fertilityBand;

  const seasonBit =
    season === 'spring' ? 1 : season === 'summer' ? 2 : season === 'autumn' ? 4 : 8;
  const nextSeasonMask = ((parent.context.seasonMask || 1) | seasonBit) & 15;

  const perturbation: VariantPerturbation = {
    primary: {
      material: parent.inputSignature.primary.material,
      propertyBand: parent.inputSignature.primary.propertyBand,
      quantityBand: nextQtyBand,
    },
    secondary: secondaryMat
      ? {
          material: secondaryMat,
          propertyBand: parent.inputSignature.secondary?.propertyBand ?? 1,
          quantityBand: parent.inputSignature.secondary?.quantityBand ?? 1,
        }
      : null,
    context: {
      biomeClass: (currentTile?.biome === 'wet_lowland' ||
      currentTile?.biome === 'coast' ||
      currentTile?.biome === 'forest' ||
      currentTile?.biome === 'grassland' ||
      currentTile?.biome === 'highland'
        ? currentTile.biome
        : parent.context.biomeClass) as BiomeClass,
      moistureBand: parent.context.moistureBand,
      fertilityBand: tileFertilityBand,
      seasonMask: nextSeasonMask,
    },
  };

  const variant = createVariantMethod(parent, perturbation, tick);
  if (!variant || variant.methodKey === parent.methodKey) {
    return { variantEmitted: false };
  }
  if ((agent.knowledge ?? []).some((e) => e.methodKey === variant.methodKey)) {
    return { variantEmitted: false };
  }

  const merged = mergeTransmittedEntry(
    agent.knowledge ?? [],
    variant,
    MAX_KNOWLEDGE_ENTRIES
  );
  agent.knowledge = merged.entries;
  agent.lastVariantTick = tick;

  return {
    variantEmitted: true,
    candidate: variant,
    parentMethodKey: parent.methodKey,
  };
}
