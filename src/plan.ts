import type { GameMap, SaveHeader } from "./save/index.ts";
import { FOOD, num, PRODUCTION } from "./sim/rulebook.ts";
import { findPath } from "./sim/movement.ts";
import { initialState } from "./sim/simulate.ts";
import { feature, freshWater, impassable, tileYield, visibleResource } from "./sim/tiles.ts";
import type { Plan, QueueItem, Site, State } from "./sim/types.ts";
import type { World } from "./sim/world.ts";

export const PLAN_FORMAT = 1;

/** A plan with the map it was made for, so it can be opened without the save. */
export interface PlanFile {
  format: typeof PLAN_FORMAT;
  id: string;
  name: string;
  /** How many turns to simulate. */
  turns: number;
  header: SaveHeader;
  map: GameMap;
  plan: Plan;
  /** Checklist entries ticked off while playing. */
  ticked: string[];
}

let counter = 0;
/** Short unique ID. Orders refer to these, so they must never be reused within a plan. */
export function newId(prefix: string): string {
  return `${prefix}${Date.now().toString(36)}${(counter++).toString(36)}${Math.floor(Math.random() * 1296).toString(36)}`;
}

export function cityName(w: World, sites: readonly Site[]): string {
  const used = new Set(sites.map((s) => s.name));
  for (const row of w.book.rows("Civilization_CityNames", "CivilizationType", w.header.civilization)) {
    const name = w.book.rules.text[String(row.CityName)];
    if (name && !used.has(name)) return name;
  }
  return `City ${sites.length + 1}`;
}

export function newSite(w: World, sites: readonly Site[], tile: number): Site {
  const { x, y } = w.grid.tile(tile);
  return { id: newId("c"), name: cityName(w, sites), x, y, queue: [], focus: "balanced", locked: [] };
}

export function emptyPlan(w: World): Plan {
  return {
    research: [],
    policies: [],
    sites: [newSite(w, [], w.start)],
    unitOrders: {},
    workerJobs: [],
    autoWorkers: true,
    army: null,
    happenings: [],
  };
}

/** Good city tiles near the start, best first, judged by the yields around them. */
export function suggestSites(w: World, count: number, known: (tile: number) => boolean): number[] {
  const state = initialState(w);
  const score = (center: number) =>
    w.grid.within(center, 3).reduce((sum, i) => {
      if (!known(i)) return sum;
      const y = tileYield(w, state, i);
      const resource = w.grid.tile(i).resource;
      const luxury = resource ? num(w.book.find("Resources", resource), "Happiness") : 0;
      return sum + y[FOOD]! * 2 + y[PRODUCTION]! * 2 + luxury * 2;
    }, freshWater(w, center) ? 15 : 0);
  const candidates = w.grid
    .within(w.start, 10)
    .filter((i) => known(i) && w.grid.tile(i).plot !== "water" && !impassable(w, i) && w.grid.distance(i, w.start) > 3 && findPath(w, state, w.start, i, 2))
    .map((tile) => ({ tile, score: score(tile) - w.grid.distance(tile, w.start) * 4 }))
    .sort((a, b) => b.score - a.score);
  const chosen: number[] = [];
  for (const { tile } of candidates) {
    if (chosen.length === count) break;
    if (chosen.every((c) => w.grid.distance(c, tile) > 4)) chosen.push(tile);
  }
  return chosen;
}

/** An example to start from: three cities (the third settler comes from Liberty), then swordsmen and catapults or whatever replaces them. */
export function rushPlan(w: World, known: (tile: number) => boolean): Plan {
  const plan = emptyPlan(w);
  for (const tile of suggestSites(w, 2, known)) plan.sites.push(newSite(w, plan.sites, tile));
  const unit = (cls: string, repeat = false): QueueItem => ({
    id: newId("q"), kind: "unit", type: String(w.units.get(`UNITCLASS_${cls}`)!.Type), ...(repeat && { repeat }),
  });
  const building = (cls: string): QueueItem => ({
    id: newId("q"), kind: "building", type: String(w.buildings.get(`BUILDINGCLASS_${cls}`)!.Type),
  });
  const army = () => [unit("SWORDSMAN"), unit("CATAPULT"), unit("SWORDSMAN"), unit("CATAPULT"), unit("SWORDSMAN", true)];
  plan.sites[0]!.queue = [unit("SCOUT"), building("MONUMENT"), unit("SETTLER"), unit("WORKER"), building("GRANARY"), building("LIBRARY"), ...army()];
  for (const site of plan.sites.slice(1)) site.queue = [building("MONUMENT"), building("LIBRARY"), ...army()];
  plan.research = ["TECH_POTTERY", "TECH_WRITING", "TECH_MINING", "TECH_BRONZE_WORKING", "TECH_IRON_WORKING", "TECH_MATHEMATICS", "TECH_CONSTRUCTION", "TECH_PHILOSOPHY"];
  plan.policies = ["POLICY_LIBERTY", "POLICY_REPUBLIC", "POLICY_COLLECTIVE_RULE", "POLICY_CITIZENSHIP", "POLICY_REPRESENTATION", "POLICY_MERITOCRACY"];
  return plan;
}

/** Terrain, feature and visible resource in words, e.g. "hills, Plains, Forest, Iron". */
export function describeTile(w: World, state: State, i: number): string {
  const tile = w.grid.tile(i);
  const { book } = w;
  const parts = [tile.plot === "flat" ? null : tile.plot, String(book.name("Terrains", String(book.table("Terrains")[tile.terrain]!.Type)))];
  const growth = feature(w, state, i);
  if (growth) parts.push(book.name("Features", growth));
  const resource = visibleResource(w, state, i);
  if (resource) parts.push(`${book.name("Resources", resource)}${tile.resourceCount > 1 ? ` ×${tile.resourceCount}` : ""}`);
  return parts.filter(Boolean).join(", ");
}

/** Checks a plan read from a file or browser storage before it is used. */
export function readPlanFile(text: string): PlanFile {
  let data: unknown;
  try {
    data = JSON.parse(text);
  } catch {
    throw new Error("This is not a plan file (it is not valid JSON).");
  }
  const file = data as Partial<PlanFile> | null;
  if (file?.format !== PLAN_FORMAT) throw new Error("This is not a plan file, or it comes from another version of the planner.");
  const plan = file.plan;
  const lists = [plan?.research, plan?.policies, plan?.sites, plan?.workerJobs, plan?.happenings, file.map?.tiles, file.ticked];
  if (!lists.every(Array.isArray) || !file.header || typeof file.turns !== "number" || typeof file.name !== "string" || !plan?.unitOrders) {
    throw new Error("This plan file is damaged: parts of it are missing.");
  }
  if (file.map!.tiles.length !== file.map!.width * file.map!.height) throw new Error("This plan file is damaged: its map is incomplete.");
  return file as PlanFile;
}
