/**
 * Pure property-based material and artifact math for Milestone 5.
 *
 * No DOM, no Math.random, no module-level mutable state. Every helper takes
 * explicit inputs (including the material registry) and returns new values.
 */

export interface MaterialProperties {
  hardness: number;
  edge: number;
  rigidity: number;
  mass: number;
  durability: number;
  workability: number;
  perishability: number;
  nutrition: number;
  seedViability: number;
  insulation: number;
}

export const MATERIAL_PROPERTY_AXES = [
  'hardness',
  'edge',
  'rigidity',
  'mass',
  'durability',
  'workability',
  'perishability',
  'nutrition',
  'seedViability',
  'insulation',
] as const;

export type MaterialPropertyAxis = (typeof MATERIAL_PROPERTY_AXES)[number];

export interface MaterialSpec {
  readonly key: string;
  readonly properties: Readonly<MaterialProperties>;
}

export interface MaterialInput {
  material: string;
  quantity: number;
}

export interface CombinationParams {
  /** [-1, 1] shifts the shaping weight between the first and second inputs. */
  blendBias?: number;
  /** [0, 1] shaping quality bonus to edge and durability. */
  shaping?: number;
  /** [0, 1] compaction bonus to rigidity and durability. */
  compaction?: number;
}

export interface ArtifactState {
  id: string;
  /** Exact resource quantities embodied in the artifact, per material key. */
  inputMassBreakdown: Record<string, number>;
  properties: MaterialProperties;
  /** Remaining uses. */
  durability: number;
  maxDurability: number;
  createdTick: number;
}

export interface ArtifactCombinationResult {
  /** Null when the blend is a dud (stability below the threshold). */
  artifact: ArtifactState | null;
  isDud: boolean;
  stability: number;
  /** Exact input quantities consumed by the attempt, for ledger accounting. */
  consumedMass: Record<string, number>;
  failureClass: 'waste' | null;
}

export interface ArtifactWearResult {
  artifact: ArtifactState;
  wear: number;
  broken: boolean;
  /** Recoverable material quantities on breakage. */
  scrap: Record<string, number>;
  /** Lost/decayed material quantities on breakage. */
  loss: Record<string, number>;
}

export const DUD_STABILITY_THRESHOLD = 0.4;
export const BASE_CARRIED_SPOILAGE_RATE = 0.0025;
export const ARTIFACT_SALVAGE_RATE = 0.25;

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

function freezeProperties(properties: MaterialProperties): Readonly<MaterialProperties> {
  const normalized: MaterialProperties = {
    hardness: clamp01(properties.hardness),
    edge: clamp01(properties.edge),
    rigidity: clamp01(properties.rigidity),
    mass: clamp01(properties.mass),
    durability: clamp01(properties.durability),
    workability: clamp01(properties.workability),
    perishability: clamp01(properties.perishability),
    nutrition: clamp01(properties.nutrition),
    seedViability: clamp01(properties.seedViability),
    insulation: clamp01(properties.insulation),
  };
  return Object.freeze(normalized);
}

export function normalizeMaterialProperties(
  properties: MaterialProperties
): MaterialProperties {
  const frozen = freezeProperties(properties);
  return { ...frozen };
}

function freezeSpec(key: string, properties: MaterialProperties): MaterialSpec {
  return Object.freeze({ key, properties: freezeProperties(properties) });
}

/** Immutable base registry seeded with the three existing raw materials. */
export const DEFAULT_MATERIAL_REGISTRY: Readonly<Record<string, MaterialSpec>> =
  Object.freeze({
    food: freezeSpec('food', {
      hardness: 0.1,
      edge: 0.05,
      rigidity: 0.15,
      mass: 0.5,
      durability: 0.25,
      workability: 0.6,
      perishability: 0.95,
      nutrition: 0.8,
      seedViability: 0.35,
      insulation: 0.2,
    }),
    wood: freezeSpec('wood', {
      hardness: 0.3,
      edge: 0.1,
      rigidity: 0.55,
      mass: 0.4,
      durability: 0.55,
      workability: 0.85,
      perishability: 0.35,
      nutrition: 0.0,
      seedViability: 0.0,
      insulation: 0.55,
    }),
    stone: freezeSpec('stone', {
      hardness: 0.85,
      edge: 0.25,
      rigidity: 0.9,
      mass: 0.95,
      durability: 0.8,
      workability: 0.3,
      perishability: 0.0,
      nutrition: 0.0,
      seedViability: 0.0,
      insulation: 0.1,
    }),
  });

export const RAW_MATERIAL_KEYS: readonly string[] = Object.freeze([
  'food',
  'wood',
  'stone',
]);

export function getMaterialSpec(
  registry: Readonly<Record<string, MaterialSpec>>,
  material: string
): MaterialSpec | undefined {
  if (typeof material !== 'string') return undefined;
  return Object.prototype.hasOwnProperty.call(registry, material)
    ? registry[material]
    : undefined;
}

/** Returns a new registry with one material added; the input registry is unchanged. */
export function registerMaterial(
  registry: Readonly<Record<string, MaterialSpec>>,
  key: string,
  properties: MaterialProperties
): Readonly<Record<string, MaterialSpec>> {
  if (typeof key !== 'string' || key.length === 0) {
    throw new Error('Material key must be a non-empty string');
  }
  return Object.freeze({
    ...registry,
    [key]: freezeSpec(key, properties),
  });
}

/** Builds a fresh registry from the defaults plus optional extra specs. */
export function createMaterialRegistry(
  extra?: Readonly<Record<string, MaterialSpec>>
): Readonly<Record<string, MaterialSpec>> {
  if (!extra) return DEFAULT_MATERIAL_REGISTRY;
  return Object.freeze({
    ...DEFAULT_MATERIAL_REGISTRY,
    ...extra,
  });
}

function buildMassBreakdown(inputs: readonly MaterialInput[]): Record<string, number> {
  const breakdown: Record<string, number> = {};
  for (let i = 0; i < inputs.length; i++) {
    const input = inputs[i]!;
    const existing = breakdown[input.material];
    breakdown[input.material] = existing === undefined ? input.quantity : existing + input.quantity;
  }
  return breakdown;
}

/**
 * Composes an artifact from one or more material inputs using continuous
 * property math. Returns a dud result (artifact null) when stability falls
 * below DUD_STABILITY_THRESHOLD.
 */
export function combineMaterialsToArtifact(
  inputs: readonly MaterialInput[],
  methodParams: CombinationParams,
  practiceFactor: number,
  registry: Readonly<Record<string, MaterialSpec>>,
  nextArtifactId: string,
  tick: number
): ArtifactCombinationResult {
  if (!Array.isArray(inputs) || inputs.length === 0) {
    throw new Error('At least one material input is required');
  }

  const specs: MaterialSpec[] = [];
  const quantities: number[] = [];
  for (let i = 0; i < inputs.length; i++) {
    const input = inputs[i]!;
    if (!Number.isFinite(input.quantity) || input.quantity <= 0) {
      throw new Error('Material quantity must be finite and positive');
    }
    const spec = getMaterialSpec(registry, input.material);
    if (!spec) {
      throw new Error(`Unknown material: ${input.material}`);
    }
    specs.push(spec);
    quantities.push(input.quantity);
  }

  const practice = clamp01(finiteOr(practiceFactor, 0));
  const blendBias = clamp(finiteOr(methodParams?.blendBias ?? 0, 0), -1, 1);
  const shaping = clamp01(finiteOr(methodParams?.shaping ?? 0, 0));
  const compaction = clamp01(finiteOr(methodParams?.compaction ?? 0, 0));
  const safeTick = Math.trunc(finiteOr(tick, 0));
  const consumedMass = buildMassBreakdown(inputs);

  const count = specs.length;
  const formWeights: number[] = new Array(count);
  let totalForm = 0;
  for (let i = 0; i < count; i++) {
    const form = quantities[i]! * specs[i]!.properties.workability;
    formWeights[i] = form;
    totalForm += form;
  }

  let yieldedWeight: number[];
  if (totalForm > 0) {
    yieldedWeight = formWeights.map((form) => form / totalForm);
  } else {
    const totalQuantity = quantities.reduce((sum, q) => sum + q, 0);
    yieldedWeight = quantities.map((q) => q / totalQuantity);
  }

  if (count === 2 && blendBias !== 0) {
    const shifted = clamp01(yieldedWeight[0]! + blendBias * 0.25);
    yieldedWeight = [shifted, 1 - shifted];
  }

  const massWeightsRaw: number[] = new Array(count);
  let totalWeightedMass = 0;
  for (let i = 0; i < count; i++) {
    const weighted = quantities[i]! * specs[i]!.properties.mass;
    massWeightsRaw[i] = weighted;
    totalWeightedMass += weighted;
  }
  let massWeights: number[];
  if (totalWeightedMass > 0) {
    massWeights = massWeightsRaw.map((m) => m / totalWeightedMass);
  } else {
    const totalQuantity = quantities.reduce((sum, q) => sum + q, 0);
    massWeights = quantities.map((q) => q / totalQuantity);
  }

  let hardness = 0;
  let rigidityBase = 0;
  let workabilityBase = 0;
  let massAxis = 0;
  let durabilityBase = 0;
  let durabilityMin = 1;
  let insulation = 0;
  let perishability = 0;
  let nutrition = 0;
  let seedViability = 0;
  let edgeMax = 0;
  let edgeMin = 1;
  let perishMin = 1;
  let perishMax = 0;

  for (let i = 0; i < count; i++) {
    const p = specs[i]!.properties;
    const w = yieldedWeight[i]!;
    const m = massWeights[i]!;
    hardness += w * p.hardness;
    rigidityBase += w * p.rigidity;
    workabilityBase += w * p.workability;
    massAxis += w * p.mass;
    durabilityBase += w * p.durability;
    durabilityMin = Math.min(durabilityMin, p.durability);
    insulation += m * p.insulation;
    perishability += m * p.perishability;
    nutrition += m * p.nutrition;
    seedViability += m * p.seedViability;
    edgeMax = Math.max(edgeMax, p.edge);
    edgeMin = Math.min(edgeMin, p.edge);
    perishMin = Math.min(perishMin, p.perishability);
    perishMax = Math.max(perishMax, p.perishability);
  }

  if (count === 1) {
    durabilityMin = specs[0]!.properties.durability;
    edgeMin = specs[0]!.properties.edge;
    edgeMax = specs[0]!.properties.edge;
  }

  hardness = clamp01(hardness);
  const rigidity = clamp01(rigidityBase + 0.15 * compaction);
  const workability = clamp01(workabilityBase + 0.05 * shaping);
  const massAxisClamped = clamp01(massAxis);
  const edge = clamp01(
    edgeMax * (0.75 + 0.25 * hardness) +
      0.25 * edgeMin +
      0.08 * practice +
      0.1 * shaping
  );
  const durability = clamp01(
    0.6 * clamp01(durabilityBase) +
      0.4 * clamp01(durabilityMin) +
      0.15 * practice +
      0.1 * shaping +
      0.1 * compaction
  );

  const diversity = count > 1 ? 1 - (perishMax - perishMin) : 1;
  const stability = clamp01(
    0.4 * rigidity + 0.3 * diversity + 0.3 * workability + 0.05 * compaction
  );

  const properties: MaterialProperties = {
    hardness,
    edge,
    rigidity,
    mass: massAxisClamped,
    durability,
    workability,
    perishability: clamp01(perishability),
    nutrition: clamp01(nutrition),
    seedViability: clamp01(seedViability),
    insulation: clamp01(insulation),
  };

  if (stability < DUD_STABILITY_THRESHOLD) {
    return {
      artifact: null,
      isDud: true,
      stability,
      consumedMass,
      failureClass: 'waste',
    };
  }

  const maxDurability = Math.max(1, Math.round(8 + 32 * durability));
  const artifact: ArtifactState = {
    id: String(nextArtifactId),
    inputMassBreakdown: { ...consumedMass },
    properties,
    durability: maxDurability,
    maxDurability,
    createdTick: safeTick,
  };

  return {
    artifact,
    isDud: false,
    stability,
    consumedMass: { ...consumedMass },
    failureClass: null,
  };
}

export function totalArtifactMass(artifact: ArtifactState | null): number {
  if (!artifact) return 0;
  let total = 0;
  const keys = Object.keys(artifact.inputMassBreakdown).sort();
  for (const key of keys) {
    const q = artifact.inputMassBreakdown[key]!;
    if (Number.isFinite(q) && q > 0) total += q;
  }
  return total;
}

export function artifactFreshness(artifact: ArtifactState | null): number {
  if (!artifact || artifact.maxDurability <= 0) return 0;
  return clamp01(artifact.durability / artifact.maxDurability);
}

/** Foraging / light-gathering coefficient. Returns 1.0 with no artifact. */
export function forageCoefficient(artifact: ArtifactState | null): number {
  if (!artifact) return 1;
  const freshness = artifactFreshness(artifact);
  const p = artifact.properties;
  return 1 + freshness * (0.5 * clamp01(p.edge) + 0.3 * (1 - clamp01(p.mass)));
}

/** Wood-extraction coefficient. Returns 1.0 with no artifact. */
export function extractWoodCoefficient(artifact: ArtifactState | null): number {
  if (!artifact) return 1;
  const freshness = artifactFreshness(artifact);
  const p = artifact.properties;
  return 1 + freshness * (0.6 * clamp01(p.edge) + 0.25 * clamp01(p.hardness));
}

/** Stone-extraction coefficient. Returns 1.0 with no artifact. */
export function extractStoneCoefficient(artifact: ArtifactState | null): number {
  if (!artifact) return 1;
  const freshness = artifactFreshness(artifact);
  const p = artifact.properties;
  return 1 + freshness * (0.35 * clamp01(p.edge) + 0.35 * clamp01(p.hardness));
}

/** Generic property-based extraction coefficient for any material. */
export function extractionCoefficient(artifact: ArtifactState | null): number {
  if (!artifact) return 1;
  const freshness = artifactFreshness(artifact);
  const p = artifact.properties;
  return 1 + freshness * (0.5 * clamp01(p.edge) + 0.3 * clamp01(p.hardness));
}

/** Cultivation / tillage coefficient. Returns 1.0 with no artifact. */
export function cultivationCoefficient(artifact: ArtifactState | null): number {
  if (!artifact) return 1;
  const freshness = artifactFreshness(artifact);
  const p = artifact.properties;
  return (
    1 +
    freshness *
      (1.3 * clamp01(p.hardness) * clamp01(p.rigidity) +
        0.3 * clamp01(p.durability))
  );
}

/** Carried-food spoilage rate per tick. */
export function carriedSpoilageRate(artifact: ArtifactState | null): number {
  if (!artifact) return BASE_CARRIED_SPOILAGE_RATE;
  const freshness = artifactFreshness(artifact);
  const insulation = clamp01(artifact.properties.insulation);
  return BASE_CARRIED_SPOILAGE_RATE * (1 - 0.45 * insulation * freshness);
}

/** Multiplier applied to the base tile-cache spoilage rate. */
export function cacheSpoilageFactor(artifact: ArtifactState | null): number {
  if (!artifact) return 1;
  const freshness = artifactFreshness(artifact);
  const insulation = clamp01(artifact.properties.insulation);
  return 1 - 0.25 * insulation * freshness;
}

/** Movement energy multiplier (heavier artifacts cost more energy). */
export function movementEnergyCoefficient(artifact: ArtifactState | null): number {
  if (!artifact) return 1;
  const freshness = artifactFreshness(artifact);
  const mass = clamp01(artifact.properties.mass);
  return 1 + 0.15 * freshness * mass;
}

/** Wear in durability units for one use of the artifact. */
export function artifactWearRate(
  artifact: ArtifactState | null,
  loadIntensity = 0,
  practiceFactor = 0
): number {
  const base = 0.16;
  const practice = clamp01(finiteOr(practiceFactor, 0));
  const load = clamp(finiteOr(loadIntensity, 0), 0, 2);
  if (!artifact) {
    return base * (1 - 0.35 * practice) * (1 + 0.15 * load);
  }
  const p = artifact.properties;
  const materialResistance = 1.5 - 0.75 * clamp01(p.durability);
  const wear =
    base * (1 + 0.25 * load) * materialResistance * (1 - 0.35 * practice);
  return clamp(wear, 0.04, 1);
}

/**
 * Applies one use of wear. The input artifact is not mutated. On breakage the
 * embodied input mass is split exactly into scrap plus loss.
 */
export function applyArtifactWear(
  artifact: ArtifactState,
  loadIntensity: number,
  practiceFactor: number
): ArtifactWearResult {
  const wear = artifactWearRate(artifact, loadIntensity, practiceFactor);
  const remaining = artifact.durability - wear;

  if (remaining > 0) {
    return {
      artifact: {
        ...artifact,
        inputMassBreakdown: { ...artifact.inputMassBreakdown },
        properties: { ...artifact.properties },
        durability: remaining,
      },
      wear,
      broken: false,
      scrap: {},
      loss: {},
    };
  }

  const scrap: Record<string, number> = {};
  const loss: Record<string, number> = {};
  const keys = Object.keys(artifact.inputMassBreakdown).sort();
  for (const key of keys) {
    const quantity = artifact.inputMassBreakdown[key]!;
    if (!Number.isFinite(quantity) || quantity <= 0) {
      scrap[key] = 0;
      loss[key] = 0;
      continue;
    }
    const scrapQuantity = quantity * ARTIFACT_SALVAGE_RATE;
    scrap[key] = scrapQuantity;
    loss[key] = quantity - scrapQuantity;
  }

  return {
    artifact: {
      ...artifact,
      inputMassBreakdown: { ...artifact.inputMassBreakdown },
      properties: { ...artifact.properties },
      durability: 0,
    },
    wear,
    broken: true,
    scrap,
    loss,
  };
}
