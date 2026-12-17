import type { Game } from "./game.ts";
import { num } from "./rulebook.ts";
import { tradeBlocker, tradeEnd, tradePath, tradeSlots, tradeTurns } from "./trade.ts";

/** Ends trade routes that have run their time and starts the planned ones with every free caravan and cargo ship. */
export function runTrade(g: Game): void {
  const { w, s, plan } = g;
  const isTrader = (type: string) => num(w.book.get("Units", type), "Trade") === 1;
  s.routes = s.routes.filter((route) => {
    const gone = !plan.trade.some((o) => o.id === route.order) || !s.units.some((u) => u.id === route.unit) || !g.city(route.from) || !tradeEnd(w, s, plan.foreign, route.to);
    return !gone && route.ends > s.turn;
  });
  const idle = s.units.filter((u) => isTrader(u.type) && !s.routes.some((r) => r.unit === u.id));
  for (const order of plan.trade) {
    if (idle.length === 0 || s.routes.length >= tradeSlots(w, s)) break;
    if (s.routes.some((r) => r.order === order.id)) continue;
    if (tradeBlocker(w, s, plan.foreign, order)) continue;
    const from = g.city(order.from)!;
    const to = tradeEnd(w, s, plan.foreign, order.to)!;
    if (s.routes.some((r) => r.from === order.from && r.to === order.to)) {
      g.warn(`${from.name} already trades with ${to.name}. A city can send only one caravan to each place`, { city: from.id });
      continue;
    }
    let reachable = false;
    for (const unit of idle) {
      const sea = w.book.get("Units", unit.type).Domain === "DOMAIN_SEA";
      const path = tradePath(w, s, from, to.tile, sea);
      if (!path) continue;
      reachable = true;
      idle.splice(idle.indexOf(unit), 1);
      unit.tile = from.tile;
      const turns = tradeTurns(path, sea);
      s.routes.push({ order: order.id, unit: unit.id, from: order.from, to: order.to, kind: order.kind, sea, path, ends: s.turn + turns });
      g.note("do", `Trade route by ${g.unitName(unit)}: ${from.name} to ${to.name} (${order.kind}, ${turns} turns)`, { tile: from.tile, city: from.id });
      break;
    }
    if (!reachable) g.warn(`${to.name} is out of range for a trade route from ${from.name} with the caravans you have`, { tile: to.tile }, `range ${order.id} ${eraKey(s.techs.length)}`);
  }
  const free = idle.filter((u) => !s.routes.some((r) => r.unit === u.id)).length;
  if (free > 0 && plan.trade.every((o) => s.routes.some((r) => r.order === o.id))) {
    g.warn("A trade unit has nothing to do. Plan another trade route", {}, `idle trader ${plan.trade.length}`);
  }
}

/** Repeats the range warning only after a fair number of new technologies. */
const eraKey = (techs: number) => Math.trunc(techs / 12);
