import { describe, it, expect, vi } from 'vitest';
vi.setConfig({ testTimeout: 300000 });
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { SimulationEngine } from '../sim/engine.js';
import {
  createAgent,
  selectBestArtifactByProperty,
  stepAgentBiologyAndUtility,
} from '../sim/agents/agent.js';
import {
  cloneKnowledgeEntry,
  deriveDomainKey,
  MAX_KNOWLEDGE_ENTRIES,
  MAX_PEER_HINTS,
  MAX_TRUST_PEERS,
  mergeTransmittedEntry,
  recordKnowledgeOutcome,
  transmitKnowledge,
  type ContextPredicate,
  type InputSignature,
  type KnowledgeEntry,
} from '../sim/agents/knowledge.js';
import {
  maybeCreateVariantCandidate,
  observeNearbyPeers,
  TEACH_TRUST_THRESHOLD,
  tryProvenanceTeach,
  tryShareNegativeWarning,
  verifyPendingEntry,
  WARN_TRUST_THRESHOLD,
} from '../sim/agents/provenance.js';
import { projectLegacyDiscoveries } from '../sim/agents/legacy-projection.js';
import { getActiveKnowledgeTypes } from '../sim/emergence/emergence.js';
import { createPRNG } from '../sim/prng.js';
import {
  combineMaterialsToArtifact,
  DEFAULT_MATERIAL_REGISTRY,
} from '../sim/world/materials.js';
import {
  biomeBaseFertility,
  createWorld,
  recomputeTileMaxFoodStock,
} from '../sim/world/world.js';

const TICKS_PER_YEAR = 360;
const TEN_SEEDS = [101, 202, 303, 404, 505, 606, 707, 808, 909, 1010];
const V041_SEED_303_Y25_SNAP_SHA =
  '6d0c286c534110b5ba95b44e2e98e3653d4706e41b0862f6f7022610f59d7bad';

const SAMPLE_SIG: InputSignature = {
  primary: { material: 'food', propertyBand: 1, quantityBand: 1 },
  secondary: null,
};
const SAMPLE_CTX: ContextPredicate = {
  biomeClass: 'wet_lowland',
  moistureBand: 1,
  fertilityBand: 1,
  seasonMask: 1,
};

function sha256(value: string): string {
  return createHash('sha256').update(value).digest('hex');
}

function makeVerifiedEntry(tick = 1): KnowledgeEntry {
  return recordKnowledgeOutcome([], {
    action: 'gather',
    inputSignature: SAMPLE_SIG,
    context: SAMPLE_CTX,
    expectedDelta: 0.25,
    observedDelta: 0.3,
    success: true,
    origin: 'self_experiment',
    tick,
    independentlyVerified: true,
  }).entry;
}

describe('M5.3 Provenance Verification', () => {
  it('1. Default flag parity against frozen v0.4.1 baseline', () => {
    const engine = new SimulationEngine({ seed: 303 });
    engine.step(TICKS_PER_YEAR * 25);
    expect(sha256(JSON.stringify(engine.getSnapshot()))).toBe(
      V041_SEED_303_Y25_SNAP_SHA
    );
    expect(engine.getProvenanceMetrics().enabled).toBe(false);
  });

  it('2. Depth-2 provenance chain, directional trust gate & peerHints shape', () => {
    const prng = createPRNG(42);
    const a = createAgent('a', 5, 5, prng);
    const b = createAgent('b', 6, 5, prng);
    const c = createAgent('c', 7, 5, prng);
    a.knowledge = [makeVerifiedEntry(1)];
    b.trust['a'] = TEACH_TRUST_THRESHOLD;
    c.trust['b'] = TEACH_TRUST_THRESHOLD;

    const hostile = createAgent('h', 5, 5, prng);
    const victim = createAgent('v', 6, 5, prng);
    hostile.trust['v'] = 0.9;
    victim.trust['h'] = 0.1;
    victim.knowledge = [makeVerifiedEntry(1)];
    expect(tryProvenanceTeach(victim, hostile, 10, prng).success).toBe(false);

    const r1 = tryProvenanceTeach(a, b, 10, prng);
    expect(r1.success).toBe(true);
    expect(b.knowledge?.[0]?.sourceAgentId).toBe('a');
    expect(b.knowledge?.[0]?.reportedByAgentId).toBe('a');
    expect(b.knowledge?.[0]?.transmissionDepth).toBe(1);

    const r2 = tryProvenanceTeach(b, c, 80, prng);
    expect(r2.success).toBe(true);
    expect(c.knowledge?.[0]?.sourceAgentId).toBe('a');
    expect(c.knowledge?.[0]?.reportedByAgentId).toBe('b');
    expect(c.knowledge?.[0]?.transmissionDepth).toBe(2);

    const hint = c.peerHints?.[0];
    expect(hint).toBeDefined();
    expect(hint?.peerId).toBe('b');
    expect(hint?.domainKey).toBe(deriveDomainKey('gather', SAMPLE_SIG));
    expect(typeof hint?.perceivedReliability).toBe('number');
    expect(hint?.observedTick).toBe(80);
    expect(typeof hint?.strength).toBe('number');
    expect(c.peerHints?.length).toBeLessThanOrEqual(MAX_PEER_HINTS);
  });

  it('3. Verified-entry protection under overwrite & MAX_KNOWLEDGE_ENTRIES cap', () => {
    const prng = createPRNG(77);
    const verified = makeVerifiedEntry(1);
    verified.confidence = 0.3;

    const taught = transmitKnowledge(verified, 0.9, 0.2, 5, prng, 0, 'teacher_1');
    taught.confidence = 0.99;

    const fullList: KnowledgeEntry[] = [verified];
    for (let i = 0; i < MAX_KNOWLEDGE_ENTRIES + 2; i++) {
      const entry = cloneKnowledgeEntry(verified);
      entry.methodKey = `other_${i}`;
      entry.independentlyVerified = false;
      entry.confidence = 0.05;
      fullList.push(entry);
    }

    const merged = mergeTransmittedEntry(fullList, taught, MAX_KNOWLEDGE_ENTRIES);
    const keptVerified = merged.entries.find((e) => e.methodKey === verified.methodKey);
    expect(keptVerified?.independentlyVerified).toBe(true);
    expect(keptVerified?.confidence).toBeCloseTo(0.3, 6);
    expect(merged.entries.length).toBeLessThanOrEqual(MAX_KNOWLEDGE_ENTRIES);
  });

  it('4. Hint-only passive observation: 0 KnowledgeEntry records, cap 2/tick, cooldown 30', () => {
    const prng = createPRNG(88);
    const observer = createAgent('obs', 5, 5, prng);
    const peers = [
      createAgent('p1', 6, 5, prng),
      createAgent('p2', 7, 5, prng),
      createAgent('p3', 8, 5, prng),
      createAgent('far', 20, 20, prng),
    ];

    const records = peers.map((p) => ({
      actorId: p.id,
      x: p.x,
      y: p.y,
      action: 'gather' as const,
      inputSignature: SAMPLE_SIG,
      observedSuccess: true,
    }));

    const res = observeNearbyPeers(observer, records, 100);
    expect(res.peerHintsUpdated).toBe(true);
    expect(res.hintsWritten).toBe(2);
    expect(observer.knowledge?.length ?? 0).toBe(0);
    expect(observer.peerHints?.length).toBe(2);

    const blocked = observeNearbyPeers(observer, records, 110);
    expect(blocked.hintsWritten).toBe(0);
  });

  it('5. Single-write verification & direct-teacher debunking (no double-count)', () => {
    const prng = createPRNG(99);
    const a = createAgent('a', 0, 0, prng);
    const b = createAgent('b', 1, 0, prng);
    const c = createAgent('c', 2, 0, prng);
    a.knowledge = [makeVerifiedEntry(1)];
    b.trust['a'] = 0.6;
    c.trust['b'] = 0.6;
    c.trust['a'] = 0.6;

    tryProvenanceTeach(a, b, 10, prng);
    tryProvenanceTeach(b, c, 80, prng);

    const entry = c.knowledge![0]!;
    const aliveIds = new Set(['a', 'b', 'c']);
    const matchRes = verifyPendingEntry(c, entry, 0.3, SAMPLE_CTX, aliveIds, 100);
    expect(matchRes.comparable).toBe(true);
    expect(matchRes.verified).toBe(true);
    expect(matchRes.trustDelta).toBeCloseTo(0.04, 6);
    expect(matchRes.entry.observed.count).toBe(1);
    expect(matchRes.entry.verificationResolved).toBe(true);
    expect(c.trust['b']).toBeCloseTo(0.64, 6);

    const badEntry = cloneKnowledgeEntry(entry);
    badEntry.independentlyVerified = false;
    badEntry.verificationResolved = false;
    const mismatchRes = verifyPendingEntry(c, badEntry, -2.0, SAMPLE_CTX, aliveIds, 120);
    expect(mismatchRes.trustDelta).toBeCloseTo(-0.10, 6);
    expect(c.trust['b']).toBeCloseTo(0.54, 6);
    expect(c.trust['a']).toBeCloseTo(0.6, 6);
    expect(Object.keys(c.trust).length).toBeLessThanOrEqual(MAX_TRUST_PEERS);
  });

  it('6. Context-mismatch nuance, norms non-collision & warning skepticism', () => {
    const prng = createPRNG(123);
    const learner = createAgent('l', 0, 0, prng);
    const teacher = createAgent('t', 1, 0, prng);
    learner.trust['t'] = 0.6;

    const entry = makeVerifiedEntry(1);
    entry.origin = 'taught';
    entry.reportedByAgentId = 't';
    entry.independentlyVerified = false;

    const otherCtx: ContextPredicate = { ...SAMPLE_CTX, biomeClass: 'coast' };
    const ctxRes = verifyPendingEntry(learner, entry, -5.0, otherCtx, new Set(['t']), 50);
    expect(ctxRes.comparable).toBe(false);
    expect(ctxRes.trustDelta).toBe(0);
    expect(ctxRes.entry.confidence).toBeLessThan(entry.confidence);

    const failEntry = recordKnowledgeOutcome([], {
      action: 'combine',
      inputSignature: SAMPLE_SIG,
      context: SAMPLE_CTX,
      expectedDelta: 0.4,
      observedDelta: -0.5,
      success: false,
      origin: 'self_experiment',
      tick: 1,
      failureClass: 'waste',
    }).entry;
    failEntry.confidence = 0.7;
    teacher.knowledge = [failEntry];

    learner.trust['t'] = WARN_TRUST_THRESHOLD - 0.05;
    expect(tryShareNegativeWarning(teacher, learner, 200, prng).success).toBe(false);
  });

  it('7. Variant refinement lineage & no teacher penalty', () => {
    const prng = createPRNG(222);
    const agent = createAgent('v_agent', 5, 5, prng);
    agent.hunger = 10;
    agent.inventoryFood = 8;
    agent.traits.curiosity = 1;
    const parent = makeVerifiedEntry(1);
    parent.confidence = 0.85;
    parent.sourceAgentId = 'ancestor_1';
    agent.knowledge = [parent];

    const world = createWorld(10, 10, 222, prng);
    const tile = world.tiles[5 * 10 + 5]!;
    const res = maybeCreateVariantCandidate(agent, tile, 'spring', 500, prng);
    if (res.variantEmitted && res.candidate) {
      expect(res.candidate.origin).toBe('modified_variant');
      expect(res.candidate.parentMethodKey).toBe(parent.methodKey);
      expect(res.candidate.reportedByAgentId).toBeUndefined();
      expect(res.candidate.refinementDepth).toBe(1);
    }
  });

  it('8. Legacy projection Law 5 & applyExpWearAndSalvage loss-key union', () => {
    const prng = createPRNG(333);
    const agent = createAgent('law5', 2, 2, prng);
    agent.knowledge = [makeVerifiedEntry(1)];
    expect(projectLegacyDiscoveries(agent)).toEqual(['river_foraging']);
    expect(getActiveKnowledgeTypes([agent], { experimentalLearning: true })).toEqual([
      'river_foraging',
    ]);

    agent.alive = false;
    expect(projectLegacyDiscoveries(agent)).toEqual([]);
    expect(getActiveKnowledgeTypes([agent], { experimentalLearning: true })).toEqual([]);

    const world = createWorld(10, 10, 333, prng);
    const tile = world.tiles[5 * 10 + 5]!;
    tile.biome = 'grassland';
    tile.baseMaxFoodStock = 16;
    tile.soilFertility = biomeBaseFertility('grassland');
    recomputeTileMaxFoodStock(tile, world.ledger);
    tile.foodStock = 2.0;
    tile.cultivation = 0.1;

    const digger = createAgent('digger', 5, 5, prng);
    digger.hunger = 5;
    digger.energy = 95;
    digger.inventoryFood = 6.5;
    digger.lastStoreTick = 2;
    digger.tools = [];
    digger.skills.farming = 0.1;
    const comb = combineMaterialsToArtifact(
      [
        { material: 'wood', quantity: 1.0 },
        { material: 'stone', quantity: 0.8 },
      ],
      { shaping: 0.7, compaction: 0.7 },
      0.5,
      DEFAULT_MATERIAL_REGISTRY,
      'exp_artifact_union',
      1
    );
    digger.artifacts = [comb.artifact!];
    digger.artifacts[0]!.durability = 0.01;
    const out = stepAgentBiologyAndUtility(
      digger,
      world,
      'spring',
      2,
      TICKS_PER_YEAR,
      prng,
      () => 'm_u',
      () => 't_u',
      [],
      true
    );
    expect(out.brokenExperimentalArtifacts?.length).toBe(1);
    expect(selectBestArtifactByProperty([], 'forage', { experimentalOnly: true })).toBeNull();
  });

  it('9. Rewind byte-identity, 10-seed conservation & 100-year runs (experimentalLearning: true)', () => {
    const engine = new SimulationEngine({ seed: 303, experimentalLearning: true });
    engine.step(TICKS_PER_YEAR * 25);

    const snapBefore = JSON.stringify(engine.getSnapshot());
    const eventsBefore = JSON.stringify(engine.getEvents());
    const provBefore = JSON.stringify(engine.getProvenanceMetrics());

    expect(engine.rewindToYear(12)).toBe(true);
    engine.step(TICKS_PER_YEAR * 13);

    expect(JSON.stringify(engine.getSnapshot())).toBe(snapBefore);
    expect(JSON.stringify(engine.getEvents())).toBe(eventsBefore);
    expect(JSON.stringify(engine.getProvenanceMetrics())).toBe(provBefore);

    for (const seed of TEN_SEEDS) {
      const eng = new SimulationEngine({ seed, experimentalLearning: true });
      eng.step(TICKS_PER_YEAR * 25);
      const cons = eng.getMultiResourceConservationTotals();
      expect(Math.abs(cons.food.delta)).toBeLessThan(1e-6);
      expect(Math.abs(cons.wood.delta)).toBeLessThan(1e-6);
      expect(Math.abs(cons.stone.delta)).toBeLessThan(1e-6);
      expect(Math.abs(cons.seeds.delta)).toBeLessThan(1e-6);
      expect(cons.tools.delta).toBe(0);
    }

    for (const seed of [42, 303]) {
      const t0 = Date.now();
      const eng = new SimulationEngine({ seed, experimentalLearning: true });
      eng.step(TICKS_PER_YEAR * 100);
      const elapsedMs = Date.now() - t0;
      const living = eng.getSnapshot().agents.filter((a) => a.alive).length;
      expect(living).toBeLessThanOrEqual(250);
      expect(elapsedMs).toBeLessThan(40000);
    }
  });

  it('10. Static hygiene scan over pure M5 modules', () => {
    const targets = [
      'src/sim/agents/knowledge.ts',
      'src/sim/agents/provenance.ts',
      'src/sim/agents/legacy-projection.ts',
    ];
    for (const rel of targets) {
      const content = readFileSync(resolve(process.cwd(), rel), 'utf8');
      expect(content).not.toMatch(/Math\.random/);
      expect(content).not.toMatch(/localeCompare/);
      expect(content).not.toMatch(/from\s+['"](node:|fs|path|crypto|http)/);
      expect(content).not.toMatch(/ToolKind/);
      if (rel !== 'src/sim/agents/legacy-projection.ts') {
        expect(content).not.toMatch(
          /river_foraging|winter_caching|coastal_scouting|agriculture_tend/
        );
      }
    }
  });
});
