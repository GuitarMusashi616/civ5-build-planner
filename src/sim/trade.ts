import { num, pct } from "./rulebook.ts";
import { canEnter, mover, routeAt } from "./movement.ts";
import { feature } from "./tiles.ts";
import type { City, ForeignCity, RouteReport, State, TradeOrder, TradeRoute } from "./types.ts";
import type { World } from "./world.ts";

// Distances and speeds that are written into the game's code rather than its database.
const RANGE = { land: 10, sea: 20 };
const SPEED = { land: 2, sea: 4 };
const TARGET_TURNS = 30;

const policies = (w: World, s: State, column: string) => s.policies.reduce((sum, p) => sum + num(w.book.get("Policies", p), column), 0);
const buildings = (w: World, types: readonly string[], column: string) => types.reduce((sum, b) => sum + num(w.book.find("Buildings", b), column), 0);

/** How many trade routes can run at once. */
export function tradeSlots(w: World, s: State): number {
  let slots = 0;
  for (const tech of s.techs) slots += num(w.book.get("Technologies", tech), "InternationalTradeRoutesChange");
  for (const city of s.cities) slots += buildings(w, city.buildings, "NumTradeRouteBonus");
  return pct(slots, 100 + num(w.trait, "NumTradeRoutesModifier"));
}

export interface TradeEnd {
  id: string;
  name: string;
  tile: number;
  city: City | null;
  foreign: ForeignCity | null;
}

export function tradeEnd(w: World, s: State, foreign: readonly ForeignCity[], id: string): TradeEnd | null {
  const city = s.cities.find((c) => c.id === id);
  if (city) return { id, name: city.name, tile: city.tile, city, foreign: null };
  const other = foreign.find((f) => f.id === id);
  if (!other || s.foreign[id]?.captured) return null;
  return { id, name: other.name, tile: w.grid.index(other.x, other.y), city: null, foreign: other };
}

function tradeRange(w: World, s: State, from: City, sea: boolean): number {
  let range = sea ? RANGE.sea : RANGE.land + num(w.trait, "LandTradeRouteRangeBonus");
  for (const tech of s.techs) {
    for (const r of w.book.rows("Technology_TradeRouteDomainExtraRange", "TechType", tech)) {
      if (r.DomainType === (sea ? "DOMAIN_SEA" : "DOMAIN_LAND")) range += num(r, "Range");
    }
  }
  return pct(range, 100 + buildings(w, from.buildings, sea ? "TradeRouteSeaDistanceModifier" : "TradeRouteLandDistanceModifier"));
}

/** The way a caravan or cargo ship takes between two cities, or null when it is out of range. */
export function tradePath(w: World, s: State, from: City, to: number, sea: boolean): number[] | null {
  const { grid } = w;
  const limit = tradeRange(w, s, from, sea) * 100 + 99;
  const m = mover(w, s, sea ? "UNIT_CARGO_SHIP" : "UNIT_CARAVAN");
  const coastal = (i: number) => grid.neighbors(i).some((n) => grid.tile(n).plot === "water" && !w.lakes.has(n));
  if (sea && (!coastal(from.tile) || !coastal(to))) return null;
  const allowed = (i: number) => i === to || (sea ? grid.tile(i).plot === "water" && canEnter(w, s, m, i) : grid.tile(i).plot !== "water" && canEnter(w, s, m, i));
  const roadLike = (i: number) => {
    if (routeAt(w, s, i) || i === to) return true;
    const growth = feature(w, s, i);
    return num(w.trait, "MoveFriendlyWoodsAsRoad") === 1 && s.owners[i] !== undefined && (growth === "FEATURE_FOREST" || growth === "FEATURE_JUNGLE");
  };
  const best = new Map([[from.tile, 0]]);
  const previous = new Map<number, number>();
  const open = new Set([from.tile]);
  while (open.size > 0) {
    let at = -1;
    for (const i of open) if (at < 0 || best.get(i)! < best.get(at)!) at = i;
    open.delete(at);
    if (at === to) {
      const path = [to];
      while (path[0] !== from.tile) path.unshift(previous.get(path[0]!)!);
      return path;
    }
    for (const n of grid.neighbors(at)) {
      if (!allowed(n)) continue;
      const step = !sea && roadLike(at) && roadLike(n) ? 50 : 100;
      const total = best.get(at)! + step;
      if (total <= limit && total < (best.get(n) ?? Infinity)) {
        best.set(n, total);
        previous.set(n, at);
        open.add(n);
      }
    }
  }
  return null;
}

/** Turns until the caravan is free again. It makes as many round trips as fit in 30 turns, but at least two. */
export function tradeTurns(path: readonly number[], sea: boolean): number {
  const circuit = Math.trunc(((path.length - 1) * 2) / (sea ? SPEED.sea : SPEED.land));
  return circuit === 0 ? 1 : circuit * Math.max(Math.trunc(TARGET_TURNS / circuit), 2);
}

/** Why this route cannot be set up, or null. */
export function tradeBlocker(w: World, s: State, foreign: readonly ForeignCity[], order: TradeOrder): string | null {
  const from = s.cities.find((c) => c.id === order.from);
  if (!from) return "the first city does not exist yet";
  const to = tradeEnd(w, s, foreign, order.to);
  if (!to || to.id === from.id) return "the second city does not exist yet";
  if (order.kind === "gold") return to.foreign ? null : "gold comes only from other players' cities";
  if (!to.city) return `${order.kind} can only go to your own cities`;
  const column = order.kind === "food" ? "AllowsFoodTradeRoutes" : "AllowsProductionTradeRoutes";
  if (buildings(w, from.buildings, column) === 0) return `${from.name} needs a ${order.kind === "food" ? "Granary" : "Workshop"}`;
  return null;
}

/** What one route brings per turn, in hundredths. Gold and science go to the origin, food and production to the destination. */
export function tradeYield100(w: World, s: State, foreign: readonly ForeignCity[], route: TradeRoute, cityGold100: (c: City) => number): Omit<RouteReport, "order"> {
  const out = { gold: 0, science: 0, food: 0, production: 0 };
  const from = s.cities.find((c) => c.id === route.from);
  const to = tradeEnd(w, s, foreign, route.to);
  if (!from || !to) return out;
  const { book } = w;
  if (route.kind === "gold") {
    const f = to.foreign;
    if (!f) return out;
    const share = book.define("INTERNATIONAL_TRADE_CITY_GPT_DIVISOR");
    let gold = book.define("INTERNATIONAL_TRADE_BASE");
    gold += Math.trunc(cityGold100(from) / share) + Math.trunc((f.gold * 100) / share);
    gold += pct(f.resources * 50, 100 + num(w.trait, "TradeRouteResourceModifier"));
    gold += buildings(w, from.buildings, route.sea ? "TradeRouteSeaGoldBonus" : "TradeRouteLandGoldBonus");
    if (f.kind === "civ") gold += buildings(w, f.buildings, "TradeRouteTargetBonus") * 100;
    gold += policies(w, s, route.sea ? "SeaTradeRouteGoldChange" : "LandTradeRouteGoldChange");
    if (f.kind === "state") gold += policies(w, s, "CityStateTradeChange");
    const mod = 100 + (route.sea ? 100 : w.grid.onRiver(from.tile) ? 25 : 0);
    out.gold = Math.max(100, pct(gold, mod));
    // City-states share your technologies, so only civilizations teach you anything.
    if (f.kind === "civ" && f.techsAhead > 0) out.science = Math.max(1, Math.ceil(f.techsAhead / 2)) * 100;
    return out;
  }
  const column = route.kind === "food" ? "TradeRouteFoodBonusTimes100" : "TradeRouteProductionBonusTimes100";
  const value = 300 + num(currentEra(w, s), column);
  out[route.kind] = pct(value, 100 + (route.sea ? 100 : 0) + policies(w, s, "InternalTradeRouteYieldModifier"));
  return out;
}

export const eraIndex = (w: World, s: State): number =>
  Math.max(0, ...s.techs.map((t) => num(w.book.get("Eras", String(w.book.get("Technologies", t).Era)), "ID")));
export const currentEra = (w: World, s: State) => w.book.table("Eras").find((row) => num(row, "ID") === eraIndex(w, s));
