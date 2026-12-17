import type { RulesRow } from "../rules/index.ts";
import { cityBeliefs } from "./religion.ts";
import { addTo, CULTURE, FOOD, GOLD, noYield, num, pct, PRODUCTION, str, type YieldVector } from "./rulebook.ts";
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

function natureYield(w: World, s: State, i: number, beliefs: readonly string[]): YieldVector {
  const { book, trait } = w;
  const tile = w.grid.tile(i);
  const wonder = isWonder(w, i);
  if (impassable(w, i) && !wonder) return noYield();
  const terrain = terrainType(w, i);
  const growth = feature(w, s, i);
  const out = [...book.yieldsOf("Terrain_Yields", { TerrainType: terrain })];
  for (const b of beliefs) addTo(out, book.yieldsOf("Belief_TerrainYieldChanges", { BeliefType: b, TerrainType: terrain }));
  if (w.lakes.has(i)) out[FOOD]! += num(book.get("Yields", "YIELD_FOOD"), "LakeChange");
  if (growth) {
    let change = [...book.yieldsOf("Feature_YieldChanges", { FeatureType: growth })];
    const owned = s.owners[i] !== undefined;
    if (trait && owned && !s.tiles[i]?.improvement) {
      addTo(change, book.yieldsOf("Trait_UnimprovedFeatureYieldChanges", { TraitType: String(trait.Type), FeatureType: growth }));
    }
    for (const b of beliefs) addTo(change, book.yieldsOf("Belief_FeatureYieldChanges", { BeliefType: b, FeatureType: growth }));
    if (wonder && owned) {
      for (const b of beliefs) addTo(change, book.yieldsOf("Belief_YieldChangeNaturalWonder", { BeliefType: b }));
      const mod = num(trait, "NaturalWonderYieldModifier");
      if (mod > 0) change = change.map((value) => pct(value, 100 + mod));
    }
    if (num(book.get("Features", growth), "YieldNotAdditive") === 1) out.splice(0, out.length, ...change);
    else addTo(out, change);
  } else if (tile.plot === "hills") {
    addTo(out, book.yieldsOf("Terrain_HillsYieldChanges", { TerrainType: terrain }));
  }
  const resource = visibleResource(w, s, i);
  if (resource) {
    addTo(out, book.yieldsOf("Resource_YieldChanges", { ResourceType: resource }));
    for (const b of beliefs) addTo(out, book.yieldsOf("Belief_ResourceYieldChanges", { BeliefType: b, ResourceType: resource }));
  }
  return out.map((value) => Math.max(0, value));
}

function improvementYield(w: World, s: State, i: number, improvement: string, beliefs: readonly string[]): YieldVector {
  const { book, trait } = w;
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
    for (const row of book.rows("Policy_ImprovementCultureChanges", "PolicyType", policy)) {
      if (row.ImprovementType === improvement) out[CULTURE]! += num(row, "CultureChange");
    }
  }
  if (trait) addTo(out, book.yieldsOf("Trait_ImprovementYieldChanges", { TraitType: String(trait.Type), ...where }));
  for (const b of beliefs) addTo(out, book.yieldsOf("Belief_ImprovementYieldChanges", { BeliefType: b, ...where }));
  const mountain = book.yieldsOf("Improvement_AdjacentMountainYieldChanges", where);
  const alike = num(book.get("Improvements", improvement), "CultureAdjacentSameType");
  for (const n of w.grid.neighbors(i)) {
    if (w.grid.tile(n).plot === "mountain") addTo(out, mountain);
    if (alike > 0 && s.tiles[n]?.improvement === improvement) out[CULTURE]! += alike;
  }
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

/** Next to the sea. Lakes do not count. */
export const coastal = (w: World, i: number): boolean => w.grid.neighbors(i).some((n) => w.grid.tile(n).plot === "water" && !w.lakes.has(n));

/** What one citizen gathers here, or what the tile under a city gives for free. */
export function tileYield(w: World, s: State, i: number, worker?: City): YieldVector {
  const { book } = w;
  const tile = w.grid.tile(i);
  const beliefs = worker ? cityBeliefs(w, s, worker) : [];
  const out = natureYield(w, s, i, beliefs);
  const improvement = s.tiles[i]?.improvement;
  if (improvement) addTo(out, improvementYield(w, s, i, improvement, beliefs));
  const city = s.cities.find((c) => c.tile === i);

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
      if (!impassable(w, i)) addTo(out, book.yieldsOf("Building_TerrainYieldChanges", { ...where, TerrainType: terrainType(w, i) }));
      if (resource) addTo(out, book.yieldsOf("Building_ResourceYieldChanges", { ...where, ResourceType: resource }));
    }
  }
  const found = visibleResource(w, s, i);
  if (w.trait && s.owners[i] !== undefined && found && num(book.get("Resources", found), "ResourceUsage") === 1) {
    addTo(out, book.yieldsOf("Trait_YieldChangesStrategicResources", { TraitType: String(w.trait.Type) }));
  }
  if (city) {
    out[FOOD] = Math.max(out[FOOD]!, num(book.get("Yields", "YIELD_FOOD"), "MinCity"));
    out[PRODUCTION] = Math.max(out[PRODUCTION]!, num(book.get("Yields", "YIELD_PRODUCTION"), "MinCity"));
    const bonus = noYield();
    const perPop = noYield();
    for (const policy of s.policies) {
      const where = { PolicyType: policy };
      addTo(bonus, book.yieldsOf("Policy_CityYieldChanges", where));
      if (coastal(w, i)) addTo(out, book.yieldsOf("Policy_CoastalCityYieldChanges", where));
      if (!city.capital) continue;
      addTo(bonus, book.yieldsOf("Policy_CapitalYieldChanges", where));
      addTo(perPop, book.yieldsOf("Policy_CapitalYieldPerPopChanges", where));
    }
    for (let k = 0; k < out.length; k++) {
      out[k]! += Math.trunc((perPop[k]! * city.population) / 100) + bonus[k]!;
    }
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
