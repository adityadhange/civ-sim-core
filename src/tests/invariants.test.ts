import { describe, expect, it } from 'vitest';
import { SimulationEngine } from '../sim/index.js';

const TEN_SEEDS = [101, 202, 303, 404, 505, 606, 707, 808, 909, 1010];
const TWENTY_SEEDS = [
  11, 22, 33, 44, 55, 66, 77, 88, 99, 110,
  121, 132, 143, 154, 165, 176, 187, 198, 209, 220,
];

const TICKS_PER_YEAR = 360;

describe('Simulation Invariants', () => {
  it('1. Determinism Law: identical config and seed produce byte-identical snapshots and event logs over 10 years', () => {
    for (const seed of TEN_SEEDS) {
      const a = new SimulationEngine({ seed, width: 48, height: 32, initialFounders: 12, ticksPerSeason: 90 });
      const b = new SimulationEngine({ seed, width: 48, height: 32, initialFounders: 12, ticksPerSeason: 90 });

      a.step(TICKS_PER_YEAR * 10);
      b.step(TICKS_PER_YEAR * 10);

      expect(a.exportStateJson()).toBe(b.exportStateJson());
      expect(JSON.stringify(a.getEvents())).toBe(JSON.stringify(b.getEvents()));
    }
  }, 30000);

  it('1b. Rewind & Replay Determinism: rewinding to Year 3 and stepping to Year 6 matches straight run', () => {
    const straight = new SimulationEngine({ seed: 777 });
    straight.step(TICKS_PER_YEAR * 6);

    const rewound = new SimulationEngine({ seed: 777 });
    rewound.step(TICKS_PER_YEAR * 6);
    expect(rewound.rewindToYear(3)).toBe(true);
    rewound.step(TICKS_PER_YEAR * 3);

    expect(rewound.exportStateJson()).toBe(straight.exportStateJson());
  });

  it('2. Numerical Integrity Law: no NaN, Infinity, or out-of-bounds values across 10 seeds', () => {
    for (const seed of TEN_SEEDS) {
      const engine = new SimulationEngine({ seed });
      engine.step(TICKS_PER_YEAR * 10);
      const snap = engine.getSnapshot();

      for (const agent of snap.agents) {
        expect(Number.isFinite(agent.hunger)).toBe(true);
        expect(agent.hunger).toBeGreaterThanOrEqual(0);
        expect(agent.hunger).toBeLessThanOrEqual(100);

        expect(Number.isFinite(agent.health)).toBe(true);
        expect(agent.health).toBeGreaterThanOrEqual(0);
        expect(agent.health).toBeLessThanOrEqual(100);

        expect(Number.isFinite(agent.energy)).toBe(true);
        expect(agent.energy).toBeGreaterThanOrEqual(0);
        expect(agent.energy).toBeLessThanOrEqual(100);

        expect(Number.isFinite(agent.ageYears)).toBe(true);
        expect(agent.ageYears).toBeGreaterThanOrEqual(0);

        expect(Number.isFinite(agent.inventoryFood)).toBe(true);
        expect(agent.inventoryFood).toBeGreaterThanOrEqual(0);
      }

      for (const tile of snap.tiles) {
        expect(Number.isFinite(tile.foodStock)).toBe(true);
        expect(tile.foodStock).toBeGreaterThanOrEqual(0);
        expect(tile.foodStock).toBeLessThanOrEqual(tile.maxFoodStock + 1e-6);

        expect(Number.isFinite(tile.woodStock)).toBe(true);
        expect(tile.woodStock).toBeGreaterThanOrEqual(0);

        expect(Number.isFinite(tile.stoneStock)).toBe(true);
        expect(tile.stoneStock).toBeGreaterThanOrEqual(0);
      }
    }
  }, 30000);

  it('3. Resource Conservation Law: total food matches Initial + Regen - Consumed - Decayed across 10 seeds', () => {
    for (const seed of TEN_SEEDS) {
      const engine = new SimulationEngine({ seed });
      engine.step(TICKS_PER_YEAR * 10);

      const { ledger, worldFood, agentFood } = engine.getResourceConservationTotals();
      const expected =
        ledger.initialFood +
        ledger.regeneratedFood -
        ledger.consumedFood -
        ledger.decayedFood;
      const actual = worldFood + agentFood;

      expect(Math.abs(actual - expected)).toBeLessThan(1e-6);
    }
  }, 30000);

  it('4. Non-Trivial Survival Envelope: 50%-85% of 20 seeds survive to Year 10', () => {
    let survivedCount = 0;
    for (const seed of TWENTY_SEEDS) {
      const engine = new SimulationEngine({ seed, initialFounders: 12 });
      engine.step(TICKS_PER_YEAR * 10);
      const living = engine.getSnapshot().agents.filter((a) => a.alive).length;
      if (living > 0) survivedCount += 1;
    }

    const rate = survivedCount / TWENTY_SEEDS.length;
    expect(rate).toBeGreaterThanOrEqual(0.5);
    expect(rate).toBeLessThanOrEqual(0.85);
  }, 30000);

  it('5. Event Traceability Law: every event includes tick, year, season, location, actorIds, and non-empty cause', () => {
    const engine = new SimulationEngine({ seed: 42 });
    engine.applyCatalyst('harsh_winter');
    engine.step(TICKS_PER_YEAR * 5);

    const events = engine.getEvents();
    expect(events.length).toBeGreaterThan(0);

    for (const evt of events) {
      expect(typeof evt.tick).toBe('number');
      expect(typeof evt.year).toBe('number');
      expect(['spring', 'summer', 'autumn', 'winter']).toContain(evt.season);
      expect(typeof evt.location.x).toBe('number');
      expect(typeof evt.location.y).toBe('number');
      expect(Array.isArray(evt.actorIds)).toBe(true);
      expect(evt.cause.trim().length).toBeGreaterThan(0);
    }
  });
});
