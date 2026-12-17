import type { RulesRow } from "../rules/index.ts";
import { addTo, FOOD, GOLD, noYield, num, PRODUCTION, str, type YieldVector } from "./rulebook.ts";
import type { City, State } from "./types.ts";
import type { World } from "./world.ts";

export function feature(w: World, s: State, i: number): string | null {
  return s.tiles[i]?.cleared || s.cities.some((c) => c.tile === i) ? null : w.grid.tile(i).feature;
}

export function isWonder(w: World, i: number): boolean {
  const type = w.grid.tile(i).feature;
  return type !== null && num(w.book.find("Features", type), "NaturalWonder") === 1;
}

/** Nothing can stand here: mountains, ice and natural wonders. */
export function impassable(w: World, i: number): boolean {
  const tile = w.grid.tile(i);
  if (tile.plot === "mountain") return true;
  return tile.feature !== null && num(w.book.find("Features", tile.feature), "Impassable") === 1;
}

/** The tile's resource once the needed technology makes it visible. */
export function visibleResource(w: World, s: State, i: number): string | null {
  const type = w.grid.tile(i).resource;
  if (!type) return null;
  const row = w.book.find("Resources", type);
  if (!row || num(row, "OnlyMinorCivs") === 1) return null;
  const tech = str(row, "TechReveal");
  return tech && !s.techs.includes(tech) ? null : type;
}

export function freshWater(w: World, i: number): boolean {
  if (w.grid.tile(i).plot === "water" || impassable(w, i)) return false;
  if (w.grid.onRiver(i)) return true;
  return w.grid.within(i, 1).some((n) => {
    const type = w.grid.tile(n).feature;
    return w.lakes.has(n) || (type !== null && num(w.book.find("Features", type), "AddsFreshWater") === 1);
  });
}

function terrainType(w: World, i: number): string {
  return String(w.book.table("Terrains")[w.grid.tile(i).terrain]!.Type);
}

function natureYield(w: World, s: State, i: number): YieldVector {
  const { book } = w;
  const tile = w.grid.tile(i);
  const wonder = isWonder(w, i);
  if (impassable(w, i) && !wonder) return noYield();
  const terrain = terrainType(w, i);
  const growth = feature(w, s, i);
  const out = [...book.yieldsOf("Terrain_Yields", { TerrainType: terrain })];
  if (w.lakes.has(i)) out[FOOD]! += num(book.get("Yields", "YIELD_FOOD"), "LakeChange");
  if (growth) {
    const change = book.yieldsOf("Feature_YieldChanges", { FeatureType: growth });
    if (num(book.get("Features", growth), "YieldNotAdditive") === 1) out.splice(0, out.length, ...change);
    else addTo(out, change);
  } else if (tile.plot === "hills") {
    addTo(out, book.yieldsOf("Terrain_HillsYieldChanges", { TerrainType: terrain }));
  }
  const resource = visibleResource(w, s, i);
  if (resource) addTo(out, book.yieldsOf("Resource_YieldChanges", { ResourceType: resource }));
  return out.map((value) => Math.max(0, value));
}

function improvementYield(w: World, s: State, i: number, improvement: string): YieldVector {
  const { book } = w;
  const where = { ImprovementType: improvement };
  const out = [...book.yieldsOf("Improvement_Yields", where)];
  const resource = visibleResource(w, s, i);
  if (resource) addTo(out, book.yieldsOf("Improvement_ResourceType_Yields", { ...where, ResourceType: resource }));
  if (w.grid.tile(i).plot === "hills") addTo(out, book.yieldsOf("Improvement_HillsYields", where));
  const watered = freshWater(w, i) ? "Improvement_TechFreshWaterYieldChanges" : "Improvement_TechNoFreshWaterYieldChanges";
  for (const table of ["Improvement_TechYieldChanges", watered]) {
    for (const row of book.rows(table, "ImprovementType", improvement)) {
      const tech = String(row.TechType);
      if (s.techs.includes(tech)) addTo(out, oneYield(row, "Yield"));
    }
  }
  for (const policy of s.policies) {
    addTo(out, book.yieldsOf("Policy_ImprovementYieldChanges", { PolicyType: policy, ...where }));
  }
  const mountain = book.yieldsOf("Improvement_AdjacentMountainYieldChanges", where);
  for (const n of w.grid.neighbors(i)) if (w.grid.tile(n).plot === "mountain") addTo(out, mountain);
  return out;
}

const YIELD_INDEX: Record<string, number> = {
  YIELD_FOOD: 0,
  YIELD_PRODUCTION: 1,
  YIELD_GOLD: 2,
  YIELD_SCIENCE: 3,
  YIELD_CULTURE: 4,
  YIELD_FAITH: 5,
};

function oneYield(row: RulesRow, column: string): YieldVector {
  const out = noYield();
  const index = YIELD_INDEX[String(row.YieldType)];
  if (index !== undefined) out[index] = num(row, column);
  return out;
}

/** What one citizen gathers here, or what the tile under a city gives for free. */
export function tileYield(w: World, s: State, i: number, worker?: City): YieldVector {
  const { book } = w;
  const tile = w.grid.tile(i);
  const out = natureYield(w, s, i);
  const improvement = s.tiles[i]?.improvement;
  if (improvement) addTo(out, improvementYield(w, s, i, improvement));
  const isCity = s.cities.some((c) => c.tile === i);

  if (worker) {
    const resource = visibleResource(w, s, i);
    const growth = feature(w, s, i);
    for (const building of worker.buildings) {
      const where = { BuildingType: building };
      if (tile.plot === "water") {
        const table = w.lakes.has(i) ? "Building_LakePlotYieldChanges" : "Building_SeaPlotYieldChanges";
        addTo(out, book.yieldsOf(table, where));
        if (resource) addTo(out, book.yieldsOf("Building_SeaResourceYieldChanges", where));
      } else if (!impassable(w, i) && w.grid.onRiver(i)) {
        addTo(out, book.yieldsOf("Building_RiverPlotYieldChanges", where));
      }
      if (growth) addTo(out, book.yieldsOf("Building_FeatureYieldChanges", { ...where, FeatureType: growth }));
      addTo(out, book.yieldsOf("Building_TerrainYieldChanges", { ...where, TerrainType: terrainType(w, i) }));
      if (resource) addTo(out, book.yieldsOf("Building_ResourceYieldChanges", { ...where, ResourceType: resource }));
    }
  }
  if (isCity) {
    out[FOOD] = Math.max(out[FOOD]!, num(book.get("Yields", "YIELD_FOOD"), "MinCity"));
    out[PRODUCTION] = Math.max(out[PRODUCTION]!, num(book.get("Yields", "YIELD_PRODUCTION"), "MinCity"));
  }
  if (s.goldenAgeTurns > 0) {
    const row = book.get("Yields", "YIELD_GOLD");
    if (out[GOLD]! >= num(row, "GoldenAgeYieldThreshold")) out[GOLD]! += num(row, "GoldenAgeYield");
  }
  return out;
}

/** True when the resource here reaches your empire: owned, and improved or under a city. */
export function connected(w: World, s: State, i: number): string | null {
  const type = visibleResource(w, s, i);
  if (!type || s.owners[i] === undefined) return null;
  const tech = str(w.book.get("Resources", type), "TechCityTrade");
  if (tech && !s.techs.includes(tech)) return null;
  if (s.cities.some((c) => c.tile === i)) return type;
  const improvement = s.tiles[i]?.improvement;
  const works = w.book
    .rows("Improvement_ResourceTypes", "ResourceType", type)
    .some((row) => row.ImprovementType === improvement && num(row, "ResourceTrade") === 1);
  return works ? type : null;
}
