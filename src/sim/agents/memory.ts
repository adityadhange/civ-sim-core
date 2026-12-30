export const MAX_MEMORY_ENTRIES = 30;
export const MEMORY_DECAY_FACTOR = 0.985;
export const MEMORY_MIN_STRENGTH = 0.05;

export type MemoryKind =
  | 'resource_site'
  | 'social_event'
  | 'hazard'
  | 'crop_plot'
  | 'plot_claim';

export interface MemoryEntry {
  id: string;
  kind: MemoryKind;
  tick: number;
  x: number;
  y: number;
  subjectId?: string;
  valence: number; // [-1, 1]
  strength: number; // [0, 1]
}

function clampVal(v: number, min: number, max: number): number {
  if (!Number.isFinite(v)) return min;
  return Math.max(min, Math.min(max, v));
}

export function decayMemories(
  memories: MemoryEntry[],
  factor = MEMORY_DECAY_FACTOR
): MemoryEntry[] {
  const kept: MemoryEntry[] = [];
  for (let i = 0; i < memories.length; i++) {
    const m = memories[i]!;
    const nextStrength = m.strength * factor;
    if (nextStrength >= MEMORY_MIN_STRENGTH) {
      m.strength = clampVal(nextStrength, 0, 1);
      kept.push(m);
    }
  }
  return kept;
}

export function recordMemory(
  memories: MemoryEntry[],
  next: Omit<MemoryEntry, 'id' | 'strength'> & { strength?: number },
  nextMemoryId: () => string
): void {
  const valence = clampVal(next.valence, -1, 1);
  const strength = clampVal(next.strength ?? 1.0, 0, 1);

  const existing = memories.find(
    (m) =>
      m.kind === next.kind &&
      m.x === next.x &&
      m.y === next.y &&
      m.subjectId === next.subjectId
  );

  if (existing) {
    existing.tick = next.tick;
    existing.valence = valence;
    existing.strength = Math.max(existing.strength, strength);
    return;
  }

  if (memories.length >= MAX_MEMORY_ENTRIES) {
    let lowestIdx = 0;
    for (let i = 1; i < memories.length; i++) {
      if (memories[i]!.strength < memories[lowestIdx]!.strength) {
        lowestIdx = i;
      }
    }
    memories.splice(lowestIdx, 1);
  }

  memories.push({
    id: nextMemoryId(),
    kind: next.kind,
    tick: next.tick,
    x: next.x,
    y: next.y,
    subjectId: next.subjectId,
    valence,
    strength,
  });
}

export function findStrongestResourceMemory(
  memories: readonly MemoryEntry[]
): MemoryEntry | null {
  let best: MemoryEntry | null = null;
  let bestScore = 0;
  for (const m of memories) {
    if (m.kind !== 'resource_site' || m.valence <= 0) continue;
    const score = m.valence * m.strength;
    if (score > bestScore) {
      bestScore = score;
      best = m;
    }
  }
  return best;
}

export function findStrongestCropPlotMemory(
  memories: readonly MemoryEntry[]
): MemoryEntry | null {
  let best: MemoryEntry | null = null;
  let bestScore = 0;
  for (const m of memories) {
    if (m.kind !== 'crop_plot' || m.valence <= 0) continue;
    const score = m.valence * m.strength;
    if (score > bestScore) {
      bestScore = score;
      best = m;
    }
  }
  return best;
}

export function findStrongestPlotClaimMemory(
  memories: readonly MemoryEntry[]
): MemoryEntry | null {
  let best: MemoryEntry | null = null;
  let bestScore = 0;
  for (const m of memories) {
    if (m.kind !== 'plot_claim' || m.valence <= 0) continue;
    const score = m.valence * m.strength;
    if (score > bestScore) {
      bestScore = score;
      best = m;
    }
  }
  return best;
}

export function hasPlotClaimAt(
  memories: readonly MemoryEntry[],
  x: number,
  y: number
): boolean {
  return memories.some(
    (m) => m.kind === 'plot_claim' && m.x === x && m.y === y && m.strength >= 0.25
  );
}

export function hasRecentHazardAt(
  memories: readonly MemoryEntry[],
  x: number,
  y: number
): boolean {
  return memories.some(
    (m) => m.kind === 'hazard' && m.x === x && m.y === y && m.strength >= 0.25
  );
}
