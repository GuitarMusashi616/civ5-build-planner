/** What the player decided. Everything else is computed. */
export interface Plan {
  research: string[];
  policies: string[];
  /** Planned cities. The first is the capital. */
  sites: Site[];
  unitOrders: Record<string, UnitOrder>;
  /** Improvements for workers, done in this order as soon as they become possible. */
  workerJobs: WorkerJob[];
  /** Let workers improve useful tiles on their own once the list above is done. */
  autoWorkers: boolean;
  /** Where military units without their own orders gather, and when they set off. */
  army: { x: number; y: number; leave: number } | null;
  /** Things only the real game can decide, e.g. gold from a ruin. */
  happenings: Happening[];
}

export interface Site {
  id: string;
  name: string;
  x: number;
  y: number;
  queue: QueueItem[];
  focus: Focus;
  /** Tiles that must be worked, as "x,y". */
  locked: string[];
}

export type Focus = "balanced" | "food" | "production" | "gold" | "science" | "culture";

export interface QueueItem {
  id: string;
  kind: "unit" | "building";
  type: string;
  /** Keep building copies for the rest of the plan. */
  repeat?: boolean;
  /** Pay gold as soon as it is affordable instead of using production. */
  buy?: boolean;
}

export type UnitOrder = { kind: "settle"; site: string } | { kind: "move"; x: number; y: number; leave: number };

export interface WorkerJob {
  id: string;
  x: number;
  y: number;
  build: string;
}

export interface Happening {
  id: string;
  turn: number;
  kind: "gold" | "culture" | "science" | "tech";
  amount: number;
  tech?: string;
}

export interface City {
  id: string;
  name: string;
  tile: number;
  capital: boolean;
  founded: number;
  population: number;
  food100: number;
  overflow100: number;
  /** Production already spent on each type, in hundredths. */
  progress: Record<string, number>;
  buildings: string[];
  /** Buildings given by policies, which cost no upkeep. */
  free: string[];
  cultureStored: number;
  cultureLevel: number;
  worked: number[];
  /** How many copies of each queue item are finished. */
  made: Record<string, number>;
  /** Queue item being built this turn. */
  current: string | null;
  boughtThisTurn: boolean;
}

export interface Unit {
  /** Stable across edits: derived from what created it, e.g. "q12#1". */
  id: string;
  type: string;
  tile: number;
  path: number[];
  goal: number | null;
  job: { tile: number; build: string; id: string | null } | null;
}

export interface TileChange {
  improvement?: string;
  cleared?: boolean;
  building?: string;
  progress?: number;
}

export interface State {
  turn: number;
  techs: string[];
  techProgress100: Record<string, number>;
  scienceOverflow100: number;
  policies: string[];
  freePolicies: number;
  culture: number;
  gold100: number;
  mostCities: number;
  /** Cities still to receive a free culture or food building from policies. */
  freeCulture: number;
  freeFood: number;
  /** Cities promised a free culture building once one is unlocked. */
  owedCulture: string[];
  goldenAgeTurns: number;
  goldenAges: number;
  goldenAgePoints: number;
  cities: City[];
  units: Unit[];
  /** Tile index → city that owns it. */
  owners: Record<number, string>;
  tiles: Record<number, TileChange>;
}

export type EventKind = "do" | "done" | "warning";
export interface PlanEvent {
  turn: number;
  kind: EventKind;
  text: string;
  tile?: number;
  city?: string;
}

export interface CityReport {
  id: string;
  population: number;
  foodSurplus: number;
  foodStored: number;
  foodNeeded: number;
  production: number;
  gold: number;
  science: number;
  culture: number;
  building: string | null;
  turnsLeft: number | null;
}

export interface Report {
  happiness: number;
  goldPerTurn: number;
  sciencePerTurn: number;
  culturePerTurn: number;
  policyCost: number;
  researching: string | null;
  researchCost: number;
  researchLeft: number | null;
  resources: Record<string, { have: number; used: number }>;
  cities: CityReport[];
}

/** The position at the end of your turn, after your orders and before "next turn". */
export interface Snapshot {
  state: State;
  report: Report;
  events: PlanEvent[];
}
