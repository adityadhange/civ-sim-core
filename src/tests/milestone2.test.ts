import { describe, expect, it } from 'vitest';
import {
  createAgent,
  SKILL_WINTER_CACHING,
} from '../sim/agents/agent.js';
import {
  decayMemories,
  MAX_MEMORY_ENTRIES,
  recordMemory,
  type MemoryEntry,
} from '../sim/agents/memory.js';
import { getActiveKnowledgeTypes } from '../sim/emergence/emergence.js';
import { SimulationEngine } from '../sim/index.js';
import { resolveLocalInteractions } from '../sim/interactions/interactions.js';
import { createPRNG } from '../sim/prng.js';
import { createWorld } from '../sim/world/world.js';

const TICKS_PER_YEAR = 360;
const TEN_SEEDS = [101, 202, 303, 404, 505, 606, 707, 808, 909, 1010];

describe('Milestone 2 Verification Suite', () => {
  it('1. Bounded Memory & Decay: agents never exceed 30 entries and unreinforced memories decay & evict', () => {
    // Direct unit check on decay & capacity eviction
    let seq = 1;
    const nextId = () => `m_${seq++}`;
    let memories: MemoryEntry[] = [];
    for (let i = 0; i < 45; i++) {
      recordMemory(
        memories,
        { kind: 'resource_site', tick: i, x: i, y: 0, valence: 0.8 },
        nextId
      );
      expect(memories.length).toBeLessThanOrEqual(MAX_MEMORY_ENTRIES);
    }
    expect(memories.length).toBe(MAX_MEMORY_ENTRIES);

    // Decay 250 steps -> strength * 0.985^250 < 0.05 -> all evicted
    for (let d = 0; d < 250; d++) {
      memories = decayMemories(memories);
    }
    expect(memories.length).toBe(0);

    // Full 5-year simulation check
    const engine = new SimulationEngine({ seed: 42 });
    for (let t = 0; t < TICKS_PER_YEAR * 5; t += 30) {
      engine.step(30);
      const snap = engine.getSnapshot();
      for (const agent of snap.agents) {
        if (agent.alive) {
          expect(agent.memoryCount).toBeLessThanOrEqual(MAX_MEMORY_ENTRIES);
        }
      }
    }
  }, 30000);

  it('2. Social Divergence: high-trust kin share more than low-trust strangers, and theft drops victim & witness trust', () => {
    const prng = createPRNG(12345);
    const world = createWorld(16, 16, 12345, prng);
    // Clear food on tile (5,5) to force scarcity
    const centerTile = world.tiles[5 * 16 + 5]!;
    centerTile.biome = 'grassland';
    centerTile.foodStock = 0;

    let highTrustShares = 0;
    let lowTrustShares = 0;
    let memSeq = 1;
    let agSeq = 100;

    for (let trial = 0; trial < 40; trial++) {
      const giverHigh = createAgent('giver_h', 5, 5, prng);
      giverHigh.inventoryFood = 5.0;
      giverHigh.traits.cooperation = 0.7;
      giverHigh.trust['recv_h'] = 0.6;

      const recvHigh = createAgent('recv_h', 5, 5, prng);
      recvHigh.hunger = 75;
      recvHigh.inventoryFood = 0.5;

      const evtsHigh = resolveLocalInteractions(
        [giverHigh, recvHigh],
        world,
        trial,
        prng,
        () => `a_${agSeq++}`,
        () => `m_${memSeq++}`,
        TICKS_PER_YEAR
      );
      highTrustShares += evtsHigh.filter((e) => e.type === 'trade').length;

      const giverLow = createAgent('giver_l', 5, 5, prng);
      giverLow.inventoryFood = 5.0;
      giverLow.traits.cooperation = 0.7;
      giverLow.trust['recv_l'] = -0.5;

      const recvLow = createAgent('recv_l', 5, 5, prng);
      recvLow.hunger = 75;
      recvLow.inventoryFood = 0.5;

      const evtsLow = resolveLocalInteractions(
        [giverLow, recvLow],
        world,
        trial,
        prng,
        () => `a_${agSeq++}`,
        () => `m_${memSeq++}`,
        TICKS_PER_YEAR
      );
      lowTrustShares += evtsLow.filter((e) => e.type === 'trade').length;
    }

    expect(highTrustShares).toBeGreaterThan(lowTrustShares);

    // Theft trust drop verification for victim (-0.60) and witness (-0.30)
    let observedTheft = false;
    for (let attempt = 0; attempt < 50 && !observedTheft; attempt++) {
      const thief = createAgent('thief', 5, 5, prng);
      thief.hunger = 95;
      thief.inventoryFood = 0;
      thief.traits.aggression = 0.95;
      thief.traits.riskTolerance = 0.95;
      thief.trust['victim'] = -0.8;

      const victim = createAgent('victim', 5, 5, prng);
      victim.inventoryFood = 4.0;
      victim.hunger = 10;
      victim.traits.cooperation = 0.05;
      victim.trust['thief'] = 0.2;

      const witness = createAgent('witness', 6, 5, prng);
      witness.hunger = 10;
      witness.inventoryFood = 0.5;
      witness.trust['thief'] = 0.2;

      const evts = resolveLocalInteractions(
        [thief, victim, witness],
        world,
        100 + attempt,
        prng,
        () => `a_${agSeq++}`,
        () => `m_${memSeq++}`,
        TICKS_PER_YEAR
      );

      if (evts.some((e) => e.type === 'conflict')) {
        observedTheft = true;
        expect(victim.trust['thief']).toBeCloseTo(-0.4, 5);
        expect(witness.trust['thief']).toBeCloseTo(-0.1, 5);
      }
    }
    expect(observedTheft).toBe(true);
  });

  it('3. Knowledge Mortality (Strict): killing all carriers of winter_caching removes it from living agents & telemetry', () => {
    const engine = new SimulationEngine({ seed: 42 });
    const internals = engine.getInternalAgents();

    // Seed winter_caching on first 3 founders only
    const carriers = internals.slice(0, 3);
    for (const c of carriers) {
      if (!c.knownDiscoveries.includes(SKILL_WINTER_CACHING)) {
        c.knownDiscoveries.push(SKILL_WINTER_CACHING);
      }
    }
    expect(getActiveKnowledgeTypes(internals)).toContain(SKILL_WINTER_CACHING);

    // Kill all carriers while remaining agents survive
    for (const c of carriers) {
      c.alive = false;
      c.health = 0;
      c.deathCause = 'starvation';
    }

    // Step 1 season so telemetry records updated activeKnowledgeTypes
    engine.step(90);
    const snap = engine.getSnapshot();
    const living = snap.agents.filter((a) => a.alive);
    expect(living.length).toBeGreaterThan(0);

    // Ensure no surviving carrier holds winter_caching unless independently rediscovered?
    // Verify immediate disappearance right after carrier death:
    const postDeathLiving = internals.filter(
      (a) => a.alive && a.knownDiscoveries.includes(SKILL_WINTER_CACHING)
    );
    // Check telemetry immediately after death on a fresh engine too
    const fresh = new SimulationEngine({ seed: 99 });
    const freshInternals = fresh.getInternalAgents();
    freshInternals[0]!.knownDiscoveries.push(SKILL_WINTER_CACHING);
    expect(getActiveKnowledgeTypes(freshInternals)).toContain(SKILL_WINTER_CACHING);
    freshInternals[0]!.alive = false;
    freshInternals[0]!.health = 0;
    fresh.step(1);

    const active = getActiveKnowledgeTypes(fresh.getInternalAgents());
    expect(active).not.toContain(SKILL_WINTER_CACHING);
    expect(
      fresh
        .getSnapshot()
        .agents.filter((a) => a.alive)
        .every((a) => !a.knownDiscoveries.includes(SKILL_WINTER_CACHING))
    ).toBe(true);
  });

  it('4. Generational Continuity & Conservation: 25 years across 10 seeds produces gen >= 2 with valid traits & conservation', () => {
    let survivingRuns = 0;
    let gen2Runs = 0;

    for (const seed of TEN_SEEDS) {
      const engine = new SimulationEngine({ seed });
      engine.step(TICKS_PER_YEAR * 25);

      const snap = engine.getSnapshot();
      const living = snap.agents.filter((a) => a.alive);
      if (living.length > 0) {
        survivingRuns += 1;
        if (snap.agents.some((a) => a.generation >= 2)) {
          gen2Runs += 1;
        }
      }

      for (const a of snap.agents) {
        expect(Number.isFinite(a.hunger)).toBe(true);
        expect(Number.isFinite(a.health)).toBe(true);
        expect(Number.isFinite(a.energy)).toBe(true);
        expect(Number.isFinite(a.inventoryFood)).toBe(true);
        expect(a.traits.curiosity).toBeGreaterThanOrEqual(0);
        expect(a.traits.curiosity).toBeLessThanOrEqual(1);
        expect(a.traits.cooperation).toBeGreaterThanOrEqual(0);
        expect(a.traits.cooperation).toBeLessThanOrEqual(1);
        expect(a.traits.aggression).toBeGreaterThanOrEqual(0);
        expect(a.traits.aggression).toBeLessThanOrEqual(1);
        expect(a.traits.riskTolerance).toBeGreaterThanOrEqual(0);
        expect(a.traits.riskTolerance).toBeLessThanOrEqual(1);

        if (a.generation >= 2) {
          expect(a.parentIds.length).toBe(2);
        }
      }

      const { ledger, worldFood, agentFood } = engine.getResourceConservationTotals();
      const expected =
        ledger.initialFood +
        ledger.regeneratedFood -
        ledger.consumedFood -
        ledger.decayedFood;
      expect(Math.abs(worldFood + agentFood - expected)).toBeLessThan(1e-6);
    }

    expect(survivingRuns).toBeGreaterThan(0);
    expect(gen2Runs / survivingRuns).toBeGreaterThanOrEqual(0.5);
  }, 60000);

  it('5. Rewind Byte-Identity: rewindToYear(10) and replay to Year 20 is byte-identical to straight run', () => {
    const engine = new SimulationEngine({ seed: 42 });
    engine.step(TICKS_PER_YEAR * 20);

    const originalSnapJson = JSON.stringify(engine.getSnapshot());
    const originalEventsJson = JSON.stringify(engine.getEvents());

    expect(engine.rewindToYear(10)).toBe(true);
    engine.step(TICKS_PER_YEAR * 10);

    expect(JSON.stringify(engine.getSnapshot())).toBe(originalSnapJson);
    expect(JSON.stringify(engine.getEvents())).toBe(originalEventsJson);
  }, 30000);
});
