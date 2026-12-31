/**
 * Pure provenance teaching, hint-only passive observation,
 * single-write verification & direct-teacher debunking,
 * negative warning sharing, and variant refinement for Milestone 5.3.
 *
 * No legacy discovery strings, no tool enums, no Math.random,
 * ASCII ordering only, no DOM/Node imports. All constants and functions
 * are deterministic and serialisable.
 */

import type { PRNG } from '../prng.js';
import { clamp, MAX_TRUST_PEERS, PERCEPTION_RADIUS } from './agent.js';
import type { AgentState } from './agent.js';
import { recordMemory } from './memory.js';
import {
  cloneKnowledgeEntry,
  contextsMatch,
  createVariantMethod,
  DEFAULT_INFO_DRIFT_RADIUS,
  deriveDomainKey,
  KNOWLEDGE_MIN_STRENGTH,
  MAX_KNOWLEDGE_ENTRIES,
  MAX_PEER_HINTS,
  mergeTransmittedEntry,
  recordMetaKnowledge,
  transmitKnowledge,
  VERIFY_MATCH_TRUST_DELTA,
  VERIFY_MISMATCH_TRUST_DELTA,
  verifyTransmittedKnowledge,
  type ActionPrimitive,
  type Band3,
  type Band4,
  type BiomeClass,
  type ContextPredicate,
  type InputSignature,
  type KnowledgeEntry,
  type MetaKnowledgeInput,
  type VariantPerturbation,
} from './knowledge.js';

/** Distance threshold for active provenance teaching. */
export const TEACH_DISTANCE = 2;

/** Directional trust threshold for learner -> teacher. */
export const TEACH_TRUST_THRESHOLD = 0.30;

/** Warning trust threshold (high-confidence failure sharing). */
export const WARN_TRUST_THRESHOLD = 0.35;

/** Minimum confidence for a teacher's failure warning. */
export const WARN_MIN_CONFIDENCE = 0.35;

/** Maximum (most negative) valence for a teacher's failure warning. */
export const WARN_MAX_VALENCE = -0.15;

/** Cooldown ticks between teach attempts by the same agent. */
export const TEACH_COOLDOWN_TICKS = 60;

/** Observation cooldown ticks per observer. */
export const OBSERVE_COOLDOWN_TICKS = 30;

/** Max distinct peers observed by one observer per tick. */
export const MAX_OBSERVATIONS_PER_OBSERVER_PER_TICK = 2;

/** Minimum match tolerance for verifyTransmittedKnowledge fallback. */
export const VERIFY_MIN_MATCH_TOLERANCE = 0.15;

/** Relative tolerance factor for verifyTransmittedKnowledge fallback. */
export const VERIFY_RELATIVE_TOLERANCE = 0.35;

/** Confidence softening factor on context mismatch. */
export const CONTEXT_MISMATCH_CONFIDENCE_FACTOR = 0.85;

/** Debunk memory valence (must be milder than tryResolveDispute's -0.55). */
export const DEBUNK_MEMORY_VALENCE = -0.25;

/** Minimum confidence for a variant candidate. */
export const VARIANT_MIN_CONFIDENCE = 0.60;

/** Cooldown ticks between variant candidates per agent. */
export const VARIANT_COOLDOWN_TICKS = 120;

/** Base PRNG chance per tick for variant generation. */
export const VARIANT_BASE_CHANCE = 0.03;

/** Max refinement depth (0 = leaf, 8 = deepest chain). */
export const MAX_REFINEMENT_DEPTH = 8;

/** Max pair cooldowns per agent (bounded oldest-first eviction). */
export const MAX_PAIR_COOLDOWNS_PER_AGENT = 24;

/** Inland-water perception bonus on coast when observer has verified coast traverse. */
export const COAST_PERCEPTION_BONUS = 0.25;

/** Max continuous winter inventory bonus from verified store entry. */
export const MAX_STORE_BONUS = 2.0;

/** Continuous verified store bonus per verified 'tend' entry. */
export const STORE_BONUS_PER_ENTRY = 0.10;

/** Winter starvation threshold adjustment (lift from pure string check). */
export const WINTER_STARVATION_LIFT = 0.15;

/** Publicly observable tick record used for hint-only passive observation. */
export interface PublicObservationRecord {
  actorId: string;
  action: ActionPrimitive;
  inputSignature: InputSignature;
  observedSuccess: boolean;
}

/** Options for passive local peer observation. */
export interface ObserveNearbyPeersOptions {
  experimentalLearning?: boolean;
  biomeClass?: BiomeClass;
}

function clamp01(value: number): number {
  return clamp(value, 0, 1);
}

function compareAscii(a: string, b: string): number {
  return a < b ? -1 : a > b ? 1 : 0;
}

/** Compute Manhattan distance between two agents. */
function manhattanDistance(
  a: Pick<AgentState, 'x' | 'y'>,
  b: Pick<AgentState, 'x' | 'y'>
): number {
  return Math.abs(a.x - b.x) + Math.abs(a.y - b.y);
}

/** Keep the legacy simplified ostracism guard used by provenance teaching. */
function isOstracizedBy(agent: AgentState): boolean {
  return agent.normRespect < 0.3;
}

/** Check a bounded cooldown map without mutating it. */
function isCooldownActive(
  map: Record<string, number> | undefined,
  key: string,
  tick: number,
  cooldown: number
): boolean {
  if (!map) return false;
  const last = map[key];
  return last !== undefined && tick - last < cooldown;
}

/** Copy and update a bounded cooldown map (oldest-first eviction). */
function setBoundedCooldown(
  map: Record<string, number> | undefined,
  key: string,
  tick: number
): Record<string, number> {
  const next: Record<string, number> = map ? { ...map } : {};
  next[key] = tick;
  const keys = Object.keys(next);
  if (keys.length > MAX_PAIR_COOLDOWNS_PER_AGENT) {
    keys.sort((a, b) => next[a]! - next[b]! || compareAscii(a, b));
    while (Object.keys(next).length > MAX_PAIR_COOLDOWNS_PER_AGENT) {
      const oldest = keys.shift();
      if (oldest === undefined) break;
      delete next[oldest];
    }
  }
  return next;
}

/** Record a peer hint via the exact main-shape recordMetaKnowledge signature. */
function recordPeerHint(
  observer: AgentState,
  teacherId: string,
  domainKey: string,
  tick: number,
  perceivedReliability: number,
  strength: number
): { updated: boolean; isNew: boolean } {
  const existing = (observer.peerHints ?? []).some(
    (h) => h.peerId === teacherId && h.domainKey === domainKey
  );
  const input: MetaKnowledgeInput = {
    peerId: teacherId,
    domainKey,
    perceivedReliability: clamp(perceivedReliability, -1, 1),
    observedTick: tick,
    strength: clamp01(strength),
  };
  // Always assign the returned bounded array; never discard recordMetaKnowledge().
  observer.peerHints = recordMetaKnowledge(
    observer.peerHints ?? [],
    input,
    MAX_PEER_HINTS
  );
  return { updated: true, isNew: !existing };
}

/** Replace one knowledge entry in place by method key. */
function replaceKnowledgeEntry(agent: AgentState, updated: KnowledgeEntry): void {
  const list = agent.knowledge ?? [];
  for (let i = 0; i < list.length; i++) {
    if (list[i]!.methodKey === updated.methodKey) {
      list[i] = updated;
      agent.knowledge = list;
      return;
    }
  }
}

/** Select the teacher's best positive teachable entry. */
function selectBestTeachEntry(
  teacher: AgentState,
  learner: AgentState
): KnowledgeEntry | null {
  const teacherKnowledge = teacher.knowledge;
  if (!teacherKnowledge || teacherKnowledge.length === 0) return null;
  const learnerBiome = learner.context?.biomeClass ?? 'any';
  let bestEntry: KnowledgeEntry | null = null;
  for (let i = 0; i < teacherKnowledge.length; i++) {
    const entry = teacherKnowledge[i]!;
    if (entry.valence <= 0) continue;
    if (entry.strength < KNOWLEDGE_MIN_STRENGTH) continue;
    if (!entry.independentlyVerified && entry.confidence < 0.4) continue;
    const biomeMatch =
      learnerBiome === 'any' || entry.context.biomeClass === learnerBiome;
    if (!biomeMatch) continue;
    if (
      bestEntry === null ||
      entry.confidence > bestEntry.confidence ||
      (entry.confidence === bestEntry.confidence &&
        entry.strength > bestEntry.strength) ||
      (entry.confidence === bestEntry.confidence &&
        entry.strength === bestEntry.strength &&
        compareAscii(entry.methodKey, bestEntry.methodKey) < 0)
    ) {
      bestEntry = entry;
    }
  }
  return bestEntry;
}

/** Active provenance teaching: try to teach a learner from a teacher. */
export function tryProvenanceTeach(
  teacher: AgentState,
  learner: AgentState,
  tick: number,
  prng?: Pick<PRNG, 'next'>
): {
  success: boolean;
  transmittedEntry?: KnowledgeEntry;
  peerHintsUpdated: boolean;
} {
  // Distinct living teacher and learner, Manhattan distance <= TEACH_DISTANCE.
  if (!teacher.alive || !learner.alive || teacher.id === learner.id) {
    return { success: false, peerHintsUpdated: false };
  }
  if (manhattanDistance(teacher, learner) > TEACH_DISTANCE) {
    return { success: false, peerHintsUpdated: false };
  }
  if (isOstracizedBy(learner)) {
    return { success: false, peerHintsUpdated: false };
  }

  // Directional trust: learner.trust[teacher.id] >= TEACH_TRUST_THRESHOLD.
  const learnerTrustInTeacher = learner.trust[teacher.id] ?? 0;
  if (learnerTrustInTeacher < TEACH_TRUST_THRESHOLD) {
    return { success: false, peerHintsUpdated: false };
  }
  if (
    learner.lastTeachTick !== undefined &&
    tick - learner.lastTeachTick < TEACH_COOLDOWN_TICKS
  ) {
    return { success: false, peerHintsUpdated: false };
  }
  if (!teacher.knowledge || teacher.knowledge.length === 0) {
    return { success: false, peerHintsUpdated: false };
  }

  const bestEntry = selectBestTeachEntry(teacher, learner);
  if (!bestEntry) return { success: false, peerHintsUpdated: false };

  const cooldownKey = `teach|${teacher.id}|${bestEntry.methodKey}`;
  if (
    isCooldownActive(
      learner.teachCooldowns,
      cooldownKey,
      tick,
      TEACH_COOLDOWN_TICKS
    )
  ) {
    return { success: false, peerHintsUpdated: false };
  }

  // Transmit through the real helper so sourceAgentId preserves the original
  // inventor/ancestor and reportedByAgentId records the direct teacher.
  const transmitted = transmitKnowledge(
    bestEntry,
    learnerTrustInTeacher,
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
  const accepted = merged.entry === transmitted;
  if (accepted) {
    learner.knowledge = merged.entries;
    learner.lastTeachTick = tick;
    learner.teachCooldowns = setBoundedCooldown(
      learner.teachCooldowns,
      cooldownKey,
      tick
    );
  }

  const domainKey = deriveDomainKey(bestEntry.action, bestEntry.inputSignature);
  const hint = recordPeerHint(
    learner,
    teacher.id,
    domainKey,
    tick,
    clamp01(bestEntry.confidence * learnerTrustInTeacher),
    clamp01(bestEntry.strength)
  );

  return {
    success: accepted,
    ...(accepted ? { transmittedEntry: transmitted } : {}),
    peerHintsUpdated: hint.updated,
  };
}

/**
 * Share a bounded high-confidence failure warning. Low-trust/hostile peers
 * fail the WARN_TRUST_THRESHOLD guard and cannot poison the learner's beliefs.
 */
export function shareNegativeWarning(
  teacher: AgentState,
  learner: AgentState,
  tick: number,
  prng?: Pick<PRNG, 'next' | 'chance'>
): {
  success: boolean;
  warning?: KnowledgeEntry;
  peerHintsUpdated: boolean;
} {
  if (!teacher.alive || !learner.alive || teacher.id === learner.id) {
    return { success: false, peerHintsUpdated: false };
  }
  if (manhattanDistance(teacher, learner) > TEACH_DISTANCE) {
    return { success: false, peerHintsUpdated: false };
  }
  if (isOstracizedBy(learner)) {
    return { success: false, peerHintsUpdated: false };
  }
  const learnerTrustInTeacher = learner.trust[teacher.id] ?? 0;
  if (learnerTrustInTeacher < WARN_TRUST_THRESHOLD) {
    return { success: false, peerHintsUpdated: false };
  }
  if (
    learner.lastTeachTick !== undefined &&
    tick - learner.lastTeachTick < TEACH_COOLDOWN_TICKS
  ) {
    return { success: false, peerHintsUpdated: false };
  }
  const teacherKnowledge = teacher.knowledge;
  if (!teacherKnowledge || teacherKnowledge.length === 0) {
    return { success: false, peerHintsUpdated: false };
  }

  let bestEntry: KnowledgeEntry | null = null;
  for (let i = 0; i < teacherKnowledge.length; i++) {
    const entry = teacherKnowledge[i]!;
    if (entry.valence > WARN_MAX_VALENCE) continue;
    if (entry.failureClass === null) continue;
    if (entry.confidence < WARN_MIN_CONFIDENCE) continue;
    if (entry.strength < KNOWLEDGE_MIN_STRENGTH) continue;
    if (
      bestEntry === null ||
      entry.confidence > bestEntry.confidence ||
      (entry.confidence === bestEntry.confidence &&
        entry.strength > bestEntry.strength) ||
      (entry.confidence === bestEntry.confidence &&
        entry.strength === bestEntry.strength &&
        compareAscii(entry.methodKey, bestEntry.methodKey) < 0)
    ) {
      bestEntry = entry;
    }
  }
  if (!bestEntry) return { success: false, peerHintsUpdated: false };

  const cooldownKey = `warn|${teacher.id}|${bestEntry.methodKey}`;
  if (
    isCooldownActive(
      learner.teachCooldowns,
      cooldownKey,
      tick,
      TEACH_COOLDOWN_TICKS
    )
  ) {
    return { success: false, peerHintsUpdated: false };
  }

  if (prng) {
    const chance = clamp(
      (learnerTrustInTeacher - WARN_TRUST_THRESHOLD) * 0.5 + 0.05,
      0.02,
      0.4
    );
    if (!prng.chance(chance)) {
      return { success: false, peerHintsUpdated: false };
    }
  }

  const transmitted = transmitKnowledge(
    bestEntry,
    learnerTrustInTeacher,
    learner.traits.curiosity,
    tick,
    prng,
    DEFAULT_INFO_DRIFT_RADIUS,
    teacher.id
  );
  const warning: KnowledgeEntry = {
    ...transmitted,
    valence: bestEntry.valence < 0 ? bestEntry.valence : DEBUNK_MEMORY_VALENCE,
    failureClass: bestEntry.failureClass ?? 'underperform',
    origin: 'taught',
    independentlyVerified: false,
    verificationResolved: false,
  };

  const merged = mergeTransmittedEntry(
    learner.knowledge ?? [],
    warning,
    MAX_KNOWLEDGE_ENTRIES
  );
  const accepted = merged.entry === warning;
  if (accepted) {
    learner.knowledge = merged.entries;
    learner.lastTeachTick = tick;
    learner.teachCooldowns = setBoundedCooldown(
      learner.teachCooldowns,
      cooldownKey,
      tick
    );
  }

  const domainKey = deriveDomainKey(bestEntry.action, bestEntry.inputSignature);
  const hint = recordPeerHint(
    learner,
    teacher.id,
    domainKey,
    tick,
    clamp01(warning.confidence * learnerTrustInTeacher),
    clamp01(warning.strength)
  );

  return {
    success: accepted,
    ...(accepted ? { warning } : {}),
    peerHintsUpdated: hint.updated,
  };
}

/**
 * Hint-only passive local peer observation. Creates ZERO KnowledgeEntry
 * records. Accepts public observation records and derives domainKey from the
 * real InputSignature.
 */
export function observeNearbyPeers(
  agent: AgentState,
  agents: readonly AgentState[],
  tick: number,
  observationsOrOptions:
    | readonly PublicObservationRecord[]
    | ObserveNearbyPeersOptions = [],
  maybeOptions?: ObserveNearbyPeersOptions
): { peerHintsUpdated: boolean; hintsWritten: number; newHints: number } {
  let observations: readonly PublicObservationRecord[] = [];
  let options: ObserveNearbyPeersOptions = {};
  if (Array.isArray(observationsOrOptions)) {
    observations = observationsOrOptions as readonly PublicObservationRecord[];
    options = maybeOptions ?? {};
  } else {
    options = (observationsOrOptions as ObserveNearbyPeersOptions) ?? {};
  }
  if (options.experimentalLearning === false) {
    return { peerHintsUpdated: false, hintsWritten: 0, newHints: 0 };
  }
  if (!agent.alive) {
    return { peerHintsUpdated: false, hintsWritten: 0, newHints: 0 };
  }

  // Radius: strictly PERCEPTION_RADIUS (4), or 5 on 'coast' only when the
  // observer holds a verified positive coast 'traverse' entry.
  const observerBiome = options.biomeClass ?? agent.context?.biomeClass ?? 'any';
  const observerKnowledge = agent.knowledge ?? [];
  const hasVerifiedCoastTraverse = observerKnowledge.some(
    (e) =>
      e.action === 'traverse' &&
      e.context.biomeClass === 'coast' &&
      e.independentlyVerified &&
      e.valence > 0 &&
      e.strength >= KNOWLEDGE_MIN_STRENGTH
  );
  const radius =
    observerBiome === 'coast' && hasVerifiedCoastTraverse
      ? PERCEPTION_RADIUS + 1
      : PERCEPTION_RADIUS;

  // Cooldown: tick - agent.lastObserveTick >= OBSERVE_COOLDOWN_TICKS.
  if (
    agent.lastObserveTick !== undefined &&
    tick - agent.lastObserveTick < OBSERVE_COOLDOWN_TICKS
  ) {
    return { peerHintsUpdated: false, hintsWritten: 0, newHints: 0 };
  }

  const recordByActor = new Map<string, PublicObservationRecord>();
  for (let i = 0; i < observations.length; i++) {
    const rec = observations[i]!;
    if (!recordByActor.has(rec.actorId)) recordByActor.set(rec.actorId, rec);
  }

  const nearby: AgentState[] = [];
  for (let i = 0; i < agents.length; i++) {
    const other = agents[i]!;
    if (other === agent || other.id === agent.id || !other.alive) continue;
    if (manhattanDistance(agent, other) <= radius) {
      nearby.push(other);
    }
  }
  nearby.sort((a, b) => compareAscii(a.id, b.id));

  let hintsWritten = 0;
  let newHints = 0;
  let peerHintsUpdated = false;
  for (let i = 0; i < nearby.length; i++) {
    if (hintsWritten >= MAX_OBSERVATIONS_PER_OBSERVER_PER_TICK) break;
    const peer = nearby[i]!;
    const record = recordByActor.get(peer.id);
    if (!record) continue;
    const domainKey = deriveDomainKey(record.action, record.inputSignature);
    const cooldownKey = `${peer.id}|${domainKey}`;
    if (
      isCooldownActive(
        agent.observeCooldowns,
        cooldownKey,
        tick,
        OBSERVE_COOLDOWN_TICKS
      )
    ) {
      continue;
    }
    const perceivedReliability = record.observedSuccess ? 0.7 : 0.35;
    const strength = record.observedSuccess ? 0.7 : 0.4;
    const hint = recordPeerHint(
      agent,
      peer.id,
      domainKey,
      tick,
      perceivedReliability,
      strength
    );
    agent.observeCooldowns = setBoundedCooldown(
      agent.observeCooldowns,
      cooldownKey,
      tick
    );
    hintsWritten += 1;
    if (hint.isNew) newHints += 1;
    peerHintsUpdated = true;
  }

  if (hintsWritten > 0) {
    agent.lastObserveTick = tick;
  }
  return { peerHintsUpdated, hintsWritten, newHints };
}

/**
 * Single-write verification & direct-teacher debunking.
 * Caller runs this INSTEAD OF recordKnowledgeOutcome on any tick whose
 * executed action matches an unverified taught entry.
 */
export function verifyPendingEntry(
  agent: AgentState,
  entry: KnowledgeEntry,
  actualDelta: number,
  matchTolerance: number,
  tick: number,
  currentContext: ContextPredicate,
  aliveIds: ReadonlySet<string>,
  nextMemoryId: () => string = () => `mem_debunk_${tick}_${entry.methodKey}`
): {
  success: boolean;
  trustDelta: number;
  verified: boolean;
  resolved: boolean;
} {
  if (entry.verificationResolved) {
    return {
      success: entry.independentlyVerified,
      trustDelta: 0,
      verified: entry.independentlyVerified,
      resolved: false,
    };
  }

  const tolerance =
    Number.isFinite(matchTolerance) && matchTolerance >= 0
      ? matchTolerance
      : Math.max(
          VERIFY_MIN_MATCH_TOLERANCE,
          VERIFY_RELATIVE_TOLERANCE * Math.abs(entry.expectedDelta)
        );

  if (!contextsMatch(entry.context, currentContext)) {
    // Incomparable context: soften local confidence, keep the claim testable,
    // and do NOT blame the reporter or create a debunk memory.
    const softened = cloneKnowledgeEntry(entry);
    softened.confidence = clamp01(
      softened.confidence * CONTEXT_MISMATCH_CONFIDENCE_FACTOR
    );
    softened.lastTestedTick = tick;
    replaceKnowledgeEntry(agent, softened);
    return {
      success: false,
      trustDelta: 0,
      verified: entry.independentlyVerified,
      resolved: false,
    };
  }

  const directPeerId = entry.reportedByAgentId;
  const result = verifyTransmittedKnowledge(entry, actualDelta, tolerance, tick);
  replaceKnowledgeEntry(agent, result.entry);

  let trustDelta = 0;
  const canUpdateTrust =
    directPeerId !== undefined &&
    aliveIds.has(directPeerId) &&
    Object.prototype.hasOwnProperty.call(agent.trust, directPeerId) &&
    Object.keys(agent.trust).length <= MAX_TRUST_PEERS;
  if (canUpdateTrust) {
    const delta = result.verified
      ? VERIFY_MATCH_TRUST_DELTA
      : VERIFY_MISMATCH_TRUST_DELTA;
    const currentTrust = agent.trust[directPeerId] ?? 0;
    agent.trust[directPeerId] = clamp(currentTrust + delta, -1, 1);
    trustDelta = delta;
  }

  if (!result.verified) {
    // Mild debunk memory (DEBUNK_MEMORY_VALENCE = -0.25, above -0.55).
    recordMemory(
      agent.memories,
      {
        kind: 'social_event',
        tick,
        x: agent.x,
        y: agent.y,
        ...(directPeerId !== undefined ? { subjectId: directPeerId } : {}),
        valence: DEBUNK_MEMORY_VALENCE,
      },
      nextMemoryId
    );
  }

  return {
    success: result.verified,
    trustDelta,
    verified: result.verified,
    resolved: true,
  };
}

/** Variant refinement (maybeCreateVariantCandidate). */
export function maybeCreateVariantCandidate(
  agent: AgentState,
  tick: number,
  prng?: Pick<PRNG, 'next' | 'nextFloat' | 'chance'>
): { candidate?: KnowledgeEntry; variantEmitted: boolean } {
  if (!agent.alive) return { variantEmitted: false };
  const knowledge = agent.knowledge;
  if (!knowledge || knowledge.length === 0) return { variantEmitted: false };

  // Hybrid gate: foodSecure or desperation hunger >= 70.
  const foodSecure = agent.hunger < 48 && agent.inventoryFood >= 3.8;
  const desperationGate = agent.hunger >= 70;
  if (!foodSecure && !desperationGate) return { variantEmitted: false };

  if (
    agent.lastVariantTick !== undefined &&
    tick - agent.lastVariantTick < VARIANT_COOLDOWN_TICKS
  ) {
    return { variantEmitted: false };
  }

  // Roll the cheap probability gate before scanning the knowledge list.
  const chance = clamp01(
    VARIANT_BASE_CHANCE * (0.35 + 0.65 * agent.traits.curiosity)
  );
  if (prng && !prng.chance(chance)) {
    return { variantEmitted: false };
  }

  let bestEntry: KnowledgeEntry | null = null;
  for (let i = 0; i < knowledge.length; i++) {
    const entry = knowledge[i]!;
    if (!entry.independentlyVerified) continue;
    if (entry.valence <= 0) continue;
    if (entry.confidence < VARIANT_MIN_CONFIDENCE) continue;
    if ((entry.refinementDepth ?? 0) >= MAX_REFINEMENT_DEPTH) continue;
    if (
      bestEntry === null ||
      entry.confidence > bestEntry.confidence ||
      (entry.confidence === bestEntry.confidence &&
        entry.valence > bestEntry.valence) ||
      (entry.confidence === bestEntry.confidence &&
        entry.valence === bestEntry.valence &&
        compareAscii(entry.methodKey, bestEntry.methodKey) < 0)
    ) {
      bestEntry = entry;
    }
  }
  if (!bestEntry) return { variantEmitted: false };

  // Bounded single-dimension adjacency perturbation, chosen with nextFloat().
  type BandDim = {
    kind: 'quantity' | 'property' | 'moisture' | 'fertility' | 'season';
    cur: number;
    min: number;
    max: number;
  };
  const dims: BandDim[] = [
    {
      kind: 'quantity',
      cur: bestEntry.inputSignature.primary.quantityBand,
      min: 0,
      max: 2,
    },
    {
      kind: 'property',
      cur: bestEntry.inputSignature.primary.propertyBand,
      min: 0,
      max: 3,
    },
    {
      kind: 'moisture',
      cur: bestEntry.context.moistureBand,
      min: 0,
      max: 2,
    },
    {
      kind: 'fertility',
      cur: bestEntry.context.fertilityBand,
      min: 0,
      max: 2,
    },
    { kind: 'season', cur: bestEntry.context.seasonMask, min: 1, max: 15 },
  ];
  const startIdx = prng
    ? Math.min(dims.length - 1, Math.max(0, Math.floor(prng.nextFloat(0, 1) * dims.length)))
    : 0;
  const preferredDir = prng
    ? prng.nextFloat(0, 1) < 0.5
      ? -1
      : 1
    : 1;

  let chosen: { dim: BandDim; nextValue: number } | null = null;
  for (let offset = 0; offset < dims.length; offset++) {
    const dim = dims[(startIdx + offset) % dims.length]!;
    if (dim.kind === 'season') {
      const bitIdx = prng
        ? Math.min(3, Math.max(0, Math.floor(prng.nextFloat(0, 1) * 4)))
        : 0;
      let nextMask = dim.cur ^ (1 << bitIdx);
      if (nextMask === 0) nextMask = 1;
      if (nextMask >= 1 && nextMask <= 15 && nextMask !== dim.cur) {
        chosen = { dim, nextValue: nextMask };
        break;
      }
      continue;
    }
    const candidates = [dim.cur + preferredDir, dim.cur - preferredDir];
    for (const value of candidates) {
      if (value >= dim.min && value <= dim.max && value !== dim.cur) {
        chosen = { dim, nextValue: value };
        break;
      }
    }
    if (chosen) break;
  }
  if (!chosen) return { variantEmitted: false };

  const perturbation: VariantPerturbation = {
    primaryInput: {
      material: bestEntry.inputSignature.primary.material,
      propertyBand: bestEntry.inputSignature.primary.propertyBand,
      quantityBand: bestEntry.inputSignature.primary.quantityBand,
    },
    context: {
      biomeClass: bestEntry.context.biomeClass,
      moistureBand: bestEntry.context.moistureBand,
      fertilityBand: bestEntry.context.fertilityBand,
      seasonMask: bestEntry.context.seasonMask,
    },
    expectedDelta: bestEntry.expectedDelta,
  };
  switch (chosen.dim.kind) {
    case 'quantity':
      perturbation.primaryInput!.quantityBand = chosen.nextValue as Band3;
      break;
    case 'property':
      perturbation.primaryInput!.propertyBand = chosen.nextValue as Band4;
      break;
    case 'moisture':
      perturbation.context!.moistureBand = chosen.nextValue as Band3;
      break;
    case 'fertility':
      perturbation.context!.fertilityBand = chosen.nextValue as Band3;
      break;
    case 'season':
      perturbation.context!.seasonMask = chosen.nextValue;
      break;
  }

  const variant = createVariantMethod(bestEntry, perturbation, tick);
  if (variant.methodKey === bestEntry.methodKey) {
    return { variantEmitted: false };
  }
  if (knowledge.some((e) => e.methodKey === variant.methodKey)) {
    return { variantEmitted: false };
  }

  const merged = mergeTransmittedEntry(
    knowledge,
    variant,
    MAX_KNOWLEDGE_ENTRIES
  );
  if (merged.entry !== variant) {
    // Capacity refused admission; retain parent and all existing entries.
    return { variantEmitted: false };
  }
  agent.knowledge = merged.entries;
  agent.lastVariantTick = tick;
  return { candidate: variant, variantEmitted: true };
}
