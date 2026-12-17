import type { RulesRow } from "../rules/index.ts";
import { buildingClass, resourceNeeds, strategicResources, wonderKind } from "./empire.ts";
import { freshWater } from "./tiles.ts";
import { num, str } from "./rulebook.ts";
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
    (row) => num(row, "Cost") > 0 && num(row, "UnlockedByLeague") !== 1 && num(row, "UnlockedByBelief") !== 1,
  );
  return [
    ...units.map((row) => ({ kind: "unit" as const, row })),
    ...buildings.map((row) => ({ kind: "building" as const, row })),
  ];
}

export function blocker(w: World, s: State, city: City, kind: "unit" | "building", type: string): Blocker | null {
  const { book, grid } = w;
  const row = book.get(kind === "unit" ? "Units" : "Buildings", type);
  const never = (text: string): Blocker => ({ text, never: true });
  const coastal = grid.neighbors(city.tile).some((n) => grid.tile(n).plot === "water" && !w.lakes.has(n));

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
    for (const r of book.rows("Unit_BuildingClassRequireds", "UnitType", type)) {
      const cls = String(r.BuildingClassType);
      if (!city.buildings.some((b) => buildingClass(w, b) === cls)) return { text: `Needs ${book.name("BuildingClasses", cls)}` };
    }
  } else {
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
      if (!s.cities.every((c) => c.buildings.some((b) => buildingClass(w, b) === cls))) {
        const needed = w.buildings.get(cls);
        return { text: `Needs a ${needed ? book.name("Buildings", String(needed.Type)) : cls} in every city` };
      }
    }
    const local = book.rows("Building_LocalResourceOrs", "BuildingType", type).map((r) => String(r.ResourceType));
    if (local.length > 0 && !hasLocalResource(w, s, city, local)) {
      return { text: `Needs improved ${local.map((t) => book.name("Resources", t)).join(" or ")} nearby` };
    }
  }
  const stock = strategicResources(w, s);
  for (const { resource, amount } of resourceNeeds(w, kind, type)) {
    const free = (stock[resource]?.have ?? 0) - (stock[resource]?.used ?? 0);
    if (free < amount) return { text: `Needs ${amount} ${book.name("Resources", resource)} (${Math.max(0, free)} free)` };
  }
  return null;
}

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
