/**
 * M5.3 Provenance Verification Suite
 * Behavioral tests for active provenance teaching, hint-only observation,
 * single-write verification & direct-teacher debunking, negative warning
 * skepticism, variant refinement, legacy projection, Law 5, rewind identity,
 * conservation, 100-year stability, and static hygiene.
 */

import { describe, it, expect, vi } from 'vitest';
vi.setConfig({ testTimeout: 300000 });
// @ts-ignore
import { createHash } from 'node:crypto';
// @ts-ignore
import { readFileSync } from 'node:fs';
import { SimulationEngine } from '../sim/engine.js';
import {
  createAgent,
  getWearAccountingKeys,
  type AgentState,
} from '../sim/agents/agent.js';
import { createPRNG } from '../sim/prng.js';
import {
  deriveDomainKey,
  getLivingActiveMethodKeys,
  MAX_KNOWLEDGE_ENTRIES,
  MAX_PEER_HINTS,
  mergeTransmittedEntry,
  recordKnowledgeOutcome,
  transmitKnowledge,
  type ActionPrimitive,
  type ContextPredicate,
  type InputSignature,
  type KnowledgeEntry,
} from '../sim/agents/knowledge.js';
import {
  DEBUNK_MEMORY_VALENCE,
  MAX_OBSERVATIONS_PER_OBSERVER_PER_TICK,
  OBSERVE_COOLDOWN_TICKS,
  maybeCreateVariantCandidate,
  observeNearbyPeers,
  shareNegativeWarning,
  tryProvenanceTeach,
  verifyPendingEntry,
  type PublicObservationRecord,
} from '../sim/agents/provenance.js';
import { projectLegacyDiscoveries } from '../sim/agents/legacy-projection.js';
import { getActiveKnowledgeTypes } from '../sim/emergence/emergence.js';

const TEN_SEEDS = [101, 202, 303, 404, 505, 606, 707, 808, 909, 1010];
const TICKS_PER_YEAR = 360;
const V041_SEED_303_Y25_SNAP_SHA =
  '6d0c286c534110b5ba95b44e2e98e3653d4706e41b0862f6f7022610f59d7bad';

const BASE_SIG: InputSignature = {
  primary: { material: 'food', propertyBand: 1, quantityBand: 1 },
  secondary: null,
};

const BASE_CTX: ContextPredicate = {
  biomeClass: 'wet_lowland',
  moistureBand: 1,
  fertilityBand: 1,
  seasonMask: 1,
};

function makeAgent(id: string, x = 0, y = 0, seed = 1): AgentState {
  const prng = createPRNG(seed);
  const agent = createAgent(id, x, y, prng, 20, TICKS_PER_YEAR, 1, []);
  agent.knowledge = [];
  agent.peerHints = [];
  agent.artifacts = [];
  agent.trust = {};
  agent.memories = [];
  agent.knownDiscoveries = [];
  return agent;
}

function makeEntry(
  agent: AgentState,
  opts: {
    material?: string;
    action?: ActionPrimitive;
    context?: ContextPredicate;
    expectedDelta?: number;
    observedDelta?: number;
    success?: boolean;
    failureClass?: KnowledgeEntry['failureClass'];
  } = {}
): KnowledgeEntry {
  const result = recordKnowledgeOutcome(agent.knowledge ?? [], {
    action: opts.action ?? 'gather',
    inputSignature: {
      primary: {
        material: opts.material ?? 'food',
        propertyBand: 1,
        quantityBand: 1,
      },
      secondary: null,
    },
    context: opts.context ?? BASE_CTX,
    expectedDelta: opts.expectedDelta ?? 0.25,
    observedDelta: opts.observedDelta ?? 0.3,
    success: opts.success ?? true,
    origin: 'self_experiment',
    tick: 1,
    failureClass: opts.failureClass ?? null,
  });
  agent.knowledge = result.entries;
  return result.entry;
}

function makeVerifiedEntry(
  agent: AgentState,
  opts: {
    material?: string;
    action?: ActionPrimitive;
    context?: ContextPredicate;
    confidence?: number;
    refinementDepth?: number;
  } = {}
): KnowledgeEntry {
  const entry = makeEntry(agent, {
    material: opts.material ?? 'food',
    action: opts.action ?? 'gather',
    context: opts.context ?? BASE_CTX,
  });
  entry.independentlyVerified = true;
  entry.confidence = opts.confidence ?? 0.8;
  entry.strength = 1;
  if (opts.refinementDepth !== undefined) {
    entry.refinementDepth = opts.refinementDepth;
  }
  return entry;
}

function makeRecord(
  actorId: string,
  material = 'food',
  observedSuccess = true
): PublicObservationRecord {
  return {
    actorId,
    action: 'gather',
    inputSignature: {
      primary: { material, propertyBand: 1, quantityBand: 1 },
      secondary: null,
    },
    observedSuccess,
  };
}

describe('M5.3 Provenance — Flag Parity & Active Teaching', () => {
  it('1. experimentalLearning: false matches the frozen v0.4.1 SHA-256 baseline', () => {
    const engine = new SimulationEngine({
      seed: 303,
      experimentalLearning: false,
    });
    engine.step(TICKS_PER_YEAR * 25);
    const sha = createHash('sha256')
      .update(JSON.stringify(engine.getSnapshot()))
      .digest('hex');
    expect(sha).toBe(V041_SEED_303_Y25_SNAP_SHA);
    // Legacy shadow teaching remains enabled when the flag is false.
    const shadow = new SimulationEngine({ seed: 303 });
    shadow.step(360 * 10);
    expect(
      shadow
        .getEvents()
        .some(
          (e) =>
            e.type === 'discovery' &&
            e.cause.startsWith('transmitted_from:')
        )
    ).toBe(true);
  });

  it('2. depth-2 chain preserves sourceAgentId=A, reportedByAgentId=B, depth=2 and dedupes hints', () => {
    const a = makeAgent('agent_a', 0, 0, 11);
    const b = makeAgent('agent_b', 1, 0, 12);
    const c = makeAgent('agent_c', 2, 0, 13);
    const prng = createPRNG(999);

    makeVerifiedEntry(a, { material: 'food', confidence: 0.8 });
    b.trust[a.id] = 0.6;
    const first = tryProvenanceTeach(a, b, 10, prng);
    expect(first.success).toBe(true);
    const bEntry = b.knowledge![0]!;
    expect(bEntry.origin).toBe('taught');
    expect(bEntry.sourceAgentId).toBe(a.id);
    expect(bEntry.reportedByAgentId).toBe(a.id);
    expect(bEntry.transmissionDepth).toBe(1);
    expect(bEntry.independentlyVerified).toBe(false);

    // B verifies the claim before teaching C.
    const verify = verifyPendingEntry(
      b,
      bEntry,
      bEntry.expectedDelta,
      0.15,
      11,
      { ...bEntry.context },
      new Set([a.id, b.id]),
      () => 'mem_depth2'
    );
    expect(verify.verified).toBe(true);

    c.trust[b.id] = 0.6;
    c.trust[a.id] = 0;
    const second = tryProvenanceTeach(b, c, 20, prng);
    expect(second.success).toBe(true);
    const cEntry = c.knowledge![0]!;
    expect(cEntry.origin).toBe('taught');
    expect(cEntry.sourceAgentId).toBe(a.id);
    expect(cEntry.reportedByAgentId).toBe(b.id);
    expect(cEntry.transmissionDepth).toBe(2);

    // Reverse trust alone does not let a hostile teacher teach.
    const d = makeAgent('agent_d', 2, 1, 14);
    d.trust[b.id] = 0.1;
    b.trust[d.id] = 0.9;
    expect(tryProvenanceTeach(b, d, 21, prng).success).toBe(false);

    // Peer hints refresh/dedupe by peerId + domainKey.
    expect(b.peerHints).toHaveLength(1);
    b.lastTeachTick = undefined;
    delete b.teachCooldowns;
    tryProvenanceTeach(a, b, 30, prng);
    expect(b.peerHints).toHaveLength(1);
    expect(b.peerHints!.length).toBeLessThanOrEqual(MAX_PEER_HINTS);
    const hint = b.peerHints![0]!;
    expect(hint.peerId).toBe(a.id);
    expect(hint.domainKey).toBe(
      deriveDomainKey(bEntry.action, bEntry.inputSignature)
    );
    expect(Object.keys(hint).sort()).toEqual([
      'domainKey',
      'observedTick',
      'peerId',
      'perceivedReliability',
      'strength',
    ]);
  });

  it('3. verified-entry protection holds for incoming higher confidence and at the 24-entry cap', () => {
    const learner = makeAgent('learner', 0, 0, 21);
    for (let i = 0; i < MAX_KNOWLEDGE_ENTRIES; i++) {
      const entry = makeEntry(learner, { material: `m${i}` });
      if (i === 0) {
        entry.independentlyVerified = true;
        entry.confidence = 0.2;
        entry.origin = 'self_experiment';
      } else {
        entry.confidence = 0.5;
      }
    }
    expect(learner.knowledge).toHaveLength(MAX_KNOWLEDGE_ENTRIES);
    const targetKey = learner.knowledge![0]!.methodKey;
    const incoming = transmitKnowledge(
      learner.knowledge![0]!,
      0.9,
      0.5,
      5,
      undefined,
      0,
      'teacher_x'
    );
    incoming.origin = 'taught';
    incoming.independentlyVerified = false;
    incoming.confidence = 0.99;

    const merged = mergeTransmittedEntry(
      learner.knowledge!,
      incoming,
      MAX_KNOWLEDGE_ENTRIES
    );
    expect(merged.entries).toHaveLength(MAX_KNOWLEDGE_ENTRIES);
    const kept = merged.entries.find((e) => e.methodKey === targetKey)!;
    expect(kept.independentlyVerified).toBe(true);
    expect(kept.origin).toBe('self_experiment');
    expect(kept.confidence).toBeCloseTo(0.2, 6);

    // At capacity with all verified entries, a new unverified claim is refused.
    const allVerified = makeAgent('all_verified', 0, 0, 22);
    for (let i = 0; i < MAX_KNOWLEDGE_ENTRIES; i++) {
      const e = makeVerifiedEntry(allVerified, { material: `v${i}` });
      e.confidence = 0.7;
    }
    const tmp = makeAgent('tmp', 0, 0, 23);
    makeVerifiedEntry(tmp, { material: 'newmat', confidence: 0.9 });
    const newIncoming = transmitKnowledge(
      tmp.knowledge![0]!,
      0.9,
      0.5,
      5,
      undefined,
      0,
      'teacher_y'
    );
    newIncoming.confidence = 0.99;
    const refused = mergeTransmittedEntry(
      allVerified.knowledge!,
      newIncoming,
      MAX_KNOWLEDGE_ENTRIES
    );
    expect(refused.entries).toHaveLength(MAX_KNOWLEDGE_ENTRIES);
    expect(
      refused.entries.some((e) => e.methodKey === newIncoming.methodKey)
    ).toBe(false);
    expect(refused.entries.every((e) => e.independentlyVerified)).toBe(true);
    expect(refused.entry).not.toBe(newIncoming);
  });
});

describe('M5.3 Provenance — Hint-Only Observation & Verification', () => {
  it('4. observation writes only bounded peer hints, with real domainKey, radius, cap, and cooldown', () => {
    const observer = makeAgent('obs', 10, 10, 31);
    observer.context = { ...BASE_CTX, biomeClass: 'coast' };
    const pCap = makeAgent('p_cap', 11, 10, 32);
    const pCap2 = makeAgent('p_cap2', 11, 11, 33);
    const pIn = makeAgent('p_in', 12, 10, 34);
    const pOut = makeAgent('p_out', 15, 10, 35); // distance 5: needs coast bonus
    const agents = [observer, pCap, pCap2, pIn, pOut];
    const records = [
      makeRecord(observer.id, 'food'),
      makeRecord(pCap.id, 'wood'),
      makeRecord(pCap2.id, 'stone'),
      makeRecord(pIn.id, 'food'),
      makeRecord(pOut.id, 'food'),
    ];

    const first = observeNearbyPeers(observer, agents, 100, records, {
      experimentalLearning: true,
      biomeClass: 'coast',
    });
    expect(first.hintsWritten).toBeLessThanOrEqual(
      MAX_OBSERVATIONS_PER_OBSERVER_PER_TICK
    );
    expect(first.hintsWritten).toBe(MAX_OBSERVATIONS_PER_OBSERVER_PER_TICK);
    // Zero KnowledgeEntry created by observation.
    expect(observer.knowledge).toHaveLength(0);
    expect(observer.peerHints!.length).toBe(2);
    for (const hint of observer.peerHints!) {
      expect(hint.peerId).not.toBe('p_out');
      expect(hint.domainKey).not.toContain('any');
      expect(Object.keys(hint).sort()).toEqual([
        'domainKey',
        'observedTick',
        'peerId',
        'perceivedReliability',
        'strength',
      ]);
    }
    const woodHint = observer.peerHints!.find((h) => h.peerId === 'p_cap')!;
    expect(woodHint.domainKey).toBe(
      deriveDomainKey('gather', {
        primary: { material: 'wood', propertyBand: 1, quantityBand: 1 },
        secondary: null,
      })
    );

    // Cooldown 30 ticks blocks repeat observation.
    const blocked = observeNearbyPeers(
      observer,
      agents,
      100 + OBSERVE_COOLDOWN_TICKS - 1,
      records,
      { experimentalLearning: true, biomeClass: 'coast' }
    );
    expect(blocked.hintsWritten).toBe(0);
    const allowed = observeNearbyPeers(
      observer,
      agents,
      100 + OBSERVE_COOLDOWN_TICKS,
      records,
      { experimentalLearning: true, biomeClass: 'coast' }
    );
    expect(allowed.hintsWritten).toBeGreaterThan(0);

    // Coast radius 5 only with a verified coast traverse entry.
    const coastObserver = makeAgent('coast_obs', 20, 20, 36);
    coastObserver.context = { ...BASE_CTX, biomeClass: 'coast' };
    const farPeer = makeAgent('z_far', 25, 20, 37); // distance 5
    const farRecords = [makeRecord(farPeer.id, 'food')];
    const noBonus = observeNearbyPeers(
      coastObserver,
      [coastObserver, farPeer],
      100,
      farRecords,
      { experimentalLearning: true, biomeClass: 'coast' }
    );
    expect(noBonus.hintsWritten).toBe(0);
    makeVerifiedEntry(coastObserver, {
      material: 'food',
      action: 'traverse',
      context: { ...BASE_CTX, biomeClass: 'coast' },
      confidence: 0.8,
    });
    coastObserver.lastObserveTick = undefined;
    delete coastObserver.observeCooldowns;
    const withBonus = observeNearbyPeers(
      coastObserver,
      [coastObserver, farPeer],
      200,
      farRecords,
      { experimentalLearning: true, biomeClass: 'coast' }
    );
    expect(withBonus.hintsWritten).toBe(1);
    expect(coastObserver.peerHints!.some((h) => h.peerId === 'z_far')).toBe(
      true
    );
    // Still only the verified traverse entry exists; observation added none.
    expect(coastObserver.knowledge).toHaveLength(1);
  });

  it('5. single-write verification applies trust once to reportedByAgentId only', () => {
    const teacher = makeAgent('teacher', 0, 0, 41);
    makeVerifiedEntry(teacher, { material: 'food', confidence: 0.8 });
    const taught = transmitKnowledge(
      teacher.knowledge![0]!,
      0.5,
      0.5,
      10,
      undefined,
      0,
      teacher.id
    );
    const learner = makeAgent('learner', 1, 0, 42);
    learner.trust[teacher.id] = 0.5;
    learner.knowledge = [taught];
    let memSeq = 1;
    const context = { ...taught.context };
    const aliveIds = new Set([teacher.id, learner.id]);

    const match = verifyPendingEntry(
      learner,
      taught,
      taught.expectedDelta,
      0.15,
      50,
      context,
      aliveIds,
      () => `mem_${memSeq++}`
    );
    expect(match.resolved).toBe(true);
    expect(match.verified).toBe(true);
    expect(match.trustDelta).toBeCloseTo(0.04, 6);
    const stored = learner.knowledge!.find(
      (e) => e.methodKey === taught.methodKey
    )!;
    expect(stored.independentlyVerified).toBe(true);
    expect(stored.verificationResolved).toBe(true);
    expect(stored.observed.count).toBe(1);
    expect(stored.attemptCount).toBe(1);
    expect(stored.successCount).toBe(1);
    expect(stored.failureCount).toBe(0);
    expect(learner.trust[teacher.id]).toBeCloseTo(0.54, 6);

    // Re-running never double-counts or farms trust.
    const repeat = verifyPendingEntry(
      learner,
      stored,
      stored.expectedDelta,
      0.15,
      51,
      context,
      aliveIds,
      () => `mem_${memSeq++}`
    );
    expect(repeat.resolved).toBe(false);
    expect(repeat.trustDelta).toBe(0);
    expect(learner.trust[teacher.id]).toBeCloseTo(0.54, 6);
    const afterRepeat = learner.knowledge!.find(
      (e) => e.methodKey === taught.methodKey
    )!;
    expect(afterRepeat.observed.count).toBe(1);
    expect(afterRepeat.attemptCount).toBe(1);

    // Mismatch cuts only the direct reporter and records a mild debunk memory.
    const teacherB = makeAgent('teacher_b', 0, 1, 43);
    makeVerifiedEntry(teacherB, { material: 'wood', confidence: 0.8 });
    const taughtB = transmitKnowledge(
      teacherB.knowledge![0]!,
      0.5,
      0.5,
      10,
      undefined,
      0,
      'teacher_b'
    );
    taughtB.sourceAgentId = 'inventor_a';
    taughtB.reportedByAgentId = 'teacher_b';
    const learnerB = makeAgent('learner_b', 1, 1, 44);
    learnerB.trust['teacher_b'] = 0.5;
    learnerB.trust['inventor_a'] = 0.5;
    learnerB.knowledge = [taughtB];
    const mismatch = verifyPendingEntry(
      learnerB,
      taughtB,
      taughtB.expectedDelta + 10,
      0.15,
      60,
      { ...taughtB.context },
      new Set(['teacher_b', 'inventor_a', learnerB.id]),
      () => `mem_${memSeq++}`
    );
    expect(mismatch.resolved).toBe(true);
    expect(mismatch.verified).toBe(false);
    expect(mismatch.trustDelta).toBeCloseTo(-0.1, 6);
    expect(learnerB.trust['teacher_b']).toBeCloseTo(0.4, 6);
    expect(learnerB.trust['inventor_a']).toBeCloseTo(0.5, 6);
    const storedB = learnerB.knowledge!.find(
      (e) => e.methodKey === taughtB.methodKey
    )!;
    expect(storedB.observed.count).toBe(1);
    expect(storedB.attemptCount).toBe(1);
    expect(storedB.failureCount).toBe(1);
    expect(storedB.verificationResolved).toBe(true);
    const debunk = learnerB.memories.find(
      (m) => m.kind === 'social_event' && m.valence === DEBUNK_MEMORY_VALENCE
    );
    expect(debunk).toBeDefined();
    expect(debunk!.valence).toBeGreaterThan(-0.55);

    // Dead or evicted reporter: knowledge still updates, trust does not.
    const teacherC = makeAgent('teacher_c', 0, 2, 45);
    makeVerifiedEntry(teacherC, { material: 'stone', confidence: 0.8 });
    const taughtC = transmitKnowledge(
      teacherC.knowledge![0]!,
      0.5,
      0.5,
      10,
      undefined,
      0,
      'teacher_c'
    );
    const learnerC = makeAgent('learner_c', 1, 2, 46);
    learnerC.trust['someone_else'] = 0.5;
    learnerC.knowledge = [taughtC];
    const evicted = verifyPendingEntry(
      learnerC,
      taughtC,
      taughtC.expectedDelta,
      0.15,
      70,
      { ...taughtC.context },
      new Set(['teacher_c']),
      () => `mem_${memSeq++}`
    );
    expect(evicted.resolved).toBe(true);
    expect(evicted.trustDelta).toBe(0);
    expect(learnerC.trust['teacher_c']).toBeUndefined();
    expect(Object.keys(learnerC.trust)).toEqual(['someone_else']);
    expect(
      learnerC.knowledge!.find((e) => e.methodKey === taughtC.methodKey)!
        .observed.count
    ).toBe(1);
  });

  it('6. context mismatch yields trustDelta 0; debunk valence stays above -0.55; warning requires trust >= 0.35', () => {
    const teacher = makeAgent('ct', 0, 0, 51);
    makeVerifiedEntry(teacher, { material: 'food', confidence: 0.8 });
    const taught = transmitKnowledge(
      teacher.knowledge![0]!,
      0.5,
      0.5,
      10,
      undefined,
      0,
      teacher.id
    );
    const learner = makeAgent('cl', 1, 0, 52);
    learner.trust[teacher.id] = 0.5;
    learner.knowledge = [taught];
    const beforeConfidence = taught.confidence;
    const mismatchContext: ContextPredicate = {
      ...taught.context,
      biomeClass:
        taught.context.biomeClass === 'dry_lowland'
          ? 'wet_lowland'
          : 'dry_lowland',
    };
    const result = verifyPendingEntry(
      learner,
      taught,
      taught.expectedDelta,
      0.15,
      80,
      mismatchContext,
      new Set([teacher.id]),
      () => 'mem_ctx'
    );
    expect(result.resolved).toBe(false);
    expect(result.trustDelta).toBe(0);
    expect(learner.trust[teacher.id]).toBeCloseTo(0.5, 6);
    expect(learner.memories).toHaveLength(0);
    const softened = learner.knowledge!.find(
      (e) => e.methodKey === taught.methodKey
    )!;
    expect(softened.confidence).toBeCloseTo(beforeConfidence * 0.85, 6);
    expect(softened.verificationResolved).not.toBe(true);
    expect(softened.independentlyVerified).toBe(false);
    expect(DEBUNK_MEMORY_VALENCE).toBeGreaterThan(-0.55);

    // Warning skepticism.
    const fail = makeEntry(teacher, {
      material: 'badmat',
      expectedDelta: 0.25,
      observedDelta: -0.6,
      success: false,
      failureClass: 'underperform',
    });
    fail.confidence = 0.6;
    fail.strength = 1;
    expect(fail.valence).toBeLessThanOrEqual(-0.15);
    expect(fail.failureClass).not.toBeNull();
    teacher.knowledge = [fail];

    const lowTrust = makeAgent('low', 1, 0, 53);
    lowTrust.trust[teacher.id] = 0.2;
    const low = shareNegativeWarning(teacher, lowTrust, 90);
    expect(low.success).toBe(false);
    expect(lowTrust.knowledge).toHaveLength(0);
    expect(lowTrust.peerHints).toHaveLength(0);

    const highTrust = makeAgent('high', 1, 0, 54);
    highTrust.trust[teacher.id] = 0.5;
    const fakePrng = {
      next: () => 0.5,
      nextFloat: (min: number, max: number) => (min + max) / 2,
      chance: () => true,
    } as unknown as Parameters<typeof shareNegativeWarning>[3];
    const high = shareNegativeWarning(teacher, highTrust, 90, fakePrng);
    expect(high.success).toBe(true);
    expect(high.warning).toBeDefined();
    expect(highTrust.knowledge).toHaveLength(1);
    const warning = highTrust.knowledge![0]!;
    expect(warning.origin).toBe('taught');
    expect(warning.independentlyVerified).toBe(false);
    expect(warning.verificationResolved).toBe(false);
    expect(warning.valence).toBeLessThanOrEqual(-0.15);
    expect(warning.failureClass).not.toBeNull();
    expect(warning.reportedByAgentId).toBe(teacher.id);
    expect(highTrust.peerHints).toHaveLength(1);
    expect(highTrust.trust[teacher.id]).toBeCloseTo(0.5, 6);
  });
});

describe('M5.3 Provenance — Variants, Projection, Rewind & Long-Run Integrity', () => {
  it('7. variant refinement preserves parent, increments refinementDepth, avoids reportedByAgentId, and caps depth 8', () => {
    const agent = makeAgent('var', 0, 0, 61);
    agent.hunger = 20;
    agent.inventoryFood = 5;
    agent.traits.curiosity = 0.5;
    agent.trust['teacher_z'] = 0.5;
    const parent = makeVerifiedEntry(agent, {
      material: 'food',
      confidence: 0.8,
    });
    parent.reportedByAgentId = 'teacher_z';
    parent.strength = 0.8;
    const parentConfidence = parent.confidence;
    const parentKey = parent.methodKey;

    const fakePrng = {
      next: () => 0.5,
      nextFloat: (min: number, max: number) => (min + max) / 2,
      chance: () => true,
    } as unknown as Parameters<typeof maybeCreateVariantCandidate>[2];
    const result = maybeCreateVariantCandidate(agent, 100, fakePrng);
    expect(result.variantEmitted).toBe(true);
    const variant = result.candidate!;
    expect(variant.origin).toBe('modified_variant');
    expect(variant.methodKey).not.toBe(parentKey);
    expect(variant.parentMethodKey).toBe(parentKey);
    expect(variant.refinementDepth).toBe(1);
    expect(variant.reportedByAgentId).toBeUndefined();
    expect(variant.transmissionDepth).toBe(parent.transmissionDepth);
    expect(variant.independentlyVerified).toBe(false);
    expect(variant.observed.count).toBe(0);
    // Parent retained unchanged and no teacher penalty.
    const parentStill = agent.knowledge!.find((e) => e.methodKey === parentKey)!;
    expect(parentStill.independentlyVerified).toBe(true);
    expect(parentStill.confidence).toBeCloseTo(parentConfidence, 6);
    expect(agent.trust['teacher_z']).toBeCloseTo(0.5, 6);
    expect(agent.knowledge!.length).toBeLessThanOrEqual(MAX_KNOWLEDGE_ENTRIES);

    // Cooldown blocks immediate re-attempt.
    const cooldown = maybeCreateVariantCandidate(agent, 110, fakePrng);
    expect(cooldown.variantEmitted).toBe(false);

    // Depth cap 8 blocks refinement.
    const capped = makeAgent('capped', 0, 0, 62);
    capped.hunger = 20;
    capped.inventoryFood = 5;
    makeVerifiedEntry(capped, {
      material: 'food',
      confidence: 0.8,
      refinementDepth: 8,
    });
    expect(maybeCreateVariantCandidate(capped, 100, fakePrng).variantEmitted).toBe(
      false
    );
  });

  it('8. legacy projection is deduped and Law 5; wear key union covers scrap ∪ loss; no legacy rolls under flag', () => {
    const carrier = makeAgent('carrier', 0, 0, 71);
    makeVerifiedEntry(carrier, {
      material: 'food',
      action: 'gather',
      context: { ...BASE_CTX, biomeClass: 'wet_lowland' },
    });
    makeVerifiedEntry(carrier, {
      material: 'wood',
      action: 'gather',
      context: { ...BASE_CTX, biomeClass: 'wet_lowland' },
    });
    makeVerifiedEntry(carrier, {
      material: 'food',
      action: 'store',
      context: BASE_CTX,
    });
    makeVerifiedEntry(carrier, {
      material: 'food',
      action: 'traverse',
      context: { ...BASE_CTX, biomeClass: 'coast' },
    });
    makeVerifiedEntry(carrier, {
      material: 'food',
      action: 'tend',
      context: BASE_CTX,
    });

    const projected = projectLegacyDiscoveries(carrier);
    expect(projected).toEqual([
      'agriculture_tend',
      'coastal_scouting',
      'river_foraging',
      'winter_caching',
    ]);
    expect(
      getActiveKnowledgeTypes([carrier], { experimentalLearning: true })
    ).toEqual(projected);
    expect(getLivingActiveMethodKeys([carrier]).length).toBeGreaterThan(0);

    carrier.alive = false;
    expect(projectLegacyDiscoveries(carrier)).toEqual([]);
    expect(
      getActiveKnowledgeTypes([carrier], { experimentalLearning: true })
    ).toEqual([]);
    expect(getLivingActiveMethodKeys([carrier])).toEqual([]);

    expect(
      getWearAccountingKeys(
        { wood: 1, stone: 1 },
        { food: 0.5, wood: 0.2 }
      )
    ).toEqual(['food', 'stone', 'wood']);

    // Under experimentalLearning: true, no random legacy roll mutates knownDiscoveries.
    const engine = new SimulationEngine({
      seed: 42,
      experimentalLearning: true,
      initialFounders: 2,
    });
    engine.step(10);
    for (const agent of engine.getInternalAgents()) {
      expect(agent.knownDiscoveries).toEqual([]);
    }
  });

  it('9. rewind byte-identity (including provenance metrics), 10-seed conservation, and 100-year Seeds 42 & 303', () => {
    const engine = new SimulationEngine({
      seed: 303,
      experimentalLearning: true,
    });
    engine.step(TICKS_PER_YEAR * 10);
    const snapBefore = JSON.stringify(engine.getSnapshot());
    const eventsBefore = JSON.stringify(engine.getEvents());
    const shadowBefore = JSON.stringify(engine.getShadowStateDigest());
    const expMetricsBefore = JSON.stringify(engine.getExperimentationMetrics());
    const provBefore = JSON.stringify(engine.getProvenanceMetrics());
    expect(engine.rewindToYear(5)).toBe(true);
    engine.step(TICKS_PER_YEAR * 5);
    expect(JSON.stringify(engine.getSnapshot())).toBe(snapBefore);
    expect(JSON.stringify(engine.getEvents())).toBe(eventsBefore);
    expect(JSON.stringify(engine.getShadowStateDigest())).toBe(shadowBefore);
    expect(JSON.stringify(engine.getExperimentationMetrics())).toBe(
      expMetricsBefore
    );
    expect(JSON.stringify(engine.getProvenanceMetrics())).toBe(provBefore);

    for (const seed of TEN_SEEDS) {
      const eng = new SimulationEngine({ seed, experimentalLearning: true });
      eng.step(TICKS_PER_YEAR * 5);
      const cons = eng.getMultiResourceConservationTotals();
      expect(Math.abs(cons.food.delta)).toBeLessThan(1e-6);
      expect(Math.abs(cons.wood.delta)).toBeLessThan(1e-6);
      expect(Math.abs(cons.stone.delta)).toBeLessThan(1e-6);
      expect(Math.abs(cons.seeds.delta)).toBeLessThan(1e-6);
      expect(cons.tools.delta).toBe(0);
      const metrics = eng.getExperimentationMetrics();
      expect(Math.abs(metrics.artifactMassCheck.food.delta)).toBeLessThan(1e-6);
      expect(Math.abs(metrics.artifactMassCheck.wood.delta)).toBeLessThan(1e-6);
      expect(Math.abs(metrics.artifactMassCheck.stone.delta)).toBeLessThan(1e-6);
      const prov = eng.getProvenanceMetrics();
      expect(prov.enabled).toBe(true);
      expect(Number.isFinite(prov.observationCount)).toBe(true);
    }

    for (const seed of [42, 303]) {
      const started = Date.now();
      const eng = new SimulationEngine({ seed, experimentalLearning: true });
      eng.step(TICKS_PER_YEAR * 100);
      const elapsedMs = Date.now() - started;
      const living = eng
        .getSnapshot()
        .agents.filter((a) => a.alive).length;
      expect(living).toBeLessThanOrEqual(250);
      const cons = eng.getMultiResourceConservationTotals();
      expect(Math.abs(cons.food.delta)).toBeLessThan(1e-6);
      expect(Math.abs(cons.wood.delta)).toBeLessThan(1e-6);
      expect(Math.abs(cons.stone.delta)).toBeLessThan(1e-6);
      expect(Math.abs(cons.seeds.delta)).toBeLessThan(1e-6);
      expect(cons.tools.delta).toBe(0);
      const metrics = eng.getExperimentationMetrics();
      expect(Math.abs(metrics.artifactMassCheck.food.delta)).toBeLessThan(1e-6);
      expect(Math.abs(metrics.artifactMassCheck.wood.delta)).toBeLessThan(1e-6);
      expect(Math.abs(metrics.artifactMassCheck.stone.delta)).toBeLessThan(1e-6);
      const prov = eng.getProvenanceMetrics();
      expect(prov.enabled).toBe(true);
      // @ts-ignore
      console.log(
        `M5.3 100y seed=${seed} teaching=${prov.teachingCount} warnings=${prov.warningCount} obs=${prov.observationCount} verify+=${prov.verificationMatches} verify-=${prov.verificationMismatches} variants=${prov.variantCount} living=${living} elapsedMs=${elapsedMs}`
      );
    }
  });

  it('10. static hygiene over src/sim pure M5 modules', () => {
    const pureFiles = [
      'src/sim/agents/knowledge.ts',
      'src/sim/agents/provenance.ts',
      'src/sim/agents/legacy-projection.ts',
      'src/sim/agents/experimentation.ts',
      'src/sim/agents/m5-bridge.ts',
      'src/sim/emergence/emergence.ts',
      'src/sim/history/history.ts',
    ];
    const allSimFiles = [
      ...pureFiles,
      'src/sim/agents/agent.ts',
      'src/sim/interactions/interactions.ts',
      'src/sim/engine.ts',
      'src/sim/prng.ts',
      'src/sim/contract.ts',
    ];
    const legacyLiterals = [
      'river_foraging',
      'winter_caching',
      'coastal_scouting',
      'agriculture_tend',
    ];
    for (const file of allSimFiles) {
      const src = readFileSync(file, 'utf-8');
      expect(src, `${file} uses Math.random`).not.toMatch(
        /Math\s*\.\s*random\s*\(/
      );
      expect(src, `${file} uses localeCompare`).not.toContain('localeCompare');
      expect(src, `${file} imports node/browser`).not.toMatch(
        /from\s+['"](?:node:|fs|path|os|browser)/
      );
      if (file !== 'src/sim/agents/legacy-projection.ts') {
        for (const literal of legacyLiterals) {
          expect(src, `${file} contains ${literal}`).not.toContain(literal);
        }
      }
    }
    for (const file of [
      'src/sim/agents/knowledge.ts',
      'src/sim/agents/provenance.ts',
      'src/sim/agents/legacy-projection.ts',
      'src/sim/agents/experimentation.ts',
      'src/sim/agents/m5-bridge.ts',
    ]) {
      const src = readFileSync(file, 'utf-8');
      expect(src, `${file} contains ToolKind`).not.toContain('ToolKind');
    }
    const provenanceSrc = readFileSync(
      'src/sim/agents/provenance.ts',
      'utf-8'
    );
    expect(provenanceSrc).not.toMatch(/\(<any>/);
    expect(provenanceSrc).not.toContain('constructor.name');
    expect(provenanceSrc).not.toContain('unlockedMethods');
  });
});
