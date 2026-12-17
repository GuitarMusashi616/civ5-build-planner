import type { RulesRow } from "../rules/index.ts";
import { buildingClass, resourceNeeds, strategicResources, wonderKind } from "./empire.ts";
import { faithPrice } from "./religion.ts";
import { num, str } from "./rulebook.ts";
import { coastal as byTheSea, freshWater, visibleResource } from "./tiles.ts";
import { tradeSlots } from "./trade.ts";
import type { City, State } from "./types.ts";
import type { World } from "./world.ts";

/** Why something cannot be built right now. `tech` is set when a technology would fix it. */
export interface Blocker {
  text: string;
  tech?: string;
  /** Can never be built in this city, so it should not be offered at all. */
  never?: boolean;
}

/** Everything this civilization could ever put in a production queue, from the rules alone. */
export function buildable(w: World): { kind: "unit" | "building"; row: RulesRow }[] {
  const units = [...w.units.values()].filter(
    (row) => num(row, "Cost") > 0 && num(row, "PurchaseOnly") !== 1 && !str(row, "ProjectPrereq"),
  );
  const buildings = [...w.buildings.values()].filter(
    (row) => num(row, "Cost") > 0 && num(row, "UnlockedByLeague") !== 1,
  );
  return [
    ...units.map((row) => ({ kind: "unit" as const, row })),
    ...buildings.map((row) => ({ kind: "building" as const, row })),
  ];
}

/** Units and buildings that can be bought with faith. Which ones depends on your beliefs and policies. */
export function faithItems(w: World): { kind: "unit" | "building"; row: RulesRow }[] {
  const people = (row: RulesRow) => row.Special === "SPECIALUNIT_PEOPLE" && row.Type !== "UNIT_VENETIAN_MERCHANT";
  return [
    ...[...w.units.values()].filter((row) => num(row, "FaithCost") > 0 || people(row)).map((row) => ({ kind: "unit" as const, row })),
    ...[...w.buildings.values()].filter((row) => num(row, "FaithCost") > 0).map((row) => ({ kind: "building" as const, row })),
  ];
}

/** `faith` asks about buying with faith, which follows your religion instead of the production rules. */
export function blocker(w: World, s: State, city: City, kind: "unit" | "building", type: string, faith = false): Blocker | null {
  const { book, grid } = w;
  const row = book.get(kind === "unit" ? "Units" : "Buildings", type);
  const never = (text: string): Blocker => ({ text, never: true });
  const coastal = byTheSea(w, city.tile);

  if (city.resistance > 0 || city.razing) return { text: "The city is in unrest" };
  if (faith) {
    const price = faithPrice(w, s, city, kind, type);
    if (typeof price === "string") return { text: price.charAt(0).toUpperCase() + price.slice(1) };
  }
  if (kind === "unit" && row.Domain === "DOMAIN_SEA" && !coastal) return never("Needs a coastal city");
  if (kind === "building") {
    const plot = grid.tile(city.tile).plot;
    const river = grid.onRiver(city.tile);
    if (num(row, "Water") === 1 && !coastal) return never("Needs a coastal city");
    if (num(row, "River") === 1 && !river) return never("Needs a river");
    if (num(row, "FreshWater") === 1 && !freshWater(w, city.tile)) return never("Needs fresh water");
    if (num(row, "Hill") === 1 && plot !== "hills") return never("Needs a city on a hill");
    if (num(row, "Flat") === 1 && plot === "hills") return never("Needs a city on flat land");
    if (num(row, "NearbyMountainRequired") === 1 && !grid.within(city.tile, 2).some((i) => grid.tile(i).plot === "mountain")) {
      return never("Needs a mountain within 2 tiles");
    }
    if (num(row, "Mountain") === 1 && !grid.neighbors(city.tile).some((i) => grid.tile(i).plot === "mountain")) return never("Needs a mountain next to the city");
    const terrain = (i: number) => String(book.table("Terrains")[grid.tile(i).terrain]!.Type);
    const near = str(row, "NearbyTerrainRequired");
    if (near && !grid.within(city.tile, 1).some((i) => terrain(i) === near)) return never(`Needs ${book.name("Terrains", near)} next to the city`);
    const bad = str(row, "ProhibitedCityTerrain");
    if (bad && terrain(city.tile) === bad) return never(`Cannot be built on ${book.name("Terrains", bad)}`);
    if (num(row, "HolyCity") === 1 && s.religion.holyCity !== city.id) return { text: "Needs your holy city" };
    const group = num(row, "MutuallyExclusiveGroup");
    if (group > 0 && city.buildings.some((b) => b !== type && num(book.get("Buildings", b), "MutuallyExclusiveGroup") === group)) return { text: "Excluded by another building here" };
    if (!faith && num(row, "UnlockedByBelief") === 1 && num(row, "Cost") <= 0) return { text: "Can only be bought with faith" };
    if (city.buildings.includes(type)) return { text: "Already built here" };
    const wonder = wonderKind(w, type);
    if (wonder && s.cities.some((c) => c.buildings.includes(type))) return { text: "Already built" };
  }

  const tech = str(row, "PrereqTech");
  if (tech && !s.techs.includes(tech)) return { text: `Needs ${book.name("Technologies", tech)}`, tech };
  if (kind === "unit") {
    const obsolete = str(row, "ObsoleteTech");
    if (obsolete && s.techs.includes(obsolete)) return { text: "Obsolete" };
    if (num(row, "Found") === 1) {
      if (city.population < book.define("CITY_MIN_SIZE_FOR_SETTLERS")) return { text: "City must be size 2" };
    }
    for (const r of w.trait ? book.rows("Trait_NoTrain", "TraitType", String(w.trait.Type)) : []) {
      if (r.UnitClassType === row.Class) return never("Your civilization cannot train this");
    }
    if (num(row, "Trade") === 1 && s.units.filter((u) => num(book.get("Units", u.type), "Trade") === 1).length >= tradeSlots(w, s)) {
      return { text: "All trade routes are in use" };
    }
    if (num(row, "PrereqResources") === 1 && !seaResource(w, s, city)) return { text: "Needs a sea resource to improve" };
    for (const r of book.rows("Unit_BuildingClassRequireds", "UnitType", type)) {
      const cls = String(r.BuildingClassType);
      if (!city.buildings.some((b) => buildingClass(w, b) === cls)) return { text: `Needs ${book.name("BuildingClasses", cls)}` };
    }
  } else {
    if (city.puppet) return { text: "A puppet decides for itself" };
    const branch = str(row, "PolicyBranchType");
    const opener = branch && str(book.find("PolicyBranchTypes", branch), "FreePolicy");
    if (opener && !s.policies.includes(opener)) return { text: `Needs ${book.name("Policies", opener)}` };
    for (const r of book.rows("Building_ClassesNeededInCity", "BuildingType", type)) {
      const cls = String(r.BuildingClassType);
      if (!city.buildings.some((b) => buildingClass(w, b) === cls)) {
        const needed = w.buildings.get(cls);
        return { text: `Needs a ${needed ? book.name("Buildings", String(needed.Type)) : cls} here` };
      }
    }
    for (const r of book.rows("Building_PrereqBuildingClasses", "BuildingType", type)) {
      const cls = String(r.BuildingClassType);
      if (!s.cities.every((c) => c.puppet || c.buildings.some((b) => buildingClass(w, b) === cls))) {
        const needed = w.buildings.get(cls);
        return { text: `Needs a ${needed ? book.name("Buildings", String(needed.Type)) : cls} in every city` };
      }
    }
    const local = book.rows("Building_LocalResourceOrs", "BuildingType", type).map((r) => String(r.ResourceType));
    if (local.length > 0 && !hasLocalResource(w, s, city, local)) {
      return { text: `Needs improved ${local.map((t) => book.name("Resources", t)).join(" or ")} nearby` };
    }
    const missing = book.rows("Building_LocalResourceAnds", "BuildingType", type).map((r) => String(r.ResourceType)).find((r) => !hasLocalResource(w, s, city, [r]));
    if (missing) return { text: `Needs improved ${book.name("Resources", missing)} nearby` };
  }
  const stock = strategicResources(w, s);
  for (const { resource, amount } of resourceNeeds(w, kind, type)) {
    const free = (stock[resource]?.have ?? 0) - (stock[resource]?.used ?? 0);
    if (free < amount) return { text: `Needs ${amount} ${book.name("Resources", resource)} (${Math.max(0, free)} free)` };
  }
  return null;
}

/** A fish or pearl tile of this city that still lacks boats. */
const seaResource = (w: World, s: State, city: City): boolean =>
  w.grid.within(city.tile, 5).some((i) => s.owners[i] === city.id && w.grid.tile(i).plot === "water" && visibleResource(w, s, i) !== null && !s.tiles[i]?.improvement);

function hasLocalResource(w: World, s: State, city: City, types: string[]): boolean {
  return w.grid.within(city.tile, 3).some((i) => {
    const type = w.grid.tile(i).resource;
    if (!type || !types.includes(type) || s.owners[i] === undefined) return false;
    const improvement = s.tiles[i]?.improvement;
    return w.book
      .rows("Improvement_ResourceTypes", "ResourceType", type)
      .some((row) => row.ImprovementType === improvement && num(row, "ResourceTrade") === 1);
  });
}
