import { describe, expect, it } from 'vitest';
import {
  createAgent,
  stepAgentBiologyAndUtility,
  updateAgentMemoryFromPerception,
  type AgentState,
} from '../sim/agents/agent.js';
import {
  MAX_MEMORY_ENTRIES,
  recordMemory,
} from '../sim/agents/memory.js';
import { derivePrimaryFocus } from '../sim/agents/skills.js';
import { SimulationEngine } from '../sim/index.js';
import {
  deriveSettlementClusters,
  trackSettlementClusters,
} from '../sim/emergence/emergence.js';
import { tryExecuteBilateralBarter } from '../sim/interactions/barter.js';
import { resolveLocalInteractions } from '../sim/interactions/interactions.js';
import { isOstracizedBy } from '../sim/interactions/norms.js';
import { createPRNG } from '../sim/prng.js';
import {
  biomeBaseFertility,
  createWorld,
  isFertileBiome,
  MAX_TILE_CACHE_FOOD,
  stepWorldEcology,
} from '../sim/world/world.js';

const TICKS_PER_YEAR = 360;
const TEN_SEEDS = [101, 202, 303, 404, 505, 606, 707, 808, 909, 1010];

function makeFertileTile(world: ReturnType<typeof createWorld>) {
  let tile = world.tiles.find((t) => isFertileBiome(t.biome));
  if (!tile) {
    tile = world.tiles[0]!;
    tile.biome = 'grassland';
    tile.baseMaxFoodStock = 18;
    tile.maxFoodStock = 18;
    tile.soilFertility = biomeBaseFertility('grassland');
  }
  tile.biome = 'grassland';
  tile.baseMaxFoodStock = Math.max(tile.baseMaxFoodStock, 18);
  tile.soilFertility = biomeBaseFertility('grassland');
  tile.maxFoodStock = 18;
  tile.cultivation = 0.6;
  tile.foodStock = 6;
  tile.cachedFood = 3.0;
  tile.markerStrength = 0.8;
  tile.markerAgentId = 'owner';
  return tile;
}

describe('Milestone 4 Verification Suite', () => {
  it('1. Multi-Resource Conservation with Caches (10 Seeds x 25 Years)', () => {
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
      expect(Array.isArray(snap.settlements)).toBe(true);
      for (const tile of snap.tiles) {
        for (const key of [
          'cachedFood',
          'cachedWood',
          'cachedStone',
          'markerStrength',
        ] as const) {
          expect(Number.isFinite(tile[key])).toBe(true);
        }
        expect(tile.foodStock).toBeLessThanOrEqual(tile.maxFoodStock + 1e-6);
        expect(tile.cachedFood).toBeGreaterThanOrEqual(0);
        expect(tile.cachedFood).toBeLessThanOrEqual(MAX_TILE_CACHE_FOOD + 1e-6);
        expect(tile.markerStrength).toBeGreaterThanOrEqual(0);
        expect(tile.markerStrength).toBeLessThanOrEqual(1 + 1e-6);
      }
      for (const agent of snap.agents) {
        expect(Number.isFinite(agent.normRespect)).toBe(true);
        expect(Number.isFinite(agent.recentBarterFailures)).toBe(true);
        expect(Number.isFinite(agent.goodLiquidity.food)).toBe(true);
        expect(Number.isFinite(agent.goodLiquidity.wood)).toBe(true);
        expect(Number.isFinite(agent.goodLiquidity.stone)).toBe(true);
        expect(agent.normRespect).toBeGreaterThanOrEqual(0);
        expect(agent.normRespect).toBeLessThanOrEqual(1);
      }
      for (const s of snap.settlements) {
        expect(Number.isFinite(s.x)).toBe(true);
        expect(Number.isFinite(s.y)).toBe(true);
        expect(Number.isFinite(s.avgNormRespect)).toBe(true);
        expect(Number.isFinite(s.cachedFoodTotal)).toBe(true);
        expect(s.memberIds.length).toBe(s.memberCount);
      }
      const last = snap.telemetry[snap.telemetry.length - 1]!;
      for (const v of [
        last.cachedFoodTotal,
        last.trespassEventsCount,
        last.mediatedDisputesCount,
        last.retaliationsCount,
        last.ostracizedCount,
        last.settlementCount,
        last.largestSettlementSize,
        last.longestSettlementAgeYears,
        last.mediumTradesCount,
      ]) {
        expect(Number.isFinite(v)).toBe(true);
      }
    }
  }, 90000);

  it('2. Memory-Backed Property Norms, Decay & Trespass', () => {
    const prng = createPRNG(24680);
    const world = createWorld(12, 12, 24680, prng);
    const tile = makeFertileTile(world);

    // Low-norm stranger vs high-norm stranger vs trusted kin
    let lowTrespasses = 0;
    let highTrespasses = 0;
    let kinTrespasses = 0;
    for (let trial = 0; trial < 40; trial++) {
      tile.cachedFood = 3.0;
      tile.foodStock = 6;
      tile.markerStrength = 0.8;
      tile.markerAgentId = 'owner';

      const low = createAgent('low', tile.x, tile.y, prng);
      low.hunger = 90;
      low.inventoryFood = 0;
      low.traits.aggression = 0.95;
      low.traits.riskTolerance = 0.95;
      low.normRespect = 0.05;
      const beforeLow =
        tile.cachedFood +
        tile.foodStock +
        low.inventoryFood +
        world.ledger.consumedFood +
        world.ledger.decayedFood;
      const outLow = stepAgentBiologyAndUtility(
        low,
        world,
        'summer',
        trial * 3 + 1,
        TICKS_PER_YEAR,
        prng,
        () => `m_low_${trial}`
      );
      const afterLow =
        tile.cachedFood +
        tile.foodStock +
        low.inventoryFood +
        world.ledger.consumedFood +
        world.ledger.decayedFood;
      expect(Math.abs(afterLow - beforeLow)).toBeLessThan(1e-9);
      if (outLow.trespassEvent) {
        lowTrespasses += 1;
        expect(outLow.trespassEvent.ownerId).toBe('owner');
        expect(outLow.trespassEvent.taken).toBeGreaterThan(0);
      }

      tile.cachedFood = 3.0;
      tile.foodStock = 6;
      tile.markerStrength = 0.8;
      tile.markerAgentId = 'owner';
      const high = createAgent('high', tile.x, tile.y, prng);
      high.hunger = 90;
      high.inventoryFood = 0;
      high.traits.aggression = 0.3;
      high.traits.riskTolerance = 0.3;
      high.normRespect = 0.95;
      const outHigh = stepAgentBiologyAndUtility(
        high,
        world,
        'summer',
        trial * 3 + 2,
        TICKS_PER_YEAR,
        prng,
        () => `m_high_${trial}`
      );
      if (outHigh.trespassEvent) highTrespasses += 1;

      tile.cachedFood = 3.0;
      tile.foodStock = 6;
      tile.markerStrength = 0.8;
      tile.markerAgentId = 'owner';
      const kin = createAgent('kin', tile.x, tile.y, prng);
      kin.hunger = 90;
      kin.inventoryFood = 0;
      kin.trust['owner'] = 0.7;
      const beforeKin =
        tile.cachedFood +
        tile.foodStock +
        kin.inventoryFood +
        world.ledger.consumedFood +
        world.ledger.decayedFood;
      const outKin = stepAgentBiologyAndUtility(
        kin,
        world,
        'summer',
        trial * 3 + 3,
        TICKS_PER_YEAR,
        prng,
        () => `m_kin_${trial}`
      );
      const afterKin =
        tile.cachedFood +
        tile.foodStock +
        kin.inventoryFood +
        world.ledger.consumedFood +
        world.ledger.decayedFood;
      expect(Math.abs(afterKin - beforeKin)).toBeLessThan(1e-9);
      if (outKin.trespassEvent) kinTrespasses += 1;
    }
    expect(lowTrespasses).toBeGreaterThan(0);
    expect(lowTrespasses).toBeGreaterThan(highTrespasses);
    expect(kinTrespasses).toBe(0);

    // Marker fades below 0.05 and clears markerAgentId (no permanent lock)
    const decayWorld = createWorld(8, 8, 1357, createPRNG(1357));
    const decayTile = decayWorld.tiles[3 * 8 + 3]!;
    decayTile.biome = 'grassland';
    decayTile.baseMaxFoodStock = 12;
    decayTile.maxFoodStock = 12;
    decayTile.soilFertility = biomeBaseFertility('grassland');
    decayTile.markerStrength = 0.06;
    decayTile.markerAgentId = 'owner';
    decayTile.cachedFood = 1.0;
    const decayedBefore = decayWorld.ledger.decayedFood;
    const cachedBefore = decayTile.cachedFood;
    for (let i = 0; i < 60; i++) {
      stepWorldEcology(decayWorld, 'spring');
    }
    expect(decayTile.markerStrength).toBe(0);
    expect(decayTile.markerAgentId).toBeNull();
    expect(decayTile.cachedFood).toBeLessThan(cachedBefore);
    expect(decayWorld.ledger.decayedFood).toBeGreaterThan(decayedBefore);

    // Witness trust drops via engine trespass handling
    const engine = new SimulationEngine({ seed: 42 });
    const iw = engine.getInternalWorld();
    const agents = engine.getInternalAgents();
    for (const a of agents) a.alive = false;
    const eTile = iw.tiles.find((t) => isFertileBiome(t.biome))!;
    eTile.biome = 'grassland';
    eTile.baseMaxFoodStock = Math.max(eTile.baseMaxFoodStock, 18);
    eTile.maxFoodStock = 18;
    eTile.soilFertility = biomeBaseFertility('grassland');

    const owner = createAgent('owner_engine', eTile.x, eTile.y, createPRNG(11));
    owner.energy = 5;
    owner.hunger = 5;
    owner.inventoryFood = 5;
    const witness = createAgent(
      'witness_engine',
      eTile.x + 1,
      eTile.y,
      createPRNG(12)
    );
    witness.energy = 5;
    witness.hunger = 5;
    witness.inventoryFood = 5;
    const trespasser = createAgent(
      'trespasser_engine',
      eTile.x,
      eTile.y,
      createPRNG(13)
    );
    trespasser.traits.aggression = 1;
    trespasser.traits.riskTolerance = 1;
    trespasser.normRespect = 0.01;
    agents.push(owner, witness, trespasser);
    iw.ledger.initialFood += 10;

    trespasser.inventoryFood = 0;
    owner.trust[trespasser.id] = 0.1;
    witness.trust[trespasser.id] = 0.1;
    eTile.cultivation = 0.6;
    eTile.cachedFood = 3.0;
    eTile.foodStock = 6;
    eTile.markerStrength = 0.8;
    eTile.markerAgentId = owner.id;
    const baselineDelta = engine.getMultiResourceConservationTotals().food.delta;
    let sawTrespass = false;
    for (let i = 0; i < 60 && !sawTrespass; i++) {
      owner.x = eTile.x;
      owner.y = eTile.y;
      owner.energy = 5;
      owner.hunger = 5;
      witness.x = eTile.x + 1;
      witness.y = eTile.y;
      witness.energy = 5;
      witness.hunger = 5;
      trespasser.x = eTile.x;
      trespasser.y = eTile.y;
      trespasser.hunger = 95;
      trespasser.energy = 90;
      owner.trust[trespasser.id] = 0.1;
      witness.trust[trespasser.id] = 0.1;
      eTile.markerStrength = 0.8;
      eTile.markerAgentId = owner.id;
      engine.step(1);
      const events = engine.getEvents();
      const trespassEvents = events.filter((e) =>
        e.cause.startsWith('property_trespass:')
      );
      if (trespassEvents.length > 0) {
        sawTrespass = true;
        expect(owner.trust[trespasser.id]).toBeLessThan(0.1);
        expect(witness.trust[trespasser.id]).toBeLessThan(0.1);
        expect(trespassEvents[0]!.type).toBe('norm');
        expect(trespassEvents[0]!.actorIds).toContain(trespasser.id);
      }
    }
    expect(sawTrespass).toBe(true);
    const totals = engine.getMultiResourceConservationTotals();
    expect(Math.abs(totals.food.delta - baselineDelta)).toBeLessThan(1e-6);
  }, 30000);

  it('3. Informal Dispute Resolution & Emergent Ostracism', () => {
    const prng = createPRNG(97531);

    // (a) Mediated restitution
    {
      const world = createWorld(12, 12, 97531, prng);
      const tile = makeFertileTile(world);
      const victim = createAgent('victim_a', tile.x, tile.y, prng);
      victim.hunger = 20;
      victim.inventoryFood = 1.0;
      victim.traits.aggression = 0.2;
      victim.trust['offender_a'] = 0.1;
      victim.trust['mediator_a'] = 0.6;
      recordMemory(
        victim.memories,
        {
          kind: 'social_event',
          tick: 0,
          x: tile.x,
          y: tile.y,
          subjectId: 'offender_a',
          valence: -0.85,
          strength: 0.9,
        },
        () => 'm_grievance_a'
      );
      const offender = createAgent('offender_a', tile.x, tile.y, prng);
      offender.hunger = 20;
      offender.inventoryFood = 4.0;
      offender.trust['victim_a'] = 0.1;
      offender.trust['mediator_a'] = 0.6;
      const mediator = createAgent('mediator_a', tile.x + 1, tile.y, prng);
      mediator.traits.cooperation = 0.9;
      mediator.hunger = 20;

      const before =
        victim.inventoryFood + offender.inventoryFood + mediator.inventoryFood;
      const events = resolveLocalInteractions(
        [victim, offender, mediator],
        world,
        'spring',
        100,
        prng,
        () => 'a_x',
        () => 'm_x',
        TICKS_PER_YEAR
      );
      const after =
        victim.inventoryFood + offender.inventoryFood + mediator.inventoryFood;
      expect(Math.abs(after - before)).toBeLessThan(1e-9);
      const med = events.find(
        (e) =>
          e.type === 'norm' &&
          e.cause.startsWith('mediated_restitution:') &&
          e.isMediated
      );
      expect(med).toBeDefined();
      expect(med!.actorIds).toContain(mediator.id);
      expect(victim.trust[offender.id]!).toBeGreaterThan(0.1);
      expect(victim.lastDisputeTick).toBe(100);
    }

    // (b) Unmediated retaliation
    {
      const world = createWorld(12, 12, 86420, prng);
      const tile = makeFertileTile(world);
      const victim = createAgent('victim_b', tile.x, tile.y, prng);
      victim.hunger = 20;
      victim.inventoryFood = 1.0;
      victim.traits.aggression = 0.8;
      victim.trust['offender_b'] = 0.1;
      recordMemory(
        victim.memories,
        {
          kind: 'social_event',
          tick: 0,
          x: tile.x,
          y: tile.y,
          subjectId: 'offender_b',
          valence: -0.85,
          strength: 0.9,
        },
        () => 'm_grievance_b'
      );
      const offender = createAgent('offender_b', tile.x, tile.y, prng);
      offender.hunger = 20;
      offender.inventoryFood = 3.0;
      offender.trust['victim_b'] = 0.1;
      const before = victim.inventoryFood + offender.inventoryFood;
      const offenderHealthBefore = offender.health;
      const events = resolveLocalInteractions(
        [victim, offender],
        world,
        'spring',
        100,
        prng,
        () => 'a_y',
        () => 'm_y',
        TICKS_PER_YEAR
      );
      const after = victim.inventoryFood + offender.inventoryFood;
      expect(Math.abs(after - before)).toBeLessThan(1e-9);
      const ret = events.find(
        (e) => e.type === 'conflict' && e.cause.startsWith('unmediated_retaliation:')
      );
      expect(ret).toBeDefined();
      expect(offender.health).toBeLessThan(offenderHealthBefore);
      expect(victim.trust[offender.id]!).toBeLessThan(0.1);
    }

    // (c) Ostracism blocks cooperation but not with non-ostracized peers
    const world = createWorld(12, 12, 11111, prng);
    const tile = makeFertileTile(world);
    const a = createAgent('ost_a', tile.x, tile.y, prng);
    const b = createAgent('ost_b', tile.x, tile.y, prng);
    const c = createAgent('ost_c', tile.x, tile.y, prng);
    a.trust[b.id] = -0.95;
    b.trust[a.id] = 0.9;
    a.trust[c.id] = 0.6;
    c.trust[a.id] = 0.6;
    expect(isOstracizedBy(a, b.id, [b, c])).toBe(true);
    expect(isOstracizedBy(a, c.id, [b, c])).toBe(false);

    a.inventoryFood = 5.0;
    a.traits.cooperation = 0.9;
    a.knownDiscoveries.push('river_foraging');
    b.hunger = 20;
    b.inventoryFood = 0.5;
    b.traits.curiosity = 1;
    let blockedEvents = 0;
    for (let i = 0; i < 120; i++) {
      const evts = resolveLocalInteractions(
        [a, b],
        world,
        'summer',
        50 + i * 30,
        prng,
        () => `a_ost_${i}`,
        () => `m_ost_b_${i}`,
        TICKS_PER_YEAR
      );
      for (const e of evts) {
        if (
          e.type === 'trade' ||
          e.type === 'birth' ||
          e.type === 'discovery' ||
          e.cause.startsWith('bilateral_barter') ||
          e.cause.startsWith('emergent_medium_trade')
        ) {
          blockedEvents += 1;
        }
      }
    }
    expect(blockedEvents).toBe(0);
    expect(b.knownDiscoveries.length).toBe(0);

    let normalEvents = 0;
    c.hunger = 75;
    c.inventoryFood = 0.5;
    c.traits.curiosity = 1;
    for (let i = 0; i < 40; i++) {
      const evts = resolveLocalInteractions(
        [a, c],
        world,
        'summer',
        5000 + i * 30,
        prng,
        () => `a_ok_${i}`,
        () => `m_ost_c_${i}`,
        TICKS_PER_YEAR
      );
      for (const e of evts) {
        if (e.type === 'trade' || e.type === 'discovery') normalEvents += 1;
      }
      a.inventoryFood = Math.max(a.inventoryFood, 5.0);
      c.hunger = 75;
      c.inventoryFood = 0.5;
    }
    expect(normalEvents).toBeGreaterThan(0);
  }, 60000);

  it('4. Persistent Emergent Settlements (Read-Only Separation)', () => {
    const prng = createPRNG(5555);
    const world = createWorld(16, 16, 5555, prng);
    const members: AgentState[] = [
      createAgent('s1', 5, 5, prng),
      createAgent('s2', 6, 5, prng),
      createAgent('s3', 5, 6, prng),
      createAgent('s4', 6, 6, prng),
    ];
    const beforeAgents = JSON.stringify(members);
    const beforeWorld = JSON.stringify(world);

    const mediumTrades: Record<string, { food: number; wood: number; stone: number }> = {
      '5,5': { food: 6, wood: 0, stone: 0 },
    };

    let res = trackSettlementClusters(
      members,
      world,
      [],
      1,
      false,
      mediumTrades
    );
    expect(res.settlements.length).toBe(1);
    const stableId = res.settlements[0]!.id;
    expect(stableId).toBe('settlement_1');
    expect(res.settlements[0]!.ageYears).toBe(0);
    expect(res.settlements[0]!.status).toBe('emerging');
    expect(res.settlements[0]!.dominantExchangeMedium).toBe('food');
    expect(res.settlements[0]!.dominantFocus).toBe(
      derivePrimaryFocus(members[0]!.skills)
    );

    let settlementSeq = res.nextSettlementSeq;
    let settlements = res.settlements;
    let established = false;
    for (let yr = 1; yr <= 4; yr++) {
      res = trackSettlementClusters(
        members,
        world,
        settlements,
        settlementSeq,
        true,
        {}
      );
      settlementSeq = res.nextSettlementSeq;
      settlements = res.settlements;
      expect(settlements[0]!.id).toBe(stableId);
      if (res.newlyEstablishedIds.includes(stableId)) established = true;
    }
    expect(established).toBe(true);
    expect(settlements[0]!.ageYears).toBeGreaterThanOrEqual(3);
    expect(settlements[0]!.status).toBe('established');

    expect(JSON.stringify(members)).toBe(beforeAgents);
    expect(JSON.stringify(world)).toBe(beforeWorld);

    // Remove members -> cluster dissolves cleanly
    members[1]!.alive = false;
    members[2]!.alive = false;
    members[3]!.alive = false;
    const dissolved = trackSettlementClusters(
      members,
      world,
      settlements,
      settlementSeq,
      true,
      {}
    );
    expect(dissolved.settlements.length).toBe(0);
    expect(dissolved.dissolvedIds).toContain(stableId);
  });

  it('5. Emergent Exchange Medium from Barter Friction (3-Agent Triangle)', () => {
    const prng = createPRNG(77777);
    const world = createWorld(12, 12, 77777, prng);
    const tile = world.tiles[5 * 12 + 5]!;
    tile.biome = 'grassland';
    tile.baseMaxFoodStock = 18;
    tile.maxFoodStock = 18;
    tile.foodStock = 5;
    tile.soilFertility = biomeBaseFertility('grassland');

    const makeTrader = (id: string, x: number) => {
      const ag = createAgent(id, x, tile.y, prng);
      ag.traits.cooperation = 0.1;
      ag.skills.crafting = 0.3;
      ag.tools = [];
      return ag;
    };

    const a = makeTrader('tri_a', tile.x);
    a.hunger = 10;
    a.inventoryFood = 5.0;
    a.inventoryWood = 0;
    a.inventoryStone = 1.6;
    a.skills.crafting = 0;
    a.tools = [
      {
        id: 'tri_tool',
        kind: 'stone_blade',
        durability: 1,
        maxDurability: 20,
        woodCost: 0.8,
        stoneCost: 0.8,
      },
    ];

    const b = makeTrader('tri_b', tile.x + 1);
    b.hunger = 5;
    b.inventoryFood = 4.0;
    b.inventoryWood = 5.0;
    b.inventoryStone = 2.8;
    b.skills.crafting = 0.3;
    b.tools = [];

    const c = makeTrader('tri_c', tile.x + 2);
    c.hunger = 80;
    c.inventoryFood = 0;
    c.inventoryWood = 0;
    c.inventoryStone = 1.0;
    c.skills.crafting = 0.9;
    c.tools = [];

    // Initial direct barter fails across the triangle (base utility, no liquidity)
    expect(tryExecuteBilateralBarter(a, b, 'summer', 0.18)).toBeNull();
    expect(tryExecuteBilateralBarter(b, c, 'summer', 0.18)).toBeNull();
    expect(tryExecuteBilateralBarter(a, c, 'summer', 0.18)).toBeNull();

    const foodBefore = a.inventoryFood + b.inventoryFood + c.inventoryFood;
    const woodBefore = a.inventoryWood + b.inventoryWood + c.inventoryWood;
    const stoneBefore = a.inventoryStone + b.inventoryStone + c.inventoryStone;

    let mediumTradeEvents = 0;
    let sawFriction = false;
    for (let i = 0; i < 80; i++) {
      const evts = resolveLocalInteractions(
        [a, b, c],
        world,
        'summer',
        100 + i * 30,
        prng,
        () => `a_tri_${i}`,
        () => `m_tri_${i}`,
        TICKS_PER_YEAR
      );
      const beforeFail = a.recentBarterFailures + b.recentBarterFailures;
      if (beforeFail > 0) sawFriction = true;
      for (const e of evts) {
        if (e.type === 'trade' && e.cause.startsWith('emergent_medium_trade')) {
          mediumTradeEvents += 1;
          expect(e.mediumGood).toBeDefined();
        }
      }
    }
    expect(sawFriction).toBe(true);
    expect(a.recentBarterFailures).toBeGreaterThanOrEqual(0);
    expect(b.recentBarterFailures).toBeGreaterThanOrEqual(0);
    expect(c.recentBarterFailures).toBeGreaterThanOrEqual(0);
    expect(
      a.goodLiquidity.stone +
        b.goodLiquidity.food +
        c.goodLiquidity.wood
    ).toBeGreaterThan(0.25 + 0.2 + 0.15 + 0.05);
    expect(mediumTradeEvents).toBeGreaterThan(0);

    const foodAfter = a.inventoryFood + b.inventoryFood + c.inventoryFood;
    const woodAfter = a.inventoryWood + b.inventoryWood + c.inventoryWood;
    const stoneAfter = a.inventoryStone + b.inventoryStone + c.inventoryStone;
    expect(Math.abs(foodAfter - foodBefore)).toBeLessThan(1e-9);
    expect(Math.abs(woodAfter - woodBefore)).toBeLessThan(1e-9);
    expect(Math.abs(stoneAfter - stoneBefore)).toBeLessThan(1e-9);

    // Symmetric frictionless pair triggers zero medium trades
    const symWorld = createWorld(12, 12, 88888, createPRNG(88888));
    const symTile = symWorld.tiles[4 * 12 + 4]!;
    symTile.biome = 'grassland';
    symTile.foodStock = 5;
    const s1 = createAgent('sym_1', symTile.x, symTile.y, createPRNG(1));
    const s2 = createAgent('sym_2', symTile.x, symTile.y, createPRNG(2));
    for (const s of [s1, s2]) {
      s.hunger = 30;
      s.inventoryFood = 3;
      s.inventoryWood = 2;
      s.inventoryStone = 1;
      s.skills = {
        foraging: 0.2,
        woodcutting: 0.2,
        mining: 0.2,
        crafting: 0.2,
        farming: 0.2,
      };
      s.traits.cooperation = 0.1;
    }
    s1.trust[s2.id] = 0.3;
    s2.trust[s1.id] = 0.3;
    let symMedium = 0;
    for (let i = 0; i < 30; i++) {
      const evts = resolveLocalInteractions(
        [s1, s2],
        symWorld,
        'summer',
        100 + i * 30,
        createPRNG(1000 + i),
        () => `a_sym_${i}`,
        () => `m_sym_${i}`,
        TICKS_PER_YEAR
      );
      symMedium += evts.filter((e) => e.isMediumTrade).length;
    }
    expect(symMedium).toBe(0);
  }, 30000);

  it('6. Rewind Byte-Identity (v0.4 State)', () => {
    const engine = new SimulationEngine({ seed: 303 });
    engine.step(TICKS_PER_YEAR * 25);
    const originalSnap = JSON.stringify(engine.getSnapshot());
    const originalEvents = JSON.stringify(engine.getEvents());
    const snapObj = engine.getSnapshot();
    expect(Array.isArray(snapObj.settlements)).toBe(true);
    expect(snapObj.telemetry.length).toBeGreaterThan(0);
    expect('ostracizedCount' in snapObj.telemetry[snapObj.telemetry.length - 1]!).toBe(true);

    expect(engine.rewindToYear(12)).toBe(true);
    engine.step(TICKS_PER_YEAR * 13);

    expect(JSON.stringify(engine.getSnapshot())).toBe(originalSnap);
    expect(JSON.stringify(engine.getEvents())).toBe(originalEvents);
  }, 60000);

  it('7. 100-Year Carrying-Capacity & Non-Regression Check', () => {
    for (const seed of [42, 303]) {
      const started = Date.now();
      const engine = new SimulationEngine({ seed });
      engine.step(TICKS_PER_YEAR * 100);
      const elapsedMs = Date.now() - started;

      const snap = engine.getSnapshot();
      const living = snap.agents.filter((a) => a.alive);
      expect(living.length).toBeLessThanOrEqual(250);
      expect(elapsedMs).toBeLessThan(35000);

      for (const a of living) {
        expect(Number.isFinite(a.health)).toBe(true);
        expect(Number.isFinite(a.inventoryFood)).toBe(true);
        expect(Number.isFinite(a.normRespect)).toBe(true);
        expect(Number.isFinite(a.goodLiquidity.food)).toBe(true);
      }
      for (const t of snap.tiles) {
        expect(Number.isFinite(t.cachedFood)).toBe(true);
        expect(Number.isFinite(t.markerStrength)).toBe(true);
      }
      for (const s of snap.settlements) {
        expect(Number.isFinite(s.avgNormRespect)).toBe(true);
        expect(Number.isFinite(s.cachedFoodTotal)).toBe(true);
      }

      const totals = engine.getMultiResourceConservationTotals();
      expect(Math.abs(totals.food.delta)).toBeLessThan(1e-5);
      expect(Math.abs(totals.wood.delta)).toBeLessThan(1e-5);
      expect(Math.abs(totals.stone.delta)).toBeLessThan(1e-5);
      expect(Math.abs(totals.seeds.delta)).toBeLessThan(1e-5);
      expect(totals.tools.delta).toBe(0);
    }
  }, 120000);

  it('8. Perception Memory Eviction at Capacity (resource_site & crop_plot)', () => {
    const prng = createPRNG(31415);
    const world = createWorld(12, 12, 31415, prng);
    const agent = createAgent('evict_agent', 5, 5, prng);
    const tile = world.tiles[5 * 12 + 5]!;
    tile.biome = 'grassland';
    tile.baseMaxFoodStock = 18;
    tile.maxFoodStock = 18;
    tile.soilFertility = biomeBaseFertility('grassland');

    const fillWithWeakest = () => {
      agent.memories = [];
      for (let i = 0; i < MAX_MEMORY_ENTRIES; i++) {
        agent.memories.push({
          id: `weak_${i}`,
          kind: i === 7 ? 'social_event' : 'hazard',
          tick: 0,
          x: -10 - i,
          y: -10 - i,
          subjectId: i === 7 ? 'peer_x' : undefined,
          valence: 0.4,
          strength: i === 7 ? 0.2 : 0.5,
        });
      }
    };

    // resource_site insertion at capacity evicts the weakest prior entry
    fillWithWeakest();
    tile.foodStock = 5;
    tile.plantedSeeds = 0;
    tile.cultivation = 0;
    updateAgentMemoryFromPerception(agent, [tile], 1, () => 'fresh_site');
    expect(agent.memories.length).toBe(MAX_MEMORY_ENTRIES);
    expect(agent.memories.some((m) => m.id === 'fresh_site')).toBe(true);
    expect(agent.memories.some((m) => m.id === 'weak_7')).toBe(false);
    expect(
      agent.memories.some(
        (m) => m.kind === 'resource_site' && m.x === tile.x && m.y === tile.y
      )
    ).toBe(true);

    // Repeated observation of the same tile refreshes instead of growing list
    updateAgentMemoryFromPerception(agent, [tile], 2, () => 'fresh_site_dup');
    expect(agent.memories.length).toBe(MAX_MEMORY_ENTRIES);
    expect(
      agent.memories.filter(
        (m) => m.kind === 'resource_site' && m.x === tile.x && m.y === tile.y
      ).length
    ).toBe(1);

    // crop_plot insertion at capacity also evicts the weakest prior entry
    fillWithWeakest();
    tile.foodStock = 0;
    tile.plantedSeeds = 0.5;
    updateAgentMemoryFromPerception(agent, [tile], 3, () => 'fresh_crop');
    expect(agent.memories.length).toBe(MAX_MEMORY_ENTRIES);
    expect(agent.memories.some((m) => m.id === 'fresh_crop')).toBe(true);
    expect(agent.memories.some((m) => m.id === 'weak_7')).toBe(false);
    expect(
      agent.memories.some(
        (m) => m.kind === 'crop_plot' && m.x === tile.x && m.y === tile.y
      )
    ).toBe(true);
  });

  it('9. Trespass Score Gate Prevents Idle Aborted Trespass', () => {
    const prng = createPRNG(27182);
    const world = createWorld(12, 12, 27182, prng);
    const tile = world.tiles[5 * 12 + 5]!;
    tile.biome = 'grassland';
    tile.baseMaxFoodStock = 18;
    tile.maxFoodStock = 18;
    tile.soilFertility = biomeBaseFertility('grassland');
    tile.cultivation = 0.6;
    tile.foodStock = 2.0;
    tile.cachedFood = 0;
    tile.markerStrength = 0.8;
    tile.markerAgentId = 'owner';

    for (let trial = 0; trial < 5; trial++) {
      const agent = createAgent(`gate_${trial}`, tile.x, tile.y, prng);
      agent.hunger = 70;
      agent.inventoryFood = 0;
      agent.normRespect = 0.95;
      agent.traits.aggression = 0.1;
      agent.traits.riskTolerance = 0.1;
      agent.traits.curiosity = 0.1;
      agent.energy = 95;
      agent.health = 95;
      const out = stepAgentBiologyAndUtility(
        agent,
        world,
        'summer',
        trial + 1,
        TICKS_PER_YEAR,
        prng,
        () => `m_gate_${trial}`
      );
      expect(out.trespassEvent).toBeUndefined();
      expect(agent.currentAction).not.toBe('trespass');
      expect(agent.currentAction).not.toBe('idle');
    }
  });

  it('10. Trespass Witness Reactions and Logging With Absent/Dead Owner', () => {
    const cases: Array<{ label: string; ownerAlive: boolean; ownerFar: boolean }> = [
      { label: 'dead_owner', ownerAlive: false, ownerFar: false },
      { label: 'absent_owner', ownerAlive: true, ownerFar: true },
    ];

    for (const c of cases) {
      const engine = new SimulationEngine({ seed: 42 });
      const iw = engine.getInternalWorld();
      const agents = engine.getInternalAgents();
      for (const a of agents) a.alive = false;
      const eTile = iw.tiles.find((t) => isFertileBiome(t.biome))!;
      eTile.biome = 'grassland';
      eTile.baseMaxFoodStock = Math.max(eTile.baseMaxFoodStock, 18);
      eTile.maxFoodStock = 18;
      eTile.soilFertility = biomeBaseFertility('grassland');
      eTile.cultivation = 0.6;

      const owner = createAgent(`owner_${c.label}`, eTile.x, eTile.y, createPRNG(101));
      owner.alive = c.ownerAlive;
      owner.energy = 5;
      owner.hunger = 5;
      owner.inventoryFood = 5;
      const farTile = iw.tiles.find(
        (t) =>
          Math.abs(t.x - eTile.x) + Math.abs(t.y - eTile.y) >= 6
      )!;
      if (c.ownerFar) {
        owner.x = farTile.x;
        owner.y = farTile.y;
      }

      const wx = eTile.x + 1 < iw.width ? eTile.x + 1 : eTile.x - 1;
      const witness = createAgent(`witness_${c.label}`, wx, eTile.y, createPRNG(102));
      witness.energy = 5;
      witness.hunger = 5;
      witness.inventoryFood = 5;
      const trespasser = createAgent(
        `trespasser_${c.label}`,
        eTile.x,
        eTile.y,
        createPRNG(103)
      );
      trespasser.traits.aggression = 1;
      trespasser.traits.riskTolerance = 1;
      trespasser.normRespect = 0.01;
      agents.push(owner, witness, trespasser);
      iw.ledger.initialFood += 10;

      let sawTrespass = false;
      for (let i = 0; i < 100 && !sawTrespass; i++) {
        owner.alive = c.ownerAlive;
        owner.energy = 5;
        owner.hunger = 5;
        if (c.ownerFar) {
          owner.x = farTile.x;
          owner.y = farTile.y;
        }
        witness.x = wx;
        witness.y = eTile.y;
        witness.energy = 5;
        witness.hunger = 5;
        witness.trust[trespasser.id] = 0.1;
        trespasser.x = eTile.x;
        trespasser.y = eTile.y;
        trespasser.hunger = 95;
        trespasser.energy = 90;
        eTile.cultivation = 0.6;
        eTile.cachedFood = 3.0;
        eTile.foodStock = 6;
        eTile.markerStrength = 0.8;
        eTile.markerAgentId = owner.id;
        engine.step(1);
        const trespassEvents = engine
          .getEvents()
          .filter((e) => e.cause.startsWith('property_trespass:'));
        if (trespassEvents.length > 0) {
          sawTrespass = true;
          const ev = trespassEvents[0]!;
          expect(ev.type).toBe('norm');
          expect(ev.actorIds).toContain(trespasser.id);
          expect(ev.actorIds).toContain(owner.id);
          expect(ev.cause).toContain('ownerPresent=false');
          expect(ev.cause).toContain('witnessCount=');
          expect(witness.trust[trespasser.id]).toBeLessThan(0.1);
          expect(
            witness.memories.some(
              (m) =>
                m.kind === 'social_event' &&
                m.subjectId === trespasser.id &&
                m.valence < 0
            )
          ).toBe(true);
        }
      }
      expect(sawTrespass).toBe(true);
    }
  }, 30000);

  it('11. Transitive deriveSettlementClusters Connected Components', () => {
    const prng = createPRNG(424242);
    const a = createAgent('chain_a', 0, 0, prng);
    const b = createAgent('chain_b', 3, 0, prng);
    const c = createAgent('chain_c', 6, 0, prng);
    const clusters = deriveSettlementClusters([a, b, c]);
    expect(clusters.length).toBe(1);
    expect(clusters[0]!.memberIds).toHaveLength(3);
    expect(new Set(clusters[0]!.memberIds)).toEqual(
      new Set(['chain_a', 'chain_b', 'chain_c'])
    );
    expect(Number.isFinite(clusters[0]!.avgCooperation)).toBe(true);
    expect(clusters[0]!.x).toBe(3);
    expect(clusters[0]!.y).toBe(0);
  });
});
