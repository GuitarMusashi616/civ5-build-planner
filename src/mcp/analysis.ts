// Reading the map and the rules in a form an AI can reason about: compact text maps, tile and
// city-site reports, and rules entries with the numbers that matter.

import { describeTile } from "../plan.ts";
import type { RulesRow } from "../rules/index.ts";
import { productionCost, purchaseCost, techCost, wonderKind } from "../sim/empire.ts";
import { findPath, mover } from "../sim/movement.ts";
import { FOOD, GOLD, num, PRODUCTION, str, YIELDS, type YieldVector } from "../sim/rulebook.ts";
import { initialState } from "../sim/simulate.ts";
import { coastal, freshWater, impassable, isWonder, tileYield } from "../sim/tiles.ts";
import type { ForeignCity, Plan, Snapshot, State } from "../sim/types.ts";
import { buildBlocker, buildName, buildsFor } from "../sim/workers.ts";
import type { World } from "../sim/world.ts";

export const YIELD_NAMES = YIELDS.map((y) => y.toLowerCase());

export function yieldText(y: readonly number[]): string {
  return y.flatMap((v, n) => (v ? [`${v} ${YIELD_NAMES[n]}`] : [])).join(", ") || "nothing";
}

export const xy = (w: World, i: number) => {
  const { x, y } = w.grid.tile(i);
  return { x, y };
};
export const at = (w: World, i: number) => {
  const { x, y } = w.grid.tile(i);
  return `(${x},${y})`;
};

/** Compass direction from one tile to another, e.g. "north-east". North is higher y. */
export function direction(w: World, from: number, to: number): string {
  const a = w.grid.tile(from);
  const b = w.grid.tile(to);
  let dx = b.x + (b.y & 1) / 2 - (a.x + (a.y & 1) / 2);
  const { width, wrapX } = w.grid.map;
  if (wrapX && Math.abs(dx) > width / 2) dx -= Math.sign(dx) * width;
  const dy = (b.y - a.y) * 0.866;
  if (dx === 0 && dy === 0) return "here";
  const angle = (Math.atan2(dy, dx) * 180) / Math.PI;
  const names = ["east", "north-east", "north", "north-west", "west", "south-west", "south", "south-east"];
  return names[Math.round(((angle + 360) % 360) / 45) % 8]!;
}

/** A state that sees every resource, for judging land before the technologies that reveal it. */
export function seeingState(w: World, base?: State): State {
  const s = structuredClone(base ?? initialState(w));
  s.techs = w.book.table("Technologies").map((t) => String(t.Type));
  return s;
}

export type ResourceClass = "luxury" | "strategic" | "bonus";
export function resourceClass(w: World, type: string): ResourceClass {
  const row = w.book.get("Resources", type);
  if (num(row, "Happiness") > 0) return "luxury";
  return num(row, "ResourceUsage") === 1 ? "strategic" : "bonus";
}

// ---- Text map --------------------------------------------------------------------------------

const TERRAIN_CODE: Record<string, string> = {
  TERRAIN_GRASS: "G", TERRAIN_PLAINS: "P", TERRAIN_DESERT: "D", TERRAIN_TUNDRA: "T", TERRAIN_SNOW: "S", TERRAIN_COAST: "c", TERRAIN_OCEAN: "o",
};
const FEATURE_CODE: Record<string, string> = {
  FEATURE_FOREST: "f", FEATURE_JUNGLE: "j", FEATURE_MARSH: "m", FEATURE_FLOOD_PLAINS: "p", FEATURE_OASIS: "O", FEATURE_ICE: "i", FEATURE_ATOLL: "a", FEATURE_FALLOUT: "x",
};

export const MAP_LEGEND = [
  "Each cell is 4 characters: terrain, feature, river, marker. Rows run north (top) to south; odd rows are drawn half a cell to the right, as on the hex grid.",
  "Terrain: G grassland, P plains, D desert, T tundra, S snow, M mountain, c coast, o ocean, l lake, ? unexplored.",
  "Feature: h hills (no feature), f forest, j jungle, m marsh, p flood plains, O oasis, i ice, a atoll, W natural wonder, . none (hills with a feature use an uppercase feature letter, e.g. F = forested hill, J = jungle hill).",
  "River: ~ when a river touches the tile.",
  "Marker: @ your city or planned site, X another player's city, * luxury, $ strategic, + bonus resource, o your land, x another player's land, . nothing.",
].join("\n");

export function textMap(w: World, s: State, plan: Plan, cx: number, cy: number, radius: number, seeAll: boolean): string {
  const { grid, book } = w;
  const terrains = book.table("Terrains");
  const sites = new Set(plan.sites.map((p) => grid.index(p.x, p.y)));
  for (const c of s.cities) sites.add(c.tile);
  const others = new Set(plan.foreign.filter((f) => !s.foreign[f.id]?.captured).map((f) => grid.index(f.x, f.y)));
  const view = seeAll ? seeingState(w, s) : s;
  const y0 = Math.min(grid.map.height - 1, cy + radius);
  const y1 = Math.max(0, cy - radius);
  const xs: number[] = [];
  for (let x = cx - radius; x <= cx + radius; x++) xs.push(x);
  const lines = [`     ${xs.map((x) => String(((x % grid.map.width) + grid.map.width) % grid.map.width).padStart(3).padEnd(4)).join("")}`];
  for (let y = y0; y >= y1; y--) {
    let line = `${String(y).padStart(3)}  ${y & 1 ? "  " : ""}`;
    for (const x of xs) {
      const i = grid.index(x, y);
      if (i < 0) {
        line += "    ";
        continue;
      }
      const tile = grid.tile(i);
      if (!tile.explored) {
        line += others.has(i) ? "??.X" : s.foreignOwners[i] !== undefined ? "??.x" : "??. ";
        continue;
      }
      const type = String(terrains[tile.terrain]?.Type);
      let t = tile.plot === "mountain" ? "M" : w.lakes.has(i) ? "l" : (TERRAIN_CODE[type] ?? "?");
      const growth = s.tiles[i]?.cleared || sites.has(i) ? null : tile.feature;
      let f = ".";
      if (growth && isWonder(w, i)) {
        f = "W";
        t = tile.plot === "mountain" ? "M" : t;
      } else if (growth) f = FEATURE_CODE[growth] ?? "?";
      if (tile.plot === "hills") f = f === "." ? "h" : f.toUpperCase();
      const river = grid.onRiver(i) ? "~" : ".";
      const resource = view === s ? (tile.resource && seeResource(w, s, i)) : tile.resource;
      let m = ".";
      if (sites.has(i)) m = "@";
      else if (others.has(i)) m = "X";
      else if (resource && book.find("Resources", resource) && num(book.get("Resources", resource), "OnlyMinorCivs") !== 1) m = { luxury: "*", strategic: "$", bonus: "+" }[resourceClass(w, resource)];
      else if (s.owners[i] !== undefined) m = "o";
      else if (s.foreignOwners[i] !== undefined) m = "x";
      line += `${t}${f}${river}${m}`;
    }
    lines.push(line.trimEnd());
  }
  return lines.join("\n");
}

function seeResource(w: World, s: State, i: number): string | null {
  const type = w.grid.tile(i).resource;
  if (!type) return null;
  const tech = str(w.book.find("Resources", type), "TechReveal");
  return tech && !s.techs.includes(tech) ? null : type;
}

/** Cities, resources and wonders inside a square around a point, for reading next to the text map. */
export function notable(w: World, s: State, plan: Plan, cx: number, cy: number, radius: number, seeAll: boolean) {
  const { grid, book } = w;
  const resources: string[] = [];
  const wonders: string[] = [];
  for (let y = cy - radius; y <= cy + radius; y++) {
    for (let x = cx - radius; x <= cx + radius; x++) {
      const i = grid.index(x, y);
      if (i < 0 || !grid.tile(i).explored) continue;
      const tile = grid.tile(i);
      const type = seeAll ? tile.resource : seeResource(w, s, i);
      if (type && book.find("Resources", type) && num(book.get("Resources", type), "OnlyMinorCivs") !== 1) {
        const reveal = str(book.get("Resources", type), "TechReveal");
        const hidden = reveal && !s.techs.includes(reveal) ? ` (revealed by ${book.name("Technologies", reveal)})` : "";
        resources.push(`${at(w, i)} ${book.name("Resources", type)}${tile.resourceCount > 1 ? ` x${tile.resourceCount}` : ""} [${resourceClass(w, type)}]${hidden}`);
      }
      if (tile.feature && isWonder(w, i)) wonders.push(`${at(w, i)} ${book.name("Features", tile.feature)}`);
    }
  }
  const inside = (x: number, y: number) => Math.abs(x - cx) <= radius && Math.abs(y - cy) <= radius;
  const cities = [
    ...plan.sites.filter((p) => inside(p.x, p.y)).map((p) => `(${p.x},${p.y}) ${p.name} [yours${s.cities.some((c) => c.id === p.id) ? "" : ", planned"}]`),
    ...plan.foreign.filter((f) => inside(f.x, f.y)).map((f) => `(${f.x},${f.y}) ${f.name} [${f.kind === "state" ? "city-state" : "rival civilization"}, size ${s.foreign[f.id]?.population ?? f.population}]`),
  ];
  return { cities, resources, natural_wonders: wonders };
}

// ---- Tiles -----------------------------------------------------------------------------------

export function ownerName(w: World, s: State, plan: Plan, i: number): string | null {
  const mine = s.owners[i];
  if (mine !== undefined) return `you (${s.cities.find((c) => c.id === mine)?.name ?? mine})`;
  const theirs = s.foreignOwners[i];
  if (theirs !== undefined) return plan.foreign.find((f) => f.id === theirs)?.name ?? "another player";
  return null;
}

/** What each improvement a worker could build here would give, with every technology known. */
export function improvementOptions(w: World, s: State, i: number): { improvement: string; yields: string; needs: string | null }[] {
  const tile = w.grid.tile(i);
  const worker = w.units.get(tile.plot === "water" ? "UNITCLASS_WORKBOAT" : "UNITCLASS_WORKER");
  if (!worker || impassable(w, i)) return [];
  const all = seeingState(w, s);
  all.owners = { ...all.owners, [i]: "x" };
  const out: { improvement: string; yields: string; needs: string | null }[] = [];
  for (const build of buildsFor(w, String(worker.Type))) {
    const row = w.book.get("Builds", build);
    const improvement = str(row, "ImprovementType");
    if (!improvement || buildBlocker(w, all, i, build)) continue;
    const after = structuredClone(all);
    const change = (after.tiles[i] ??= {});
    change.improvement = improvement;
    const growth = tile.feature;
    if (growth && w.book.rows("BuildFeatures", "BuildType", build).some((r) => r.FeatureType === growth && num(r, "Remove") === 1)) change.cleared = true;
    const tech = str(row, "PrereqTech");
    out.push({
      improvement: buildName(w, build),
      yields: yieldText(tileYield(w, after, i)),
      needs: tech && !s.techs.includes(tech) ? w.book.name("Technologies", tech) : null,
    });
  }
  return out;
}

export function tileReport(w: World, snap: Snapshot, plan: Plan, i: number) {
  const { state: s } = snap;
  const { book, grid } = w;
  const tile = grid.tile(i);
  const resource = tile.resource && book.find("Resources", tile.resource) && num(book.get("Resources", tile.resource), "OnlyMinorCivs") !== 1 ? tile.resource : null;
  const reveal = resource ? str(book.get("Resources", resource), "TechReveal") : null;
  const capital = plan.sites[0] ? grid.index(plan.sites[0].x, plan.sites[0].y) : w.start;
  const rivals = plan.foreign.map((f) => ({ f, d: grid.distance(i, grid.index(f.x, f.y)) })).sort((a, b) => a.d - b.d);
  return {
    tile: xy(w, i),
    turn: s.turn,
    explored: tile.explored,
    description: describeTile(w, seeingState(w, s), i),
    plot: tile.plot,
    feature: tile.feature ? book.name("Features", tile.feature) : null,
    resource: resource ? { name: book.name("Resources", resource), class: resourceClass(w, resource), amount: tile.resourceCount || 1, revealed_by: reveal ? book.name("Technologies", reveal) : null, visible_now: !reveal || s.techs.includes(reveal) } : null,
    yields_now: yieldText(tileYield(w, s, i)),
    yields_with_resource_revealed: yieldText(tileYield(w, seeingState(w, s), i)),
    river: grid.onRiver(i),
    fresh_water: freshWater(w, i),
    coastal: coastal(w, i),
    lake: w.lakes.has(i),
    impassable: impassable(w, i),
    owner: ownerName(w, s, plan, i),
    improvement: s.tiles[i]?.improvement ? book.name("Improvements", s.tiles[i]!.improvement!) : null,
    route: s.tiles[i]?.route ? book.name("Routes", s.tiles[i]!.route!) : null,
    improvement_options: improvementOptions(w, s, i),
    distance_to_capital: grid.distance(i, capital),
    nearest_other_cities: rivals.slice(0, 3).map(({ f, d }) => `${f.name} ${d} tiles ${direction(w, i, grid.index(f.x, f.y))}`),
    units_here: s.units.filter((u) => u.tile === i).map((u) => `${book.name("Units", u.type)} [${u.id}]`),
  };
}

// ---- City sites --------------------------------------------------------------------------------

export interface SiteReport {
  tile: { x: number; y: number };
  score: number;
  legal: boolean;
  problems: string[];
  strengths: string[];
  weaknesses: string[];
  center: string;
  ring2: { food: number; production: number; gold: number; land: number; water: number };
  ring3: { food: number; production: number; gold: number; land: number; water: number };
  best_tiles: string[];
  resources: string[];
  distance_to_capital: number;
  settler_turns_from_capital: number | null;
  nearest_rival: string | null;
  rival_land_inside_radius_3: number;
  rival_land_reaches_center_on_turn: number | null;
  shared_tiles_with_your_sites: string[];
}

/** Judges a tile as a city site, from the land within three tiles and what is around it. */
export function evaluateSite(w: World, snaps: readonly Snapshot[], plan: Plan, i: number, turn: number, ignoreSite?: string): SiteReport {
  const { grid, book } = w;
  const snap = snaps[Math.min(turn, snaps.length - 1)]!;
  const s = snap.state;
  const all = seeingState(w, s);
  const tile = grid.tile(i);
  const problems: string[] = [];
  const strengths: string[] = [];
  const weaknesses: string[] = [];
  const minRange = book.define("MIN_CITY_RANGE");

  if (tile.plot === "water") problems.push("water: cities need land");
  if (impassable(w, i)) problems.push("impassable tile");
  const owner = s.foreignOwners[i];
  if (owner !== undefined) problems.push(`inside the land of ${plan.foreign.find((f) => f.id === owner)?.name} on turn ${s.turn}`);
  const sites = plan.sites.filter((p) => p.id !== ignoreSite);
  for (const p of sites) {
    const d = grid.distance(i, grid.index(p.x, p.y));
    if (d > 0 && d <= minRange) problems.push(`only ${d} tiles from your site ${p.name} (need at least ${minRange + 1})`);
    if (d === 0) problems.push(`your site ${p.name} is already here`);
  }
  for (const f of plan.foreign) {
    const d = grid.distance(i, grid.index(f.x, f.y));
    if (d <= minRange) problems.push(`only ${d} tiles from ${f.name} (need at least ${minRange + 1})`);
  }

  const ring = (r: number) => {
    const out = { food: 0, production: 0, gold: 0, land: 0, water: 0 };
    for (const n of grid.within(i, r)) {
      if (n === i) continue;
      const y = tileYield(w, all, n);
      out.food += y[FOOD]!;
      out.production += y[PRODUCTION]!;
      out.gold += y[GOLD]!;
      if (grid.tile(n).plot === "water") out.water++;
      else if (!impassable(w, n)) out.land++;
    }
    return out;
  };
  const ring2 = ring(2);
  const ring3 = ring(3);
  const area = grid.within(i, 3).filter((n) => n !== i);
  const yields = new Map<number, YieldVector>(area.map((n) => [n, tileYield(w, all, n)]));
  const value = (y: YieldVector) => y[FOOD]! * 3 + y[PRODUCTION]! * 2.5 + y[GOLD]! * 1.5 + y[3]! + y[4]! + y[5]!;
  const best = [...area].filter((n) => s.foreignOwners[n] === undefined).sort((a, b) => value(yields.get(b)!) - value(yields.get(a)!)).slice(0, 6);

  const resources: string[] = [];
  let luxuries = 0;
  let strategic = 0;
  let bonus = 0;
  const seen = new Set<string>();
  for (const n of area) {
    const type = grid.tile(n).resource;
    if (!type || !book.find("Resources", type) || num(book.get("Resources", type), "OnlyMinorCivs") === 1) continue;
    const cls = resourceClass(w, type);
    const reveal = str(book.get("Resources", type), "TechReveal");
    const d = grid.distance(i, n);
    resources.push(`${book.name("Resources", type)}${grid.tile(n).resourceCount > 1 ? ` x${grid.tile(n).resourceCount}` : ""} at ${at(w, n)} [${cls}, ring ${d}]${reveal && !s.techs.includes(reveal) ? ` (hidden until ${book.name("Technologies", reveal)})` : ""}`);
    const weight = d <= 2 ? 1 : 0.6;
    if (cls === "luxury") {
      luxuries += weight * (seen.has(type) ? 0.4 : 1);
      seen.add(type);
    } else if (cls === "strategic") {
      // Iron and horses matter now; oil and uranium much later.
      const era = reveal ? num(book.get("Eras", String(book.get("Technologies", reveal).Era)), "ID") : 0;
      strategic += weight * (era <= 1 ? 1 : 0.3);
    }
    else bonus += weight;
  }

  const fresh = freshWater(w, i);
  const river = grid.onRiver(i);
  const sea = coastal(w, i);
  const hills = tile.plot === "hills";
  const mountains = grid.neighbors(i).filter((n) => grid.tile(n).plot === "mountain").length;
  const wonders = area.filter((n) => isWonder(w, n)).map((n) => book.name("Features", grid.tile(n).feature!));
  if (fresh) strengths.push(river ? "on a river: fresh water, +gold from river tiles, defence against attacks across it" : "fresh water (lake or oasis): farms sooner, can build aqueducts later");
  else weaknesses.push("no fresh water: farms need Civil Service, no Water Mill");
  if (hills) strengths.push("on a hill: +25% city defence and +1 production in the centre");
  if (sea) strengths.push("coastal: harbours, sea trade routes, ships, lighthouses");
  if (mountains > 0) strengths.push(`${mountains} mountain${mountains > 1 ? "s" : ""} next to it (observatory possible)`);
  if (wonders.length) strengths.push(`natural wonder nearby: ${wonders.join(", ")}`);
  if (luxuries >= 2) strengths.push(`${seen.size} different luxuries (happiness)`);
  else if (luxuries === 0) weaknesses.push("no luxury resource in reach");
  if (strategic > 0) strengths.push("strategic resources in reach");
  if (ring2.food < 18) weaknesses.push("little food within 2 tiles: slow growth");
  if (ring2.production < 8) weaknesses.push("little production within 2 tiles");
  if (ring2.production >= 14) strengths.push("good production within 2 tiles");
  if (ring2.food >= 26) strengths.push("plenty of food within 2 tiles");
  if (ring3.water > 22) weaknesses.push("mostly water: weak production");
  const snowy = area.filter((n) => ["TERRAIN_SNOW", "TERRAIN_TUNDRA", "TERRAIN_DESERT"].includes(String(book.table("Terrains")[grid.tile(n).terrain]?.Type)) && grid.tile(n).plot !== "water").length;
  if (snowy > 12) weaknesses.push("much desert, tundra or snow");

  const capital = plan.sites[0] ? grid.index(plan.sites[0].x, plan.sites[0].y) : w.start;
  const distance = grid.distance(i, capital);
  let travel: number | null = null;
  if (capital !== i && tile.plot !== "water" && !impassable(w, i)) {
    const settlerType = String(w.units.get("UNITCLASS_SETTLER")!.Type);
    const m = mover(w, s, settlerType);
    const path = findPath(w, s, m, capital, i);
    if (path) travel = Math.ceil(path.length / Math.max(1, num(book.get("Units", settlerType), "Moves")));
    else problems.push("a settler cannot walk there from your capital");
  }
  const rivals = plan.foreign.map((f) => ({ f, d: grid.distance(i, grid.index(f.x, f.y)) })).sort((a, b) => a.d - b.d);
  const nearest = rivals[0];
  if (nearest && nearest.d <= 5) weaknesses.push(`${nearest.d} tiles from ${nearest.f.name}: its borders will crowd this city and it may be contested`);
  const rivalLand = area.filter((n) => s.foreignOwners[n] !== undefined).length;
  if (rivalLand > 0) weaknesses.push(`${rivalLand} tiles within 3 already belong to other players on turn ${s.turn}`);
  let reaches: number | null = null;
  for (const sn of snaps) {
    if (grid.within(i, 1).some((n) => sn.state.foreignOwners[n] !== undefined)) {
      reaches = sn.state.turn;
      break;
    }
  }
  const shared: string[] = [];
  for (const p of sites) {
    const pt = grid.index(p.x, p.y);
    if (pt === i) continue;
    const overlap = area.filter((n) => grid.distance(n, pt) <= 3).length;
    if (overlap > 0) shared.push(`${overlap} tiles with ${p.name}`);
  }
  if (distance > 10) weaknesses.push(`${distance} tiles from the capital: slow to settle, hard to connect and defend`);

  const centre = tileYield(w, { ...all, cities: [...all.cities, { tile: i, capital: false, population: 1 } as State["cities"][number]] }, i);
  const score = Math.round(
    ring2.food * 1.5 + ring2.production * 2 + ring2.gold + (ring3.food + ring3.production) * 0.5 + luxuries * 12 + strategic * 5 + bonus * 3 +
      (fresh ? 12 : 0) + (river ? 4 : 0) + (hills ? 6 : 0) + (sea ? 5 : 0) + mountains * 2 + wonders.length * 6 -
      rivalLand * 2 - (nearest && nearest.d <= 5 ? (7 - nearest.d) * 8 : 0) - Math.max(0, distance - 6) * 2 - shared.length * 3,
  );

  return {
    tile: xy(w, i),
    score,
    legal: problems.length === 0,
    problems,
    strengths,
    weaknesses,
    center: `${describeTile(w, all, i)}; the city tile gives ${yieldText(centre)}`,
    ring2,
    ring3,
    best_tiles: best.map((n) => `${at(w, n)} ${describeTile(w, all, n)}: ${yieldText(yields.get(n)!)}`),
    resources,
    distance_to_capital: distance,
    settler_turns_from_capital: travel,
    nearest_rival: nearest ? `${nearest.f.name}, ${nearest.d} tiles ${direction(w, i, grid.index(nearest.f.x, nearest.f.y))}` : null,
    rival_land_inside_radius_3: rivalLand,
    rival_land_reaches_center_on_turn: reaches,
    shared_tiles_with_your_sites: shared,
  };
}

export function suggestSites(w: World, snaps: readonly Snapshot[], plan: Plan, options: { count: number; near: number; maxDistance: number; turn: number; minSpacing: number }): SiteReport[] {
  const { grid } = w;
  const candidates = grid.within(options.near, options.maxDistance).filter((i) => {
    const t = grid.tile(i);
    return t.explored && t.plot !== "water" && !impassable(w, i);
  });
  const reports = candidates.map((i) => evaluateSite(w, snaps, plan, i, options.turn)).filter((r) => r.legal).sort((a, b) => b.score - a.score);
  const chosen: SiteReport[] = [];
  for (const r of reports) {
    if (chosen.length >= options.count) break;
    const i = grid.index(r.tile.x, r.tile.y);
    if (chosen.every((c) => grid.distance(grid.index(c.tile.x, c.tile.y), i) >= options.minSpacing)) chosen.push(r);
  }
  return chosen;
}

// ---- Rules -------------------------------------------------------------------------------------

export const KINDS = {
  tech: "Technologies",
  unit: "Units",
  building: "Buildings",
  branch: "PolicyBranchTypes",
  policy: "Policies",
  belief: "Beliefs",
  improvement: "Improvements",
  resource: "Resources",
  promotion: "UnitPromotions",
  civilization: "Civilizations",
  terrain: "Terrains",
  feature: "Features",
  specialist: "Specialists",
  era: "Eras",
} as const;
export type Kind = keyof typeof KINDS;

const SKIP = /^(ID|Type|Description|Help|Civilopedia|Strategy|ShortDescription|Adjective|PortraitIndex|IconAtlas|.*Atlas|.*Icon.*|.*Audio.*|.*Art.*|AI.*|.*AI|Advisor.*|GridX|GridY|DisplayPosition|WonderSplash.*|MovieFile|UnitFlag.*|PackageID|ArtDefineTag|Quote|ShowInPedia|AdvancedStartCost|MinAreaSize|Conquest.*|.*Sound.*|PediaType|MoveRate)$/;

/** The columns of a rules row that say something: no zeros, art or text keys. */
export function compactRow(row: RulesRow): Record<string, string | number> {
  const out: Record<string, string | number> = {};
  for (const [key, value] of Object.entries(row)) {
    if (SKIP.test(key) || value === 0 || value === "" || value === -1 || (typeof value === "string" && value.startsWith("TXT_KEY"))) continue;
    out[key] = value;
  }
  return out;
}

export class Names {
  private readonly index = new Map<Kind, Map<string, string>>();
  private readonly w: World;
  constructor(w: World) {
    this.w = w;
  }

  private table(kind: Kind): Map<string, string> {
    let map = this.index.get(kind);
    if (!map) {
      map = new Map();
      const { book } = this.w;
      for (const row of book.table(KINDS[kind])) {
        const type = String(row.Type);
        // The first row with a name keeps it, e.g. "Liberty" is the branch opener, not its finisher.
        const add = (key: string) => {
          if (!map!.has(key)) map!.set(key, type);
        };
        add(type.toLowerCase());
        add(book.name(KINDS[kind], type).toLowerCase());
        const short = row.ShortDescription && book.rules.text[String(row.ShortDescription)];
        if (short) add(short.toLowerCase());
        add(type.replace(/^[A-Z]+_/, "").replace(/_/g, " ").toLowerCase());
      }
      this.index.set(kind, map);
    }
    return map;
  }

  /** The rules type for a name, e.g. ("unit", "swordsman") → UNIT_ROMAN_LEGION for Rome. Throws with suggestions. */
  resolve(kind: Kind, name: string, ownVersion = true): string {
    const found = this.find(kind, name, ownVersion);
    if (found) return found;
    throw new Error(`Unknown ${kind} "${name}".${this.suggest(kind, name)}`);
  }

  find(kind: Kind, name: string, ownVersion = true): string | null {
    const lower = name.toLowerCase().trim();
    const map = this.table(kind);
    let type = map.get(lower) ?? null;
    if (!type) {
      const loose = [...map.entries()].filter(([k]) => k.includes(lower));
      if (loose.length > 0) type = loose.sort((a, b) => a[0].length - b[0].length)[0]![1];
    }
    if (type && ownVersion && (kind === "unit" || kind === "building")) {
      const table = kind === "unit" ? "Units" : "Buildings";
      const cls = String(this.w.book.get(table, type)[kind === "unit" ? "Class" : "BuildingClass"]);
      const own = (kind === "unit" ? this.w.units : this.w.buildings).get(cls);
      if (own) type = String(own.Type);
    }
    return type;
  }

  suggest(kind: Kind, name: string): string {
    const lower = name.toLowerCase();
    const words = lower.split(/\s+/).filter((x) => x.length > 2);
    const { book } = this.w;
    const close = book
      .table(KINDS[kind])
      .map((r) => book.name(KINDS[kind], String(r.Type)))
      .filter((n) => words.some((word) => n.toLowerCase().includes(word)))
      .slice(0, 8);
    return close.length ? ` Did you mean: ${close.join(", ")}?` : "";
  }

  /** A unit or building to put in a production queue. */
  item(name: string): { kind: "unit" | "building"; type: string } {
    const lower = name.toLowerCase().trim();
    const exact = (kind: "unit" | "building") => this.table(kind).get(lower);
    const unit = exact("unit");
    if (unit) return { kind: "unit", type: this.resolve("unit", unit) };
    const building = exact("building");
    if (building) return { kind: "building", type: this.resolve("building", building) };
    const u = this.find("unit", name);
    const b = this.find("building", name);
    if (u && !b) return { kind: "unit", type: u };
    if (b && !u) return { kind: "building", type: b };
    if (u && b) {
      const { book } = this.w;
      // Prefer the closer name.
      const un = book.name("Units", u).length;
      const bn = book.name("Buildings", b).length;
      return un <= bn ? { kind: "unit", type: u } : { kind: "building", type: b };
    }
    throw new Error(`No unit or building is called "${name}".${this.suggest("unit", name)}${this.suggest("building", name)}`);
  }

  /** Finds the best match in any category, for a lookup without a kind. */
  any(name: string): { kind: Kind; type: string } | null {
    const lower = name.toLowerCase().trim();
    for (const kind of Object.keys(KINDS) as Kind[]) {
      const t = this.table(kind).get(lower);
      if (t) return { kind, type: t };
    }
    for (const kind of Object.keys(KINDS) as Kind[]) {
      const t = this.find(kind, name, false);
      if (t) return { kind, type: t };
    }
    return null;
  }
}

function names(w: World, table: string, types: readonly string[]): string[] {
  return types.map((t) => w.book.name(table, t));
}

const ERA = (w: World, type: string | null) => (type ? w.book.name("Eras", type) : null);

/** Everything the rules say about one thing, with the numbers adjusted to this game's speed. */
export function describeRule(w: World, s: State, kind: Kind, type: string): Record<string, unknown> {
  const { book } = w;
  const table = KINDS[kind];
  const row = book.get(table, type);
  const base: Record<string, unknown> = { kind, type, name: book.name(table, type) };
  const help = book.help(table, type);
  const rows = (t: string, column: string, value = type) => book.rows(t, column, value);
  switch (kind) {
    case "tech": {
      const unlocks = (t: string) => book.table(t).filter((r) => r.PrereqTech === type).map((r) => String(r.Type));
      Object.assign(base, {
        era: ERA(w, str(row, "Era")),
        cost: techCost(w, s, type),
        base_cost: num(row, "Cost"),
        requires: names(w, "Technologies", rows("Technology_PrereqTechs", "TechType").map((r) => String(r.PrereqTech))),
        leads_to: names(w, "Technologies", book.table("Technology_PrereqTechs").filter((r) => r.PrereqTech === type).map((r) => String(r.TechType))),
        units: names(w, "Units", unlocks("Units").filter((u) => [...w.units.values()].some((own) => own.Type === u))),
        buildings: names(w, "Buildings", unlocks("Buildings").filter((b) => [...w.buildings.values()].some((own) => own.Type === b))),
        improvements: unlocks("Builds").map((b) => buildName(w, b)),
        reveals: names(w, "Resources", book.table("Resources").filter((r) => r.TechReveal === type).map((r) => String(r.Type))),
        connects: names(w, "Resources", book.table("Resources").filter((r) => r.TechCityTrade === type).map((r) => String(r.Type))),
        notes: compactRow(row),
      });
      break;
    }
    case "unit": {
      const cls = String(row.Class);
      const unique = book.table("Civilization_UnitClassOverrides").find((r) => r.UnitType === type);
      const upgrade = rows("Unit_ClassUpgrades", "UnitType")[0];
      const purchase = num(row, "Cost") > 0 ? purchaseCost(w, s, "unit", type) : null;
      Object.assign(base, {
        class: book.name("UnitClasses", cls),
        production_cost: num(row, "Cost") > 0 ? productionCost(w, s, "unit", type) : null,
        gold_cost: purchase,
        faith_cost: num(row, "FaithCost") || null,
        strength: num(row, "Combat") || null,
        ranged_strength: num(row, "RangedCombat") || null,
        range: num(row, "Range") || null,
        moves: num(row, "Moves"),
        combat_class: str(row, "CombatClass") ? book.name("UnitCombatInfos", String(row.CombatClass)) : null,
        domain: String(row.Domain).replace("DOMAIN_", "").toLowerCase(),
        requires_tech: str(row, "PrereqTech") ? book.name("Technologies", String(row.PrereqTech)) : null,
        obsolete_with: str(row, "ObsoleteTech") ? book.name("Technologies", String(row.ObsoleteTech)) : null,
        upgrades_to: upgrade ? book.name("UnitClasses", String(upgrade.UnitClassType)) : null,
        needs_resources: rows("Unit_ResourceQuantityRequirements", "UnitType").map((r) => `${num(r, "Cost") || 1} ${book.name("Resources", String(r.ResourceType))}`),
        free_promotions: names(w, "UnitPromotions", rows("Unit_FreePromotions", "UnitType").map((r) => String(r.PromotionType))),
        unique_to: unique ? book.name("Civilizations", String(unique.CivilizationType)) : null,
        replaces: unique ? book.name("Units", String(book.get("UnitClasses", cls).DefaultUnit)) : null,
        your_version: w.units.get(cls) ? book.name("Units", String(w.units.get(cls)!.Type)) : null,
      });
      break;
    }
    case "building": {
      const cls = String(row.BuildingClass);
      const unique = book.table("Civilization_BuildingClassOverrides").find((r) => r.BuildingType === type);
      Object.assign(base, {
        class: book.name("BuildingClasses", cls),
        wonder: wonderKind(w, type),
        production_cost: num(row, "Cost") > 0 ? productionCost(w, s, "building", type) : null,
        gold_cost: num(row, "Cost") > 0 ? purchaseCost(w, s, "building", type) : null,
        faith_cost: num(row, "FaithCost") || null,
        upkeep: num(row, "GoldMaintenance"),
        yields: yieldText(book.yieldsOf("Building_YieldChanges", { BuildingType: type })),
        yield_percent: yieldText(book.yieldsOf("Building_YieldModifiers", { BuildingType: type })),
        yields_per_pop_percent: yieldText(book.yieldsOf("Building_YieldChangesPerPop", { BuildingType: type })),
        happiness: num(row, "Happiness") + num(row, "UnmoddedHappiness") || null,
        defense: num(row, "Defense") ? num(row, "Defense") / 100 : null,
        requires_tech: str(row, "PrereqTech") ? book.name("Technologies", String(row.PrereqTech)) : null,
        requires_buildings: names(w, "BuildingClasses", rows("Building_ClassesNeededInCity", "BuildingType").map((r) => String(r.BuildingClassType))),
        requires_nearby_resource: names(w, "Resources", [...rows("Building_LocalResourceOrs", "BuildingType"), ...rows("Building_LocalResourceAnds", "BuildingType")].map((r) => String(r.ResourceType))),
        specialists: num(row, "SpecialistCount") ? `${num(row, "SpecialistCount")} ${book.name("Specialists", String(row.SpecialistType))}` : null,
        great_work_slots: num(row, "GreatWorkCount") || null,
        unique_to: unique ? book.name("Civilizations", String(unique.CivilizationType)) : null,
        replaces: unique ? book.name("Buildings", String(book.get("BuildingClasses", cls).DefaultBuilding)) : null,
        your_version: w.buildings.get(cls) ? book.name("Buildings", String(w.buildings.get(cls)!.Type)) : null,
        other: compactRow(row),
      });
      break;
    }
    case "policy": {
      const branch = str(row, "PolicyBranchType");
      Object.assign(base, {
        branch: branch ? book.name("PolicyBranchTypes", branch) : "(branch opener)",
        branch_needs_era: branch ? ERA(w, str(book.get("PolicyBranchTypes", branch), "EraPrereq")) : null,
        requires: names(w, "Policies", rows("Policy_PrereqPolicies", "PolicyType").map((r) => String(r.PrereqPolicy))),
      });
      break;
    }
    case "branch": {
      Object.assign(base, {
        needs_era: ERA(w, str(row, "EraPrereq")),
        opener: str(row, "FreePolicy") ? book.name("Policies", String(row.FreePolicy)) : null,
        finisher: str(row, "FreeFinishingPolicy") ? book.name("Policies", String(row.FreeFinishingPolicy)) : null,
        policies: book.table("Policies").filter((p) => p.PolicyBranchType === type && p.Type !== row.FreeFinishingPolicy).map((p) => ({
          name: book.name("Policies", String(p.Type)),
          requires: names(w, "Policies", book.rows("Policy_PrereqPolicies", "PolicyType", String(p.Type)).map((r) => String(r.PrereqPolicy))),
          effect: book.help("Policies", String(p.Type)).slice(0, 240),
        })),
      });
      break;
    }
    case "belief": {
      const slot = ["Pantheon", "Founder", "Follower", "Enhancer", "Reformation"].find((c) => num(row, c) === 1) ?? "other";
      Object.assign(base, { slot: slot.toLowerCase(), effect: book.rules.text[String(row.Description)] ?? help });
      break;
    }
    case "resource": {
      const improvements = book.rows("Improvement_ResourceTypes", "ResourceType", type).filter((r) => num(r, "ResourceTrade") === 1).map((r) => book.name("Improvements", String(r.ImprovementType)));
      Object.assign(base, {
        class: resourceClass(w, type),
        happiness: num(row, "Happiness") || null,
        yields: yieldText(book.yieldsOf("Resource_YieldChanges", { ResourceType: type })),
        revealed_by: str(row, "TechReveal") ? book.name("Technologies", String(row.TechReveal)) : null,
        usable_with: str(row, "TechCityTrade") ? book.name("Technologies", String(row.TechCityTrade)) : null,
        improved_by: improvements,
        used_by_units: names(w, "Units", book.table("Unit_ResourceQuantityRequirements").filter((r) => r.ResourceType === type).map((r) => String(r.UnitType)).filter((u) => [...w.units.values()].some((own) => own.Type === u))),
      });
      break;
    }
    case "improvement": {
      const build = book.table("Builds").find((b) => b.ImprovementType === type);
      Object.assign(base, {
        yields: yieldText(book.yieldsOf("Improvement_Yields", { ImprovementType: type })),
        built_with: build && str(build, "PrereqTech") ? book.name("Technologies", String(build.PrereqTech)) : null,
        build_turns_base: build ? num(build, "Time") / 100 : null,
        valid_terrain: names(w, "Terrains", rows("Improvement_ValidTerrains", "ImprovementType").map((r) => String(r.TerrainType))),
        valid_features: names(w, "Features", rows("Improvement_ValidFeatures", "ImprovementType").map((r) => String(r.FeatureType))),
        connects: names(w, "Resources", rows("Improvement_ResourceTypes", "ImprovementType").filter((r) => num(r, "ResourceTrade") === 1).map((r) => String(r.ResourceType))),
        tech_bonuses: rows("Improvement_TechYieldChanges", "ImprovementType").map((r) => `+${num(r, "Yield")} ${String(r.YieldType).slice(6).toLowerCase()} with ${book.name("Technologies", String(r.TechType))}`),
        unique_to: str(row, "CivilizationType") ? book.name("Civilizations", String(row.CivilizationType)) : null,
      });
      break;
    }
    case "civilization": {
      Object.assign(base, civilizationInfo(w, type));
      break;
    }
    default:
      Object.assign(base, compactRow(row));
  }
  if (help && !base.effect) base.effect = help;
  return base;
}

export function civilizationInfo(w: World, civ: string) {
  const { book } = w;
  const leader = str(book.rows("Civilization_Leaders", "CivilizationType", civ)[0], "LeaderheadType");
  const trait = leader ? str(book.rows("Leader_Traits", "LeaderType", leader)[0], "TraitType") : null;
  const traitRow = trait ? book.find("Traits", trait) : undefined;
  const personality = leader ? book.find("Leaders", leader) : undefined;
  const units = book.rows("Civilization_UnitClassOverrides", "CivilizationType", civ).filter((r) => r.UnitType).map((r) => {
    const def = str(book.get("UnitClasses", String(r.UnitClassType)), "DefaultUnit");
    return `${book.name("Units", String(r.UnitType))}${def ? ` (replaces ${book.name("Units", def)})` : ""}`;
  });
  const buildings = book.rows("Civilization_BuildingClassOverrides", "CivilizationType", civ).filter((r) => r.BuildingType).map((r) => {
    const def = str(book.get("BuildingClasses", String(r.BuildingClassType)), "DefaultBuilding");
    return `${book.name("Buildings", String(r.BuildingType))}${def ? ` (replaces ${book.name("Buildings", def)})` : ""}`;
  });
  const improvements = book.table("Improvements").filter((r) => r.CivilizationType === civ).map((r) => book.name("Improvements", String(r.Type)));
  const bias = [
    ...book.rows("Civilization_Start_Region_Priority", "CivilizationType", civ).map((r) => `prefers ${String(r.RegionType).replace("REGION_", "").toLowerCase()}`),
    ...book.rows("Civilization_Start_Region_Avoid", "CivilizationType", civ).map((r) => `avoids ${String(r.RegionType).replace("REGION_", "").toLowerCase()}`),
    ...(book.rows("Civilization_Start_Along_Ocean", "CivilizationType", civ).some((r) => num(r, "StartAlongOcean") === 1) ? ["starts on the coast"] : []),
  ];
  return {
    civilization: book.name("Civilizations", civ),
    leader: leader ? book.name("Leaders", leader) : null,
    ability: traitRow ? { name: book.rules.text[String(traitRow.ShortDescription)] ?? book.name("Traits", trait!), effect: book.rules.text[String(traitRow.Description)] ?? "" } : null,
    unique_units: units,
    unique_buildings: buildings,
    unique_improvements: improvements,
    start_bias: bias,
    free_techs: names(w, "Technologies", book.rows("Civilization_FreeTechs", "CivilizationType", civ).map((r) => String(r.TechType))),
    personality: personality
      ? { boldness: num(personality, "Boldness"), wonder_competitiveness: num(personality, "WonderCompetitiveness"), city_state_competitiveness: num(personality, "MinorCivCompetitiveness"), meanness: num(personality, "Meanness"), denounce_willingness: num(personality, "DenounceWillingness") }
      : null,
  };
}

/** Short lines for every rival, for the overview. */
export function rivalSummary(w: World, s: State, plan: Plan, from: number) {
  const { grid, book } = w;
  return plan.foreign
    .map((f: ForeignCity) => {
      const i = grid.index(f.x, f.y);
      const civ = f.rival?.civ;
      const info = civ && civ.startsWith("CIVILIZATION_") && book.find("Civilizations", civ) ? civilizationInfo(w, civ) : null;
      return {
        name: f.name,
        id: f.id,
        kind: f.kind === "state" ? "city-state" : "civilization",
        tile: { x: f.x, y: f.y },
        distance: grid.distance(from, i),
        direction: direction(w, from, i),
        explored: grid.tile(i).explored,
        size_now: s.foreign[f.id]?.population ?? f.population,
        land_tiles_now: Object.values(s.foreignOwners).filter((o) => o === f.id).length,
        ...(info && { leader: info.leader, ability: info.ability?.name, unique_units: info.unique_units, personality: info.personality }),
      };
    })
    .sort((a, b) => a.distance - b.distance);
}
