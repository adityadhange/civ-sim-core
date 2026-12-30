import { describe, expect, it } from 'vitest';
import {
  createAgent,
  stepAgentBiologyAndUtility,
} from '../sim/agents/agent.js';
import { applyToolWear } from '../sim/agents/tools.js';
import { SimulationEngine } from '../sim/index.js';
import { tryExecuteBilateralBarter } from '../sim/interactions/barter.js';
import { createPRNG } from '../sim/prng.js';
import {
  biomeBaseFertility,
  createWorld,
  recomputeTileMaxFoodStock,
  stepWorldEcology,
} from '../sim/world/world.js';

const TICKS_PER_YEAR = 360;
const TEN_SEEDS = [101, 202, 303, 404, 505, 606, 707, 808, 909, 1010];

describe('Milestone 3 Verification Suite', () => {
  it('1. Multi-Resource Conservation (10 Seeds x 25 Years): food, wood, stone, seeds, and tools conserve exactly', () => {
    for (const seed of TEN_SEEDS) {
      const engine = new SimulationEngine({ seed });
      engine.step(TICKS_PER_YEAR * 25);

      const totals = engine.getMultiResourceConservationTotals();
      expect(Math.abs(totals.food.delta)).toBeLessThan(1e-6);
      expect(Math.abs(totals.wood.delta)).toBeLessThan(1e-6);
      expect(Math.abs(totals.stone.delta)).toBeLessThan(1e-6);
      expect(Math.abs(totals.seeds.delta)).toBeLessThan(1e-6);
      expect(totals.tools.delta).toBe(0);

      const snap = engine.getSnapshot();
      for (const tile of snap.tiles) {
        expect(Number.isFinite(tile.plantedSeeds)).toBe(true);
        expect(Number.isFinite(tile.cultivation)).toBe(true);
        expect(Number.isFinite(tile.soilFertility)).toBe(true);
        expect(tile.foodStock).toBeLessThanOrEqual(tile.maxFoodStock + 1e-6);
        expect(tile.plantedSeeds).toBeGreaterThanOrEqual(0);
        expect(tile.cultivation).toBeGreaterThanOrEqual(0);
        expect(tile.cultivation).toBeLessThanOrEqual(1 + 1e-6);
      }

      for (const agent of snap.agents) {
        expect(Number.isFinite(agent.inventoryWood)).toBe(true);
        expect(Number.isFinite(agent.inventoryStone)).toBe(true);
        expect(Number.isFinite(agent.avgToolDurability)).toBe(true);
        expect(Number.isFinite(agent.skills.foraging)).toBe(true);
        expect(Number.isFinite(agent.skills.woodcutting)).toBe(true);
        expect(Number.isFinite(agent.skills.mining)).toBe(true);
        expect(Number.isFinite(agent.skills.crafting)).toBe(true);
        expect(Number.isFinite(agent.skills.farming)).toBe(true);
      }
    }
  }, 60000);

  it('2. Emergent Agriculture & Soil Feedback: germination boosts cultivation/cap, heavy cropping exhausts soil, fallow recovers it', () => {
    const prng = createPRNG(555);
    const world = createWorld(8, 8, 555, prng);
    const tile = world.tiles[2 * 8 + 2]!;
    tile.biome = 'river_valley';
    tile.baseMaxFoodStock = 20;
    tile.maxFoodStock = 20;
    tile.foodStock = 10;
    tile.soilFertility = biomeBaseFertility('river_valley');
    tile.cultivation = 0;
    tile.plantedSeeds = 0.6;
    world.ledger.seedsDropped += 0.6;

    const initialMax = tile.maxFoodStock;
    for (let i = 0; i < 60; i++) {
      stepWorldEcology(world, 'spring');
    }
    expect(tile.cultivation).toBeGreaterThan(0);
    expect(tile.maxFoodStock).toBeGreaterThan(initialMax);
    expect(world.ledger.seedsSprouted).toBeGreaterThan(0);

    // Soil exhaustion under sustained cultivation
    tile.cultivation = 0.9;
    const preDepletionSoil = tile.soilFertility;
    for (let i = 0; i < 300; i++) {
      stepWorldEcology(world, 'summer');
    }
    const depletedSoil = tile.soilFertility;
    expect(depletedSoil).toBeLessThan(preDepletionSoil);

    // Fallow recovery
    tile.cultivation = 0;
    for (let i = 0; i < 300; i++) {
      stepWorldEcology(world, 'spring');
    }
    expect(tile.soilFertility).toBeGreaterThan(depletedSoil);

    // Natural multi-seed emergence check over 30 years
    let anyCultivated = false;
    for (const seed of TEN_SEEDS) {
      const engine = new SimulationEngine({ seed });
      engine.step(TICKS_PER_YEAR * 30);
      const snap = engine.getSnapshot();
      const maxCult = snap.telemetry.reduce(
        (m, p) => Math.max(m, p.cultivatedTilesCount),
        0
      );
      if (maxCult > 0) {
        anyCultivated = true;
        break;
      }
    }
    expect(anyCultivated).toBe(true);
  }, 60000);

  it('3. Tool Crafting & Wear: crafting deducts materials into ledger and wear removes broken tools', () => {
    const prng = createPRNG(808);
    const world = createWorld(10, 10, 808, prng);
    const tile = world.tiles[5 * 10 + 5]!;
    tile.biome = 'grassland';
    tile.baseMaxFoodStock = 12;
    tile.maxFoodStock = 12;
    tile.foodStock = 4;
    tile.soilFertility = biomeBaseFertility('grassland');
    recomputeTileMaxFoodStock(tile, world.ledger);

    const agent = createAgent('crafter_1', 5, 5, prng);
    agent.hunger = 10;
    agent.energy = 95;
    agent.inventoryFood = 4.5;
    agent.inventoryWood = 1.0;
    agent.inventoryStone = 0.8;
    agent.tools = [];

    const outcome = stepAgentBiologyAndUtility(
      agent,
      world,
      'spring',
      1,
      TICKS_PER_YEAR,
      prng,
      () => 'm_1',
      () => 'tool_1'
    );

    expect(outcome.craftedTool).toBeDefined();
    expect(agent.tools.length).toBe(1);
    expect(world.ledger.consumedWood).toBeGreaterThan(0);
    expect(world.ledger.consumedWood + agent.inventoryWood).toBeCloseTo(1.0, 6);
    expect(world.ledger.consumedStone + agent.inventoryStone).toBeCloseTo(0.8, 6);

    const tool = agent.tools[0]!;
    let broke = false;
    for (let i = 0; i < 350 && !broke; i++) {
      const res = applyToolWear(agent.tools, tool, agent.skills.crafting);
      if (res.broke) broke = true;
    }
    expect(broke).toBe(true);
    expect(agent.tools.length).toBe(0);
  });

  it('4. Skill Specialization: 30-year surviving populations diverge in skills without role labels', () => {
    let sawSpecialization = false;
    for (const seed of [42, 303, 404, 606, 808]) {
      const engine = new SimulationEngine({ seed });
      engine.step(TICKS_PER_YEAR * 30);
      const snap = engine.getSnapshot();
      const living = snap.agents.filter((a) => a.alive);
      if (living.length >= 4) {
        const last = snap.telemetry[snap.telemetry.length - 1]!;
        if (last.specializationIndex > 0.05) {
          sawSpecialization = true;
          break;
        }
      }
    }
    expect(sawSpecialization).toBe(true);
  }, 60000);

  it('5. Subjective Marginal Utility Barter: complementary pair trades atomically; symmetric pair never trades; natural runs barter', () => {
    const prng = createPRNG(999);

    // Complementary pair
    const a = createAgent('comp_a', 2, 2, prng);
    a.hunger = 80;
    a.inventoryFood = 0.2;
    a.inventoryWood = 4.0;
    a.inventoryStone = 0;
    a.tools = [];
    a.skills.crafting = 0.1;

    const b = createAgent('comp_b', 2, 2, prng);
    b.hunger = 10;
    b.inventoryFood = 6.0;
    b.inventoryWood = 0.0;
    b.inventoryStone = 0;
    b.tools = [];
    b.skills.crafting = 0.3;

    const foodBefore = a.inventoryFood + b.inventoryFood;
    const woodBefore = a.inventoryWood + b.inventoryWood;
    const swap = tryExecuteBilateralBarter(a, b, 'spring');
    expect(swap).not.toBeNull();
    expect(swap!.gainA).toBeGreaterThan(0.05);
    expect(swap!.gainB).toBeGreaterThan(0.05);
    expect(a.inventoryFood + b.inventoryFood).toBeCloseTo(foodBefore, 6);
    expect(a.inventoryWood + b.inventoryWood).toBeCloseTo(woodBefore, 6);

    // Symmetric pair
    const c = createAgent('sym_c', 2, 2, prng);
    const d = createAgent('sym_d', 2, 2, prng);
    c.hunger = 40;
    d.hunger = 40;
    c.inventoryFood = 3.0;
    d.inventoryFood = 3.0;
    c.inventoryWood = 2.0;
    d.inventoryWood = 2.0;
    c.inventoryStone = 1.0;
    d.inventoryStone = 1.0;
    c.skills = { foraging: 0.2, woodcutting: 0.2, mining: 0.2, crafting: 0.2, farming: 0.2 };
    d.skills = { foraging: 0.2, woodcutting: 0.2, mining: 0.2, crafting: 0.2, farming: 0.2 };
    expect(tryExecuteBilateralBarter(c, d, 'summer')).toBeNull();

    // Natural multi-seed barter emergence over 30 years
    let anyBarter = false;
    for (const seed of TEN_SEEDS) {
      const engine = new SimulationEngine({ seed });
      engine.step(TICKS_PER_YEAR * 30);
      const last = engine.getSnapshot().telemetry.at(-1);
      if (last && last.barterTradesCount > 0) {
        anyBarter = true;
        break;
      }
    }
    expect(anyBarter).toBe(true);
  }, 60000);

  it('6. Rewind Byte-Identity (v0.3 State): rewindToYear(12) and replay to Year 25 is byte-identical', () => {
    const engine = new SimulationEngine({ seed: 42 });
    engine.step(TICKS_PER_YEAR * 25);

    const originalSnap = JSON.stringify(engine.getSnapshot());
    const originalEvents = JSON.stringify(engine.getEvents());

    expect(engine.rewindToYear(12)).toBe(true);
    engine.step(TICKS_PER_YEAR * 13);

    expect(JSON.stringify(engine.getSnapshot())).toBe(originalSnap);
    expect(JSON.stringify(engine.getEvents())).toBe(originalEvents);
  }, 45000);

  it('7. 100-Year Carrying-Capacity Sanity Check: seeds 42 and 303 stay bounded with zero NaN', () => {
    for (const seed of [42, 303]) {
      const started = Date.now();
      const engine = new SimulationEngine({ seed });
      engine.step(TICKS_PER_YEAR * 100);
      const elapsedMs = Date.now() - started;

      const snap = engine.getSnapshot();
      const living = snap.agents.filter((a) => a.alive);
      expect(living.length).toBeLessThanOrEqual(250);
      expect(elapsedMs).toBeLessThan(30000);

      for (const a of living) {
        expect(Number.isFinite(a.health)).toBe(true);
        expect(Number.isFinite(a.inventoryFood)).toBe(true);
        expect(Number.isFinite(a.inventoryWood)).toBe(true);
        expect(Number.isFinite(a.inventoryStone)).toBe(true);
      }

      const totals = engine.getMultiResourceConservationTotals();
      expect(Math.abs(totals.food.delta)).toBeLessThan(1e-5);
      expect(Math.abs(totals.wood.delta)).toBeLessThan(1e-5);
      expect(Math.abs(totals.stone.delta)).toBeLessThan(1e-5);
      expect(Math.abs(totals.seeds.delta)).toBeLessThan(1e-5);
      expect(totals.tools.delta).toBe(0);
    }
  }, 90000);
});
