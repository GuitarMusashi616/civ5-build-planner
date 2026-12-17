import { isMilitary } from "../sim/empire.ts";
import type { Unit } from "../sim/types.ts";
import { buildName } from "../sim/workers.ts";
import { useEditor } from "./context.ts";

/** "Legion 2 from Rome". The number counts copies of the same queue item. */
export function useUnitLabel(): (unit: Unit) => string {
  const { w, plan } = useEditor();
  return (unit) => {
    const name = w.book.name("Units", unit.type);
    const [source, n] = unit.id.split("#") as [string, string | undefined];
    const site = plan.sites.find((s) => s.queue.some((q) => q.id === source));
    if (site) return `${name}${n === "1" ? "" : ` ${n}`} from ${site.name}`;
    return source.startsWith("policy:") ? `${name} from ${w.book.name("Policies", source.slice(7))}` : `${name} (starting)`;
  };
}

export function UnitsPanel() {
  const { w, plan, edit, snap, turn, snaps, unit: selected, selectUnit, selectTile } = useEditor();
  const label = useUnitLabel();
  const { units } = snap.state;
  const place = (i: number) => `(${w.grid.tile(i).x}, ${w.grid.tile(i).y})`;
  const arrival = plan.army
    ? snaps.find((s) => s.state.units.some((u) => isMilitary(w, u) && u.tile === w.grid.index(plan.army!.x, plan.army!.y)))?.state.turn
    : undefined;
  return (
    <>
      <h3>Army</h3>
      {plan.army ? (
        <>
          <div className="row">
            Gathers at <button onClick={() => selectTile(w.grid.index(plan.army!.x, plan.army!.y))}>({plan.army.x}, {plan.army.y})</button>
            <label>
              leaving on turn{" "}
              <input type="number" min={0} value={plan.army.leave} onChange={(e) => edit((p) => { p.army!.leave = Math.max(0, Number(e.target.value)); })} />
            </label>
            <button className="quiet" aria-label="Clear army target" onClick={() => edit((p) => { p.army = null; })}>✕</button>
          </div>
          <p className="muted">
            {arrival === undefined ? "No unit arrives within this plan." : `First unit arrives on turn ${arrival}.`} Units trained later follow on their own.
          </p>
        </>
      ) : (
        <p className="muted">Click a tile and choose “Gather the army here” to send every military unit except scouts there.</p>
      )}
      <label className="row">
        <input type="checkbox" checked={plan.autoWorkers} onChange={(e) => edit((p) => { p.autoWorkers = e.target.checked; })} />
        Workers improve tiles on their own after your list
      </label>
      {plan.workerJobs.length > 0 && (
        <>
          <h3>Worker list</h3>
          <ol className="queue">
            {plan.workerJobs.map((job, n) => {
              const done = snaps.find((s) => {
                const improvement = w.book.get("Builds", job.build).ImprovementType;
                const change = s.state.tiles[w.grid.index(job.x, job.y)];
                return improvement ? change?.improvement === improvement : change?.cleared;
              });
              return (
                <li key={job.id}>
                  <span className="what">{buildName(w, job.build)} at ({job.x}, {job.y})</span>
                  <span className="when">{done ? `T${done.state.turn}` : "not finished"}</span>
                  <span className="tools"><button aria-label="Remove" onClick={() => edit((p) => { p.workerJobs.splice(n, 1); })}>✕</button></span>
                </li>
              );
            })}
          </ol>
        </>
      )}
      <h3>Units on turn {turn}</h3>
      {units.length === 0 && <p className="muted">None.</p>}
      <ul className="units">
        {units.map((u) => {
          const order = plan.unitOrders[u.id];
          const settler = w.book.get("Units", u.type).Found === 1;
          const founded = new Set(snap.state.cities.map((c) => c.id));
          return (
            <li key={u.id} className={u.id === selected ? "active" : ""}>
              <button className="link" onClick={() => { selectUnit(u.id === selected ? null : u.id); selectTile(u.tile); }}>{label(u)}</button>
              <small>at {place(u.tile)}{u.goal !== null && u.goal !== u.tile ? `, going to ${place(u.goal)}` : ""}{u.job ? `, ${buildName(w, u.job.build)}` : ""}</small>
              {settler && (
                <select
                  aria-label="Settle where"
                  value={order?.kind === "settle" ? order.site : ""}
                  onChange={(e) => edit((p) => {
                    if (e.target.value) p.unitOrders[u.id] = { kind: "settle", site: e.target.value };
                    else delete p.unitOrders[u.id];
                  })}
                >
                  <option value="">Next free site</option>
                  {plan.sites.filter((s) => !founded.has(s.id)).map((s) => <option key={s.id} value={s.id}>{s.name}</option>)}
                </select>
              )}
              {order?.kind === "move" && (
                <span className="row">
                  Sent to ({order.x}, {order.y}) on turn{" "}
                  <input type="number" aria-label="Departure turn" min={0} value={order.leave} onChange={(e) => edit((p) => { p.unitOrders[u.id] = { ...order, leave: Math.max(0, Number(e.target.value)) }; })} />
                  <button className="quiet" aria-label="Cancel this order" onClick={() => edit((p) => { delete p.unitOrders[u.id]; })}>✕</button>
                </span>
              )}
            </li>
          );
        })}
      </ul>
      <p className="muted">Select a unit, then click a tile on the map to send it there.</p>
    </>
  );
}
