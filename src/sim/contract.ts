export type Season = 'spring' | 'summer' | 'autumn' | 'winter';
export type Biome = 'ocean' | 'coast' | 'river_valley' | 'grassland' | 'forest' | 'hills' | 'mountain';
export type ContinentId = 'A' | 'B' | 'island';

export interface WorldConfig {
  seed: number;
  width: number;
  height: number;
  initialFounders: number; // default: 12
  ticksPerSeason: number;  // default: 90 (360 ticks = 1 year)
  experimentalLearning?: boolean;
}

export interface AgentSkillsSnapshot {
  foraging: number;
  woodcutting: number;
  mining: number;
  crafting: number;
  farming: number;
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
  plantedSeeds: number;
  cultivation: number;
  soilFertility: number;
  markerStrength: number;
  markerAgentId: string | null;
  cachedFood: number;
  cachedWood: number;
  cachedStone: number;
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
  inventoryWood: number;
  inventoryStone: number;
  toolCount: number;
  avgToolDurability: number;
  traits: {
    curiosity: number;
    cooperation: number;
    aggression: number;
    riskTolerance: number;
  };
  skills: AgentSkillsSnapshot;
  primaryFocus: string;
  knownDiscoveries: string[];
  generation: number;
  parentIds: string[];
  reputation: number;
  memoryCount: number;
  normRespect: number;
  ostracizedLocally: boolean;
  recentBarterFailures: number;
  goodLiquidity: { food: number; wood: number; stone: number };
}

export interface HistoricalEvent {
  id: string;
  tick: number;
  year: number;
  season: Season;
  type:
    | 'birth'
    | 'death'
    | 'discovery'
    | 'trade'
    | 'conflict'
    | 'migration'
    | 'catalyst'
    | 'craft'
    | 'agriculture'
    | 'norm'
    | 'settlement';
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
  totalWoodStock: number;
  totalStoneStock: number;
  avgHealth: number;
  deathsStarvation: number;
  deathsAge: number;
  discoveriesCount: number;
  births: number;
  avgGeneration: number;
  activeKnowledgeTypes: string[];
  sharesCount: number;
  barterTradesCount: number;
  theftsCount: number;
  cultivatedTilesCount: number;
  avgSoilFertility: number;
  toolsCrafted: number;
  toolsBroken: number;
  specializationIndex: number;
  cachedFoodTotal: number;
  trespassEventsCount: number;
  mediatedDisputesCount: number;
  retaliationsCount: number;
  ostracizedCount: number;
  settlementCount: number;
  largestSettlementSize: number;
  longestSettlementAgeYears: number;
  mediumTradesCount: number;
  dominantExchangeMedium: 'none' | 'food' | 'wood' | 'stone';
}

export interface SettlementSnapshot {
  id: string;
  x: number;
  y: number;
  ageYears: number;
  status: 'emerging' | 'established' | 'declining';
  memberIds: string[];
  memberCount: number;
  peakMemberCount: number;
  avgCooperation: number;
  avgNormRespect: number;
  avgLocalReputation: number;
  cultivatedTilesNearby: number;
  cachedFoodTotal: number;
  dominantFocus: string;
  dominantExchangeMedium: 'none' | 'food' | 'wood' | 'stone';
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
  settlements: SettlementSnapshot[];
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
