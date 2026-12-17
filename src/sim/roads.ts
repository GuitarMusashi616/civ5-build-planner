import { num, pct, str } from "./rulebook.ts";
import { canEnter, mover, routeAt } from "./movement.ts";
import { feature } from "./tiles.ts";
import type { City, RoadOrder, State } from "./types.ts";
import type { World } from "./world.ts";

export interface Connections {
  /** Cities joined to the capital by road, rail or harbour. */
  any: Set<string>;
  /** Cities joined by an unbroken railroad. */
  rail: Set<string>;
}

const remembered = new WeakMap<State, { version: number; links: Connections }>();

/** Which cities are connected to the capital. Roads must touch; two harbours connect across water. */
export function connections(w: World, s: State): Connections {
  const old = remembered.get(s);
  if (old?.version === s.mapVersion) return old.links;
  const links = findConnections(w, s);
  remembered.set(s, { version: s.mapVersion, links });
  return links;
}

function findConnections(w: World, s: State): Connections {
  const capital = s.cities.find((c) => c.capital);
  if (!capital || s.cities.length < 2) return { any: new Set(), rail: new Set() };
  return { any: reach(w, s, capital, false), rail: reach(w, s, capital, true) };
}

function reach(w: World, s: State, capital: City, railOnly: boolean): Set<string> {
  const { grid, book } = w;
  const cities = new Map(s.cities.map((c) => [c.tile, c]));
  const harbor = (c: City) => c.buildings.some((b) => num(book.get("Buildings", b), "AllowsWaterRoutes") === 1);
  const woods = num(w.trait, "MoveFriendlyWoodsAsRoad") === 1;
  const passable = (i: number) => {
    const route = routeAt(w, s, i);
    if (railOnly) return route === "ROUTE_RAILROAD";
    if (route) return true;
    const growth = feature(w, s, i);
    return woods && s.owners[i] !== undefined && (growth === "FEATURE_FOREST" || growth === "FEATURE_JUNGLE");
  };
  const boat = mover(w, s, "UNIT_CARGO_SHIP");
  const found = new Set<string>();
  const land = new Set([capital.tile]);
  const water = new Set<number>();
  const queue: [number, boolean][] = [[capital.tile, false]];
  for (const [at, wet] of queue) {
    const city = cities.get(at);
    if (city && city !== capital) found.add(city.id);
    for (const n of grid.neighbors(at)) {
      const sea = grid.tile(n).plot === "water";
      if (!railOnly && sea && !water.has(n) && (wet || (city && harbor(city))) && canEnter(w, s, boat, n)) {
        water.add(n);
        queue.push([n, true]);
      } else if (!sea && !land.has(n) && (wet ? cities.has(n) && harbor(cities.get(n)!) : passable(n))) {
        land.add(n);
        queue.push([n, false]);
      }
    }
  }
  return found;
}

/** Gold per turn from one connected city, in hundredths. */
export function connectionGold100(w: World, s: State, city: City): number {
  const { book } = w;
  const capital = s.cities.find((c) => c.capital)!;
  let gold = book.define("TRADE_ROUTE_BASE_GOLD");
  gold += capital.population * book.define("TRADE_ROUTE_CAPITAL_POP_GOLD_MULTIPLIER");
  gold += city.population * book.define("TRADE_ROUTE_CITY_POP_GOLD_MULTIPLIER");
  let mod = 100;
  for (const c of s.cities) for (const b of c.buildings) mod += num(book.get("Buildings", b), "CityConnectionTradeRouteModifier");
  return Math.max(0, pct(gold, mod));
}

/** Upkeep of all roads, which is owed for every tile outside cities. */
export function routeUpkeep(w: World, s: State): number {
  let total = 0;
  const freeHills = num(w.trait, "NoHillsImprovementMaintenance") === 1;
  for (const [key, tile] of Object.entries(s.tiles)) {
    const i = Number(key);
    if (!tile.route || s.cities.some((c) => c.tile === i) || (freeHills && w.grid.tile(i).plot === "hills")) continue;
    total += num(w.book.get("Routes", tile.route), "GoldMaintenance");
  }
  const mod = s.policies.reduce((sum, p) => sum + num(w.book.get("Policies", p), "RouteGoldMaintenanceMod"), 0);
  total = pct(total, 100 + mod + num(w.trait, "ImprovementMaintenanceModifier"));
  return pct(total, num(w.handicap, "RouteCostPercent"));
}

/**
 * Tiles still to be built for a planned road, starting at the city that has the workers. It prefers roads
 * that already exist, then the shortest way, so that upkeep stays low.
 */
export function roadWork(w: World, s: State, order: RoadOrder): number[] | null {
  const a = s.cities.find((c) => c.id === order.from);
  const b = s.cities.find((c) => c.id === order.to);
  if (!a || !b) return null;
  const { grid } = w;
  const wanted = order.build === "BUILD_RAILROAD" ? "ROUTE_RAILROAD" : "ROUTE_ROAD";
  const walker = mover(w, s, String(w.units.get("UNITCLASS_WORKER")!.Type));
  const cost = (i: number) => {
    if (s.cities.some((c) => c.tile === i)) return 0;
    const route = s.tiles[i]?.route;
    if (route === wanted || route === "ROUTE_RAILROAD") return 1;
    return route ? 90 : grid.tile(i).plot === "hills" || feature(w, s, i) ? 101 : 100;
  };
  const best = new Map([[a.tile, 0]]);
  const from = new Map<number, number>();
  const open = new Set([a.tile]);
  while (open.size > 0) {
    let at = -1;
    for (const i of open) if (at < 0 || best.get(i)! < best.get(at)!) at = i;
    open.delete(at);
    if (at === b.tile) break;
    for (const n of grid.neighbors(at)) {
      if (grid.tile(n).plot === "water" || !canEnter(w, s, walker, n)) continue;
      const total = best.get(at)! + cost(n);
      if (total < (best.get(n) ?? Infinity)) {
        best.set(n, total);
        from.set(n, at);
        open.add(n);
      }
    }
  }
  if (!from.has(b.tile)) return null;
  const work: number[] = [];
  for (let i = from.get(b.tile)!; i !== a.tile; i = from.get(i)!) if (cost(i) > 1) work.unshift(i);
  return work;
}

export const roadReady = (w: World, s: State, order: RoadOrder): boolean => {
  const tech = str(w.book.get("Builds", order.build), "PrereqTech");
  return !tech || s.techs.includes(tech);
};
