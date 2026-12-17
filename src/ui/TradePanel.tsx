import { newId } from "../plan.ts";
import { tradeBlocker } from "../sim/trade.ts";
import { connectionGold100 } from "../sim/roads.ts";
import type { RoadOrder, TradeOrder } from "../sim/types.ts";
import { move, useEditor } from "./context.ts";
import { Pick, Row, usePlaces } from "./parts.tsx";

const CARGO: [TradeOrder["kind"], string][] = [["gold", "Gold and science"], ["food", "Food"], ["production", "Production"]];
const ROADS: [RoadOrder["build"], string][] = [["BUILD_ROAD", "Road"], ["BUILD_RAILROAD", "Railroad"]];

export function TradePanel() {
  const { w, plan, edit, snap, snaps, turn } = useEditor();
  const places = usePlaces();
  const { state, report } = snap;
  const joined = (id: string) => snaps.find((s) => s.report.cities.some((c) => c.id === id && c.connected))?.state.turn;
  const capital = plan.sites[0]?.id ?? "";
  return (
    <>
      <h3>Roads</h3>
      <p className="muted">A city joined to your capital by road, railroad or harbors earns gold. Workers build these after the worker list.</p>
      <ol className="queue">
        {plan.roads.map((road, n) => {
          const since = [road.from, road.to].filter((id) => id !== capital).map(joined);
          const done = since.every((t) => t !== undefined);
          const income = [road.from, road.to].reduce((sum, id) => {
            const city = state.cities.find((c) => c.id === id);
            return sum + (city && report.cities.find((c) => c.id === id)?.connected ? connectionGold100(w, state, city) / 100 : 0);
          }, 0);
          return (
            <Row
              key={road.id}
              name="road"
              what={
                <span className="row tight">
                  <Pick label="Kind of road" value={road.build} options={ROADS} onChange={(v) => edit((p) => { p.roads[n]!.build = v as RoadOrder["build"]; })} />
                  <Pick label="From" value={road.from} options={places.own} onChange={(v) => edit((p) => { p.roads[n]!.from = v; })} />
                  to
                  <Pick label="To" value={road.to} options={places.own.filter(([id]) => id !== road.from)} onChange={(v) => edit((p) => { p.roads[n]!.to = v; })} />
                  {income > 0 && <small>{income} gold now</small>}
                </span>
              }
              when={road.build === "BUILD_RAILROAD" ? "" : done ? `T${Math.max(...since.map(Number))}` : "not joined"}
              index={n}
              count={plan.roads.length}
              onMove={(by) => edit((p) => move(p.roads, n, by))}
              onRemove={() => edit((p) => { p.roads.splice(n, 1); })}
            />
          );
        })}
      </ol>
      <div className="row">
        <button
          disabled={plan.sites.length < 2}
          onClick={() => edit((p) => {
            const next = p.sites.slice(1).find((s) => !p.roads.some((r) => r.to === s.id || r.from === s.id)) ?? p.sites[1]!;
            p.roads.push({ id: newId("r"), from: capital, to: next.id, build: "BUILD_ROAD" });
          })}
        >
          Add a road
        </button>
        {plan.sites.length < 2 && <span className="muted">Plan a second city first.</span>}
      </div>

      <h3>Trade routes</h3>
      <p className="muted">
        {report.tradeRoutes.length} of {report.tradeSlots} running on turn {turn}. Build Caravans and Cargo Ships in a city; they take these routes in order and start them again when they end.
      </p>
      <ol className="queue">
        {plan.trade.map((order, n) => {
          const now = report.tradeRoutes.find((r) => r.order === order.id);
          const running = state.routes.find((r) => r.order === order.id);
          const first = snaps.find((s) => s.state.routes.some((r) => r.order === order.id))?.state.turn;
          const why = now ? null : tradeBlocker(w, state, plan.foreign, order);
          const home = order.kind !== "gold";
          return (
            <Row
              key={order.id}
              name="trade route"
              what={
                <>
                  <span className="row tight">
                    <Pick label="What to carry" value={order.kind} options={CARGO} onChange={(v) => edit((p) => {
                      const o = p.trade[n]!;
                      const wasHome = o.kind !== "gold";
                      o.kind = v as TradeOrder["kind"];
                      if (wasHome !== (v !== "gold")) o.to = (v === "gold" ? p.foreign[0]?.id : p.sites.find((s) => s.id !== o.from)?.id) ?? "";
                    })} />
                    <Pick label="From" value={order.from} options={places.own} onChange={(v) => edit((p) => { p.trade[n]!.from = v; })} />
                    to
                    <Pick label="To" value={order.to} empty="choose…" options={home ? places.own.filter(([id]) => id !== order.from) : places.foreign} onChange={(v) => edit((p) => { p.trade[n]!.to = v; })} />
                  </span>
                  {now && (
                    <small>
                      {[[now.gold, "gold"], [now.science, "science"], [now.food, "food"], [now.production, "production"]].filter(([v]) => Number(v) > 0).map(([v, what]) => `+${v} ${what}`).join(", ")}
                      {running && `, ${running.sea ? "by sea" : "by land"} until turn ${running.ends}`}
                    </small>
                  )}
                  {why && <small>Waiting: {why}</small>}
                </>
              }
              when={first === undefined ? "not started" : `T${first}`}
              index={n}
              count={plan.trade.length}
              onMove={(by) => edit((p) => move(p.trade, n, by))}
              onRemove={() => edit((p) => { p.trade.splice(n, 1); })}
            />
          );
        })}
      </ol>
      <div className="row">
        <button disabled={plan.foreign.length === 0} onClick={() => edit((p) => { p.trade.push({ id: newId("t"), from: capital, to: p.foreign[0]!.id, kind: "gold" }); })}>Add a route abroad</button>
        <button disabled={plan.sites.length < 2} onClick={() => edit((p) => { p.trade.push({ id: newId("t"), from: capital, to: p.sites[1]!.id, kind: "food" }); })}>Add a route between your cities</button>
      </div>
      {plan.foreign.length === 0 && <p className="muted">For gold and science, first add another player’s city: click its tile on the map.</p>}
    </>
  );
}
