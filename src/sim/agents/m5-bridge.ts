/**
 * Pure, deterministic, zero-PRNG bridge from legacy world/action data into the
 * M5 knowledge schemas. No tool-name enums, no legacy discovery constants, no
 * DOM, no Math.random, no global mutable state.
 *
 * Note: deriveMethodKey is order-sensitive on primary vs secondary inputs.
 * Primary represents the main implement/material; secondary represents the
 * binder or supporting input. Swapping them yields a different methodKey.
 */

import type { Biome, Season } from '../contract.js';
import {
  DEFAULT_MATERIAL_REGISTRY,
  getMaterialSpec,
  type ArtifactState,
  type MaterialInput,
  type MaterialProperties,
} from '../world/materials.js';
import type { TileState } from '../world/world.js';
import type {
  ActionPrimitive,
  Band3,
  Band4,
  BiomeClass,
  ContextPredicate,
  InputPropertySignature,
  InputSignature,
} from './knowledge.js';

export function biomeToClass(biome: Biome): BiomeClass {
  switch (biome) {
    case 'river_valley':
      return 'wet_lowland';
    case 'grassland':
      return 'dry_lowland';
    case 'forest':
      return 'woodland';
    case 'coast':
      return 'coast';
    default:
      return 'any';
  }
}

export function quantizeMoisture(moisture: number): Band3 {
  if (!Number.isFinite(moisture)) return 0;
  if (moisture < 0.4) return 0;
  if (moisture < 0.7) return 1;
  return 2;
}

export function quantizeFertility(
  soilFertility: number,
  baseFertility: number
): Band3 {
  if (!Number.isFinite(baseFertility) || baseFertility <= 0) return 0;
  if (!Number.isFinite(soilFertility)) return 0;
  const ratio = soilFertility / baseFertility;
  if (ratio < 0.65) return 0;
  if (ratio < 0.95) return 1;
  return 2;
}

export function seasonToMask(season: Season): number {
  switch (season) {
    case 'spring':
      return 1;
    case 'summer':
      return 2;
    case 'autumn':
      return 4;
    case 'winter':
      return 8;
  }
}

export function buildContextPredicate(
  tile: Pick<TileState, 'biome' | 'moisture' | 'soilFertility'>,
  baseFertility: number,
  season: Season
): ContextPredicate {
  return {
    biomeClass: biomeToClass(tile.biome),
    moistureBand: quantizeMoisture(tile.moisture),
    fertilityBand: quantizeFertility(tile.soilFertility, baseFertility),
    seasonMask: seasonToMask(season),
  };
}

export function quantizeQuantityBand(quantity: number): Band3 {
  if (!Number.isFinite(quantity)) return 0;
  if (quantity < 0.5) return 0;
  if (quantity < 1.2) return 1;
  return 2;
}

export function quantizePropertyBand(value: number): Band4 {
  if (!Number.isFinite(value)) return 0;
  if (value < 0.25) return 0;
  if (value < 0.5) return 1;
  if (value < 0.75) return 2;
  return 3;
}

export function mapActionToPrimitive(actionName: string): ActionPrimitive | null {
  switch (actionName) {
    case 'forage':
    case 'gather_wood':
    case 'gather_stone':
      return 'gather';
    case 'craft_tool':
      return 'combine';
    case 'tend_plot':
      return 'tend';
    case 'store_cache':
    case 'withdraw_cache':
      return 'store';
    case 'explore':
      return 'traverse';
    default:
      return null;
  }
}

/** Builds positive raw material entries from numeric costs only. */
export function buildArtifactShadowInputs(
  woodCost: number,
  stoneCost: number
): MaterialInput[] {
  const inputs: MaterialInput[] = [];
  if (Number.isFinite(woodCost) && woodCost > 0) {
    inputs.push({ material: 'wood', quantity: woodCost });
  }
  if (Number.isFinite(stoneCost) && stoneCost > 0) {
    inputs.push({ material: 'stone', quantity: stoneCost });
  }
  return inputs;
}

function actionPrimaryMaterial(actionName: string): string | null {
  switch (actionName) {
    case 'forage':
    case 'tend_plot':
    case 'store_cache':
    case 'withdraw_cache':
    case 'explore':
      return 'food';
    case 'gather_wood':
      return 'wood';
    case 'gather_stone':
      return 'stone';
    default:
      return null;
  }
}

function propertyAxisForPrimitive(
  primitive: ActionPrimitive | null
): keyof MaterialProperties {
  switch (primitive) {
    case 'gather':
      return 'edge';
    case 'combine':
      return 'workability';
    case 'apply':
    case 'tend':
    case 'observe':
      return 'hardness';
    case 'store':
      return 'insulation';
    case 'traverse':
      return 'mass';
    default:
      return 'hardness';
  }
}

function defaultMaterialPropertyBand(
  material: string,
  axis: keyof MaterialProperties
): Band4 {
  const spec = getMaterialSpec(DEFAULT_MATERIAL_REGISTRY, material);
  if (!spec) return 1;
  return quantizePropertyBand(spec.properties[axis]);
}

/**
 * Builds a quantized input signature purely from material names and property
 * bands. Never inspects tool names. Primary/secondary order is significant for
 * deriveMethodKey.
 */
export function buildInputSignatureFromAction(
  actionName: string,
  primaryTool: ArtifactState | null,
  woodCost?: number,
  stoneCost?: number
): InputSignature {
  const primitive = mapActionToPrimitive(actionName);
  const axis = propertyAxisForPrimitive(primitive);

  if (primitive === 'combine') {
    const combineInputs = buildArtifactShadowInputs(woodCost ?? 0, stoneCost ?? 0);
    if (combineInputs.length > 0) {
      const first = combineInputs[0]!;
      const second = combineInputs[1] ?? null;
      const primary: InputPropertySignature = {
        material: first.material,
        propertyBand: defaultMaterialPropertyBand(first.material, axis),
        quantityBand: quantizeQuantityBand(first.quantity),
      };
      const secondary: InputPropertySignature | null = second
        ? {
            material: second.material,
            propertyBand: defaultMaterialPropertyBand(second.material, axis),
            quantityBand: quantizeQuantityBand(second.quantity),
          }
        : null;
      return { primary, secondary };
    }
  }

  let material = actionPrimaryMaterial(actionName);
  if (!material && primaryTool) {
    const keys = Object.keys(primaryTool.inputMassBreakdown).sort();
    material = keys.length > 0 ? keys[0]! : null;
  }
  if (!material) material = 'food';

  const toolBreakdown = primaryTool?.inputMassBreakdown;
  const primaryQuantity = toolBreakdown?.[material] ?? 1;

  const primary: InputPropertySignature = {
    material,
    propertyBand: defaultMaterialPropertyBand(material, axis),
    quantityBand: quantizeQuantityBand(primaryQuantity),
  };

  let secondary: InputPropertySignature | null = null;
  if (primaryTool) {
    const keys = Object.keys(primaryTool.inputMassBreakdown).sort();
    const otherKey = keys.find((k) => k !== material) ?? keys[0];
    if (otherKey) {
      secondary = {
        material: otherKey,
        propertyBand: quantizePropertyBand(primaryTool.properties[axis]),
        quantityBand: quantizeQuantityBand(
          primaryTool.inputMassBreakdown[otherKey] ?? 1
        ),
      };
    }
  }

  return { primary, secondary };
}
