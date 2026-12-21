import { connected, feature, isWonder, tileYield, visibleResource } from "./tiles.ts";
import {
  addTo, CULTURE, FAITH, FOOD, GOLD, noYield, num, pct, PRODUCTION, SCIENCE, str, type YieldVector,
} from "./rulebook.ts";
import { jobs, specialistCount, specialistYield } from "./people.ts";
import { beliefSum, cityBeliefs, followers, founderBenefits, majority } from "./religion.ts";
import { connectionGold100, connections } from "./roads.ts";
import { tradeYield100 } from "./trade.ts";
import type { City, Focus, ForeignCity, RouteReport, Site, State, Unit } from "./types.ts";
import type { World } from "./world.ts";
import type { RulesRow } from "../rules/index.ts";

export const buildingClass = (w: World, building: string) => String(w.book.get("Buildings", building).BuildingClass);

export function policySum(w: World, s: State, column: string): number {
  let sum = 0;
  for (const policy of s.policies) sum += num(w.book.get("Policies", policy), column);
  return sum;
}

function buildingSum(w: World, city: City, column: string): number {
  let sum = 0;
  for (const building of city.buildings) sum += num(w.book.get("Buildings", building), column);
  return sum;
}

/** Part of the food basket kept when the city grows, as a percentage. */
export const foodKept = (w: World, city: City) => Math.min(100, buildingSum(w, city, "FoodKept"));

// ---- Happiness ----------------------------------------------------------------------------

export function luxuries(w: World, s: State): Set<string> {
  const found = new Set<string>();
  for (const key of Object.keys(s.owners)) {
    const type = connected(w, s, Number(key));
    if (type && num(w.book.get("Resources", type), "Happiness") > 0) found.add(type);
  }
  return found;
}

/** A land unit that can fight and stands in the city. */
export const garrison = (w: World, s: State, city: City): Unit | undefined =>
  s.units.find((u) => u.tile === city.tile && isMilitary(w, u) && w.book.get("Units", u.type).Domain === "DOMAIN_LAND");

/** Happiness that stays in one city. It can never exceed what the city's size allows. */
function localHappiness(w: World, s: State, city: City): number {
  const { book } = w;
  let local = buildingSum(w, city, "Happiness");
  for (const building of city.buildings) {
    const cls = buildingClass(w, building);
    for (const policy of s.policies) {
      for (const row of book.rows("Policy_BuildingClassHappiness", "PolicyType", policy)) {
        if (row.BuildingClassType === cls) local += num(row, "Happiness");
      }
    }
  }
  if (policySum(w, s, "HappinessPerGarrisonedUnit") > 0 && garrison(w, s, city)) local++;
  const beliefs = cityBeliefs(w, s, city);
  if (beliefs.length > 0) {
    const count = followers(w, city.faiths, city.population)[majority(w, city.faiths, city.population)];
    for (const b of beliefs) {
      const row = book.get("Beliefs", b);
      if (city.population >= num(row, "MinPopulation")) local += num(row, "HappinessPerCity");
      if (w.grid.onRiver(city.tile)) local += num(row, "RiverHappiness");
      for (const r of book.rows("Belief_BuildingClassHappiness", "BeliefType", b)) {
        if (count >= num(row, "MinFollowers") && hasClass(w, city, String(r.BuildingClassType))) local += num(r, "Happiness");
      }
    }
  }
  // India trades unhappiness per citizen for a lower limit.
  const cap = num(w.trait, "CityUnhappinessModifier") !== 0 ? Math.trunc((city.population * 20 + 15) / 30) : city.population;
  return Math.min(local, cap);
}

const hasClass = (w: World, city: City, cls: string) => city.buildings.some((b) => buildingClass(w, b) === cls);
const angry = (w: World, city: City) => city.occupied === true && buildingSum(w, city, "NoOccupiedUnhappiness") === 0;

export function happiness(w: World, s: State, foreign: readonly ForeignCity[] = []): number {
  const { book, handicap } = w;
  let happy = num(handicap, "HappinessDefault");
  for (const type of luxuries(w, s)) {
    happy += num(book.get("Resources", type), "Happiness");
    happy += num(handicap, "ExtraHappinessPerLuxury") + policySum(w, s, "ExtraHappinessPerLuxury");
  }
  happy += policySum(w, s, "ExtraHappiness") + founderBenefits(w, s, foreign).happiness;
  const perPopulation = policySum(w, s, "HappinessPerXPopulation");
  const halfSpecialists = policySum(w, s, "HalfSpecialistUnhappiness") > 0;
  const perRoute = policySum(w, s, "HappinessPerTradeRoute");
  if (perRoute > 0) happy += Math.trunc((connections(w, s).any.size * perRoute) / 100);

  let cities = 0;
  let angryCities = 0;
  let people = 0;
  let angryPeople = 0;
  for (const city of s.cities) {
    happy += localHappiness(w, s, city);
    happy += buildingSum(w, city, "UnmoddedHappiness") + policySum(w, s, "ExtraHappinessPerCity");
    for (const b of city.buildings) {
      happy += num(book.get("Buildings", b), "HappinessPerCity") * s.cities.length;
      const perPolicies = num(book.get("Buildings", b), "HappinessPerXPolicies");
      if (perPolicies > 0) happy += Math.trunc(s.policies.length / perPolicies);
      for (const r of book.rows("Building_BuildingClassHappiness", "BuildingType", b)) {
        happy += num(r, "Happiness") * s.cities.filter((c) => hasClass(w, c, String(r.BuildingClassType))).length;
      }
    }
    if (perPopulation > 0 && !city.puppet) happy += Math.trunc(city.population / perPopulation);

    const count = city.population - (halfSpecialists ? Math.trunc((specialistCount(city) + 1) / 2) : 0);
    if (angry(w, city)) {
      angryCities += book.define("UNHAPPINESS_PER_CAPTURED_CITY") * 100;
      angryPeople += Math.trunc(count * book.define("UNHAPPINESS_PER_OCCUPIED_POPULATION") * 100);
    } else {
      cities += book.define("UNHAPPINESS_PER_CITY") * 100;
      const here = count * book.define("UNHAPPINESS_PER_POPULATION") * 100;
      people += city.capital ? pct(here, 100 + policySum(w, s, "CapitalUnhappinessMod")) : here;
    }
  }
  const perCity = 100 + policySum(w, s, "CityCountUnhappinessMod") + num(w.trait, "CityUnhappinessModifier");
  const scale = (value: number) => pct(pct(pct(value, perCity), num(handicap, "NumCitiesUnhappinessMod")), num(w.size, "NumCitiesUnhappinessPercent"));
  people = pct(people, 100 + policySum(w, s, "UnhappinessMod") + empireSum(w, s, "UnhappinessModifier"));
  people = pct(people, 100 + num(w.trait, "PopulationUnhappinessModifier"));
  people = pct(people, num(handicap, "PopulationUnhappinessMod"));
  angryPeople = pct(angryPeople, num(handicap, "PopulationUnhappinessMod"));
  return happy - Math.trunc((scale(cities) + scale(angryCities) + people + angryPeople) / 100);
}

/** Adds up a building effect that counts for the whole empire. */
export const empireSum = (w: World, s: State, column: string): number => s.cities.reduce((sum, city) => sum + buildingSum(w, city, column), 0);

// ---- City yields --------------------------------------------------------------------------

export interface CityYields {
  /** Whole yields before percentage bonuses. */
  base: YieldVector;
  /** Extra yields per citizen, in hundredths. */
  perPop100: YieldVector;
  /** Percentage bonuses. */
  mod: YieldVector;
  /** Added after the percentages, in hundredths: trade routes, and production turned into gold or science. */
  extra100: YieldVector;
  /** Captured cities produce nothing while they resist or burn. */
  idle: boolean;
}

export const isIdle = (city: City): boolean => city.resistance > 0 || city.razing === true;

export function cityYields(w: World, s: State, city: City, happy: number): CityYields {
  const { book } = w;
  const base = noYield();
  addTo(base, tileYield(w, s, city.tile, city));
  for (const i of city.worked) addTo(base, tileYield(w, s, i, city));
  const kinds = new Map(jobs(w, city).map((j) => [j.building, j.specialist]));
  for (const [building, count] of Object.entries(city.specialists)) {
    const specialist = kinds.get(building);
    if (specialist) for (let n = 0; n < count; n++) addTo(base, specialistYield(w, s, specialist));
  }
  // Citizens without a tile or a job still make something.
  const lazy = specialistYield(w, s, "SPECIALIST_CITIZEN");
  for (let n = city.worked.length + specialistCount(city); n < city.population; n++) addTo(base, lazy);
  base[SCIENCE]! += city.population * book.define("SCIENCE_PER_POPULATION");

  const perPop100 = noYield();
  const mod = noYield();
  const beliefs = cityBeliefs(w, s, city);
  const faith = majority(w, city.faiths, city.population);
  const count = followers(w, city.faiths, city.population);
  const believers = count[faith];
  let worldWonders = 0;
  for (const building of city.buildings) {
    const where = { BuildingType: building };
    const cls = buildingClass(w, building);
    const row = book.get("Buildings", building);
    addTo(base, book.yieldsOf("Building_YieldChanges", where));
    addTo(perPop100, book.yieldsOf("Building_YieldChangesPerPop", where));
    addTo(mod, book.yieldsOf("Building_YieldModifiers", where));
    const later = str(row, "EnhancedYieldTech");
    if (later && s.techs.includes(later)) addTo(base, book.yieldsOf("Building_TechEnhancedYieldChanges", where));
    const religions = (count.own > 0 ? 1 : 0) + (count.other > 0 ? 1 : 0);
    addTo(base, book.yieldsOf("Building_YieldChangesPerReligion", where).map((value) => Math.trunc((value * religions) / 100)));
    for (const policy of s.policies) {
      const both = { PolicyType: policy, BuildingClassType: cls };
      addTo(base, book.yieldsOf("Policy_BuildingClassYieldChanges", both, "YieldChange"));
      addTo(mod, book.yieldsOf("Policy_BuildingClassYieldModifiers", both, "YieldMod"));
      for (const r of book.rows("Policy_BuildingClassCultureChanges", "PolicyType", policy)) {
        if (r.BuildingClassType === cls) base[CULTURE]! += num(r, "CultureChange");
      }
    }
    const isWorldWonder = wonderKind(w, building) === "world";
    if (isWorldWonder) worldWonders++;
    for (const b of beliefs) {
      if (believers >= num(book.get("Beliefs", b), "MinFollowers")) {
        addTo(base, book.yieldsOf("Belief_BuildingClassYieldChanges", { BeliefType: b, BuildingClassType: cls }, "YieldChange"));
      }
      if (isWorldWonder) addTo(base, book.yieldsOf("Belief_YieldChangeWorldWonder", { BeliefType: b }));
    }
    // Wonders elsewhere that improve this kind of building.
    for (const c of s.cities) {
      for (const b of c.buildings) addTo(base, book.yieldsOf("Building_BuildingClassYieldChanges", { BuildingType: b, BuildingClassType: cls }, "YieldChange"));
    }
  }
  for (const c of s.cities) for (const b of c.buildings) addTo(mod, book.yieldsOf("Building_GlobalYieldModifiers", { BuildingType: b }));
  for (const policy of s.policies) {
    if (city.capital) addTo(mod, book.yieldsOf("Policy_CapitalYieldModifiers", { PolicyType: policy }));
    if (city.greatWorks.length > 0) addTo(base, book.yieldsOf("Policy_GreatWorkYieldChanges", { PolicyType: policy }).map((v) => v * city.greatWorks.length));
  }
  base[CULTURE]! += policySum(w, s, "CulturePerCity") + num(w.trait, "CityCultureBonus") + city.greatWorks.length * book.define("BASE_CULTURE_PER_GREAT_WORK");
  if (garrison(w, s, city)) base[CULTURE]! += policySum(w, s, "CulturePerGarrisonedUnit");
  mod[CULTURE]! += buildingSum(w, city, "CultureRateModifier") + empireSum(w, s, "GlobalCultureRateModifier");
  if (worldWonders > 0) mod[CULTURE]! += policySum(w, s, "CultureWonderMultiplier");

  // The Hanse gains from every route to a city-state.
  const toStates = s.routes.filter((r) => s.foreign[r.to]?.kind === "state").length;
  mod[PRODUCTION]! += toStates * buildingSum(w, city, "CityStateTradeRouteProductionModifier");

  if (beliefs.length > 0) {
    const linked = connections(w, s).any.has(city.id);
    for (const b of beliefs) {
      const where = { BeliefType: b };
      if (city.population >= num(book.get("Beliefs", b), "MinPopulation")) addTo(base, book.yieldsOf("Belief_CityYieldChanges", where));
      if (linked) addTo(base, book.yieldsOf("Belief_YieldChangeTradeRoute", where));
      if (specialistCount(city) > 0) addTo(base, book.yieldsOf("Belief_YieldChangeAnySpecialist", where));
      for (let k = 0; k < mod.length; k++) mod[k]! += Math.min(believers, book.yieldsOf("Belief_MaxYieldModifierPerFollower", where, "Max")[k]!);
    }
  }
  if (num(w.trait, "FaithFromUnimprovedForest") === 1) {
    const woods = w.grid.neighbors(city.tile).filter((n) => feature(w, s, n) === "FEATURE_FOREST" && !s.tiles[n]?.improvement).length;
    base[FAITH]! += woods > 2 ? 2 : woods > 0 ? 1 : 0;
  }

  if (happy < 0) {
    const penalty = (kind: string) =>
      Math.max(-happy * book.define(`VERY_UNHAPPY_${kind}_PENALTY_PER_UNHAPPY`), book.define(`VERY_UNHAPPY_MAX_${kind}_PENALTY`));
    mod[PRODUCTION]! += penalty("PRODUCTION");
    mod[GOLD]! += penalty("GOLD");
  }
  if (s.goldenAgeTurns > 0) mod[PRODUCTION]! += num(book.get("Yields", "YIELD_PRODUCTION"), "GoldenAgeYieldMod");
  if (connections(w, s).rail.has(city.id)) mod[PRODUCTION]! += book.define("INDUSTRIAL_ROUTE_PRODUCTION_MOD");
  if (city.puppet) {
    mod[SCIENCE]! += book.define("PUPPET_SCIENCE_MODIFIER");
    mod[CULTURE]! += book.define("PUPPET_CULTURE_MODIFIER");
  }
  // Nothing in the game changes faith by a percentage.
  mod[FAITH] = 0;
  return { base, perPop100, mod, extra100: noYield(), idle: isIdle(city) };
}

export function yield100(y: CityYields, city: City, index: number, extraMod = 0): number {
  if (y.idle && index !== FOOD) return 0;
  const raw = y.base[index]! * 100 + y.perPop100[index]! * city.population;
  const full = pct(raw, Math.max(0, 100 + y.mod[index]! + extraMod));
  // The game counts culture and faith in whole points per city.
  const whole = index === CULTURE || index === FAITH ? Math.trunc(full / 100) * 100 : full;
  return whole + y.extra100[index]!;
}

export interface TradeIncome {
  routes: RouteReport[];
  /** Yields per city in hundredths. */
  cities: Map<string, YieldVector>;
}

/** What every caravan brings, by city. */
export function tradeIncome(w: World, s: State, foreign: readonly ForeignCity[], yields: Map<string, CityYields>): TradeIncome {
  const cities = new Map(s.cities.map((c) => [c.id, noYield()]));
  const gold = (city: City) => yield100(yields.get(city.id)!, city, GOLD);
  const routes = s.routes.map((route) => {
    const got = tradeYield100(w, s, foreign, route, gold);
    const from = cities.get(route.from);
    const to = cities.get(route.to);
    if (from) {
      from[GOLD]! += got.gold;
      from[SCIENCE]! += got.science;
    }
    if (to) {
      to[FOOD]! += got.food;
      to[PRODUCTION]! += got.production;
    }
    return { order: route.order, gold: got.gold / 100, science: got.science / 100, food: got.food / 100, production: got.production / 100 };
  });
  return { routes, cities };
}

/** Gold per turn from cities joined to the capital, in hundredths. */
export const connectionIncome100 = (w: World, s: State): number => {
  const { any } = connections(w, s);
  return s.cities.reduce((sum, city) => sum + (any.has(city.id) ? connectionGold100(w, s, city) : 0), 0);
};

export function foodEaten(w: World, s: State, city: City): number {
  const each = w.book.define("FOOD_CONSUMPTION_PER_POPULATION");
  const spared = policySum(w, s, "HalfSpecialistFood") > 0 ? Math.trunc((specialistCount(city) * each) / 2) : 0;
  return city.population * each - spared;
}

/** Food gained or lost this turn, in hundredths. */
export function foodSurplus100(w: World, s: State, city: City, y: CityYields, happy: number, settler: boolean): number {
  let surplus = yield100(y, city, FOOD) - foodEaten(w, s, city) * 100;
  if (settler) surplus = Math.min(0, surplus);
  if (city.population === 1 && city.food100 < 100) surplus = Math.max(0, surplus);
  if (surplus > 0) {
    let mod = 100 + policySum(w, s, "CityGrowthMod");
    if (city.capital) mod += policySum(w, s, "CapitalGrowthMod");
    for (const b of cityBeliefs(w, s, city)) {
      const row = w.book.get("Beliefs", b);
      if (!s.atWar || num(row, "RequiresPeace") !== 1) mod += num(row, "CityGrowthModifier");
    }
    if (happy <= w.book.define("VERY_UNHAPPY_THRESHOLD")) mod += w.book.define("VERY_UNHAPPY_GROWTH_PENALTY");
    else if (happy < 0) mod += w.book.define("UNHAPPY_GROWTH_PENALTY");
    surplus = pct(surplus, mod);
  }
  return surplus;
}

/** Surplus food becomes production while a Settler is being trained, with diminishing returns. */
export function settlerFoodProduction(surplus: number): number {
  if (surplus <= 0) return 0;
  if (surplus <= 2) return surplus;
  if (surplus <= 4) return Math.trunc((200 + (surplus - 2) * 50) / 100);
  return Math.trunc((300 + (surplus - 4) * 25) / 100);
}

export function growthThreshold(w: World, population: number): number {
  const extra = population - 1;
  const base =
    w.book.define("BASE_CITY_GROWTH_THRESHOLD") +
    Math.trunc(extra * w.book.define("CITY_GROWTH_MULTIPLIER")) +
    Math.trunc(extra ** w.book.define("CITY_GROWTH_EXPONENT"));
  return Math.max(1, pct(base, num(w.speed, "GrowthPercent")));
}

// ---- Citizens -----------------------------------------------------------------------------

const FOCUS_INDEX: Partial<Record<Focus, number>> = {
  food: FOOD, production: PRODUCTION, gold: GOLD, science: SCIENCE, culture: CULTURE, faith: FAITH,
};
const VALUE_DEFINES = ["FOOD", "PRODUCTION", "GOLD", "SCIENCE", "CULTURE", "FAITH"];

/**
 * Puts citizens on tiles and into specialist jobs the way the game's city governor does: the best place
 * first, one citizen at a time.
 */
export function assignCitizens(w: World, s: State, city: City, site: Site | undefined, happy: number): void {
  const { book } = w;
  const taken = new Set(s.cities.flatMap((c) => [c.tile, ...(c === city ? [] : c.worked)]));
  const open = new Map<number, YieldVector>();
  for (const i of w.grid.within(city.tile, 3)) {
    if (s.owners[i] === undefined || taken.has(i)) continue;
    const gives = tileYield(w, s, i, city);
    if (gives.some((v) => v > 0)) open.set(i, gives);
  }
  city.worked = [];
  city.specialists = {};
  for (const key of site?.locked ?? []) {
    const [x, y] = key.split(",").map(Number) as [number, number];
    const i = w.grid.index(x, y);
    if (open.has(i) && city.worked.length < city.population) {
      city.worked.push(i);
      open.delete(i);
    }
  }
  const halfFood = policySum(w, s, "HalfSpecialistFood") > 0;
  const halfAnger = policySum(w, s, "HalfSpecialistUnhappiness") > 0;
  const places = jobs(w, city).map((j) => ({ ...j, gives: specialistYield(w, s, j.specialist), points: num(book.get("Specialists", j.specialist), "GreatPeopleRateChange") }));
  let busy = city.worked.length;
  const fixed = site?.specialists;
  if (fixed) {
    for (const p of places) {
      const count = Math.min(p.slots, fixed[p.building] ?? 0, city.population - busy);
      if (count > 0) city.specialists[p.building] = count;
      busy += Math.max(0, count);
    }
  }

  const start = cityYields(w, s, city, happy);
  let surplus = yield100(start, city, FOOD) / 100 - foodEaten(w, s, city);
  // You do not control puppets, and they chase gold.
  const focus: Focus = city.puppet ? (surplus < 0 ? "balanced" : "gold") : (site?.focus ?? "balanced");
  const weights = VALUE_DEFINES.map((name) => book.define(`AI_CITIZEN_VALUE_${name}`));
  const focusIndex = FOCUS_INDEX[focus];
  if (focusIndex !== undefined) weights[focusIndex]! *= 3;
  const lazy = book.yieldsOf("SpecialistYields", { SpecialistType: "SPECIALIST_CITIZEN" });
  const worthwhile = (specialist: string) => {
    if (focusIndex === undefined) return true;
    const gives = book.yieldsOf("SpecialistYields", { SpecialistType: specialist })[focusIndex]! * (halfFood || halfAnger ? 2 : 1);
    return gives >= lazy[focusIndex]!;
  };

  for (; busy < city.population; busy++) {
    let foodWeight = weights[FOOD]!;
    if (focus === "balanced" || focus === "food") {
      if (surplus < 2) foodWeight *= 8;
      else if (focus === "balanced") foodWeight /= 2;
    } else {
      foodWeight = surplus < 0 ? foodWeight * 8 : foodWeight / 2;
    }
    if (focus === "balanced" && city.population < 5) foodWeight *= 4;
    const worth = (gives: YieldVector, food: number) => {
      let value = Math.trunc(foodWeight * food);
      for (let k = 1; k < gives.length; k++) value += weights[k]! * gives[k]!;
      return value;
    };
    let best = -1;
    let bestValue = -1;
    for (const [i, gives] of open) {
      const value = worth(gives, gives[FOOD]!);
      if (value > bestValue) {
        best = i;
        bestValue = value;
      }
    }
    let job: (typeof places)[number] | null = null;
    let jobValue = 0;
    let jobRank = 0;
    if (!fixed) {
      for (const p of places) {
        const free = p.slots - (city.specialists[p.building] ?? 0);
        if (free <= 0) continue;
        const value = worth(p.gives, p.gives[FOOD]! + (halfFood ? 1 : 0)) + p.points * 3 * (focus === "people" ? 3 : 1) + (halfAnger ? (happy < 0 ? 10 : 5) : 0);
        // Buildings with several free places are preferred a little.
        const rank = value + Math.trunc((value * (p.slots - 1)) / 10);
        if (rank > jobRank) {
          job = p;
          jobRank = rank;
          jobValue = value;
        }
      }
    }
    if (job && worthwhile(job.specialist) && (best < 0 || jobValue >= bestValue)) {
      city.specialists[job.building] = (city.specialists[job.building] ?? 0) + 1;
      surplus += job.gives[FOOD]! + (halfFood ? 1 : 0);
    } else if (best >= 0 && !(job && jobValue >= bestValue)) {
      surplus += open.get(best)![FOOD]!;
      open.delete(best);
      city.worked.push(best);
    }
  }
}

// ---- Borders ------------------------------------------------------------------------------

export function borderThreshold(w: World, s: State, city: City): number {
  const { book } = w;
  let exponent = book.define("CULTURE_COST_LATER_PLOT_EXPONENT");
  exponent *= (100 + policySum(w, s, "PlotCultureExponentModifier")) / 100;
  const extra = Math.trunc((city.cultureLevel * book.define("CULTURE_COST_LATER_PLOT_MULTIPLIER")) ** exponent);
  let cost = book.define("CULTURE_COST_FIRST_PLOT") + extra;
  const mod = policySum(w, s, "PlotCultureCostModifier") + num(w.trait, "PlotCultureCostModifier") + buildingSum(w, city, "PlotCultureCostModifier") + empireSum(w, s, "GlobalPlotCultureCostModifier") +
    beliefSum(w, cityBeliefs(w, s, city), "PlotCultureCostModifier");
  if (mod !== 0) cost = pct(cost, 100 + Math.max(mod, book.define("CULTURE_PLOT_COST_MOD_MINIMUM")));
  cost = pct(cost, num(w.speed, "CulturePercent"));
  const round = book.define("CULTURE_COST_VISIBLE_DIVISOR");
  return Math.trunc(cost / round) * round;
}

/** The tile a city claims next. The game picks at random between equally good tiles; we take the nearest. */
export function nextBorderTile(w: World, s: State, city: City): number | null {
  return pickBorderTile(w, s, city);
}

/** Who owns a tile: one of your cities or another player's. */
export const tileOwner = (s: State, i: number): string | undefined => s.owners[i] ?? s.foreignOwners[i];

/** The tile any city claims next, yours or another player's. */
export function pickBorderTile(w: World, s: State, city: { id: string; tile: number }): number | null {
  const { book, grid } = w;
  const range = book.define("MAXIMUM_ACQUIRE_PLOT_DISTANCE");
  const reach = influence(w, s, city.tile, range);
  let best: number | null = null;
  let lowest = Infinity;
  for (const i of grid.within(city.tile, range)) {
    if (tileOwner(s, i) !== undefined) continue;
    const tile = grid.tile(i);
    const distance = grid.distance(city.tile, i);
    let cost = (reach.get(i) ?? 99) * book.define("PLOT_INFLUENCE_DISTANCE_MULTIPLIER");
    const resource = visibleResource(w, s, i);
    const bonus = (type: string) => num(book.get("Resources", type), "ResourceUsage") === 0;
    if (resource) {
      if (!bonus(resource)) cost += book.define("PLOT_INFLUENCE_RESOURCE_COST");
      else if (distance <= 3) cost += book.define("PLOT_INFLUENCE_RESOURCE_COST") + 1;
    } else {
      if (tile.plot === "water") cost += book.define("PLOT_INFLUENCE_WATER_COST");
      if (distance > 3) cost += book.define("PLOT_INFLUENCE_RING_COST");
    }
    if (isWonder(w, i)) cost += book.define("PLOT_INFLUENCE_NW_COST");
    cost += book.define("PLOT_INFLUENCE_YIELD_POINT_COST") * tileYield(w, s, i).reduce((a, b) => a + b, 0);
    let touching = false;
    for (const n of grid.neighbors(i)) {
      if (tileOwner(s, n) === city.id) touching = true;
      if (tileOwner(s, n) !== undefined) continue;
      const near = visibleResource(w, s, n);
      if (near && (grid.distance(city.tile, n) <= 3 || !bonus(near))) cost--;
      if (isWonder(w, n)) cost--;
    }
    if (!touching) cost += book.define("PLOT_INFLUENCE_NO_ADJACENT_OWNED_COST");
    if (cost < lowest) {
      lowest = cost;
      best = i;
    }
  }
  return best;
}

function influence(w: World, s: State, from: number, range: number): Map<number, number> {
  const { book, grid } = w;
  const reach = new Map<number, number>([[from, 0]]);
  const queue = [from];
  while (queue.length > 0) {
    const at = queue.shift()!;
    for (const n of grid.neighbors(at)) {
      if (grid.distance(from, n) > range) continue;
      const tile = grid.tile(n);
      let step = 1;
      if (at !== from) {
        step = grid.riverBetween(at, n) ? book.define("INFLUENCE_RIVER_COST") : 0;
        if (tile.plot === "mountain") step += book.define("INFLUENCE_MOUNTAIN_COST");
        else {
          if (tile.plot === "hills") step += book.define("INFLUENCE_HILL_COST");
          step += num(book.table("Terrains")[tile.terrain], "InfluenceCost");
          if (tile.feature && !s.tiles[n]?.cleared) step += num(book.get("Features", tile.feature), "InfluenceCost");
        }
        step = Math.min(3, Math.max(1, step));
      }
      const total = reach.get(at)! + step;
      if (total < (reach.get(n) ?? Infinity)) {
        reach.set(n, total);
        queue.push(n);
      }
    }
  }
  return reach;
}

// ---- Costs --------------------------------------------------------------------------------

export function techCost(w: World, s: State, tech: string): number {
  let cost = num(w.book.get("Technologies", tech), "Cost");
  for (const row of [w.handicap, w.size, w.speed]) cost = pct(cost, num(row, "ResearchPercent"));
  cost = Math.max(1, cost) * 100;
  cost = pct(cost, 100 + Math.trunc(num(w.size, "NumCitiesTechCostMod")) * (Math.max(1, s.mostCities) + s.cities.filter((c) => c.puppet).length));
  return Math.ceil(cost / 100);
}

/** The middle price of everything you could research now. */
export function medianTechCost(w: World, s: State): number {
  const costs = w.book
    .table("Technologies")
    .filter((row) => canResearch(w, s.techs, String(row.Type)))
    .map((row) => techCost(w, s, String(row.Type)))
    .sort((a, b) => a - b);
  if (costs.length === 0) return 0;
  return Math.trunc((costs[Math.trunc((costs.length - 1) / 2)]! + costs[Math.trunc(costs.length / 2)]!) / 2);
}

export const canResearch = (w: World, known: readonly string[], tech: string): boolean =>
  !known.includes(tech) &&
  num(w.book.get("Technologies", tech), "Disable") !== 1 &&
  w.book.rows("Technology_PrereqTechs", "TechType", tech).every((r) => known.includes(String(r.PrereqTech)));

export function policyCost(w: World, s: State): number {
  const { book } = w;
  const owned = s.policies.length - s.freePolicies;
  let cost = Math.trunc((owned * book.define("POLICY_COST_INCREASE_TO_BE_EXPONENTED")) ** book.define("POLICY_COST_EXPONENT"));
  cost += book.define("BASE_POLICY_COST");
  let perCity = Math.trunc(num(w.size, "NumCitiesPolicyCostMod"));
  perCity = pct(perCity, 100 + policySum(w, s, "NumCitiesPolicyCostDiscount"));
  cost += Math.trunc((cost * (Math.max(1, s.mostCities) - 1) * perCity) / 100);
  cost = pct(cost, 100 + policySum(w, s, "PolicyCostModifier") + num(w.trait, "PolicyCostModifier") + empireSum(w, s, "PolicyCostModifier"));
  cost = pct(cost, num(w.speed, "CulturePercent"));
  cost = pct(cost, num(w.handicap, "PolicyPercent"));
  const round = book.define("POLICY_COST_VISIBLE_DIVISOR");
  return Math.trunc(cost / round) * round;
}

export function itemRow(w: World, kind: "unit" | "building", type: string): RulesRow {
  return w.book.get(kind === "unit" ? "Units" : "Buildings", type);
}

export function productionCost(w: World, s: State, kind: "unit" | "building", type: string): number {
  const row = itemRow(w, kind, type);
  let cost = num(row, "Cost") + num(row, "NumCityCostMod") * (kind === "building" ? s.cities.length : 0);
  cost = pct(cost, num(w.speed, kind === "unit" ? "TrainPercent" : "ConstructPercent"));
  return Math.max(1, cost);
}

export function purchaseCost(w: World, s: State, kind: "unit" | "building", type: string): number | null {
  const { book } = w;
  const modifier = num(itemRow(w, kind, type), "HurryCostModifier");
  if (modifier < 0) return null;
  const base = productionCost(w, s, kind, type) * book.define("GOLD_PURCHASE_GOLD_PER_PRODUCTION");
  let cost = Math.trunc(base ** book.define("HURRY_GOLD_PRODUCTION_EXPONENT"));
  let hurry = 100;
  for (const p of s.policies) {
    for (const r of book.rows("Policy_HurryModifiers", "PolicyType", p)) if (r.HurryType === "HURRY_GOLD") hurry += num(r, "HurryCostModifier");
  }
  for (const c of s.cities) for (const b of c.buildings) {
    for (const r of book.rows("Building_HurryModifiers", "BuildingType", b)) if (r.HurryType === "HURRY_GOLD") hurry += num(r, "HurryCostModifier");
  }
  cost = pct(pct(cost, hurry), num(w.speed, "HurryPercent"));
  cost = pct(cost, 100 + modifier);
  cost = pct(cost, 100 + policySum(w, s, kind === "unit" ? "UnitPurchaseCostModifier" : "BuildingPurchaseCostModifier"));
  const round = book.define("GOLD_PURCHASE_VISIBLE_DIVISOR");
  return Math.trunc(cost / round) * round;
}

const limit = (row: RulesRow, column: string) => num(row, column) > 0;

export function wonderKind(w: World, building: string): "world" | "national" | null {
  const cls = w.book.get("BuildingClasses", buildingClass(w, building));
  if (limit(cls, "MaxGlobalInstances") || limit(cls, "MaxTeamInstances")) return "world";
  return limit(cls, "MaxPlayerInstances") ? "national" : null;
}

/** Percentage bonus that applies only while building this item. */
export function itemModifier(w: World, s: State, city: City, kind: "unit" | "building", type: string): number {
  const { book } = w;
  const row = itemRow(w, kind, type);
  let mod = 0;
  if (kind === "building") {
    const cls = String(row.BuildingClass);
    if (wonderKind(w, type)) {
      mod += buildingSum(w, city, "WonderProductionModifier") + policySum(w, s, "WonderProductionModifier") + num(w.trait, "WonderProductionModifier");
      const tech = str(row, "PrereqTech");
      const era = tech ? num(book.get("Eras", String(book.get("Technologies", tech).Era)), "ID") : 0;
      for (const b of cityBeliefs(w, s, city)) {
        const until = str(book.get("Beliefs", b), "ObsoleteEra");
        if (!until || era < num(book.get("Eras", until), "ID")) mod += num(book.get("Beliefs", b), "WonderProductionModifier");
      }
    } else {
      mod += buildingSum(w, city, "BuildingProductionModifier") + policySum(w, s, "BuildingProductionModifier");
    }
    for (const policy of s.policies) {
      for (const r of book.rows("Policy_BuildingClassProductionModifiers", "PolicyType", policy)) {
        if (r.BuildingClassType === cls) mod += num(r, "ProductionModifier");
      }
    }
    const capital = s.cities.find((c) => c.capital);
    if (capital && capital !== city && capital.buildings.includes(type)) mod += num(w.trait, "CapitalBuildingModifier");
    return mod;
  }
  const combat = str(row, "CombatClass");
  for (const policy of s.policies) {
    for (const r of book.rows("Policy_UnitCombatProductionModifiers", "PolicyType", policy)) {
      if (r.UnitCombatType === combat) mod += num(r, "ProductionModifier");
    }
  }
  if (num(row, "Found") === 1) {
    mod += policySum(w, s, "SettlerProductionModifier");
    if (city.capital) mod += policySum(w, s, "CapitalSettlerProductionModifier");
  }
  if (num(row, "MilitaryProduction") === 1) {
    mod += buildingSum(w, city, "MilitaryProductionModifier") + policySum(w, s, "MilitaryProductionModifier");
  }
  for (const building of city.buildings) {
    for (const r of book.rows("Building_UnitCombatProductionModifiers", "BuildingType", building)) {
      if (r.UnitCombatType === combat) mod += num(r, "Modifier");
    }
    for (const r of book.rows("Building_DomainProductionModifiers", "BuildingType", building)) {
      if (r.DomainType === row.Domain) mod += num(r, "Modifier");
    }
  }
  return mod;
}

// ---- Gold and resources -------------------------------------------------------------------

export function unitUpkeep(w: World, s: State): number {
  if (s.cities.length === 0) return 0;
  const { book, handicap, trait } = w;
  const row = (unit: Unit) => book.get("Units", unit.type);
  const each = book.define("INITIAL_GOLD_PER_UNIT_TIMES_100");
  const guarded = policySum(w, s, "GarrisonFreeMaintenance") > 0 ? new Set(s.cities.map((c) => garrison(w, s, c))) : new Set();
  const isFree = (unit: Unit) => num(row(unit), "NoMaintenance") === 1 || guarded.has(unit);
  const free = num(handicap, "GoldFreeUnits") + book.define("INITIAL_FREE_OUTSIDE_UNITS") + policySum(w, s, "BaseFreeUnits");
  const payable = s.units.filter((u) => !isFree(u));
  let base = Math.max(0, payable.length - free) * each;
  for (const [domain, column] of [["DOMAIN_LAND", "LandUnitMaintenanceModifier"], ["DOMAIN_SEA", "NavalUnitMaintenanceModifier"]] as const) {
    const mod = num(trait, column);
    if (mod !== 0) base += Math.trunc((mod * payable.filter((u) => isMilitary(w, u) && row(u).Domain === domain).length * each) / 100);
  }
  for (const r of trait ? book.rows("Trait_MaintenanceModifierUnitCombats", "TraitType", String(trait.Type)) : []) {
    const cost = s.units.filter((u) => row(u).CombatClass === r.UnitCombatType).length * each;
    base += pct(cost, 100 + num(r, "MaintenanceModifier")) - cost;
  }
  const progress = s.turn / w.gameLength;
  const cost =
    (Math.max(0, base / 100) * (1 + progress * book.define("UNIT_MAINTENANCE_GAME_MULTIPLIER"))) **
    (1 + progress / book.define("UNIT_MAINTENANCE_GAME_EXPONENT_DIVISOR"));
  const total = (cost * (100 + policySum(w, s, "UnitGoldMaintenanceMod"))) / 100;
  return Math.max(0, Math.trunc((total * num(handicap, "UnitCostPercent")) / 100));
}

export function buildingUpkeep(w: World, s: State): number {
  let total = 0;
  for (const city of s.cities) {
    for (const building of city.buildings) {
      if (!city.free.includes(building)) total += num(w.book.get("Buildings", building), "GoldMaintenance");
    }
  }
  return pct(pct(total, 100 + policySum(w, s, "BuildingGoldMaintenanceMod")), num(w.handicap, "BuildingCostPercent"));
}

const unitNeeds = (w: World, type: string) => w.book.rows("Unit_ResourceQuantityRequirements", "UnitType", type);
const buildingNeeds = (w: World, type: string) => w.book.rows("Building_ResourceQuantityRequirements", "BuildingType", type);

export function strategicResources(w: World, s: State): Record<string, { have: number; used: number }> {
  const out: Record<string, { have: number; used: number }> = {};
  const entry = (type: string) => (out[type] ??= { have: 0, used: 0 });
  for (const key of Object.keys(s.owners)) {
    const i = Number(key);
    const type = connected(w, s, i);
    if (type && num(w.book.get("Resources", type), "ResourceUsage") === 1) entry(type).have += w.grid.tile(i).resourceCount;
  }
  for (const r of w.trait ? w.book.rows("Trait_ResourceQuantityModifiers", "TraitType", String(w.trait.Type)) : []) {
    const type = String(r.ResourceType);
    if (out[type]) out[type].have = pct(out[type].have, 100 + num(r, "ResourceQuantityModifier"));
  }
  const bonus = policySum(w, s, "StrategicResourceMod");
  if (bonus > 0) for (const item of Object.values(out)) item.have = pct(item.have, bonus);
  for (const city of s.cities) {
    for (const b of city.buildings) for (const row of w.book.rows("Building_ResourceQuantity", "BuildingType", b)) entry(String(row.ResourceType)).have += num(row, "Quantity");
  }
  for (const unit of s.units) for (const row of unitNeeds(w, unit.type)) entry(String(row.ResourceType)).used += num(row, "Cost");
  for (const city of s.cities) {
    for (const b of city.buildings) for (const row of buildingNeeds(w, b)) entry(String(row.ResourceType)).used += num(row, "Cost");
  }
  return out;
}

export function resourceNeeds(w: World, kind: "unit" | "building", type: string): { resource: string; amount: number }[] {
  return (kind === "unit" ? unitNeeds(w, type) : buildingNeeds(w, type)).map((row) => ({
    resource: String(row.ResourceType),
    amount: num(row, "Cost"),
  }));
}

export function goldenAgeThreshold(w: World, s: State): number {
  const { book } = w;
  let points = book.define("GOLDEN_AGE_BASE_THRESHOLD_HAPPINESS") + s.goldenAges * book.define("GOLDEN_AGE_EACH_GA_ADDITIONAL_HAPPINESS");
  points += Math.trunc(points * (s.cities.length - 1) * book.define("GOLDEN_AGE_THRESHOLD_CITY_MULTIPLIER"));
  points = pct(points, num(w.speed, "GreatPeoplePercent"));
  const round = book.define("GOLDEN_AGE_VISIBLE_THRESHOLD_DIVISOR");
  return Math.trunc(points / round) * round;
}

export const isMilitary = (w: World, unit: Unit) => num(w.book.get("Units", unit.type), "Combat") > 0;
