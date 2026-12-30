import type { Biome, CatalystType, ContinentId, Season, TileSnapshot } from '../contract.js';
import type { PRNG } from '../prng.js';

export interface TileState extends TileSnapshot {
  elevation: number;
  moisture: number;
}

export interface ResourceLedger {
  initialFood: number;
  regeneratedFood: number;
  consumedFood: number;
  decayedFood: number;
  initialWood: number;
  regeneratedWood: number;
  consumedWood: number;
  decayedWood: number;
  initialStone: number;
  consumedStone: number;
}

export interface ActiveCatalyst {
  type: CatalystType;
  remainingTicks: number;
}

export interface WorldState {
  width: number;
  height: number;
  tiles: TileState[];
  ledger: ResourceLedger;
  activeCatalyst: ActiveCatalyst | null;
}

function hash2D(x: number, y: number, seed: number): number {
  let h = (x * 374761393 + y * 668265263 + seed * 1442695041) | 0;
  h = Math.imul(h ^ (h >>> 13), 1274126177);
  return ((h ^ (h >>> 16)) >>> 0) / 4294967296;
}

function smoothNoise(x: number, y: number, seed: number, scale: number): number {
  const sx = x / scale;
  const sy = y / scale;
  const x0 = Math.floor(sx);
  const y0 = Math.floor(sy);
  const fx = sx - x0;
  const fy = sy - y0;
  const ux = fx * fx * (3 - 2 * fx);
  const uy = fy * fy * (3 - 2 * fy);

  const n00 = hash2D(x0, y0, seed);
  const n10 = hash2D(x0 + 1, y0, seed);
  const n01 = hash2D(x0, y0 + 1, seed);
  const n11 = hash2D(x0 + 1, y0 + 1, seed);

  const nx0 = n00 + ux * (n10 - n00);
  const nx1 = n01 + ux * (n11 - n01);
  return nx0 + uy * (nx1 - nx0);
}

function continentPotential(
  nx: number,
  ny: number,
  cx: number,
  cy: number,
  rx: number,
  ry: number
): number {
  const dx = (nx - cx) / rx;
  const dy = (ny - cy) / ry;
  return Math.max(0, 1 - (dx * dx + dy * dy));
}

function classifyBiome(
  elevation: number,
  moisture: number,
  isCoast: boolean
): Biome {
  if (elevation < 0.28) return 'ocean';
  if (isCoast && elevation < 0.38) return 'coast';
  if (elevation > 0.78) return 'mountain';
  if (elevation > 0.64) return 'hills';
  if (moisture > 0.66 && elevation < 0.52) return 'river_valley';
  if (moisture > 0.50) return 'forest';
  return 'grassland';
}

function baseResourcesForBiome(biome: Biome, prng: PRNG): {
  food: number;
  maxFood: number;
  wood: number;
  stone: number;
} {
  switch (biome) {
    case 'ocean':
      return { food: 0, maxFood: 0, wood: 0, stone: 0 };
    case 'coast': {
      const maxFood = prng.nextFloat(8, 14);
      return {
        food: maxFood * prng.nextFloat(0.45, 0.7),
        maxFood,
        wood: prng.nextFloat(2, 6),
        stone: prng.nextFloat(2, 5),
      };
    }
    case 'river_valley': {
      const maxFood = prng.nextFloat(16, 26);
      return {
        food: maxFood * prng.nextFloat(0.5, 0.75),
        maxFood,
        wood: prng.nextFloat(8, 16),
        stone: prng.nextFloat(2, 6),
      };
    }
    case 'grassland': {
      const maxFood = prng.nextFloat(10, 18);
      return {
        food: maxFood * prng.nextFloat(0.45, 0.7),
        maxFood,
        wood: prng.nextFloat(4, 10),
        stone: prng.nextFloat(1, 4),
      };
    }
    case 'forest': {
      const maxFood = prng.nextFloat(11, 19);
      return {
        food: maxFood * prng.nextFloat(0.45, 0.7),
        maxFood,
        wood: prng.nextFloat(20, 40),
        stone: prng.nextFloat(2, 6),
      };
    }
    case 'hills': {
      const maxFood = prng.nextFloat(5, 10);
      return {
        food: maxFood * prng.nextFloat(0.4, 0.65),
        maxFood,
        wood: prng.nextFloat(6, 14),
        stone: prng.nextFloat(15, 30),
      };
    }
    case 'mountain':
      return {
        food: 0,
        maxFood: 0,
        wood: 0,
        stone: prng.nextFloat(25, 50),
      };
  }
}

export function createWorld(width: number, height: number, seed: number, prng: PRNG): WorldState {
  const elevations: number[] = new Array(width * height);
  const moistures: number[] = new Array(width * height);
  const continents: ContinentId[] = new Array(width * height);

  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const idx = y * width + x;
      const nx = x / Math.max(1, width - 1);
      const ny = y / Math.max(1, height - 1);

      const potA = continentPotential(nx, ny, 0.28, 0.48, 0.26, 0.38);
      const potB = continentPotential(nx, ny, 0.74, 0.48, 0.24, 0.36);
      const potI = continentPotential(nx, ny, 0.50, 0.76, 0.12, 0.15);

      const maxPot = Math.max(potA, potB, potI);
      let cont: ContinentId = 'A';
      if (potB >= potA && potB >= potI) cont = 'B';
      else if (potI > potA && potI > potB) cont = 'island';

      const detail =
        smoothNoise(x, y, seed, 6) * 0.32 +
        smoothNoise(x, y, seed + 101, 3) * 0.14;
      const edgeFade =
        Math.min(nx, 1 - nx, ny, 1 - ny) < 0.05 ? 0.15 : 1;

      const elev = Math.max(0, Math.min(1, (maxPot * 0.72 + detail) * edgeFade));
      const moist = Math.max(
        0,
        Math.min(
          1,
          smoothNoise(x, y, seed + 503, 7) * 0.65 +
            smoothNoise(x, y, seed + 997, 3) * 0.35
        )
      );

      elevations[idx] = elev;
      moistures[idx] = moist;
      continents[idx] = cont;
    }
  }

  const worldFertility = prng.nextFloat(0.35, 1.35);
  const tiles: TileState[] = new Array(width * height);
  let initialFood = 0;
  let initialWood = 0;
  let initialStone = 0;

  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const idx = y * width + x;
      const elev = elevations[idx]!;
      const moist = moistures[idx]!;

      let nearOcean = false;
      for (let dy = -1; dy <= 1 && !nearOcean; dy++) {
        for (let dx = -1; dx <= 1; dx++) {
          const xx = x + dx;
          const yy = y + dy;
          if (xx >= 0 && xx < width && yy >= 0 && yy < height) {
            if (elevations[yy * width + xx]! < 0.28) {
              nearOcean = true;
              break;
            }
          }
        }
      }

      const biome = classifyBiome(elev, moist, nearOcean);
      const res = baseResourcesForBiome(biome, prng);
      res.food *= worldFertility;
      res.maxFood *= worldFertility;

      initialFood += res.food;
      initialWood += res.wood;
      initialStone += res.stone;

      tiles[idx] = {
        x,
        y,
        biome,
        continent: continents[idx]!,
        discovered: false,
        foodStock: res.food,
        maxFoodStock: res.maxFood,
        woodStock: res.wood,
        stoneStock: res.stone,
        elevation: elev,
        moisture: moist,
      };
    }
  }

  return {
    width,
    height,
    tiles,
    ledger: {
      initialFood,
      regeneratedFood: 0,
      consumedFood: 0,
      decayedFood: 0,
      initialWood,
      regeneratedWood: 0,
      consumedWood: 0,
      decayedWood: 0,
      initialStone,
      consumedStone: 0,
    },
    activeCatalyst: null,
  };
}

export function getTile(world: WorldState, x: number, y: number): TileState | undefined {
  if (x < 0 || x >= world.width || y < 0 || y >= world.height) return undefined;
  return world.tiles[y * world.width + x];
}

export function isWalkableBiome(biome: Biome): boolean {
  return biome !== 'ocean' && biome !== 'mountain';
}

export function seasonRegenMultiplier(
  season: Season,
  catalyst: ActiveCatalyst | null
): number {
  let mult: number;
  switch (season) {
    case 'spring':
      mult = 1.15;
      break;
    case 'summer':
      mult = 0.85;
      break;
    case 'autumn':
      mult = 0.35;
      break;
    case 'winter':
      mult = 0.0;
      break;
  }

  if (catalyst) {
    if (catalyst.type === 'harsh_winter' && season === 'winter') {
      mult *= 0.25;
    } else if (catalyst.type === 'drought') {
      mult *= 0.4;
    } else if (catalyst.type === 'bountiful_spring') {
      mult *= 1.6;
    }
  }
  return mult;
}

export function stepWorldEcology(world: WorldState, season: Season): void {
  const regenMult = seasonRegenMultiplier(season, world.activeCatalyst);

  for (let i = 0; i < world.tiles.length; i++) {
    const tile = world.tiles[i]!;
    if (tile.maxFoodStock <= 0) continue;

    if (season === 'winter') {
      const decayRate =
        world.activeCatalyst?.type === 'harsh_winter' ? 0.015 : 0.008;
      const decay = Math.min(tile.foodStock, tile.foodStock * decayRate);
      tile.foodStock -= decay;
      world.ledger.decayedFood += decay;
    }

    if (tile.foodStock < tile.maxFoodStock && regenMult > 0) {
      const baseRate = 0.006 * regenMult;
      const headRoom = tile.maxFoodStock - tile.foodStock;
      const growth = Math.min(
        headRoom,
        Math.max(0.004 * regenMult, tile.foodStock * baseRate + 0.008 * regenMult)
      );
      const actualGrowth = Math.min(headRoom, growth);
      tile.foodStock += actualGrowth;
      world.ledger.regeneratedFood += actualGrowth;
    }
  }

  if (world.activeCatalyst) {
    world.activeCatalyst.remainingTicks -= 1;
    if (world.activeCatalyst.remainingTicks <= 0) {
      world.activeCatalyst = null;
    }
  }
}
