import { describe, expect, it } from 'vitest';
// @ts-ignore - Vite raw import is used by the static safety check.
import materialsSource from '../sim/world/materials.ts?raw';
// @ts-ignore - Vite raw import is used by the static safety check.
import knowledgeSource from '../sim/agents/knowledge.ts?raw';
import {
  applyArtifactWear,
  artifactFreshness,
  cacheSpoilageFactor,
  carriedSpoilageRate,
  combineMaterialsToArtifact,
  cultivationCoefficient,
  DEFAULT_MATERIAL_REGISTRY,
  extractStoneCoefficient,
  extractWoodCoefficient,
  extractionCoefficient,
  forageCoefficient,
  MATERIAL_PROPERTY_AXES,
  movementEnergyCoefficient,
  registerMaterial,
  totalArtifactMass,
  type ArtifactState,
  type MaterialProperties,
} from '../sim/world/materials.js';
import {
  computeKnowledgeConfidence,
  computeKnowledgeValence,
  createEmptyOutcomeStats,
  createVariantMethod,
  decayKnowledgeEntries,
  deriveDomainKey,
  deriveMethodKey,
  findTrustedKnowers,
  getLivingActiveMethodKeys,
  getOutcomeStdDev,
  getOutcomeVariance,
  MAX_KNOWLEDGE_ENTRIES,
  MAX_PEER_HINTS,
  recordKnowledgeOutcome,
  recordMetaKnowledge,
  shouldRetryMethod,
  transmitKnowledge,
  updateOutcomeStats,
  verifyTransmittedKnowledge,
  type ActionPrimitive,
  type ContextPredicate,
  type InputSignature,
  type KnowledgeEntry,
} from '../sim/agents/knowledge.js';
import { createPRNG } from '../sim/prng.js';

const CONTEXT: ContextPredicate = {
  biomeClass: 'woodland',
  moistureBand: 1,
  fertilityBand: 1,
  seasonMask: 4,
};

const SPRING_CONTEXT: ContextPredicate = {
  ...CONTEXT,
  seasonMask: 1,
};

const WOOD_STONE_SIGNATURE: InputSignature = {
  primary: { material: 'wood', propertyBand: 1, quantityBand: 1 },
  secondary: { material: 'stone', propertyBand: 2, quantityBand: 1 },
};

function makeKnowledgeEntry(overrides: Partial<KnowledgeEntry>): KnowledgeEntry {
  const action: ActionPrimitive = overrides.action ?? 'gather';
  const inputSignature = overrides.inputSignature ?? WOOD_STONE_SIGNATURE;
  const context = overrides.context ?? CONTEXT;
  return {
    methodKey: deriveMethodKey(action, inputSignature, context),
    action,
    inputSignature,
    context,
    expectedDelta: 0.4,
    observed: createEmptyOutcomeStats(),
    attemptCount: 0,
    successCount: 0,
    failureCount: 0,
    consecutiveFailures: 0,
    valence: 0,
    confidence: 0.1,
    strength: 0.1,
    origin: 'self_experiment',
    transmissionDepth: 0,
    independentlyVerified: false,
    createdTick: 0,
    lastTestedTick: 0,
    lastUsedTick: 0,
    retryAfterTick: 0,
    failureClass: null,
    ...overrides,
  };
}

function assertFiniteArtifact(artifact: ArtifactState): void {
  for (const axis of MATERIAL_PROPERTY_AXES) {
    const v = artifact.properties[axis];
    expect(Number.isFinite(v)).toBe(true);
    expect(v).toBeGreaterThanOrEqual(0);
    expect(v).toBeLessThanOrEqual(1);
  }
  expect(Number.isFinite(artifact.durability)).toBe(true);
  expect(Number.isFinite(artifact.maxDurability)).toBe(true);
  expect(artifact.maxDurability).toBeGreaterThan(0);
  for (const q of Object.values(artifact.inputMassBreakdown)) {
    expect(Number.isFinite(q)).toBe(true);
    expect(q).toBeGreaterThan(0);
  }
}

describe('Milestone 5.0 Pure Foundation', () => {
  it('1. Determinism & Purity (methodKey, ArtifactState, JSON round-trip)', () => {
    const inputs = [
      { material: 'wood', quantity: 0.8 },
      { material: 'stone', quantity: 0.8 },
    ];
    const inputsSnapshot = JSON.stringify(inputs);
    const params = { blendBias: 0.1, shaping: 0.2, compaction: 0.15 };
    const paramsSnapshot = JSON.stringify(params);

    const a = combineMaterialsToArtifact(
      inputs,
      params,
      0.5,
      DEFAULT_MATERIAL_REGISTRY,
      'artifact_det_1',
      120
    );
    const b = combineMaterialsToArtifact(
      inputs,
      params,
      0.5,
      DEFAULT_MATERIAL_REGISTRY,
      'artifact_det_1',
      120
    );

    expect(a.artifact).not.toBeNull();
    expect(b.artifact).not.toBeNull();
    expect(a).toEqual(b);
    expect(JSON.stringify(a)).toBe(JSON.stringify(b));
    expect(JSON.stringify(inputs)).toBe(inputsSnapshot);
    expect(JSON.stringify(params)).toBe(paramsSnapshot);

    const artifact = a.artifact!;
    assertFiniteArtifact(artifact);
    const roundTrip = JSON.parse(JSON.stringify(artifact)) as ArtifactState;
    expect(roundTrip).toEqual(artifact);
    expect(JSON.stringify(roundTrip)).toBe(JSON.stringify(artifact));

    const keyA = deriveMethodKey('gather', WOOD_STONE_SIGNATURE, CONTEXT);
    const keyB = deriveMethodKey('gather', WOOD_STONE_SIGNATURE, CONTEXT);
    expect(keyA).toBe(keyB);
    expect(keyA).toMatch(/^m_[0-9a-f]{8}$/);
    expect(
      deriveMethodKey('gather', WOOD_STONE_SIGNATURE, SPRING_CONTEXT)
    ).not.toBe(keyA);
    expect(
      deriveMethodKey('tend', WOOD_STONE_SIGNATURE, CONTEXT)
    ).not.toBe(keyA);
    expect(
      deriveMethodKey(
        'gather',
        {
          primary: { material: 'wood', propertyBand: 2, quantityBand: 1 },
          secondary: WOOD_STONE_SIGNATURE.secondary,
        },
        CONTEXT
      )
    ).not.toBe(keyA);
    expect(deriveDomainKey('gather', WOOD_STONE_SIGNATURE)).toBe(
      'gather:wood:1:1'
    );

    // Default registry is not mutated and is frozen.
    expect(Object.keys(DEFAULT_MATERIAL_REGISTRY).sort()).toEqual([
      'food',
      'stone',
      'wood',
    ]);
    expect(Object.isFrozen(DEFAULT_MATERIAL_REGISTRY)).toBe(true);
  });

  it('2. Compositional Mass Conservation (inputs -> artifact -> wear/scrap/breakage)', () => {
    const rawInputs = [
      { material: 'wood', quantity: 0.8 },
      { material: 'stone', quantity: 0.8 },
    ];
    const rawByKey: Record<string, number> = { wood: 0.8, stone: 0.8 };
    const combined = combineMaterialsToArtifact(
      rawInputs,
      { shaping: 0.2, compaction: 0.1 },
      0.4,
      DEFAULT_MATERIAL_REGISTRY,
      'artifact_cons_1',
      10
    );
    const artifact = combined.artifact;
    expect(artifact).not.toBeNull();
    assertFiniteArtifact(artifact!);

    // Input and consumed breakdown match raw quantities.
    expect(combined.consumedMass.wood).toBeCloseTo(0.8, 12);
    expect(combined.consumedMass.stone).toBeCloseTo(0.8, 12);
    expect(artifact!.inputMassBreakdown.wood).toBeCloseTo(0.8, 12);
    expect(artifact!.inputMassBreakdown.stone).toBeCloseTo(0.8, 12);
    expect(totalArtifactMass(artifact)).toBeCloseTo(1.6, 12);

    // Non-breaking wear conserves mass and does not mutate the input artifact.
    const durabilityBefore = artifact!.durability;
    const firstWear = applyArtifactWear(artifact!, 0.2, 0.8);
    expect(artifact!.durability).toBe(durabilityBefore);
    expect(firstWear.broken).toBe(false);
    expect(firstWear.artifact.durability).toBeLessThan(durabilityBefore);
    expect(totalArtifactMass(firstWear.artifact)).toBeCloseTo(1.6, 12);
    expect(Object.keys(firstWear.scrap)).toHaveLength(0);
    expect(Object.keys(firstWear.loss)).toHaveLength(0);
    expect(artifactFreshness(firstWear.artifact)).toBeGreaterThan(0);

    // Repeated wear eventually breaks the artifact; scrap + loss reconciles.
    let current = artifact!;
    let brokenResult = applyArtifactWear(current, 0, 0.2);
    for (let i = 0; i < 500 && !brokenResult.broken; i++) {
      current = brokenResult.artifact;
      brokenResult = applyArtifactWear(current, 0, 0.2);
    }
    expect(brokenResult.broken).toBe(true);
    expect(brokenResult.artifact.durability).toBe(0);
    for (const key of Object.keys(rawByKey)) {
      const scrap = brokenResult.scrap[key] ?? 0;
      const loss = brokenResult.loss[key] ?? 0;
      expect(Math.abs(scrap + loss - rawByKey[key]!)).toBeLessThan(1e-6);
      expect(scrap).toBeGreaterThanOrEqual(0);
      expect(loss).toBeGreaterThanOrEqual(0);
    }
    expect(
      Math.abs(totalArtifactMass(brokenResult.artifact) - 1.6)
    ).toBeLessThan(1e-6);

    // Dud combination consumes exact inputs and produces no artifact.
    const dud = combineMaterialsToArtifact(
      [
        { material: 'stone', quantity: 0.8 },
        { material: 'food', quantity: 0.8 },
      ],
      {},
      0.2,
      DEFAULT_MATERIAL_REGISTRY,
      'artifact_dud_1',
      20
    );
    expect(dud.isDud).toBe(true);
    expect(dud.artifact).toBeNull();
    expect(dud.failureClass).toBe('waste');
    expect(dud.consumedMass.stone).toBeCloseTo(0.8, 12);
    expect(dud.consumedMass.food).toBeCloseTo(0.8, 12);
    expect(dud.consumedMass.stone! + dud.consumedMass.food!).toBeCloseTo(1.6, 12);
  });

  it('3. Property-Based Range Without Tool Names (distinct profiles + duds)', () => {
    const cutting = combineMaterialsToArtifact(
      [
        { material: 'wood', quantity: 0.8 },
        { material: 'stone', quantity: 0.8 },
      ],
      {},
      0.6,
      DEFAULT_MATERIAL_REGISTRY,
      'artifact_cut',
      1
    ).artifact!;
    const digging = combineMaterialsToArtifact(
      [
        { material: 'wood', quantity: 1.0 },
        { material: 'stone', quantity: 0.6 },
      ],
      {},
      0.5,
      DEFAULT_MATERIAL_REGISTRY,
      'artifact_dig',
      2
    ).artifact!;
    const foraging = combineMaterialsToArtifact(
      [{ material: 'wood', quantity: 1.0 }],
      {},
      0.2,
      DEFAULT_MATERIAL_REGISTRY,
      'artifact_forage',
      3
    ).artifact!;
    const bundle = combineMaterialsToArtifact(
      [
        { material: 'wood', quantity: 0.8 },
        { material: 'food', quantity: 0.6 },
      ],
      {},
      0.3,
      DEFAULT_MATERIAL_REGISTRY,
      'artifact_bundle',
      4
    ).artifact!;
    const dud = combineMaterialsToArtifact(
      [
        { material: 'stone', quantity: 0.8 },
        { material: 'food', quantity: 0.8 },
      ],
      {},
      0.2,
      DEFAULT_MATERIAL_REGISTRY,
      'artifact_bad',
      5
    );

    for (const art of [cutting, digging, foraging, bundle]) {
      assertFiniteArtifact(art);
    }
    expect(dud.artifact).toBeNull();
    expect(dud.isDud).toBe(true);
    expect(dud.stability).toBeLessThan(0.4);

    // Cutting/extracting profile.
    expect(extractWoodCoefficient(cutting)).toBeGreaterThan(1.15);
    expect(extractStoneCoefficient(cutting)).toBeGreaterThan(1.1);
    expect(extractionCoefficient(cutting)).toBeGreaterThan(1.1);

    // Digging/tilling profile.
    expect(cultivationCoefficient(digging)).toBeGreaterThan(1.3);

    // Light foraging aid profile.
    expect(forageCoefficient(foraging)).toBeGreaterThan(1.15);
    expect(foraging.properties.mass).toBeLessThan(0.5);
    expect(forageCoefficient(null)).toBe(1);
    expect(cultivationCoefficient(null)).toBe(1);
    expect(extractWoodCoefficient(null)).toBe(1);
    expect(extractStoneCoefficient(null)).toBe(1);
    expect(extractionCoefficient(null)).toBe(1);

    // Insulation / preservation bundle profile.
    expect(bundle.properties.insulation).toBeGreaterThan(0.3);
    expect(carriedSpoilageRate(bundle)).toBeLessThan(0.0025);
    expect(carriedSpoilageRate(null)).toBe(0.0025);
    expect(cacheSpoilageFactor(bundle)).toBeLessThan(1);
    expect(cacheSpoilageFactor(null)).toBe(1);
    expect(movementEnergyCoefficient(bundle)).toBeGreaterThan(1);
    expect(movementEnergyCoefficient(null)).toBe(1);

    // Distinct property profiles across the four usable artifacts.
    const signatures = [cutting, digging, foraging, bundle].map((a) =>
      MATERIAL_PROPERTY_AXES.map((axis) => a.properties[axis].toFixed(4)).join(',')
    );
    expect(new Set(signatures).size).toBe(4);
    expect(cutting.properties.hardness).toBeGreaterThan(foraging.properties.hardness);
    expect(digging.properties.rigidity).toBeGreaterThan(bundle.properties.rigidity);
    expect(bundle.properties.insulation).toBeGreaterThan(cutting.properties.insulation);
  });

  it('4. Extensibility (synthetic fourth material, zero module edits)', () => {
    const clayProperties: MaterialProperties = {
      hardness: 0.25,
      edge: 0.05,
      rigidity: 0.6,
      mass: 0.7,
      durability: 0.3,
      workability: 0.95,
      perishability: 0.05,
      nutrition: 0,
      seedViability: 0,
      insulation: 0.35,
    };
    const localRegistry = registerMaterial(
      DEFAULT_MATERIAL_REGISTRY,
      'clay',
      clayProperties
    );
    expect(DEFAULT_MATERIAL_REGISTRY.clay).toBeUndefined();
    expect(localRegistry.clay?.key).toBe('clay');

    const inputs = [
      { material: 'clay', quantity: 1.0 },
      { material: 'stone', quantity: 0.5 },
    ];
    const combined = combineMaterialsToArtifact(
      inputs,
      { shaping: 0.3 },
      0.4,
      localRegistry,
      'artifact_clay',
      50
    );
    expect(combined.isDud).toBe(false);
    const artifact = combined.artifact!;
    assertFiniteArtifact(artifact);
    expect(artifact.inputMassBreakdown.clay).toBeCloseTo(1.0, 12);
    expect(artifact.inputMassBreakdown.stone).toBeCloseTo(0.5, 12);

    const claySignature: InputSignature = {
      primary: { material: 'clay', propertyBand: 2, quantityBand: 1 },
      secondary: { material: 'stone', propertyBand: 2, quantityBand: 1 },
    };
    const clayKey = deriveMethodKey('combine', claySignature, CONTEXT);
    const woodKey = deriveMethodKey('combine', WOOD_STONE_SIGNATURE, CONTEXT);
    expect(clayKey).not.toBe(woodKey);
    expect(clayKey).toMatch(/^m_[0-9a-f]{8}$/);

    // Effect evaluation flows from properties without material-name branches.
    expect(extractionCoefficient(artifact)).toBeGreaterThan(1.1);
    expect(forageCoefficient(artifact)).toBeGreaterThan(1);

    // Failure logging works for the synthetic material.
    const failed = recordKnowledgeOutcome([], {
      action: 'combine',
      inputSignature: claySignature,
      context: CONTEXT,
      expectedDelta: 0.4,
      observedDelta: -0.2,
      success: false,
      failureClass: 'waste',
      tick: 60,
    });
    expect(failed.entry.methodKey).toBe(clayKey);
    expect(failed.entry.failureCount).toBe(1);
    expect(failed.entry.valence).toBeLessThan(0);

    // Mass conservation holds for the synthetic material on breakage.
    let current = artifact;
    let wear = applyArtifactWear(current, 0, 0.1);
    for (let i = 0; i < 500 && !wear.broken; i++) {
      current = wear.artifact;
      wear = applyArtifactWear(current, 0, 0.1);
    }
    expect(wear.broken).toBe(true);
    expect(
      Math.abs((wear.scrap.clay ?? 0) + (wear.loss.clay ?? 0) - 1.0)
    ).toBeLessThan(1e-6);
    expect(
      Math.abs((wear.scrap.stone ?? 0) + (wear.loss.stone ?? 0) - 0.5)
    ).toBeLessThan(1e-6);
  });

  it('5. Knowledge Bounds, Welford Stats & Failure Memory', () => {
    // Welford matches naive reference calculations.
    let stats = createEmptyOutcomeStats();
    const samples = [1, 2, 3, 4, 5];
    for (const s of samples) stats = updateOutcomeStats(stats, s);
    const naiveMean = samples.reduce((a, b) => a + b, 0) / samples.length;
    const naiveVariance =
      samples.reduce((sum, s) => sum + (s - naiveMean) * (s - naiveMean), 0) /
      (samples.length - 1);
    expect(stats.count).toBe(5);
    expect(Math.abs(stats.meanDelta - naiveMean)).toBeLessThan(1e-9);
    expect(Math.abs(stats.m2 - 10)).toBeLessThan(1e-9);
    expect(Math.abs(getOutcomeVariance(stats) - naiveVariance)).toBeLessThan(1e-9);
    expect(Math.abs(getOutcomeStdDev(stats) - Math.sqrt(naiveVariance))).toBeLessThan(1e-9);
    expect(stats.minDelta).toBe(1);
    expect(stats.maxDelta).toBe(5);
    // Non-finite input does not corrupt the stats.
    const unchanged = updateOutcomeStats(stats, Number.NaN);
    expect(unchanged).toEqual(stats);

    // Repeated trials update one entry in place and stay bounded.
    let entries: KnowledgeEntry[] = [];
    for (const delta of [1, 2, 3, 4, 5]) {
      const res = recordKnowledgeOutcome(entries, {
        action: 'gather',
        inputSignature: WOOD_STONE_SIGNATURE,
        context: CONTEXT,
        expectedDelta: 3,
        observedDelta: delta,
        success: true,
        tick: 10 + delta,
      });
      entries = res.entries;
    }
    expect(entries).toHaveLength(1);
    const trained = entries[0]!;
    expect(trained.methodKey).toBe(
      deriveMethodKey('gather', WOOD_STONE_SIGNATURE, CONTEXT)
    );
    expect(trained.observed.count).toBe(5);
    expect(Math.abs(trained.observed.meanDelta - 3)).toBeLessThan(1e-9);
    expect(Math.abs(getOutcomeVariance(trained.observed) - 2.5)).toBeLessThan(1e-9);
    expect(trained.attemptCount).toBe(5);
    expect(trained.successCount).toBe(5);
    expect(trained.failureCount).toBe(0);
    expect(trained.valence).toBeGreaterThan(0);
    expect(trained.valence).toBeLessThanOrEqual(1);
    expect(trained.independentlyVerified).toBe(true);
    expect(trained.confidence).toBeGreaterThan(0);
    expect(trained.confidence).toBeLessThanOrEqual(1);
    expect(trained.retryAfterTick).toBe(0);
    expect(computeKnowledgeConfidence(trained, 100)).toBeLessThanOrEqual(1);
    expect(computeKnowledgeValence(trained)).toBe(trained.valence);

    // Failed trial sets cooldown and negative valence.
    const failure = recordKnowledgeOutcome([], {
      action: 'combine',
      inputSignature: WOOD_STONE_SIGNATURE,
      context: CONTEXT,
      expectedDelta: 0.5,
      observedDelta: -0.2,
      success: false,
      failureClass: 'breakage',
      tick: 100,
    });
    const failedEntry = failure.entry;
    expect(failedEntry.failureCount).toBe(1);
    expect(failedEntry.failureClass).toBe('breakage');
    expect(failedEntry.valence).toBeLessThan(0);
    expect(failedEntry.retryAfterTick).toBe(280);
    expect(shouldRetryMethod(failedEntry, 120, CONTEXT, 0.2)).toBe(false);
    // Context shift re-opens the method.
    expect(shouldRetryMethod(failedEntry, 120, SPRING_CONTEXT, 0.2)).toBe(true);
    // Cooldown expiry re-opens the method.
    expect(shouldRetryMethod(failedEntry, 281, CONTEXT, 0.2)).toBe(true);
    // High risk tolerance shortens the wait.
    expect(shouldRetryMethod(failedEntry, 270, CONTEXT, 0.9)).toBe(true);

    // Decay drops stale entries eventually.
    let decayed: KnowledgeEntry[] = [failedEntry];
    for (let i = 0; i < 60 && decayed.length > 0; i++) {
      decayed = decayKnowledgeEntries(decayed, 0.8, 0.1);
    }
    expect(decayed).toHaveLength(0);

    // Recently used entries decay more slowly than stale ones.
    const recent = makeKnowledgeEntry({
      methodKey: 'm_recent',
      strength: 0.5,
      lastUsedTick: 990,
    });
    const stale = makeKnowledgeEntry({
      methodKey: 'm_stale',
      strength: 0.5,
      lastUsedTick: 0,
    });
    const decayOne = decayKnowledgeEntries([recent, stale], 0.8, 0.01, 1000);
    expect(decayOne[0]!.strength).toBeGreaterThan(decayOne[1]!.strength);

    // Capacity: high-value verified entry survives eviction over weak stale entries.
    const strong = makeKnowledgeEntry({
      methodKey: 'm_strong_verified',
      strength: 1,
      confidence: 0.9,
      valence: 0.8,
      independentlyVerified: true,
      observed: {
        count: 10,
        meanDelta: 0.8,
        m2: 1.0,
        minDelta: 0.4,
        maxDelta: 1.1,
      },
      attemptCount: 10,
      successCount: 9,
      failureCount: 1,
      failureClass: null,
    });
    const full: KnowledgeEntry[] = [strong];
    for (let i = 0; i < MAX_KNOWLEDGE_ENTRIES - 1; i++) {
      full.push(
        makeKnowledgeEntry({
          methodKey: `m_weak_${String(i).padStart(2, '0')}`,
          strength: 0.1,
          confidence: 0.05,
          observed: {
            count: 1,
            meanDelta: -0.1,
            m2: 0,
            minDelta: -0.1,
            maxDelta: -0.1,
          },
          attemptCount: 1,
          failureCount: 1,
          valence: -0.4,
          createdTick: 1,
        })
      );
    }
    expect(full).toHaveLength(MAX_KNOWLEDGE_ENTRIES);

    const added = recordKnowledgeOutcome(full, {
      action: 'tend',
      inputSignature: WOOD_STONE_SIGNATURE,
      context: CONTEXT,
      expectedDelta: 0.3,
      observedDelta: 0.25,
      success: true,
      tick: 200,
    });
    expect(added.entries).toHaveLength(MAX_KNOWLEDGE_ENTRIES);
    expect(added.entries.some((e) => e.methodKey === 'm_strong_verified')).toBe(true);
    expect(added.entries.some((e) => e.methodKey === added.entry.methodKey)).toBe(true);
    expect(added.evictedMethodKey).not.toBeNull();
    expect(added.evictedMethodKey).not.toBe('m_strong_verified');
    expect(added.evictedMethodKey!.startsWith('m_weak_')).toBe(true);
    expect(full).toHaveLength(MAX_KNOWLEDGE_ENTRIES); // input array untouched
  });

  it('6. Provenance, Verification & Meta-Knowledge', () => {
    let teacherEntries: KnowledgeEntry[] = [];
    for (const delta of [0.47, 0.49]) {
      teacherEntries = recordKnowledgeOutcome(teacherEntries, {
        action: 'combine',
        inputSignature: WOOD_STONE_SIGNATURE,
        context: CONTEXT,
        expectedDelta: 0.5,
        observedDelta: delta,
        success: true,
        sourceAgentId: 'inventor_1',
        parentMethodKey: 'm_ancestor',
        tick: 10,
      }).entries;
    }
    const teacher = teacherEntries[0]!;
    expect(teacher.observed.count).toBe(2);
    expect(teacher.sourceAgentId).toBe('inventor_1');
    expect(teacher.parentMethodKey).toBe('m_ancestor');
    expect(teacher.independentlyVerified).toBe(true);

    const taught = transmitKnowledge(teacher, 0.9, 0.5, 20);
    expect(taught.origin).toBe('taught');
    expect(taught.independentlyVerified).toBe(false);
    expect(taught.transmissionDepth).toBe(teacher.transmissionDepth + 1);
    expect(taught.confidence).toBeLessThan(teacher.confidence);
    expect(taught.confidence).toBeGreaterThan(0);
    expect(taught.observed.count).toBe(0);
    expect(taught.attemptCount).toBe(0);
    expect(taught.methodKey).toBe(teacher.methodKey);
    expect(taught.parentMethodKey).toBe('m_ancestor');
    expect(taught.sourceAgentId).toBe('inventor_1');
    expect(taught.expectedDelta).toBeCloseTo(
      (teacher.observed.meanDelta),
      12
    );
    expect(taught.createdTick).toBe(20);

    // Matching local trial verifies, records evidence, and yields positive trust delta.
    const matched = verifyTransmittedKnowledge(
      taught,
      taught.expectedDelta + 0.02,
      0.1
    );
    expect(matched.verified).toBe(true);
    expect(matched.entry.independentlyVerified).toBe(true);
    expect(matched.trustDelta).toBeGreaterThan(0);
    expect(matched.entry.observed.count).toBe(1);
    expect(matched.entry.attemptCount).toBe(1);
    expect(matched.entry.successCount).toBe(1);
    expect(matched.entry.failureCount).toBe(0);
    expect(matched.entry.consecutiveFailures).toBe(0);
    expect(matched.entry.failureClass).toBeNull();
    expect(matched.entry.retryAfterTick).toBe(0);
    expect(matched.entry.valence).toBeGreaterThan(0);
    expect(matched.entry.confidence).toBeGreaterThan(taught.confidence);
    expect(taught.independentlyVerified).toBe(false); // input untouched
    expect(taught.observed.count).toBe(0);

    // Mismatching local trial yields negative trust delta and lower confidence.
    const mismatched = verifyTransmittedKnowledge(taught, -1, 0.1, 500);
    expect(mismatched.verified).toBe(false);
    expect(mismatched.entry.independentlyVerified).toBe(false);
    expect(mismatched.trustDelta).toBeLessThan(0);
    expect(mismatched.entry.confidence).toBeLessThan(taught.confidence);
    expect(mismatched.entry.failureCount).toBe(1);
    expect(mismatched.entry.observed.count).toBe(1);
    expect(mismatched.entry.failureClass).toBe('underperform');
    expect(mismatched.entry.retryAfterTick).toBe(500 + 180);
    // Without a tick the failure still records but keeps no new cooldown.
    const mismatchedNoTick = verifyTransmittedKnowledge(taught, -1, 0.1);
    expect(mismatchedNoTick.entry.failureClass).toBe('underperform');
    expect(mismatchedNoTick.entry.retryAfterTick).toBe(0);

    // Bounded PRNG drift is deterministic and keeps provenance.
    const driftA = transmitKnowledge(
      teacher,
      0.9,
      0.5,
      20,
      createPRNG(12345),
      0.05
    );
    const driftB = transmitKnowledge(
      teacher,
      0.9,
      0.5,
      20,
      createPRNG(12345),
      0.05
    );
    expect(JSON.stringify(driftA)).toBe(JSON.stringify(driftB));
    expect(driftA.independentlyVerified).toBe(false);
    expect(Number.isFinite(driftA.expectedDelta)).toBe(true);
    expect(
      Math.abs(driftA.expectedDelta - teacher.observed.meanDelta)
    ).toBeLessThanOrEqual(
      Math.abs(teacher.observed.meanDelta) * 0.05 + 1e-12
    );
    expect(
      driftA.methodKey === teacher.methodKey ||
        driftA.parentMethodKey === teacher.methodKey
    ).toBe(true);
    expect(driftA.sourceAgentId).toBe('inventor_1');

    // Provenance fallback: teacherId populates sourceAgentId when the teacher has none.
    const teacherNoSource = recordKnowledgeOutcome([], {
      action: 'combine',
      inputSignature: WOOD_STONE_SIGNATURE,
      context: CONTEXT,
      expectedDelta: 0.5,
      observedDelta: 0.48,
      success: true,
      tick: 15,
    }).entry;
    expect(teacherNoSource.sourceAgentId).toBeUndefined();
    const taughtFromId = transmitKnowledge(
      teacherNoSource,
      0.8,
      0.4,
      16,
      undefined,
      0,
      'inventor_2'
    );
    expect(taughtFromId.sourceAgentId).toBe('inventor_2');
    expect(taughtFromId.independentlyVerified).toBe(false);
    // Existing source provenance wins over the fallback teacherId.
    const taughtWithFallback = transmitKnowledge(
      teacher,
      0.8,
      0.4,
      16,
      undefined,
      0,
      'fallback_teacher'
    );
    expect(taughtWithFallback.sourceAgentId).toBe('inventor_1');

    // Variant refinement preserves parent lineage and does not add hops.
    const variant = createVariantMethod(
      teacher,
      {
        primaryInput: {
          quantityBand:
            teacher.inputSignature.primary.quantityBand === 2 ? 1 : 2,
        },
        expectedDelta: 0.6,
      },
      30
    );
    expect(variant.origin).toBe('modified_variant');
    expect(variant.parentMethodKey).toBe(teacher.methodKey);
    expect(variant.transmissionDepth).toBe(teacher.transmissionDepth);
    expect(variant.independentlyVerified).toBe(false);
    expect(variant.observed.count).toBe(0);
    expect(variant.methodKey).not.toBe(teacher.methodKey);
    expect(variant.expectedDelta).toBe(0.6);

    // Self-parenting guard: a no-op perturbation keeps the parent's lineage and
    // never sets parentMethodKey equal to its own methodKey.
    const noOpVariant = createVariantMethod(teacher, {}, 40);
    expect(noOpVariant.methodKey).toBe(teacher.methodKey);
    expect(noOpVariant.parentMethodKey).toBe('m_ancestor');
    expect(noOpVariant.parentMethodKey).not.toBe(noOpVariant.methodKey);
    const rootVariant = createVariantMethod(teacherNoSource, {}, 41);
    expect(rootVariant.methodKey).toBe(teacherNoSource.methodKey);
    expect(rootVariant.parentMethodKey).toBeUndefined();

    // Meta-knowledge: bounded who-knows pointers without method execution.
    const domainKey = deriveDomainKey('combine', WOOD_STONE_SIGNATURE);
    let hints = recordMetaKnowledge([], {
      peerId: 'peer_1',
      domainKey,
      perceivedReliability: 0.9,
      observedTick: 10,
    });
    hints = recordMetaKnowledge(hints, {
      peerId: 'peer_1',
      domainKey,
      perceivedReliability: 0.8,
      observedTick: 20,
    });
    expect(hints).toHaveLength(1);
    expect(hints[0]!.observedTick).toBe(20);
    expect(hints[0]!.perceivedReliability).toBe(0.8);
    hints = recordMetaKnowledge(hints, {
      peerId: 'peer_2',
      domainKey,
      perceivedReliability: 0.2,
      observedTick: 25,
    });
    hints = recordMetaKnowledge(hints, {
      peerId: 'peer_3',
      domainKey,
      perceivedReliability: 0.95,
      observedTick: 30,
    });
    const trusted = findTrustedKnowers(hints, domainKey, 0.5);
    expect(trusted.map((h) => h.peerId)).toEqual(['peer_3', 'peer_1']);
    expect(
      trusted.every(
        (h) =>
          !('expectedDelta' in h) &&
          !('observed' in h) &&
          !('inputSignature' in h) &&
          !('methodKey' in h)
      )
    ).toBe(true);
    for (let i = 0; i < 20; i++) {
      hints = recordMetaKnowledge(hints, {
        peerId: `peer_cap_${String(i).padStart(2, '0')}`,
        domainKey,
        perceivedReliability: 0.1 + i * 0.01,
        observedTick: 40 + i,
      });
    }
    expect(hints.length).toBeLessThanOrEqual(MAX_PEER_HINTS);
    expect(hints.some((h) => h.peerId === 'peer_3')).toBe(true);
  });

  it('7. Knowledge Mortality (Law 5): dead carriers are excluded immediately', () => {
    const livingEntry = makeKnowledgeEntry({
      methodKey: 'm_living_method',
      action: 'gather',
    });
    const deadOnlyEntry = makeKnowledgeEntry({
      methodKey: 'm_dead_only_method',
      action: 'combine',
    });
    const sharedEntry = makeKnowledgeEntry({
      methodKey: 'm_shared_method',
      action: 'store',
    });

    const livingAgent = {
      alive: true,
      knowledge: [livingEntry, sharedEntry],
    };
    const deadAgent = {
      alive: false,
      knowledge: [deadOnlyEntry, { ...sharedEntry }],
    };

    const active = getLivingActiveMethodKeys([livingAgent, deadAgent]);
    expect(active).toContain('m_living_method');
    expect(active).toContain('m_shared_method');
    expect(active).not.toContain('m_dead_only_method');
    expect(active).toEqual([...active].sort());

    // Killing the last living carrier drops its methods immediately.
    const deadPair = [
      { alive: false, knowledge: [livingEntry, sharedEntry] },
      { alive: false, knowledge: [deadOnlyEntry] },
    ];
    expect(getLivingActiveMethodKeys(deadPair)).toEqual([]);
    expect(
      getLivingActiveMethodKeys([{ alive: false, knowledge: [livingEntry] }])
    ).toEqual([]);
    expect(getLivingActiveMethodKeys([{ alive: true, knowledge: [] }])).toEqual(
      []
    );
  });

  it('8. Static Safety Check (no browser globals, no Math.random invocation)', () => {
    const sources: Array<[string, string]> = [
      ['materials.ts', materialsSource as string],
      ['knowledge.ts', knowledgeSource as string],
    ];
    const forbiddenPatterns = [
      /Math\s*\.\s*random\s*\(/,
      /\bdocument\b/,
      /\bwindow\b/,
      /\blocalStorage\b/,
      /\bnavigator\b/,
      /\brequestAnimationFrame\b/,
      /\bmutationObserver\b/i,
      /\bindexedDB\b/,
      /\bfetch\s*\(/,
    ];
    const legacyLiterals = [
      'river_foraging',
      'winter_caching',
      'coastal_scouting',
      'agriculture_tend',
    ];
    for (const [name, source] of sources) {
      expect(typeof source).toBe('string');
      expect(source.length).toBeGreaterThan(0);
      for (const pattern of forbiddenPatterns) {
        expect(source, `${name} matched ${pattern}`).not.toMatch(pattern);
      }
      for (const literal of legacyLiterals) {
        expect(source, `${name} contains ${literal}`).not.toContain(literal);
      }
      expect(source).not.toContain('ToolKind');
      expect(source).not.toMatch(/from\s+['"]\.\.\/engine/);
    }
  });
});
