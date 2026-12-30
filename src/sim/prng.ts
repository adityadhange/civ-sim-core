export interface PRNG {
  next(): number;
  nextInt(minInclusive: number, maxExclusive: number): number;
  nextFloat(min: number, max: number): number;
  chance(probability: number): boolean;
  pick<T>(items: readonly T[]): T;
  getState(): number;
  setState(state: number): void;
}

/**
 * Deterministic 32-bit seeded PRNG (mulberry32).
 * All stochastic simulation behavior must flow through this generator.
 */
export function createPRNG(seed: number): PRNG {
  let state = (seed >>> 0) || 1;

  function next(): number {
    state = (state + 0x6d2b79f5) >>> 0;
    let t = Math.imul(state ^ (state >>> 15), 1 | state);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  }

  function nextInt(minInclusive: number, maxExclusive: number): number {
    if (maxExclusive <= minInclusive) return minInclusive;
    return minInclusive + Math.floor(next() * (maxExclusive - minInclusive));
  }

  function nextFloat(min: number, max: number): number {
    return min + next() * (max - min);
  }

  function chance(probability: number): boolean {
    if (probability <= 0) return false;
    if (probability >= 1) return true;
    return next() < probability;
  }

  function pick<T>(items: readonly T[]): T {
    if (items.length === 0) {
      throw new Error('Cannot pick from an empty array');
    }
    return items[nextInt(0, items.length)]!;
  }

  return {
    next,
    nextInt,
    nextFloat,
    chance,
    pick,
    getState: () => state,
    setState: (s: number) => {
      state = (s >>> 0) || 1;
    },
  };
}
