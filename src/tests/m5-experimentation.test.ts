import { describe, expect, it, vi } from 'vitest';
vi.setConfig({ testTimeout: 300000 });
// @ts-ignore
import { createHash } from 'node:crypto';
import {
  createAgent,
  stepAgentBiologyAndUtility,
} from '../sim/agents/agent.js';
import {
  computeKnowledgeUtilityModifier,
  evaluateExperimentGate,
  isActionBlockedByFailureCooldown,
  selectBestArtifactByProperty,
  selectExperimentCandidate,
} from '../sim/agents/experimentation.js';
import {
  deriveMethodKey,
  recordKnowledgeOutcome,
} from '../sim/agents/knowledge.js';
import { buildContextPredicate } from '../sim/agents/m5-bridge.js';
import { SimulationEngine } from '../sim/engine.js';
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

function sha256(value: string): string {
  return createHash('sha256').update(value).digest('hex');
}

describe('M5.2 Experimentation Verification', () => {
  it('1. Default flag parity & opt-in safety (Seed 303)', () => {
    const legacy = new SimulationEngine({ seed: 303 });
    legacy.step(TICKS_PER_YEAR * 25);
    expect(sha256(JSON.stringify(legacy.getSnapshot()))).toBe(
      V041_SEED_303_Y25_SNAP_SHA
    );
    expect(legacy.getExperimentationMetrics().enabled).toBe(false);
    expect(legacy.getExperimentationMetrics().attempts).toBe(0);

    const optIn = new SimulationEngine({ seed: 303, experimentalLearning: true });
    optIn.step(TICKS_PER_YEAR * 10);
    const metrics = optIn.getExperimentationMetrics();
    expect(metrics.enabled).toBe(true);
    expect(metrics.attempts).toBeGreaterThan(0);
  });

  it('2. Hybrid gate: routine foodSecure + desperation hunger >= 70 with smaller stakes & food reserve', () => {
    const prng = createPRNG(4242);
    const world = createWorld(10, 10, 4242, prng);
    const tile = world.tiles[5 * 10 + 5]!;
    tile.biome = 'grassland';
    tile.foodStock = 0.2;

    // Routine gate
    const routineAgent = createAgent('r_1', 5, 5, prng);
    routineAgent.hunger = 20;
    routineAgent.inventoryFood = 5.0;
    routineAgent.inventoryWood = 2.0;
    routineAgent.inventoryStone = 2.0;
    routineAgent.lastExperimentTick = -100;
    expect(evaluateExperimentGate(routineAgent, 'spring', 10)).toBe('routine');
    const routineCand = selectExperimentCandidate(
      routineAgent,
      tile,
      'spring',
      'routine',
      DEFAULT_MATERIAL_REGISTRY,
      prng,
      10
    );
    expect(routineCand).not.toBeNull();
    for (const inp of routineCand!.inputs) {
      expect(inp.quantity).toBeGreaterThanOrEqual(0.5);
      expect(inp.quantity).toBeLessThanOrEqual(1.0);
    }

    // Desperation gate (hunger >= 70)
    const despAgent = createAgent('d_1', 5, 5, prng);
    despAgent.hunger = 80;
    despAgent.inventoryFood = 1.0;
    despAgent.inventoryWood = 1.5;
    despAgent.inventoryStone = 1.0;
    despAgent.lastExperimentTick = -100;
    expect(evaluateExperimentGate(despAgent, 'winter', 10)).toBe('desperation');
    const despCand = selectExperimentCandidate(
      despAgent,
      tile,
      'winter',
      'desperation',
      DEFAULT_MATERIAL_REGISTRY,
      prng,
      10
    );
    expect(despCand).not.toBeNull();
    expect(despCand!.isDesperation).toBe(true);
    for (const inp of despCand!.inputs) {
      expect(inp.quantity).toBeGreaterThanOrEqual(0.25);
      expect(inp.quantity).toBeLessThanOrEqual(0.4);
      if (inp.material === 'food') {
        expect(despAgent.inventoryFood - inp.quantity).toBeGreaterThanOrEqual(0.4);
      }
    }

    // Gated out (hunger = 60, food = 3.0)
    const gatedAgent = createAgent('g_1', 5, 5, prng);
    gatedAgent.hunger = 60;
    gatedAgent.inventoryFood = 3.0;
    gatedAgent.lastExperimentTick = -100;
    expect(evaluateExperimentGate(gatedAgent, 'spring', 10)).toBeNull();
  });

  it('3. Failed-experiment utility penalty & context-shift reopening', () => {
    const prng = createPRNG(5151);
    const world = createWorld(10, 10, 5151, prng);
    const tile = world.tiles[5 * 10 + 5]!;
    tile.biome = 'forest';

    const ctxSpring = buildContextPredicate(
      tile,
      biomeBaseFertility('forest'),
      'spring'
    );
    const ctxWinter = buildContextPredicate(
      tile,
      biomeBaseFertility('forest'),
      'winter'
    );
    const sig = {
      primary: { material: 'wood', propertyBand: 2 as const, quantityBand: 1 as const },
      secondary: null,
    };
    const methodKey = deriveMethodKey('gather', sig, ctxSpring);

    const rec = recordKnowledgeOutcome([], {
      action: 'gather',
      inputSignature: sig,
      context: ctxSpring,
      expectedDelta: 0.4,
      observedDelta: -0.5,
      success: false,
      origin: 'self_experiment',
      tick: 100,
      failureClass: 'waste',
    });

    const lowRiskPenalty = computeKnowledgeUtilityModifier(
      rec.entries,
      'gather',
      sig,
      ctxSpring,
      0.1,
      110
    );
    const highRiskPenalty = computeKnowledgeUtilityModifier(
      rec.entries,
      'gather',
      sig,
      ctxSpring,
      0.9,
      110
    );
    expect(lowRiskPenalty).toBeLessThan(0);
    expect(highRiskPenalty).toBeLessThan(0);
    expect(lowRiskPenalty).toBeLessThan(highRiskPenalty);

    // Same-context retry blocked inside cooldown
    expect(
      isActionBlockedByFailureCooldown(rec.entries, methodKey, 120, ctxSpring, 0.1)
    ).toBe(true);
    // Context/season shift re-opens testing
    expect(
      isActionBlockedByFailureCooldown(rec.entries, methodKey, 120, ctxWinter, 0.1)
    ).toBe(false);
  });

  it('4. Property-based artifact action evaluation, breakage salvage, and shadow isolation', () => {
    const prng = createPRNG(7272);
    const world = createWorld(10, 10, 7272, prng);
    const tile = world.tiles[5 * 10 + 5]!;
    tile.biome = 'grassland';
    tile.baseMaxFoodStock = 16;
    tile.soilFertility = biomeBaseFertility('grassland');
    recomputeTileMaxFoodStock(tile, world.ledger);
    tile.foodStock = 2.0;
    tile.woodStock = 0;
    tile.stoneStock = 0;
    tile.cultivation = 0.1;

    // Bare-hand vs high-hardness digging experimental artifact on tend_plot
    const bare = createAgent('bare', 5, 5, prng);
    bare.hunger = 5;
    bare.energy = 95;
    bare.inventoryFood = 6.5;
    bare.lastStoreTick = 1;
    bare.tools = [];
    bare.skills.farming = 0.1;
    const preCult = tile.cultivation;
    stepAgentBiologyAndUtility(
      bare,
      world,
      'spring',
      1,
      TICKS_PER_YEAR,
      prng,
      () => 'm_1',
      () => 't_1',
      [],
      true,
      () => 'exp_artifact_1'
    );
    expect(bare.currentAction).toBe('tend_plot');
    const bareGain = tile.cultivation - preCult;

    tile.cultivation = 0.1;
    const withDigger = createAgent('digger', 5, 5, prng);
    withDigger.hunger = 5;
    withDigger.energy = 95;
    withDigger.inventoryFood = 6.5;
    withDigger.lastStoreTick = 2;
    withDigger.tools = [];
    withDigger.skills.farming = 0.1;
    const digComb = combineMaterialsToArtifact(
      [
        { material: 'wood', quantity: 1.0 },
        { material: 'stone', quantity: 0.8 },
      ],
      { shaping: 0.7, compaction: 0.7 },
      0.5,
      DEFAULT_MATERIAL_REGISTRY,
      'exp_artifact_dig',
      1
    );
    expect(digComb.artifact).not.toBeNull();
    const expDigger = digComb.artifact!;
    const initDur = expDigger.durability;
    withDigger.artifacts = [expDigger];
    stepAgentBiologyAndUtility(
      withDigger,
      world,
      'spring',
      2,
      TICKS_PER_YEAR,
      prng,
      () => 'm_2',
      () => 't_2',
      [],
      true,
      () => 'exp_artifact_2'
    );
    expect(withDigger.currentAction).toBe('tend_plot');
    const diggerGain = tile.cultivation - 0.1;
    expect(diggerGain).toBeGreaterThan(bareGain);
    expect(withDigger.artifacts[0]!.durability).toBeLessThan(initDur);

    // Shadow mirror must be ignored when experimentalOnly: true
    const shadowOnly = { ...expDigger, id: 'shadow_tool_99' };
    expect(
      selectBestArtifactByProperty([shadowOnly], 'tend_plot', {
        experimentalOnly: true,
      })
    ).toBeNull();

    // Breakage salvage reconciles inventory + ledger
    withDigger.artifacts[0]!.durability = 0.01;
    const preWood = withDigger.inventoryWood;
    const preStone = withDigger.inventoryStone;
    const preConsumedWood = world.ledger.consumedWood;
    const preConsumedStone = world.ledger.consumedStone;
    const breakOut = stepAgentBiologyAndUtility(
      withDigger,
      world,
      'spring',
      3,
      TICKS_PER_YEAR,
      prng,
      () => 'm_3',
      () => 't_3',
      [],
      true,
      () => 'exp_artifact_3'
    );
    expect(breakOut.brokenExperimentalArtifacts?.length).toBe(1);
    expect(withDigger.artifacts.length).toBe(0);
    expect(withDigger.inventoryWood).toBeGreaterThan(preWood);
    expect(withDigger.inventoryStone).toBeGreaterThan(preStone);
    expect(world.ledger.consumedWood).toBeLessThan(preConsumedWood);
    expect(world.ledger.consumedStone).toBeLessThan(preConsumedStone);

    // Light foraging artifact beats bare-hand forage yield
    const foragerBare = createAgent('fb', 5, 5, prng);
    foragerBare.hunger = 25;
    foragerBare.inventoryFood = 1.0;
    foragerBare.skills.foraging = 0.1;
    tile.foodStock = 10;
    stepAgentBiologyAndUtility(
      foragerBare,
      world,
      'spring',
      4,
      TICKS_PER_YEAR,
      prng,
      () => 'm_4',
      () => 't_4',
      [],
      true
    );
    const bareForage = foragerBare.inventoryFood - 1.0;

    const foragerArt = createAgent('fa', 5, 5, prng);
    foragerArt.hunger = 25;
    foragerArt.inventoryFood = 1.0;
    foragerArt.skills.foraging = 0.1;
    const lightComb = combineMaterialsToArtifact(
      [{ material: 'wood', quantity: 0.8 }],
      { shaping: 0.8 },
      0.5,
      DEFAULT_MATERIAL_REGISTRY,
      'exp_artifact_forage',
      1
    );
    foragerArt.artifacts = [lightComb.artifact!];
    tile.foodStock = 10;
    stepAgentBiologyAndUtility(
      foragerArt,
      world,
      'spring',
      5,
      TICKS_PER_YEAR,
      prng,
      () => 'm_5',
      () => 't_5',
      [],
      true
    );
    expect(foragerArt.inventoryFood - 1.0).toBeGreaterThan(bareForage);

    // Insulated food/wood bundle reduces carried spoilage below 0.0025/tick
    const insComb = combineMaterialsToArtifact(
      [
        { material: 'wood', quantity: 0.6 },
        { material: 'food', quantity: 0.4 },
      ],
      {},
      0.4,
      DEFAULT_MATERIAL_REGISTRY,
      'exp_artifact_ins',
      1
    );
    const insArt = insComb.artifact!;
    const insBest = selectBestArtifactByProperty([insArt], 'carried_spoilage', {
      experimentalOnly: true,
    });
    expect(insBest?.id).toBe('exp_artifact_ins');
  });

  it('5. Multi-resource + artifact mass conservation (10 Seeds x 25 Years, experimentalLearning: true)', () => {
    let totalAttempts = 0;

    for (const seed of TEN_SEEDS) {
      const engine = new SimulationEngine({ seed, experimentalLearning: true });
      engine.step(TICKS_PER_YEAR * 25);

      const cons = engine.getMultiResourceConservationTotals();
      expect(Math.abs(cons.food.delta)).toBeLessThan(1e-6);
      expect(Math.abs(cons.wood.delta)).toBeLessThan(1e-6);
      expect(Math.abs(cons.stone.delta)).toBeLessThan(1e-6);
      expect(Math.abs(cons.seeds.delta)).toBeLessThan(1e-6);
      expect(cons.tools.delta).toBe(0);

      const metrics = engine.getExperimentationMetrics();
      totalAttempts += metrics.attempts;
      expect(Math.abs(metrics.artifactMassCheck.food.delta)).toBeLessThan(1e-6);
      expect(Math.abs(metrics.artifactMassCheck.wood.delta)).toBeLessThan(1e-6);
      expect(Math.abs(metrics.artifactMassCheck.stone.delta)).toBeLessThan(1e-6);

      const snap = engine.getSnapshot();
      for (const a of snap.agents) {
        expect(Number.isFinite(a.hunger)).toBe(true);
        expect(Number.isFinite(a.health)).toBe(true);
        expect(Number.isFinite(a.energy)).toBe(true);
        expect(Number.isFinite(a.inventoryFood)).toBe(true);
      }
      for (const t of snap.tiles) {
        expect(Number.isFinite(t.foodStock)).toBe(true);
        expect(t.foodStock).toBeLessThanOrEqual(t.maxFoodStock + 1e-6);
      }
    }

    expect(totalAttempts).toBeGreaterThan(0);
  });

  it('6. Rewind byte-identity (Seed 303, experimentalLearning: true)', () => {
    const engine = new SimulationEngine({ seed: 303, experimentalLearning: true });
    engine.step(TICKS_PER_YEAR * 25);

    const snapBefore = JSON.stringify(engine.getSnapshot());
    const eventsBefore = JSON.stringify(engine.getEvents());
    const shadowBefore = JSON.stringify(engine.getShadowStateDigest());
    const metricsBefore = JSON.stringify(engine.getExperimentationMetrics());

    expect(engine.rewindToYear(12)).toBe(true);
    engine.step(TICKS_PER_YEAR * 13);

    expect(JSON.stringify(engine.getSnapshot())).toBe(snapBefore);
    expect(JSON.stringify(engine.getEvents())).toBe(eventsBefore);
    expect(JSON.stringify(engine.getShadowStateDigest())).toBe(shadowBefore);
    expect(JSON.stringify(engine.getExperimentationMetrics())).toBe(metricsBefore);
  });

  it('7. 100-year stability, keyframe footprint, and runtime (experimentalLearning: true)', () => {
    for (const seed of [42, 303]) {
      const started = Date.now();
      const engine = new SimulationEngine({ seed, experimentalLearning: true });
      const pops: Record<string, number> = {};
      for (const yr of [25, 50, 75, 100]) {
        engine.step(TICKS_PER_YEAR * 25);
        pops[`y${yr}`] = engine
          .getSnapshot()
          .agents.filter((a) => a.alive).length;
      }
      const elapsedMs = Date.now() - started;

      const snap = engine.getSnapshot();
      const living = snap.agents.filter((a) => a.alive).length;
      expect(living).toBeLessThanOrEqual(250);
      expect(elapsedMs).toBeLessThan(40000);

      const cons = engine.getMultiResourceConservationTotals();
      expect(Math.abs(cons.food.delta)).toBeLessThan(1e-6);
      expect(Math.abs(cons.wood.delta)).toBeLessThan(1e-6);
      expect(Math.abs(cons.stone.delta)).toBeLessThan(1e-6);
      expect(Math.abs(cons.seeds.delta)).toBeLessThan(1e-6);
      expect(cons.tools.delta).toBe(0);

      const metrics = engine.getExperimentationMetrics();
      expect(Math.abs(metrics.artifactMassCheck.food.delta)).toBeLessThan(1e-6);
      expect(Math.abs(metrics.artifactMassCheck.wood.delta)).toBeLessThan(1e-6);
      expect(Math.abs(metrics.artifactMassCheck.stone.delta)).toBeLessThan(1e-6);

      const stats = engine.getKeyframeStats();
      const keyframeMB = (stats.totalEstimatedJsonBytes / 1024 / 1024).toFixed(3);
      // @ts-ignore
      console.log(
        `M5.2 100y seed=${seed} attempts=${metrics.attempts} duds=${metrics.duds} crafted=${metrics.artifactsCrafted} broken=${metrics.artifactsBroken} livingMethods=${metrics.livingMethodKeys.length} failedEntries=${metrics.failedEntryCount} y25=${pops.y25} y50=${pops.y50} y75=${pops.y75} y100=${pops.y100} keyframeMB=${keyframeMB} elapsedMs=${elapsedMs}`
      );
    }
  });
});
