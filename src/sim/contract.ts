export type Season = 'spring' | 'summer' | 'autumn' | 'winter';
export type Biome = 'ocean' | 'coast' | 'river_valley' | 'grassland' | 'forest' | 'hills' | 'mountain';
export type ContinentId = 'A' | 'B' | 'island';

export interface WorldConfig {
  seed: number;
  width: number;
  height: number;
  initialFounders: number; // default: 12
  ticksPerSeason: number;  // default: 90 (360 ticks = 1 year)
}

export interface TileSnapshot {
  x: number;
  y: number;
  biome: Biome;
  continent: ContinentId;
  discovered: boolean;
  foodStock: number;
  maxFoodStock: number;
  woodStock: number;
  stoneStock: number;
}

export interface AgentSnapshot {
  id: string;
  x: number;
  y: number;
  ageYears: number;
  alive: boolean;
  hunger: number;      // 0 (full) to 100 (starving)
  health: number;      // 0 (dead) to 100 (healthy)
  energy: number;      // 0 (exhausted) to 100 (rested)
  currentAction: string;
  inventoryFood: number;
  traits: {
    curiosity: number;
    cooperation: number;
    aggression: number;
    riskTolerance: number;
  };
  knownDiscoveries: string[];
  generation: number;
  parentIds: string[];
  reputation: number;
  memoryCount: number;
}

export interface HistoricalEvent {
  id: string;
  tick: number;
  year: number;
  season: Season;
  type: 'birth' | 'death' | 'discovery' | 'trade' | 'conflict' | 'migration' | 'catalyst';
  actorIds: string[];
  location: { x: number; y: number };
  summary: string;
  cause: string;
}

export interface TelemetryPoint {
  year: number;
  season: Season;
  population: number;
  totalFoodStock: number;
  avgHealth: number;
  deathsStarvation: number;
  deathsAge: number;
  discoveriesCount: number;
  births: number;
  avgGeneration: number;
  activeKnowledgeTypes: string[];
  sharesCount: number;
  theftsCount: number;
}

export interface WorldSnapshot {
  seed: number;
  tick: number;
  year: number;
  season: Season;
  width: number;
  height: number;
  tiles: TileSnapshot[];
  agents: AgentSnapshot[];
  recentEvents: HistoricalEvent[];
  telemetry: TelemetryPoint[];
  availableKeyframeYears: number[];
}

export type CatalystType = 'harsh_winter' | 'drought' | 'bountiful_spring';

export interface ISimulationEngine {
  step(ticks?: number): void;
  getSnapshot(): WorldSnapshot;
  getEvents(sinceTick?: number): HistoricalEvent[];
  rewindToYear(year: number): boolean;
  applyCatalyst(type: CatalystType): void;
  exportStateJson(): string;
}
