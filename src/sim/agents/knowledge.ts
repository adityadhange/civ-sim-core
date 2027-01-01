/**
 * Pure experiential knowledge records and epistemology helpers for Milestone 5.
 *
 * Per-agent knowledge only: no global registry, no DOM, no Math.random, no
 * unbounded sample arrays. Every helper is deterministic and serialisable.
 */

import type { PRNG } from '../prng.js';

export const MAX_KNOWLEDGE_ENTRIES = 24;
export const KNOWLEDGE_DECAY_FACTOR = 0.997;
export const KNOWLEDGE_MIN_STRENGTH = 0.08;
export const MAX_PEER_HINTS = 12;
export const MAX_FAILURE_STREAK = 5;
export const FAILURE_COOLDOWN_TICKS = 180;
export const DEFAULT_TICKS_PER_YEAR = 360;
export const VERIFY_MATCH_TRUST_DELTA = 0.04;
export const VERIFY_MISMATCH_TRUST_DELTA = -0.1;
export const DEFAULT_INFO_DRIFT_RADIUS = 0.05;

export type ActionPrimitive =
  | 'gather'
  | 'combine'
  | 'apply'
  | 'store'
  | 'tend'
  | 'traverse'
  | 'observe';

export type MethodOrigin =
  | 'self_experiment'
  | 'observed_peer'
  | 'taught'
  | 'modified_variant';

export type FailureClass =
  | 'waste'
  | 'underperform'
  | 'biological_cost'
  | 'breakage'
  | 'ecological';

export type BiomeClass =
  | 'any'
  | 'wet_lowland'
  | 'dry_lowland'
  | 'woodland'
  | 'coast';

export type Band3 = 0 | 1 | 2;
export type Band4 = 0 | 1 | 2 | 3;

/** Bounded, quantized context. Never stores exact coordinates. */
export interface ContextPredicate {
  biomeClass: BiomeClass;
  /** 0 = [0, 0.4), 1 = [0.4, 0.7), 2 = [0.7, 1]. */
  moistureBand: Band3;
  /** 0 = low, 1 = medium, 2 = high relative fertility. */
  fertilityBand: Band3;
  /** Bitmask: 1 = spring, 2 = summer, 4 = autumn, 8 = winter. */
  seasonMask: number;
}

/** Quantized input property signature used in methodKey. */
export interface InputPropertySignature {
  /** Extensible material key from the material registry. */
  material: string;
  propertyBand: Band4;
  quantityBand: Band3;
}

export interface InputSignature {
  primary: InputPropertySignature;
  secondary: InputPropertySignature | null;
}

/** O(1) Welford-style running outcome summary. */
export interface RunningOutcomeStats {
  count: number;
  meanDelta: number;
  m2: number;
  minDelta: number;
  maxDelta: number;
}

export interface KnowledgeEntry {
  methodKey: string;
  action: ActionPrimitive;
  inputSignature: InputSignature;
  context: ContextPredicate;
  expectedDelta: number;
  observed: RunningOutcomeStats;
  attemptCount: number;
  successCount: number;
  failureCount: number;
  consecutiveFailures: number;
  /** Signed reliability in [-1, 1]. Negative means net harmful. */
  valence: number;
  /** Confidence in [0, 1]. Derived, never a hard unlock flag. */
  confidence: number;
  /** Decay / eviction weight in [0, 1]. */
  strength: number;
  origin: MethodOrigin;
  sourceAgentId?: string;
  parentMethodKey?: string;
  /** Direct reporter who transmitted this claim (distinct from sourceAgentId which
   * preserves original-inventor/ancestor lineage at transmissionDepth >= 2). */
  reportedByAgentId?: string;
  /** One-shot anti-farming latch: set true after the first comparable verification
   * trial on a transmitted claim; repeated uses never farm or double-penalize trust. */
  verificationResolved?: boolean;
  /** Optional refinement depth (default 0 so existing literals stay type-compatible);
   * incremented by createVariantMethod(), copied unchanged by transmitKnowledge() only
   * when defined. */
  refinementDepth?: number;
  transmissionDepth: number;
  independentlyVerified: boolean;
  createdTick: number;
  lastTestedTick: number;
  lastUsedTick: number;
  retryAfterTick: number;
  failureClass: FailureClass | null;
}

/** Lightweight "who knows what" pointer; never grants method execution. */
export interface MetaKnowledgeEntry {
  peerId: string;
  domainKey: string;
  perceivedReliability: number;
  observedTick: number;
  strength: number;
}

export interface RecordOutcomeParams {
  action: ActionPrimitive;
  inputSignature: InputSignature;
  context: ContextPredicate;
  expectedDelta: number;
  observedDelta: number;
  success: boolean;
  tick: number;
  origin?: MethodOrigin;
  sourceAgentId?: string;
  parentMethodKey?: string;
  transmissionDepth?: number;
  independentlyVerified?: boolean;
  failureClass?: FailureClass | null;
  ticksPerYear?: number;
  cooldownTicks?: number;
}

export interface RecordOutcomeResult {
  entries: KnowledgeEntry[];
  entry: KnowledgeEntry;
  evictedMethodKey: string | null;
}

export interface VerificationResult {
  entry: KnowledgeEntry;
  verified: boolean;
  trustDelta: number;
}

export interface VariantPerturbation {
  action?: ActionPrimitive;
  primaryInput?: Partial<InputPropertySignature>;
  secondaryInput?: InputPropertySignature | null;
  context?: Partial<ContextPredicate>;
  expectedDelta?: number;
}

export interface MetaKnowledgeInput {
  peerId: string;
  domainKey: string;
  perceivedReliability: number;
  observedTick: number;
  strength?: number;
}

function clamp(value: number, min: number, max: number): number {
  if (!Number.isFinite(value)) return min;
  return Math.max(min, Math.min(max, value));
}

function clamp01(value: number): number {
  return clamp(value, 0, 1);
}

function finiteOr(value: number, fallback: number): number {
  return Number.isFinite(value) ? value : fallback;
}

function band3(value: number): Band3 {
  if (!Number.isFinite(value)) return 0;
  const rounded = Math.round(value);
  if (rounded <= 0) return 0;
  if (rounded >= 2) return 2;
  return rounded as Band3;
}

function band4(value: number): Band4 {
  if (!Number.isFinite(value)) return 0;
  const rounded = Math.round(value);
  if (rounded <= 0) return 0;
  if (rounded >= 3) return 3;
  return rounded as Band4;
}

function normalizeContext(context: ContextPredicate): ContextPredicate {
  return {
    biomeClass: context.biomeClass,
    moistureBand: band3(context.moistureBand),
    fertilityBand: band3(context.fertilityBand),
    seasonMask: clamp(Math.trunc(finiteOr(context.seasonMask, 1)), 1, 15),
  };
}

function normalizeInputSignature(signature: InputSignature): InputSignature {
  return {
    primary: {
      material: String(signature.primary.material),
      propertyBand: band4(signature.primary.propertyBand),
      quantityBand: band3(signature.primary.quantityBand),
    },
    secondary: signature.secondary
      ? {
          material: String(signature.secondary.material),
          propertyBand: band4(signature.secondary.propertyBand),
          quantityBand: band3(signature.secondary.quantityBand),
        }
      : null,
  };
}

export function createEmptyOutcomeStats(): RunningOutcomeStats {
  return { count: 0, meanDelta: 0, m2: 0, minDelta: 0, maxDelta: 0 };
}

export function updateOutcomeStats(
  stats: RunningOutcomeStats,
  delta: number
): RunningOutcomeStats {
  if (!Number.isFinite(delta)) {
    return {
      count: stats.count,
      meanDelta: stats.meanDelta,
      m2: stats.m2,
      minDelta: stats.minDelta,
      maxDelta: stats.maxDelta,
    };
  }
  if (stats.count <= 0) {
    return { count: 1, meanDelta: delta, m2: 0, minDelta: delta, maxDelta: delta };
  }
  const nextCount = stats.count + 1;
  const diff = delta - stats.meanDelta;
  const meanDelta = stats.meanDelta + diff / nextCount;
  const m2 = Math.max(0, stats.m2 + diff * (delta - meanDelta));
  return {
    count: nextCount,
    meanDelta,
    m2,
    minDelta: Math.min(stats.minDelta, delta),
    maxDelta: Math.max(stats.maxDelta, delta),
  };
}

export function getOutcomeVariance(stats: RunningOutcomeStats): number {
  if (stats.count <= 1) return 0;
  return stats.m2 / (stats.count - 1);
}

export function getOutcomeStdDev(stats: RunningOutcomeStats): number {
  return Math.sqrt(Math.max(0, getOutcomeVariance(stats)));
}

/** FNV-1a 32-bit hash over an ASCII canonical string. */
export function fnv1a32(text: string): number {
  let hash = 0x811c9dc5;
  for (let i = 0; i < text.length; i++) {
    hash ^= text.charCodeAt(i);
    hash = Math.imul(hash, 0x01000193);
  }
  return hash >>> 0;
}

function inputToken(input: InputPropertySignature): string {
  return `${input.material}:${input.propertyBand}:${input.quantityBand}`;
}

/** Deterministic content signature over action, input bands and context bands. */
export function deriveMethodKey(
  action: ActionPrimitive,
  inputSignature: InputSignature,
  context: ContextPredicate
): string {
  const signature = normalizeInputSignature(inputSignature);
  const ctx = normalizeContext(context);
  const canonical = [
    action,
    inputToken(signature.primary),
    signature.secondary ? inputToken(signature.secondary) : '-',
    `${ctx.biomeClass}:${ctx.moistureBand}:${ctx.fertilityBand}:${ctx.seasonMask}`,
  ].join('|');
  return `m_${fnv1a32(canonical).toString(16).padStart(8, '0')}`;
}

/** Domain readout key derived from primitive and primary property signature. */
export function deriveDomainKey(
  action: ActionPrimitive,
  inputSignature: InputSignature
): string {
  const signature = normalizeInputSignature(inputSignature);
  return `${action}:${inputToken(signature.primary)}`;
}

export function contextsMatch(a: ContextPredicate, b: ContextPredicate): boolean {
  return (
    a.biomeClass === b.biomeClass &&
    a.moistureBand === b.moistureBand &&
    a.fertilityBand === b.fertilityBand &&
    a.seasonMask === b.seasonMask
  );
}

function cloneInputSignature(signature: InputSignature): InputSignature {
  return {
    primary: { ...signature.primary },
    secondary: signature.secondary ? { ...signature.secondary } : null,
  };
}

export function cloneKnowledgeEntry(entry: KnowledgeEntry): KnowledgeEntry {
  const clone: KnowledgeEntry = {
    methodKey: entry.methodKey,
    action: entry.action,
    inputSignature: cloneInputSignature(entry.inputSignature),
    context: { ...entry.context },
    expectedDelta: entry.expectedDelta,
    observed: { ...entry.observed },
    attemptCount: entry.attemptCount,
    successCount: entry.successCount,
    failureCount: entry.failureCount,
    consecutiveFailures: entry.consecutiveFailures,
    valence: entry.valence,
    confidence: entry.confidence,
    strength: entry.strength,
    origin: entry.origin,
    transmissionDepth: entry.transmissionDepth,
    independentlyVerified: entry.independentlyVerified,
    createdTick: entry.createdTick,
    lastTestedTick: entry.lastTestedTick,
    lastUsedTick: entry.lastUsedTick,
    retryAfterTick: entry.retryAfterTick,
    failureClass: entry.failureClass,
  };
  if (entry.sourceAgentId !== undefined) clone.sourceAgentId = entry.sourceAgentId;
  if (entry.reportedByAgentId !== undefined) clone.reportedByAgentId = entry.reportedByAgentId;
  if (entry.verificationResolved !== undefined) clone.verificationResolved = entry.verificationResolved;
  if (entry.refinementDepth !== undefined) clone.refinementDepth = entry.refinementDepth;
  if (entry.parentMethodKey !== undefined) {
    clone.parentMethodKey = entry.parentMethodKey;
  }
  return clone;
}

export function computeKnowledgeValence(
  entry: Pick<
    KnowledgeEntry,
    'observed' | 'successCount' | 'failureCount' | 'attemptCount'
  >
): number {
  const attempts = Math.max(0, entry.attemptCount);
  const signedSuccess =
    attempts > 0 ? (entry.successCount - entry.failureCount) / (attempts + 1) : 0;
  const mean = entry.observed.count > 0 ? entry.observed.meanDelta : 0;
  const magnitude = clamp(mean / (Math.abs(mean) + 0.5), -1, 1);
  return clamp(0.5 * signedSuccess + 0.5 * magnitude, -1, 1);
}

export function computeKnowledgeConfidence(
  entry: Pick<
    KnowledgeEntry,
    'observed' | 'independentlyVerified' | 'lastTestedTick'
  >,
  currentTick: number,
  ticksPerYear = DEFAULT_TICKS_PER_YEAR
): number {
  const sampleCount = Math.max(0, entry.observed.count);
  const sampleFactor = sampleCount / (sampleCount + 3);
  const stability = 1 / (1 + Math.max(0, getOutcomeVariance(entry.observed)));
  const yearTicks = Math.max(1, finiteOr(ticksPerYear, DEFAULT_TICKS_PER_YEAR));
  const age = Math.max(0, finiteOr(currentTick, 0) - entry.lastTestedTick);
  const recency = clamp01(1 - age / (2 * yearTicks));
  const verification = entry.independentlyVerified ? 1 : 0.45;
  return clamp01(sampleFactor * (0.55 * stability + 0.45 * recency) * verification);
}

export function computeKnowledgeEvictionScore(entry: KnowledgeEntry): number {
  const sampleBonus = Math.min(0.25, 0.05 * Math.max(0, entry.observed.count));
  const verifiedBonus = entry.independentlyVerified ? 0.3 : 0;
  const positiveBonus = entry.valence > 0 ? 0.1 * entry.valence : 0;
  const failureBonus = entry.consecutiveFailures > 0 ? 0.05 : 0;
  return (
    entry.strength +
    0.35 * entry.confidence +
    sampleBonus +
    verifiedBonus +
    positiveBonus +
    failureBonus
  );
}

function isWeakerEntry(a: KnowledgeEntry, b: KnowledgeEntry): boolean {
  const scoreA = computeKnowledgeEvictionScore(a);
  const scoreB = computeKnowledgeEvictionScore(b);
  if (scoreA !== scoreB) return scoreA < scoreB;
  if (a.createdTick !== b.createdTick) return a.createdTick < b.createdTick;
  return a.methodKey < b.methodKey;
}

/**
 * Records one trial outcome. Creates or updates the unified entry, updates
 * Welford statistics and cooldown, and enforces the per-agent knowledge cap.
 * Input entries are not mutated.
 */
export function recordKnowledgeOutcome(
  entries: readonly KnowledgeEntry[],
  params: RecordOutcomeParams
): RecordOutcomeResult {
  const action = params.action;
  const inputSignature = normalizeInputSignature(params.inputSignature);
  const context = normalizeContext(params.context);
  const methodKey = deriveMethodKey(action, inputSignature, context);
  const tick = Math.trunc(finiteOr(params.tick, 0));
  const ticksPerYear = finiteOr(params.ticksPerYear ?? DEFAULT_TICKS_PER_YEAR, DEFAULT_TICKS_PER_YEAR);
  const cooldownTicks = Math.max(
    0,
    Math.trunc(finiteOr(params.cooldownTicks ?? FAILURE_COOLDOWN_TICKS, FAILURE_COOLDOWN_TICKS))
  );
  const observedDelta = finiteOr(params.observedDelta, 0);
  const expectedDelta = finiteOr(params.expectedDelta, 0);
  const success = params.success === true;

  const source = entries.map(cloneKnowledgeEntry);
  const existingIndex = source.findIndex((e) => e.methodKey === methodKey);
  let entry: KnowledgeEntry;
  let evictedMethodKey: string | null = null;

  if (existingIndex >= 0) {
    const existing = source[existingIndex]!;
    const observed = updateOutcomeStats(existing.observed, observedDelta);
    const attemptCount = existing.attemptCount + 1;
    const successCount = existing.successCount + (success ? 1 : 0);
    const failureCount = existing.failureCount + (success ? 0 : 1);
    const consecutiveFailures = success ? 0 : existing.consecutiveFailures + 1;
    const retryAfterTick = success
      ? 0
      : Math.max(existing.retryAfterTick, tick + cooldownTicks);
    const strength = success
      ? clamp01(existing.strength + 0.1)
      : Math.max(KNOWLEDGE_MIN_STRENGTH, clamp01(existing.strength));

    entry = {
      ...existing,
      observed,
      attemptCount,
      successCount,
      failureCount,
      consecutiveFailures,
      retryAfterTick,
      strength,
      failureClass: success ? null : params.failureClass ?? existing.failureClass ?? null,
      lastTestedTick: tick,
      lastUsedTick: tick,
    };
    entry.valence = computeKnowledgeValence(entry);
    entry.confidence = computeKnowledgeConfidence(entry, tick, ticksPerYear);
    if (params.independentlyVerified === true) entry.independentlyVerified = true;
    source[existingIndex] = entry;
  } else {
    const origin: MethodOrigin = params.origin ?? 'self_experiment';
    const observed = updateOutcomeStats(createEmptyOutcomeStats(), observedDelta);
    const attemptCount = 1;
    const successCount = success ? 1 : 0;
    const failureCount = success ? 0 : 1;
    const consecutiveFailures = success ? 0 : 1;
    const independentlyVerified =
      params.independentlyVerified === true ||
      (params.independentlyVerified === undefined &&
        success &&
        (origin === 'self_experiment' || origin === 'modified_variant'));

    entry = {
      methodKey,
      action,
      inputSignature,
      context,
      expectedDelta,
      observed,
      attemptCount,
      successCount,
      failureCount,
      consecutiveFailures,
      valence: 0,
      confidence: 0,
      strength: success ? 1 : 0.85,
      origin,
      transmissionDepth: Math.max(0, Math.trunc(finiteOr(params.transmissionDepth ?? 0, 0))),
      independentlyVerified,
      createdTick: tick,
      lastTestedTick: tick,
      lastUsedTick: tick,
      retryAfterTick: success ? 0 : tick + cooldownTicks,
      failureClass: success ? null : params.failureClass ?? 'underperform',
    };
    if (params.sourceAgentId !== undefined) entry.sourceAgentId = params.sourceAgentId;
    if (params.parentMethodKey !== undefined) {
      entry.parentMethodKey = params.parentMethodKey;
    }
    entry.valence = computeKnowledgeValence(entry);
    entry.confidence = computeKnowledgeConfidence(entry, tick, ticksPerYear);

    while (source.length >= MAX_KNOWLEDGE_ENTRIES) {
      let weakestIndex = 0;
      for (let i = 1; i < source.length; i++) {
        if (isWeakerEntry(source[i]!, source[weakestIndex]!)) weakestIndex = i;
      }
      const removed = source.splice(weakestIndex, 1)[0]!;
      evictedMethodKey = removed.methodKey;
    }
    source.push(entry);
  }

  return { entries: source, entry, evictedMethodKey };
}

/**
 * Enforces failure cooldown while allowing context-shift re-opening and
 * risk-tolerance to shorten the wait. Decayed-away entries never retry.
 */
export function mergeTransmittedEntry(
  entries: readonly KnowledgeEntry[],
  incoming: KnowledgeEntry,
  maxEntries = MAX_KNOWLEDGE_ENTRIES
): { entries: KnowledgeEntry[]; entry: KnowledgeEntry } {
  const source = entries.map(cloneKnowledgeEntry);

  // If incoming.methodKey already exists: never overwrite an independentlyVerified
  // entry with an unverified incoming copy; replace only when the existing entry
  // is not independentlyVerified and the incoming has higher confidence.
  const existingIndex = source.findIndex(
    (e) => e.methodKey === incoming.methodKey
  );

  if (existingIndex >= 0) {
    const existing = source[existingIndex]!;
    if (existing.independentlyVerified) {
      // Protect independentlyVerified entries from being overwritten.
      return { entries: source, entry: existing };
    }
    if (!existing.independentlyVerified && incoming.confidence > existing.confidence) {
      source[existingIndex] = incoming;
      return { entries: source, entry: incoming };
    }
    // Keep existing entry unchanged.
    return { entries: source, entry: existing };
  }

  // MethodKey not present: add if room, else evict weakest entry.
  if (source.length >= maxEntries) {
    // Never evict an independently verified entry to admit an unverified claim.
    if (!incoming.independentlyVerified && source.every((e) => e.independentlyVerified)) {
      return { entries: source, entry: source[0]! };
    }
    let weakestIndex = -1;
    for (let i = 0; i < source.length; i++) {
      if (!incoming.independentlyVerified && source[i]!.independentlyVerified) {
        continue;
      }
      if (
        weakestIndex === -1 ||
        isWeakerEntry(source[i]!, source[weakestIndex]!)
      ) {
        weakestIndex = i;
      }
    }
    if (weakestIndex === -1) {
      return { entries: source, entry: source[0]! };
    }
    source.splice(weakestIndex, 1);
    source.push(incoming);
    return { entries: source, entry: incoming };
  }

  source.push(incoming);
  return { entries: source, entry: incoming };
}

/**
 * Enforces failure cooldown while allowing context-shift re-opening and
 * risk-tolerance to shorten the wait. Decayed-away entries never retry.
 */
export function shouldRetryMethod(
  entry: KnowledgeEntry,
  currentTick: number,
  currentContext: ContextPredicate,
  riskTolerance: number
): boolean {
  if (!Number.isFinite(currentTick)) return false;
  if (entry.strength < KNOWLEDGE_MIN_STRENGTH) return false;
  if (entry.consecutiveFailures <= 0) return true;
  if (!contextsMatch(entry.context, currentContext)) return true;
  if (entry.valence > 0) return true;
  const risk = clamp01(finiteOr(riskTolerance, 0));
  const riskDiscount = Math.round(risk * 60);
  const effectiveRetryTick = Math.max(0, entry.retryAfterTick - riskDiscount);
  return currentTick >= effectiveRetryTick;
}

/**
 * Smoothly decays knowledge strength and drops entries below minStrength.
 * Recently used and high-confidence verified methods decay more slowly.
 */
export function decayKnowledgeEntries(
  entries: readonly KnowledgeEntry[],
  factor: number,
  minStrength: number,
  currentTick?: number,
  ticksPerYear = DEFAULT_TICKS_PER_YEAR
): KnowledgeEntry[] {
  const safeFactor = clamp01(finiteOr(factor, KNOWLEDGE_DECAY_FACTOR));
  const safeMin = clamp01(finiteOr(minStrength, KNOWLEDGE_MIN_STRENGTH));
  const yearTicks = Math.max(1, finiteOr(ticksPerYear, DEFAULT_TICKS_PER_YEAR));
  const kept: KnowledgeEntry[] = [];
  for (let i = 0; i < entries.length; i++) {
    const clone = cloneKnowledgeEntry(entries[i]!);
    const recentlyUsed =
      currentTick !== undefined &&
      Number.isFinite(currentTick) &&
      currentTick - clone.lastUsedTick <= yearTicks;
    const highValue = clone.independentlyVerified && clone.confidence >= 0.5;
    let effectiveFactor = safeFactor;
    if (recentlyUsed) {
      effectiveFactor = 1 - (1 - safeFactor) * 0.35;
    } else if (highValue) {
      effectiveFactor = 1 - (1 - safeFactor) * 0.5;
    }
    clone.strength = clamp01(clone.strength * effectiveFactor);
    if (clone.strength >= safeMin) kept.push(clone);
  }
  return kept;
}

/**
 * Creates a learner copy of a teacher's entry. Confidence is discounted by
 * trust and curiosity; verification starts false; provenance is preserved.
 * Optional deterministic PRNG drift perturbs reported delta and context bands.
 */
export function transmitKnowledge(
  teacherEntry: KnowledgeEntry,
  teacherTrust: number,
  learnerCuriosity: number,
  tick: number,
  prng?: Pick<PRNG, 'next'>,
  driftRadius = 0,
  teacherId?: string
): KnowledgeEntry {
  const safeTick = Math.trunc(finiteOr(tick, 0));
  const trust = clamp01(finiteOr(teacherTrust, 0));
  const curiosity = clamp01(finiteOr(learnerCuriosity, 0));
  const drift = clamp(finiteOr(driftRadius, 0), 0, 0.25);

  let methodKey = teacherEntry.methodKey;
  let context: ContextPredicate = { ...teacherEntry.context };
  let parentMethodKey = teacherEntry.parentMethodKey;
  let reportedDelta =
    teacherEntry.observed.count > 0
      ? teacherEntry.observed.meanDelta
      : teacherEntry.expectedDelta;
  reportedDelta = finiteOr(reportedDelta, 0);

  if (prng && drift > 0) {
    const noise = prng.next() * 2 - 1;
    reportedDelta *= 1 + drift * noise;
    const driftRoll = prng.next();
    if (driftRoll < drift * 0.5) {
      const step = noise >= 0 ? 1 : -1;
      context = {
        ...context,
        moistureBand: clamp(context.moistureBand + step, 0, 2) as Band3,
      };
      const driftedKey = deriveMethodKey(teacherEntry.action, teacherEntry.inputSignature, context);
      if (driftedKey !== teacherEntry.methodKey) {
        methodKey = driftedKey;
        parentMethodKey = teacherEntry.methodKey;
      }
    }
  }

  const confidence = clamp01(
    teacherEntry.confidence * trust * (1 - 0.15 * curiosity)
  );

  const copy: KnowledgeEntry = {
    methodKey,
    action: teacherEntry.action,
    inputSignature: cloneInputSignature(teacherEntry.inputSignature),
    context,
    expectedDelta: finiteOr(reportedDelta, 0),
    observed: createEmptyOutcomeStats(),
    attemptCount: 0,
    successCount: 0,
    failureCount: 0,
    consecutiveFailures: 0,
    valence: 0,
    confidence,
    strength: clamp01(teacherEntry.strength),
    origin: 'taught',
    transmissionDepth: teacherEntry.transmissionDepth + 1,
    independentlyVerified: false,
    createdTick: safeTick,
    lastTestedTick: safeTick,
    lastUsedTick: safeTick,
    retryAfterTick: 0,
    failureClass: null,
  };
  const sourceAgentId = teacherEntry.sourceAgentId ?? teacherId;
  if (sourceAgentId !== undefined) {
    copy.sourceAgentId = sourceAgentId;
  }
  if (teacherId !== undefined) {
    copy.reportedByAgentId = teacherId;
  }
  copy.verificationResolved = false;
  if (parentMethodKey !== undefined) {
    copy.parentMethodKey = parentMethodKey;
  }
  return copy;
}

/**
 * Compares a learner's local result against the transmitted claim and records
 * the verification trial itself (observed stats, counts, valence, cooldown).
 * Callers must not also call recordKnowledgeOutcome for the same trial, or the
 * attempt will be double-counted. Matching verifies the entry and raises
 * trust; mismatch updates observed data, cuts confidence, and yields a
 * negative trust delta. The optional tick sets the failure retry cooldown.
 */
export function verifyTransmittedKnowledge(
  entry: KnowledgeEntry,
  actualDelta: number,
  matchTolerance: number,
  tick?: number
): VerificationResult {
  const reported = finiteOr(entry.expectedDelta, 0);
  const actual = finiteOr(actualDelta, 0);
  const tolerance =
    Number.isFinite(matchTolerance) && matchTolerance >= 0
      ? matchTolerance
      : Math.max(0.15, 0.35 * Math.abs(reported));
  const matched = Math.abs(actual - reported) <= tolerance;
  const clone = cloneKnowledgeEntry(entry);

  if (matched) {
    clone.independentlyVerified = true;
    clone.observed = updateOutcomeStats(clone.observed, actual);
    clone.attemptCount += 1;
    clone.successCount += 1;
    clone.consecutiveFailures = 0;
    clone.failureClass = null;
    clone.retryAfterTick = 0;
    clone.valence = computeKnowledgeValence(clone);
    clone.confidence = clamp01(clone.confidence + 0.05);
    clone.verificationResolved = true;
    return {
      entry: clone,
      verified: true,
      trustDelta: VERIFY_MATCH_TRUST_DELTA,
    };
  }

  clone.independentlyVerified = false;
  clone.observed = updateOutcomeStats(clone.observed, actual);
  clone.attemptCount += 1;
  clone.failureCount += 1;
  clone.consecutiveFailures += 1;
  clone.failureClass = clone.failureClass ?? 'underperform';
  if (tick !== undefined && Number.isFinite(tick)) {
    clone.retryAfterTick = Math.max(
      clone.retryAfterTick,
      Math.trunc(tick) + FAILURE_COOLDOWN_TICKS
    );
  }
  clone.confidence = clamp01(clone.confidence * 0.6);
  clone.valence = computeKnowledgeValence(clone);
  clone.verificationResolved = true;
  return {
    entry: clone,
    verified: false,
    trustDelta: VERIFY_MISMATCH_TRUST_DELTA,
  };
}

/**
 * Produces a candidate variant entry pointing at its parent method for
 * cumulative cultural refinement. The child is unverified and untested.
 */
export function createVariantMethod(
  parentEntry: KnowledgeEntry,
  perturbationParams: VariantPerturbation,
  tick: number
): KnowledgeEntry {
  const safeTick = Math.trunc(finiteOr(tick, 0));
  const action = perturbationParams.action ?? parentEntry.action;
  const primary: InputPropertySignature = {
    ...parentEntry.inputSignature.primary,
    ...(perturbationParams.primaryInput ?? {}),
  };
  const secondary: InputPropertySignature | null =
    perturbationParams.secondaryInput !== undefined
      ? perturbationParams.secondaryInput
        ? { ...perturbationParams.secondaryInput }
        : null
      : parentEntry.inputSignature.secondary
        ? { ...parentEntry.inputSignature.secondary }
        : null;
  const inputSignature: InputSignature = {
    primary: {
      material: String(primary.material),
      propertyBand: band4(primary.propertyBand),
      quantityBand: band3(primary.quantityBand),
    },
    secondary,
  };
  const context = normalizeContext({
    ...parentEntry.context,
    ...(perturbationParams.context ?? {}),
  });
  const methodKey = deriveMethodKey(action, inputSignature, context);

  const variant: KnowledgeEntry = {
    methodKey,
    action,
    inputSignature,
    context,
    expectedDelta: finiteOr(
      perturbationParams.expectedDelta ?? parentEntry.expectedDelta,
      parentEntry.expectedDelta
    ),
    observed: createEmptyOutcomeStats(),
    attemptCount: 0,
    successCount: 0,
    failureCount: 0,
    consecutiveFailures: 0,
    valence: 0,
    confidence: clamp01(parentEntry.confidence * 0.5),
    strength: 0.7,
    origin: 'modified_variant',
    transmissionDepth: parentEntry.transmissionDepth,
    independentlyVerified: false,
    createdTick: safeTick,
    lastTestedTick: safeTick,
    lastUsedTick: safeTick,
    retryAfterTick: 0,
    failureClass: null,
  };
  if (methodKey !== parentEntry.methodKey) {
    variant.parentMethodKey = parentEntry.methodKey;
  } else if (parentEntry.parentMethodKey !== undefined) {
    variant.parentMethodKey = parentEntry.parentMethodKey;
  }
  // Do NOT copy reportedByAgentId onto variants (local modifications must not
  // penalize the parent's teacher).
  variant.refinementDepth = (parentEntry.refinementDepth ?? 0) + 1;
  return variant;
}

/**
 * Strictly living-only readout of active method keys. Dead carriers contribute
 * nothing, so a key disappears immediately when its last living carrier dies.
 */
export function getLivingActiveMethodKeys(
  agents: readonly { alive: boolean; knowledge?: readonly KnowledgeEntry[] }[]
): string[] {
  const keys = new Set<string>();
  for (let i = 0; i < agents.length; i++) {
    const agent = agents[i]!;
    if (agent.alive !== true) continue;
    const knowledge = agent.knowledge;
    if (!knowledge) continue;
    for (let j = 0; j < knowledge.length; j++) {
      const key = knowledge[j]!.methodKey;
      if (typeof key === 'string' && key.length > 0) keys.add(key);
    }
  }
  return Array.from(keys).sort();
}

function cloneMetaEntry(entry: MetaKnowledgeEntry): MetaKnowledgeEntry {
  return {
    peerId: entry.peerId,
    domainKey: entry.domainKey,
    perceivedReliability: entry.perceivedReliability,
    observedTick: entry.observedTick,
    strength: entry.strength,
  };
}

function metaScore(entry: MetaKnowledgeEntry): number {
  return Math.max(0, entry.perceivedReliability) * entry.strength;
}

function isWeakerMeta(a: MetaKnowledgeEntry, b: MetaKnowledgeEntry): boolean {
  const scoreA = metaScore(a);
  const scoreB = metaScore(b);
  if (scoreA !== scoreB) return scoreA < scoreB;
  if (a.peerId !== b.peerId) return a.peerId > b.peerId;
  return a.domainKey > b.domainKey;
}

/** Records or refreshes a bounded "peer X knows domain D" pointer. */
export function recordMetaKnowledge(
  hints: readonly MetaKnowledgeEntry[],
  input: MetaKnowledgeInput,
  maxEntries = MAX_PEER_HINTS
): MetaKnowledgeEntry[] {
  const cap = Math.max(1, Math.trunc(finiteOr(maxEntries, MAX_PEER_HINTS)));
  const list = hints.map(cloneMetaEntry);
  const reliability = clamp(finiteOr(input.perceivedReliability, 0), -1, 1);
  const observedTick = Math.trunc(finiteOr(input.observedTick, 0));
  const strength = clamp01(finiteOr(input.strength ?? 1, 1));
  const existingIndex = list.findIndex(
    (h) => h.peerId === input.peerId && h.domainKey === input.domainKey
  );

  if (existingIndex >= 0) {
    const existing = list[existingIndex]!;
    existing.perceivedReliability = reliability;
    existing.observedTick = observedTick;
    existing.strength = Math.max(existing.strength, strength);
    return list;
  }

  while (list.length >= cap) {
    let weakestIndex = 0;
    for (let i = 1; i < list.length; i++) {
      if (isWeakerMeta(list[i]!, list[weakestIndex]!)) weakestIndex = i;
    }
    list.splice(weakestIndex, 1);
  }

  list.push({
    peerId: input.peerId,
    domainKey: input.domainKey,
    perceivedReliability: reliability,
    observedTick,
    strength,
  });
  return list;
}

/** Returns trusted knower pointers in deterministic order. */
export function findTrustedKnowers(
  hints: readonly MetaKnowledgeEntry[],
  domainKey: string,
  minReliability = 0.5
): MetaKnowledgeEntry[] {
  const threshold = clamp(finiteOr(minReliability, 0.5), -1, 1);
  return hints
    .filter(
      (h) => h.domainKey === domainKey && h.perceivedReliability >= threshold
    )
    .map(cloneMetaEntry)
    .sort((a, b) => {
      if (b.perceivedReliability !== a.perceivedReliability) {
        return b.perceivedReliability - a.perceivedReliability;
      }
      if (b.strength !== a.strength) return b.strength - a.strength;
      return a.peerId < b.peerId ? -1 : a.peerId > b.peerId ? 1 : 0;
    });
}
