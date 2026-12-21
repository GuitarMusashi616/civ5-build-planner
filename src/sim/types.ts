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
  /** Pairs of cities to join by road or railroad, built by workers in this order. */
  roads: RoadOrder[];
  /** Where military units without their own orders gather, and when they set off. */
  army: { x: number; y: number; leave: number } | null;
  /** Enemy city the gathered army attacks from this turn on. */
  assault: Assault | null;
  /** Cities of other players you want to trade with, convert or attack. */
  foreign: ForeignCity[];
  /** Filled in order by caravans and cargo ships as they appear. */
  trade: TradeOrder[];
  religion: ReligionPlan;
  /** What Great People do, taken in order by the first person of each kind. */
  people: PersonOrder[];
  /** Which Great People to pick when one is free, e.g. from finishing Liberty. */
  freePeople: string[];
  /** Cities missionaries and later prophets convert, in order. */
  missions: string[];
  /** Promotions to take, in order, per unit combat class. */
  promotions: Record<string, string[]>;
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
  /** Fixed number of specialists per building. Without it the city governor decides. */
  specialists?: Record<string, number>;
}

export type Focus = "balanced" | "food" | "production" | "gold" | "science" | "culture" | "faith" | "people";

export interface RoadOrder {
  id: string;
  /** Site IDs. */
  from: string;
  to: string;
  build: "BUILD_ROAD" | "BUILD_RAILROAD";
}

export interface Assault {
  /** ID of a foreign city. */
  city: string;
  turn: number;
  then: "puppet" | "annex" | "raze";
}

/** A city of another player. The save from turn 0 cannot contain these, so you enter what you see in the game. */
export interface ForeignCity {
  id: string;
  name: string;
  x: number;
  y: number;
  kind: "civ" | "state";
  population: number;
  /** Gold per turn the city makes, shown when you hover over it. */
  gold: number;
  /** Luxury and strategic resources it has and the other end of a route lacks, in both directions. */
  resources: number;
  /** Technologies they know and you do not. */
  techsAhead: number;
  /** Technologies they know in total, which makes their cities stronger. */
  techs: number;
  /** Buildings that matter for trade or defence. */
  buildings: string[];
  /** Unit type standing in the city. */
  garrison: string | null;
  /** Follows a religion that is not yours. */
  otherReligion: boolean;
  /** A rival's capital placed from the save: its player slot and its civilization or city-state type. */
  rival?: { player: number; civ: string };
  /** Grows by itself from turn 0, with food from its best tiles and borders from its palace. `population` is its size at founding. */
  grows?: boolean;
}

export interface TradeOrder {
  id: string;
  from: string;
  /** Site ID, or foreign city ID. */
  to: string;
  kind: "gold" | "food" | "production";
}

export type BeliefSlot = "pantheon" | "founder" | "follower" | "follower2" | "enhancer" | "bonus" | "reformation";
export interface ReligionPlan {
  beliefs: Partial<Record<BeliefSlot, string>>;
  /** Other civilizations that found a pantheon before you, which makes yours dearer. */
  rivalPantheons: number;
}

export interface PersonOrder {
  id: string;
  /** Unit class, e.g. UNITCLASS_SCIENTIST. */
  person: string;
  use: PersonUse;
  /** Site for hurrying or founding a religion, foreign city for a trade mission. */
  city?: string;
  x?: number;
  y?: number;
}
export type PersonUse = "improve" | "discover" | "hurry" | "trade" | "golden-age" | "culture" | "found" | "enhance" | "spread" | "great-work" | "keep";

export interface QueueItem {
  id: string;
  kind: "unit" | "building";
  type: string;
  /** Keep building copies for the rest of the plan. */
  repeat?: boolean;
  /** Pay gold as soon as it is affordable instead of using production. */
  buy?: boolean;
  /** Pay faith instead. */
  faith?: boolean;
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
  kind: "gold" | "culture" | "science" | "faith" | "tech";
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
  /** Specialists working in each building. */
  specialists: Record<string, number>;
  /** Progress towards each kind of Great Person, in hundredths. */
  people100: Record<string, number>;
  faiths: Faiths;
  damage: number;
  /** Set for a captured city you do not control directly. */
  puppet?: boolean;
  /** Captured and annexed, without a courthouse yet. */
  occupied?: boolean;
  /** Being burned down, one citizen per turn. */
  razing?: boolean;
  /** Turns of unrest left after being captured. */
  resistance: number;
  /** Great Works on display, by the kind of slot each one fills. */
  greatWorks: string[];
}

/** Accumulated religious pressure in a city, by what its citizens might follow. */
export type Faith = "none" | "pantheon" | "own" | "other";
export type Faiths = Record<Faith, number>;

export interface Unit {
  /** Stable across edits: derived from what created it, e.g. "q12#1". */
  id: string;
  type: string;
  tile: number;
  path: number[];
  goal: number | null;
  job: { tile: number; build: string; id: string | null } | null;
  /** Map version its path was computed for. */
  version: number;
  damage: number;
  xp: number;
  promotions: string[];
  /** Turns spent fortified, at most 2. */
  fortified: number;
  /** A siege weapon that is ready to fire. */
  setUp: boolean;
  /** How often a missionary or prophet can still spread. */
  spreads: number;
}

export interface TradeRoute {
  order: string;
  unit: string;
  from: string;
  to: string;
  kind: TradeOrder["kind"];
  sea: boolean;
  path: number[];
  /** Turn on which the caravan is free again. */
  ends: number;
}

export interface ForeignState {
  kind: ForeignCity["kind"];
  population: number;
  faiths: Faiths;
  damage: number;
  captured: boolean;
  /** Your religion has already been paid for converting it. */
  converted: boolean;
  /** Food and culture stored by a city that grows by itself. */
  food100: number;
  cultureStored: number;
  cultureLevel: number;
}

export interface ReligionState {
  /** Beliefs in force: just the pantheon until a prophet founds the religion. */
  beliefs: string[];
  pantheon: boolean;
  founded: boolean;
  enhanced: boolean;
  reformed: boolean;
  holyCity: string | null;
  prophets: number;
  /** Chance that no prophet has appeared yet although there is enough faith. */
  waiting: number;
  converted: string[];
}

export interface TileChange {
  improvement?: string;
  cleared?: boolean;
  route?: "ROUTE_ROAD" | "ROUTE_RAILROAD";
  /** Work done so far on each kind of build. */
  work?: Record<string, number>;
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
  /** Tile index → your city that owns it. */
  owners: Record<number, string>;
  /** Tile index → other player's city that owns it. You cannot settle or claim these tiles. */
  foreignOwners: Record<number, string>;
  tiles: Record<number, TileChange>;
  /** Tiles the save had not explored that the plan's units and cities have seen since, in the order seen. */
  seen: number[];
  /** Every tile the plan's units and cities have seen, explored in the save or not, in the order seen. */
  sighted: number[];
  /** Goes up whenever moving around may have become faster or slower. */
  mapVersion: number;
  faith: number;
  religion: ReligionState;
  foreign: Record<string, ForeignState>;
  routes: TradeRoute[];
  /** Great People born so far, by the counter that makes the next one dearer. */
  born: Record<string, number>;
  boughtWithFaith: Record<string, number>;
  generalPoints: number;
  admiralPoints: number;
  /** Science and culture of each past turn, which scientists and writers draw on. */
  scienceLog: number[];
  cultureLog: number[];
  attackBonusTurns: number;
  atWar: boolean;
  freeTechs: number;
  freePolicyPicks: number;
  /** Free Great People still to choose, and how many of the planned choices are used up. */
  freePeople: number;
  freePeopleTaken: number;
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
  faith: number;
  connected: boolean;
  /** Followers of each faith. */
  followers: Faiths;
  majority: Faith;
  /** Points per turn towards each kind of Great Person. */
  people: Record<string, { points: number; have: number; needed: number }>;
  strength: number;
  building: string | null;
  turnsLeft: number | null;
}

export interface RouteReport {
  order: string;
  gold: number;
  science: number;
  food: number;
  production: number;
}

export interface Report {
  happiness: number;
  goldPerTurn: number;
  sciencePerTurn: number;
  culturePerTurn: number;
  faithPerTurn: number;
  /** Faith needed for the next pantheon or prophet, or null when neither can come. */
  faithGoal: number | null;
  tradeSlots: number;
  tradeRoutes: RouteReport[];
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
