import { tileYield, connected, isWonder, visibleResource } from "./tiles.ts";
import {
  addTo, CULTURE, FOOD, GOLD, noYield, num, pct, PRODUCTION, SCIENCE, str, type YieldVector,
} from "./rulebook.ts";
import type { City, Focus, Site, State, Unit } from "./types.ts";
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

export function happiness(w: World, s: State): number {
  const { book, handicap } = w;
  let happy = num(handicap, "HappinessDefault");
  for (const type of luxuries(w, s)) {
    happy += num(book.get("Resources", type), "Happiness");
    happy += num(handicap, "ExtraHappinessPerLuxury") + policySum(w, s, "ExtraHappinessPerLuxury");
  }
  happy += policySum(w, s, "ExtraHappiness");
  const perPopulation = policySum(w, s, "HappinessPerXPopulation");

  let cityUnhappy = 0;
  let peopleUnhappy = 0;
  for (const city of s.cities) {
    let local = buildingSum(w, city, "Happiness");
    for (const building of city.buildings) {
      const cls = buildingClass(w, building);
      for (const policy of s.policies) {
        for (const row of book.rows("Policy_BuildingClassHappiness", "PolicyType", policy)) {
          if (row.BuildingClassType === cls) local += num(row, "Happiness");
        }
      }
    }
    happy += Math.min(local, city.population); // local happiness cannot exceed the city's size
    happy += buildingSum(w, city, "UnmoddedHappiness") + policySum(w, s, "ExtraHappinessPerCity");
    if (perPopulation > 0) happy += Math.trunc(city.population / perPopulation);

    cityUnhappy += book.define("UNHAPPINESS_PER_CITY") * 100;
    let people = city.population * book.define("UNHAPPINESS_PER_POPULATION") * 100;
    if (city.capital) people = pct(people, 100 + policySum(w, s, "CapitalUnhappinessMod"));
    peopleUnhappy += people;
  }
  cityUnhappy = pct(cityUnhappy, 100 + policySum(w, s, "CityCountUnhappinessMod") + num(w.trait, "CityUnhappinessModifier"));
  cityUnhappy = pct(cityUnhappy, num(handicap, "NumCitiesUnhappinessMod"));
  cityUnhappy = pct(cityUnhappy, num(w.size, "NumCitiesUnhappinessPercent"));
  peopleUnhappy = pct(peopleUnhappy, 100 + policySum(w, s, "UnhappinessMod"));
  peopleUnhappy = pct(peopleUnhappy, 100 + num(w.trait, "PopulationUnhappinessModifier"));
  peopleUnhappy = pct(peopleUnhappy, num(handicap, "PopulationUnhappinessMod"));
  return happy - Math.trunc((cityUnhappy + peopleUnhappy) / 100);
}

// ---- City yields --------------------------------------------------------------------------

export interface CityYields {
  /** Whole yields before percentage bonuses. */
  base: YieldVector;
  /** Extra yields per citizen, in hundredths. */
  perPop100: YieldVector;
  /** Percentage bonuses. */
  mod: YieldVector;
}

export function cityYields(w: World, s: State, city: City, happy: number): CityYields {
  const { book } = w;
  const base = noYield();
  addTo(base, tileYield(w, s, city.tile, city));
  for (const i of city.worked) addTo(base, tileYield(w, s, i, city));
  // A citizen without a tile to work gives 1 production.
  base[PRODUCTION]! += Math.max(0, city.population - city.worked.length);
  base[SCIENCE]! += city.population * book.define("SCIENCE_PER_POPULATION");

  const perPop100 = noYield();
  const mod = noYield();
  for (const building of city.buildings) {
    const where = { BuildingType: building };
    const cls = buildingClass(w, building);
    addTo(base, book.yieldsOf("Building_YieldChanges", where));
    addTo(perPop100, book.yieldsOf("Building_YieldChangesPerPop", where));
    addTo(mod, book.yieldsOf("Building_YieldModifiers", where));
    for (const policy of s.policies) {
      const both = { PolicyType: policy, BuildingClassType: cls };
      addTo(base, book.yieldsOf("Policy_BuildingClassYieldChanges", both, "YieldChange"));
      addTo(mod, book.yieldsOf("Policy_BuildingClassYieldModifiers", both, "YieldMod"));
      for (const row of book.rows("Policy_BuildingClassCultureChanges", "PolicyType", policy)) {
        if (row.BuildingClassType === cls) base[CULTURE]! += num(row, "CultureChange");
      }
    }
  }
  for (const policy of s.policies) {
    const where = { PolicyType: policy };
    addTo(base, book.yieldsOf("Policy_CityYieldChanges", where));
    if (city.capital) {
      addTo(base, book.yieldsOf("Policy_CapitalYieldChanges", where));
      addTo(perPop100, book.yieldsOf("Policy_CapitalYieldPerPopChanges", where));
      addTo(mod, book.yieldsOf("Policy_CapitalYieldModifiers", where));
    }
  }
  base[CULTURE]! += policySum(w, s, "CulturePerCity") + num(w.trait, "CityCultureBonus");
  mod[CULTURE]! += buildingSum(w, city, "CultureRateModifier");

  if (happy < 0) {
    const penalty = (kind: string) =>
      Math.max(-happy * book.define(`VERY_UNHAPPY_${kind}_PENALTY_PER_UNHAPPY`), book.define(`VERY_UNHAPPY_MAX_${kind}_PENALTY`));
    mod[PRODUCTION]! += penalty("PRODUCTION");
    mod[GOLD]! += penalty("GOLD");
  }
  if (s.goldenAgeTurns > 0) mod[PRODUCTION]! += num(book.get("Yields", "YIELD_PRODUCTION"), "GoldenAgeYieldMod");
  return { base, perPop100, mod };
}

export function yield100(y: CityYields, city: City, index: number, extraMod = 0): number {
  const raw = y.base[index]! * 100 + y.perPop100[index]! * city.population;
  return pct(raw, Math.max(0, 100 + y.mod[index]! + extraMod));
}

export const foodEaten = (w: World, city: City) => city.population * w.book.define("FOOD_CONSUMPTION_PER_POPULATION");

/** Food gained or lost this turn, in hundredths. */
export function foodSurplus100(w: World, s: State, city: City, y: CityYields, happy: number, settler: boolean): number {
  let surplus = yield100(y, city, FOOD) - foodEaten(w, city) * 100;
  if (settler) return Math.min(0, surplus);
  if (surplus > 0) {
    let mod = 100 + policySum(w, s, "CityGrowthMod");
    if (city.capital) mod += policySum(w, s, "CapitalGrowthMod");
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
  food: FOOD, production: PRODUCTION, gold: GOLD, science: SCIENCE, culture: CULTURE,
};
const VALUE_DEFINES = ["FOOD", "PRODUCTION", "GOLD", "SCIENCE", "CULTURE", "FAITH"];

/** Puts citizens on tiles the way the game's city governor does: best tile first, one at a time. */
export function assignCitizens(w: World, s: State, city: City, site: Site | undefined, happy: number): void {
  const taken = new Set(s.cities.flatMap((c) => [c.tile, ...(c === city ? [] : c.worked)]));
  const open = new Map<number, YieldVector>();
  for (const i of w.grid.within(city.tile, 3)) {
    if (s.owners[i] === undefined || taken.has(i)) continue;
    const gives = tileYield(w, s, i, city);
    if (gives.some((v) => v > 0)) open.set(i, gives);
  }
  city.worked = [];
  for (const key of site?.locked ?? []) {
    const [x, y] = key.split(",").map(Number) as [number, number];
    const i = w.grid.index(x, y);
    if (open.has(i) && city.worked.length < city.population) {
      city.worked.push(i);
      open.delete(i);
    }
  }
  const focus = site?.focus ?? "balanced";
  const weights = VALUE_DEFINES.map((name) => w.book.define(`AI_CITIZEN_VALUE_${name}`));
  const focusIndex = FOCUS_INDEX[focus];
  if (focusIndex !== undefined) weights[focusIndex]! *= 3;

  const start = cityYields(w, s, city, happy);
  let food = yield100(start, city, FOOD) / 100 - foodEaten(w, city);
  while (city.worked.length < city.population && open.size > 0) {
    let foodWeight = weights[FOOD]!;
    if (focus === "balanced" || focus === "food") {
      if (food < 2) foodWeight *= 8;
      else if (focus === "balanced") foodWeight /= 2;
    } else {
      foodWeight = food < 0 ? foodWeight * 8 : foodWeight / 2;
    }
    if (focus === "balanced" && city.population < 5) foodWeight *= 4;
    let best = -1;
    let bestValue = -1;
    for (const [i, gives] of open) {
      let value = Math.trunc(foodWeight * gives[FOOD]!);
      for (let k = 1; k < gives.length; k++) value += weights[k]! * gives[k]!;
      if (value > bestValue) {
        best = i;
        bestValue = value;
      }
    }
    food += open.get(best)![FOOD]!;
    open.delete(best);
    city.worked.push(best);
  }
}

// ---- Borders ------------------------------------------------------------------------------

export function borderThreshold(w: World, s: State, city: City): number {
  const { book } = w;
  let exponent = book.define("CULTURE_COST_LATER_PLOT_EXPONENT");
  exponent *= (100 + policySum(w, s, "PlotCultureExponentModifier")) / 100;
  const extra = Math.trunc((city.cultureLevel * book.define("CULTURE_COST_LATER_PLOT_MULTIPLIER")) ** exponent);
  let cost = book.define("CULTURE_COST_FIRST_PLOT") + extra;
  const mod = policySum(w, s, "PlotCultureCostModifier") + num(w.trait, "PlotCultureCostModifier") + buildingSum(w, city, "PlotCultureCostModifier");
  if (mod !== 0) cost = pct(cost, 100 + Math.max(mod, book.define("CULTURE_PLOT_COST_MOD_MINIMUM")));
  cost = pct(cost, num(w.speed, "CulturePercent"));
  const round = book.define("CULTURE_COST_VISIBLE_DIVISOR");
  return Math.trunc(cost / round) * round;
}

/** The tile a city claims next. The game picks at random between equally good tiles; we take the nearest. */
export function nextBorderTile(w: World, s: State, city: City): number | null {
  const { book, grid } = w;
  const range = book.define("MAXIMUM_ACQUIRE_PLOT_DISTANCE");
  const reach = influence(w, s, city.tile, range);
  let best: number | null = null;
  let lowest = Infinity;
  for (const i of grid.within(city.tile, range)) {
    if (s.owners[i] !== undefined) continue;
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
      if (s.owners[n] === city.id) touching = true;
      if (s.owners[n] !== undefined) continue;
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
  cost = pct(cost, 100 + Math.trunc(num(w.size, "NumCitiesTechCostMod")) * Math.max(1, s.mostCities));
  return Math.ceil(cost / 100);
}

export function policyCost(w: World, s: State): number {
  const { book } = w;
  const owned = s.policies.length - s.freePolicies;
  let cost = Math.trunc((owned * book.define("POLICY_COST_INCREASE_TO_BE_EXPONENTED")) ** book.define("POLICY_COST_EXPONENT"));
  cost += book.define("BASE_POLICY_COST");
  let perCity = Math.trunc(num(w.size, "NumCitiesPolicyCostMod"));
  perCity = pct(perCity, 100 + policySum(w, s, "NumCitiesPolicyCostDiscount"));
  cost += Math.trunc((cost * (Math.max(1, s.mostCities) - 1) * perCity) / 100);
  cost = pct(cost, 100 + policySum(w, s, "PolicyCostModifier") + num(w.trait, "PolicyCostModifier"));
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
  cost = pct(cost, num(w.speed, "HurryPercent"));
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
  const { book, handicap } = w;
  const free = num(handicap, "GoldFreeUnits") + book.define("INITIAL_FREE_OUTSIDE_UNITS") + policySum(w, s, "BaseFreeUnits");
  const paid = Math.max(0, s.units.length - free);
  const support = (paid * book.define("INITIAL_GOLD_PER_UNIT_TIMES_100")) / 100;
  const progress = s.turn / w.gameLength;
  const cost =
    (support * (1 + progress * book.define("UNIT_MAINTENANCE_GAME_MULTIPLIER"))) **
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
