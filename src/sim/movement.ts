import { num, str } from "./rulebook.ts";
import { feature, impassable } from "./tiles.ts";
import { look } from "./vision.ts";
import type { State, Unit } from "./types.ts";
import type { World } from "./world.ts";

/** Movement is counted in sixtieths of a point, as the game does. */
export const POINT = 60;

/** What decides how a unit travels, gathered once so that path finding does not look it up per tile. */
export interface Mover {
  unit: Unit | null;
  sea: boolean;
  civilian: boolean;
  /** Movement per turn on its own element, and while embarked. */
  full: number;
  embarked: number;
  embarks: boolean;
  ocean: boolean;
  ignoresTerrain: boolean;
  roughEndsTurn: boolean;
  doubles: Set<string>;
  doubleHills: boolean;
  hillsFree: boolean;
  woodsAreRoads: boolean;
  landsFreely: boolean;
  bridges: boolean;
}

const knows = (w: World, s: State, column: string) => s.techs.some((t) => num(w.book.get("Technologies", t), column) > 0);
const sum = (w: World, table: string, types: readonly string[], column: string) =>
  types.reduce((total, type) => total + num(w.book.find(table, type), column), 0);

export function mover(w: World, s: State, type: string, unit: Unit | null = null): Mover {
  const { book, trait } = w;
  const row = book.get("Units", type);
  const promotions = unit?.promotions ?? freePromotions(w, type);
  const has = (column: string) => sum(w, "UnitPromotions", promotions, column);
  const sea = row.Domain === "DOMAIN_SEA";
  const civilian = num(row, "Combat") === 0;
  let moves = num(row, "Moves") + has("MovesChange");
  if (sea) moves += has("ExtraNavalMovement") + (civilian ? num(trait, "ExtraEmbarkMoves") : 0);
  if (s.goldenAgeTurns > 0) moves += num(trait, "GoldenAgeMoveChange");
  for (const r of trait ? book.rows("Trait_MovesChangeUnitCombats", "TraitType", String(trait.Type)) : []) {
    if (r.UnitCombatType === row.CombatClass) moves += num(r, "MovesChange");
  }
  const allWater = num(trait, "EmbarkedAllWater") === 1;
  const blocked = promotions.flatMap((p) =>
    book.rows("UnitPromotions_Terrains", "PromotionType", p).filter((r) => r.TerrainType === "TERRAIN_OCEAN" && num(r, "Impassable") === 1),
  );
  const doubles = new Set<string>();
  for (const p of promotions) {
    for (const r of book.rows("UnitPromotions_Features", "PromotionType", p)) if (num(r, "DoubleMove") === 1) doubles.add(String(r.FeatureType));
    for (const r of book.rows("UnitPromotions_Terrains", "PromotionType", p)) if (num(r, "DoubleMove") === 1) doubles.add(String(r.TerrainType));
  }
  return {
    unit,
    sea,
    civilian,
    full: moves * POINT,
    embarked:
      (book.define("EMBARKED_UNIT_MOVEMENT") + has("ExtraNavalMovement") + sum(w, "Technologies", s.techs, "EmbarkedMoveChange") +
        sum(w, "Policies", s.policies, "EmbarkedExtraMoves") + num(trait, "ExtraEmbarkMoves")) * POINT,
    embarks: !sea && (allWater || knows(w, s, "AllowsEmbarking")),
    ocean: sea
      ? blocked.every((r) => { const tech = str(r, "PassableTech"); return tech !== null && s.techs.includes(tech); })
      : allWater || knows(w, s, "EmbarkedAllWaterPassage"),
    ignoresTerrain: has("IgnoreTerrainCost") > 0,
    roughEndsTurn: has("RoughTerrainEndsTurn") > 0,
    doubles,
    doubleHills: has("HillsDoubleMove") > 0,
    hillsFree: num(trait, "FasterInHills") === 1,
    woodsAreRoads: num(trait, "MoveFriendlyWoodsAsRoad") === 1,
    landsFreely: num(trait, "EmbarkedToLandFlatCost") === 1,
    bridges: knows(w, s, "BridgeBuilding"),
  };
}

/** Promotions every unit of this type starts with. */
export const freePromotions = (w: World, type: string): string[] =>
  w.book.rows("Unit_FreePromotions", "UnitType", type).map((r) => String(r.PromotionType));

/** The road under a tile. Cities always count as having the best road their owner can build. */
export function routeAt(w: World, s: State, i: number): string | null {
  const built = s.tiles[i]?.route ?? null;
  if (!s.cities.some((c) => c.tile === i)) return built;
  const rail = str(w.book.get("Builds", "BUILD_RAILROAD"), "PrereqTech");
  return rail && s.techs.includes(rail) ? "ROUTE_RAILROAD" : "ROUTE_ROAD";
}

/** Whether the unit may be on this tile at all. Ships can enter cities. */
export function canEnter(w: World, s: State, m: Mover, i: number): boolean {
  if (impassable(w, i)) return false;
  const tile = w.grid.tile(i);
  if (tile.plot !== "water") return !m.sea || s.cities.some((c) => c.tile === i);
  if (!m.sea && !m.embarks) return false;
  const deep = w.book.table("Terrains")[tile.terrain]!.Type === "TERRAIN_OCEAN";
  return !deep || m.ocean || (m.sea && s.owners[i] !== undefined);
}

const afloat = (w: World, m: Mover, i: number) => !m.sea && w.grid.tile(i).plot === "water";
/** Movement the unit gets when its turn starts on this tile. */
export const allowance = (w: World, m: Mover, i: number): number => (afloat(w, m, i) ? m.embarked : m.full);

/** Cost of one step in sixtieths of a point, or null if it is impossible. */
export function stepCost(w: World, s: State, m: Mover, from: number, to: number): number | null {
  if (!canEnter(w, s, m, to)) return null;
  const { book, grid } = w;
  const wet = afloat(w, m, to);
  const all = Math.max(m.full, m.embarked);
  if (wet !== afloat(w, m, from)) return !wet && m.landsFreely ? POINT : all;
  const moves = wet ? m.embarked : m.full;
  if (grid.tile(to).plot === "water" || m.sea) return POINT;

  const tile = grid.tile(to);
  const growth = feature(w, s, to);
  const city = s.cities.some((c) => c.tile === to);
  const terrain = book.table("Terrains")[tile.terrain]!;
  const hills = tile.plot === "hills";
  const river = grid.riverBetween(from, to);
  const rough = hills || (growth !== null && num(book.get("Features", growth), "Rough") === 1);
  let regular: number;
  if (rough && m.roughEndsTurn) regular = moves;
  else {
    if (m.ignoresTerrain || (m.hillsFree && hills)) regular = 1;
    else regular = Math.max(1, (growth ? num(book.get("Features", growth), "Movement") : num(terrain, "Movement")) + (hills && !city ? book.define("HILLS_EXTRA_MOVEMENT") : 0));
    if (river && !m.ignoresTerrain) regular += book.define("RIVER_EXTRA_MOVEMENT");
    regular *= POINT;
    if ((hills && m.doubleHills) || m.doubles.has(growth ?? String(terrain.Type))) regular /= 2;
  }
  regular = Math.min(regular, moves);

  const a = routeAt(w, s, from);
  const b = routeAt(w, s, to);
  if (a && b && (m.bridges || !river)) regular = Math.min(regular, routeCost(w, s, a, b, moves));
  else if (m.woodsAreRoads && s.owners[to] !== undefined && (growth === "FEATURE_FOREST" || growth === "FEATURE_JUNGLE")) {
    const road = book.get("Routes", "ROUTE_ROAD");
    regular = Math.min(regular, num(road, "Movement"), (num(road, "FlatMovement") * moves) / POINT);
  }
  return Math.max(1, regular);
}

function routeCost(w: World, s: State, a: string, b: string, moves: number): number {
  const cost = (route: string) =>
    w.book
      .rows("Route_TechMovementChanges", "RouteType", route)
      .filter((r) => s.techs.includes(String(r.TechType)))
      .reduce((total, r) => total + num(r, "MovementChange"), num(w.book.get("Routes", route), "Movement"));
  const flat = (route: string) => (num(w.book.get("Routes", route), "FlatMovement") * moves) / POINT;
  return Math.min(Math.max(cost(a), cost(b)), Math.max(flat(a), flat(b)));
}

// ---- One unit per tile ----------------------------------------------------------------------

/**
 * True when the two units cannot end their turn on the same tile. A tile holds one land fighter, one land
 * civilian, one warship and one civilian ship, but only a single embarked unit. Caravans do not count.
 */
function sameKind(w: World, tile: number, a: string, b: string): boolean {
  const { book, grid } = w;
  const x = book.get("Units", a);
  const y = book.get("Units", b);
  if (num(x, "Trade") === 1 || num(y, "Trade") === 1 || x.Domain === "DOMAIN_AIR" || y.Domain === "DOMAIN_AIR") return false;
  if (x.Domain !== y.Domain) return false;
  if (x.Domain === "DOMAIN_LAND" && grid.tile(tile).plot === "water") return true;
  return num(x, "Combat") > 0 === num(y, "Combat") > 0;
}

export const roomFor = (w: World, s: State, unit: Unit, tile: number): boolean =>
  !s.units.some((other) => other !== unit && other.tile === tile && sameKind(w, tile, unit.type, other.type));

// ---- Paths ------------------------------------------------------------------------------------

/** Fastest route as the tiles to step on, or null. A unit with any movement left may always take one more step. */
export function findPath(w: World, s: State, m: Mover, from: number, to: number): number[] | null {
  if (from === to) return [];
  if (!canEnter(w, s, m, to)) return null;
  // The key grows with time spent: whole turns first, then movement used this turn. Leftovers are lost.
  const TURN = 10000;
  const key = (turn: number, left: number) => turn * TURN + (TURN - 1 - left);
  const best = new Map<number, number>([[from, key(0, allowance(w, m, from))]]);
  const previous = new Map<number, number>();
  const heap = new Heap();
  heap.push(best.get(from)!, from);
  for (let entry = heap.pop(); entry; entry = heap.pop()) {
    const [k, at] = entry;
    if (best.get(at) !== k) continue;
    if (at === to) {
      const path = [];
      for (let p = to; p !== from; p = previous.get(p)!) path.push(p);
      return path.reverse();
    }
    let turn = Math.floor(k / TURN);
    let left = TURN - 1 - (k % TURN);
    if (left <= 0) {
      turn++;
      left = allowance(w, m, at);
    }
    for (const n of w.grid.neighbors(at)) {
      const step = stepCost(w, s, m, at, n);
      if (step === null) continue;
      const after = Math.max(0, left - step);
      // On the first turn we know who stands where, so do not plan to stop on an occupied tile.
      if (after === 0 && turn === 0 && n !== to && m.unit && !roomFor(w, s, m.unit, n)) continue;
      const next = key(turn, after);
      if (next < (best.get(n) ?? Infinity)) {
        best.set(n, next);
        previous.set(n, at);
        heap.push(next, n);
      }
    }
  }
  return null;
}

/** Moves along the unit's path for one turn and returns the movement left. It never stops on an occupied tile. */
export function walk(w: World, s: State, m: Mover, unit: Unit): number {
  let left = allowance(w, m, unit.tile);
  const start = { tile: unit.tile, path: [...unit.path], left };
  let safe = start;
  while (left > 0 && unit.path.length > 0) {
    const next = unit.path[0]!;
    const cost = stepCost(w, s, m, unit.tile, next);
    if (cost === null) {
      unit.version = -1; // The way is no longer open. Find another one next turn.
      break;
    }
    left = Math.max(0, left - cost);
    unit.tile = next;
    unit.path.shift();
    look(w, s, unit);
    if (roomFor(w, s, unit, next)) safe = { tile: next, path: [...unit.path], left };
  }
  if (unit.tile !== safe.tile) {
    unit.tile = safe.tile;
    unit.path = safe.path;
    left = safe.left;
    unit.version = -1;
  }
  if (unit.tile !== start.tile) {
    unit.setUp = false;
    unit.fortified = 0;
  }
  return left;
}

/** Nearest tile to `goal` where this unit may stand and nobody else of its kind does or will. */
export function freeSpot(w: World, s: State, m: Mover, goal: number, taken: ReadonlySet<number>, radius = 6, wet = false): number | null {
  for (const i of w.grid.within(goal, radius)) {
    if (taken.has(i) || !canEnter(w, s, m, i)) continue;
    if (!m.sea && !wet && w.grid.tile(i).plot === "water") continue;
    if (!m.unit || roomFor(w, s, m.unit, i)) return i;
  }
  return null;
}

class Heap {
  private readonly items: [number, number][] = [];

  push(key: number, value: number): void {
    const { items } = this;
    let i = items.length;
    items.push([key, value]);
    while (i > 0) {
      const parent = (i - 1) >> 1;
      if (items[parent]![0] <= key) break;
      items[i] = items[parent]!;
      i = parent;
    }
    items[i] = [key, value];
  }

  pop(): [number, number] | undefined {
    const { items } = this;
    const top = items[0];
    const last = items.pop();
    if (!top || !last || items.length === 0) return top;
    let i = 0;
    for (;;) {
      let child = 2 * i + 1;
      if (child >= items.length) break;
      if (child + 1 < items.length && items[child + 1]![0] < items[child]![0]) child++;
      if (items[child]![0] >= last[0]) break;
      items[i] = items[child]!;
      i = child;
    }
    items[i] = last;
    return top;
  }
}
