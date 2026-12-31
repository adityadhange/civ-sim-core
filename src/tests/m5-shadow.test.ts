import { describe, it, expect, vi } from 'vitest';
vi.setConfig({ testTimeout: 300000 });
import {
  selectBestArtifactByProperty,
  SimulationEngine,
} from '../sim/engine.js';
// @ts-ignore
import { createHash } from 'node:crypto';
import {
  recordKnowledgeOutcome,
  deriveDomainKey,
} from '../sim/agents/knowledge.js';

// Baseline captured from b9e903f / dist/v0.4/engine.js (Seeds 42 & 303, Year 25).
const V041_BASELINE: Record<
  number,
  { snapSha: string; eventsSha: string; living: number; eventsCount: number }
> = {
  42: {
    snapSha: '6573581a721e01a0a9a95b481f9539f9f626b79b7cb24fe8e02638cf35e73108',
    eventsSha: 'b95f20049271320da28427554528ac9fa3e6ea654464ddced175664562ab579a',
    living: 10,
    eventsCount: 970,
  },
  303: {
    snapSha: '6d0c286c534110b5ba95b44e2e98e3653d4706e41b0862f6f7022610f59d7bad',
    eventsSha: 'c65cb0c5b1d33d06d85152045860aef8c99268dbe14b782316e036540cef45d6',
    living: 17,
    eventsCount: 1346,
  },
};

function sha256(value: string): string {
  return createHash('sha256').update(value).digest('hex');
}

describe('M5.1 Shadow Verification', () => {
  it('1. v0.4.1 behavioral parity (Seeds 42 and 303, 25 years)', () => {
    for (const seed of [42, 303]) {
      const engine = new SimulationEngine({ seed });
      engine.step(360 * 25);
      const baseline = V041_BASELINE[seed]!;
      const snapSha = sha256(JSON.stringify(engine.getSnapshot()));
      const eventsSha = sha256(JSON.stringify(engine.getEvents()));
      expect(snapSha).toBe(baseline.snapSha);
      expect(eventsSha).toBe(baseline.eventsSha);
    }
  });

  it('2. Shadow bounds and activity (Seeds 42 and 303, 25 years)', () => {
    for (const seed of [42, 303]) {
      const engine = new SimulationEngine({ seed });
      engine.step(360 * 25);
      const agents = engine.getInternalAgents();
      for (const agent of agents) {
        const knowledge = agent.knowledge ?? [];
        const peerHints = agent.peerHints ?? [];
        const artifacts = agent.artifacts ?? [];
        expect(knowledge.length).toBeLessThanOrEqual(24);
        expect(peerHints.length).toBeLessThanOrEqual(12);
        expect(artifacts.length).toBeLessThanOrEqual(agent.tools.length);
        for (const entry of knowledge) {
          expect(Number.isFinite(entry.confidence)).toBe(true);
          expect(Number.isFinite(entry.strength)).toBe(true);
          expect(Number.isFinite(entry.expectedDelta)).toBe(true);
          expect(Number.isFinite(entry.observed.meanDelta)).toBe(true);
          expect(Number.isFinite(entry.observed.m2)).toBe(true);
        }
        for (const artifact of artifacts) {
          for (const key of Object.keys(artifact.properties)) {
            const value = artifact.properties[key as keyof typeof artifact.properties];
            expect(Number.isFinite(value)).toBe(true);
          }
          for (const value of Object.values(artifact.inputMassBreakdown)) {
            expect(Number.isFinite(value)).toBe(true);
          }
        }
      }
      const living = agents.filter((a) => a.alive);
      const hasSelfExperiment = living.some((a) =>
        (a.knowledge ?? []).some(
          (k) => k.origin === 'self_experiment' && k.observed.count > 0
        )
      );
      expect(hasSelfExperiment).toBe(true);
    }
  });

  it('3. Shadow provenance and meta-knowledge', () => {
    const engine = new SimulationEngine({ seed: 303 });
    engine.step(360 * 25);
    const agents = engine.getInternalAgents();
    const events = engine.getEvents();
    const transmitted = events.filter(
      (e) => e.type === 'discovery' && e.cause.startsWith('transmitted_from:')
    );
    let found = false;
    for (const evt of transmitted) {
      const learner = agents.find((a) => a.id === evt.actorIds[0]);
      const teacherId = evt.actorIds[1];
      if (!learner) continue;
      const taught = (learner.knowledge ?? []).find(
        (k) => k.origin === 'taught'
      );
      if (!taught) continue;
      expect(taught.independentlyVerified).toBe(false);
      expect(typeof taught.sourceAgentId).toBe('string');
      expect((taught.sourceAgentId as string).length).toBeGreaterThan(0);
      const hint = (learner.peerHints ?? []).find(
        (h) => h.peerId === teacherId
      );
      expect(hint).toBeDefined();
      expect(hint!.domainKey).toBe(
        deriveDomainKey(taught.action, taught.inputSignature)
      );
      found = true;
      break;
    }
    expect(found).toBe(true);
  });

  it('4. Shadow knowledge mortality (Law 5)', () => {
    const engine = new SimulationEngine({ seed: 42 });
    engine.step(360 * 25);
    const agents = engine.getInternalAgents();
    const living = agents.filter((a) => a.alive);
    expect(living.length).toBeGreaterThan(0);
    const target = living[0]!;
    const created = recordKnowledgeOutcome([], {
      action: 'gather',
      inputSignature: {
        primary: { material: 'food', propertyBand: 1, quantityBand: 1 },
        secondary: null,
      },
      context: {
        biomeClass: 'any',
        moistureBand: 1,
        fertilityBand: 1,
        seasonMask: 1,
      },
      expectedDelta: 0.25,
      observedDelta: 0.3,
      success: true,
      origin: 'self_experiment',
      tick: 1,
    });
    const uniqueKey = `${created.entries[0]!.methodKey}_law5_unique`;
    created.entries[0]!.methodKey = uniqueKey;
    target.knowledge = created.entries;
    expect(engine.getShadowLivingMethodKeys()).toContain(uniqueKey);
    target.alive = false;
    expect(engine.getShadowLivingMethodKeys()).not.toContain(uniqueKey);
  });

  it('5. Full M5.1 rewind byte-identity (Seed 303)', () => {
    const engine = new SimulationEngine({ seed: 303 });
    engine.step(360 * 25);
    const snapBefore = JSON.stringify(engine.getSnapshot());
    const eventsBefore = JSON.stringify(engine.getEvents());
    const shadowBefore = JSON.stringify(engine.getShadowStateDigest());
    const ok = engine.rewindToYear(12);
    expect(ok).toBe(true);
    engine.step(360 * 13);
    expect(JSON.stringify(engine.getSnapshot())).toBe(snapBefore);
    expect(JSON.stringify(engine.getEvents())).toBe(eventsBefore);
    expect(JSON.stringify(engine.getShadowStateDigest())).toBe(shadowBefore);
  });

  it('6. 100-year keyframe footprint, conservation and runtime', () => {
    for (const seed of [42, 303]) {
      const started = Date.now();
      const engine = new SimulationEngine({ seed });
      engine.step(360 * 100);
      const elapsedMs = Date.now() - started;
      const snapshot = engine.getSnapshot();
      const livingCount = snapshot.agents.filter((a) => a.alive).length;
      const peakPop = Math.max(
        ...snapshot.telemetry.map((t) => t.population),
        0
      );
      const conservation = engine.getMultiResourceConservationTotals();
      expect(livingCount).toBeLessThanOrEqual(250);
      expect(elapsedMs).toBeLessThan(35000);
      expect(conservation.tools.delta).toBe(0);
      expect(Math.abs(conservation.food.delta)).toBeLessThan(1e-6);
      expect(Math.abs(conservation.wood.delta)).toBeLessThan(1e-6);
      expect(Math.abs(conservation.stone.delta)).toBeLessThan(1e-6);
      expect(Math.abs(conservation.seeds.delta)).toBeLessThan(1e-6);
      for (const agent of engine.getInternalAgents()) {
        for (const entry of agent.knowledge ?? []) {
          expect(Number.isFinite(entry.confidence)).toBe(true);
          expect(Number.isFinite(entry.strength)).toBe(true);
          expect(Number.isFinite(entry.expectedDelta)).toBe(true);
          expect(Number.isFinite(entry.observed.meanDelta)).toBe(true);
          expect(Number.isFinite(entry.observed.m2)).toBe(true);
        }
        for (const artifact of agent.artifacts ?? []) {
          for (const value of Object.values(artifact.properties)) {
            expect(Number.isFinite(value)).toBe(true);
          }
        }
      }
      const stats = engine.getKeyframeStats();
      // @ts-ignore
      console.log(
        `M5.1 100y seed=${seed} keyframes=${stats.count} totalMB=${(
          stats.totalEstimatedJsonBytes /
          1024 /
          1024
        ).toFixed(3)} maxKeyframeKB=${(stats.maxKeyframeBytes / 1024).toFixed(
          2
        )} avgShadowBytesPerAgent=${stats.avgAgentShadowBytes.toFixed(
          1
        )} living=${livingCount} peakPop=${peakPop} elapsedMs=${elapsedMs.toFixed(
          0
        )} conservationOk=true`
      );
    }
  });

  it('7. M5.1 regressions: verified guard, alive guard, scaled durability, and property-based artifact selection', () => {
    const engine = new SimulationEngine({ seed: 42 });
    const agents = engine.getInternalAgents();
    const learner = agents[0]!;
    const teacher = agents[1]!;

    // 1. Verified-entry guard & alive guard in applyShadowTransmission
    const sig = {
      primary: { material: 'food', propertyBand: 1 as const, quantityBand: 1 as const },
      secondary: null,
    };
    const ctx = {
      biomeClass: 'wet_lowland' as const,
      moistureBand: 1 as const,
      fertilityBand: 1 as const,
      seasonMask: 1,
    };
    const verifiedRes = recordKnowledgeOutcome([], {
      action: 'gather',
      inputSignature: sig,
      context: ctx,
      expectedDelta: 0.25,
      observedDelta: 0.3,
      success: true,
      origin: 'self_experiment',
      tick: 1,
    });
    verifiedRes.entries[0]!.independentlyVerified = true;
    verifiedRes.entries[0]!.confidence = 0.2;
    learner.knowledge = verifiedRes.entries;

    const teacherRes = recordKnowledgeOutcome([], {
      action: 'gather',
      inputSignature: sig,
      context: ctx,
      expectedDelta: 0.25,
      observedDelta: 0.3,
      success: true,
      origin: 'self_experiment',
      tick: 1,
    });
    teacherRes.entries[0]!.confidence = 0.95;
    teacherRes.entries[0]!.strength = 1.0;
    teacher.knowledge = teacherRes.entries;
    learner.trust[teacher.id] = 0.9;

    const callTransmit = (lId: string, tId: string) =>
      (
        engine as unknown as {
          applyShadowTransmission(learnerId: string, teacherId: string): void;
        }
      ).applyShadowTransmission(lId, tId);

    // Unverified taught copy must NOT overwrite verified entry even with higher confidence
    callTransmit(learner.id, teacher.id);
    expect(learner.knowledge[0]!.independentlyVerified).toBe(true);
    expect(learner.knowledge[0]!.origin).toBe('self_experiment');
    expect(learner.knowledge[0]!.confidence).toBeCloseTo(0.2, 6);

    // Dead teacher or learner must be safely skipped
    const deadKey = `${teacherRes.entries[0]!.methodKey}_dead_only`;
    teacherRes.entries[0]!.methodKey = deadKey;
    teacher.alive = false;
    callTransmit(learner.id, teacher.id);
    expect(learner.knowledge.some((e) => e.methodKey === deadKey)).toBe(false);

    // 2. Scaled shadow artifact durability stays in [0, maxDurability]
    const engDur = new SimulationEngine({ seed: 303 });
    engDur.step(360 * 5);
    for (const a of engDur.getInternalAgents()) {
      for (const art of a.artifacts ?? []) {
        expect(art.durability).toBeGreaterThanOrEqual(0);
        expect(art.durability).toBeLessThanOrEqual(art.maxDurability + 1e-9);
      }
    }

    // 3. Property-based artifact selection ignores array order
    const lightForager = {
      id: 'art_light',
      inputMassBreakdown: { wood: 1 },
      properties: {
        hardness: 0.2,
        edge: 0.9,
        rigidity: 0.3,
        mass: 0.1,
        durability: 0.5,
        workability: 0.8,
        perishability: 0,
        nutrition: 0,
        seedViability: 0,
        insulation: 0.2,
      },
      durability: 10,
      maxDurability: 10,
      createdTick: 0,
    };
    const heavyDigger = {
      id: 'art_heavy',
      inputMassBreakdown: { wood: 1, stone: 1 },
      properties: {
        hardness: 0.95,
        edge: 0.4,
        rigidity: 0.95,
        mass: 0.85,
        durability: 0.9,
        workability: 0.4,
        perishability: 0,
        nutrition: 0,
        seedViability: 0,
        insulation: 0.1,
      },
      durability: 10,
      maxDurability: 10,
      createdTick: 0,
    };

    expect(selectBestArtifactByProperty([lightForager, heavyDigger], 'tend_plot')?.id).toBe(
      'art_heavy'
    );
    expect(selectBestArtifactByProperty([heavyDigger, lightForager], 'tend_plot')?.id).toBe(
      'art_heavy'
    );
    expect(selectBestArtifactByProperty([heavyDigger, lightForager], 'forage')?.id).toBe(
      'art_light'
    );
    expect(selectBestArtifactByProperty([lightForager, heavyDigger], 'forage')?.id).toBe(
      'art_light'
    );
  });
});
