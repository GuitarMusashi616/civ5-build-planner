import { useMemo } from "react";
import { describeTile, newId, newSite } from "../plan.ts";
import { impassable, tileYield } from "../sim/tiles.ts";
import { buildBlocker, buildName, buildsFor } from "../sim/workers.ts";
import { useEditor } from "./context.ts";
import { useUnitLabel } from "./UnitsPanel.tsx";

const YIELD_NAMES = ["food", "production", "gold", "science", "culture", "faith"];

/** What is on a tile, and everything you can plan there. */
export function TilePanel({ tile }: { tile: number }) {
  const { w, plan, edit, snap, turn, selectTile, selectSite, unit: unitId, selectUnit, site: siteId } = useEditor();
  const label = useUnitLabel();
  const { state } = snap;
  const { x, y, plot } = w.grid.tile(tile);
  const land = plot !== "water" && !impassable(w, tile);
  const change = state.tiles[tile];
  const here = plan.sites.find((s) => w.grid.index(s.x, s.y) === tile);
  const near = plan.sites.find((s) => s !== here && w.grid.distance(w.grid.index(s.x, s.y), tile) <= w.book.define("MIN_CITY_RANGE"));
  const unit = state.units.find((u) => u.id === unitId);
  const units = state.units.filter((u) => u.tile === tile);
  const capital = plan.sites[0];
  const yields = tileYield(w, state, tile).flatMap((v, n) => (v > 0 ? [`${v} ${YIELD_NAMES[n]}`] : []));
  const site = plan.sites.find((s) => s.id === siteId);
  const inReach = site && !here && w.grid.distance(w.grid.index(site.x, site.y), tile) <= 3;
  const key = `${x},${y}`;

  const jobs = useMemo(() => {
    const worker = w.units.get("UNITCLASS_WORKER");
    if (!worker || !land) return [];
    // Offer what becomes possible later too, so judge it with every technology known and the tile owned.
    const later = { ...state, techs: w.book.table("Technologies").map((t) => String(t.Type)), owners: { ...state.owners, [tile]: "x" } };
    return buildsFor(w, String(worker.Type)).filter((b) => {
      const row = w.book.get("Builds", b);
      return (row.ImprovementType || String(b).startsWith("BUILD_REMOVE")) && row.RemoveRoute !== 1 && !buildBlocker(w, later, tile, b);
    });
  }, [w, state, tile, land]);

  return (
    <div className="tile">
      <div className="row">
        <strong>({x}, {y})</strong> <span className="grow">{describeTile(w, state, tile)}</span>
        <button className="quiet" aria-label="Close" onClick={() => selectTile(null)}>✕</button>
      </div>
      <div className="muted">
        {yields.join(", ") || "No yields"}
        {change?.improvement ? ` · ${w.book.name("Improvements", change.improvement)}` : ""}
        {w.grid.onRiver(tile) ? " · river" : ""}
        {w.grid.distance(tile, w.start) > 0 ? ` · ${w.grid.distance(tile, w.start)} tiles from your start` : ""}
      </div>
      {units.length > 0 && (
        <div className="row">
          {units.map((u) => (
            <button key={u.id} aria-pressed={u.id === unitId} onClick={() => selectUnit(u.id === unitId ? null : u.id)}>{label(u)}</button>
          ))}
        </div>
      )}
      <div className="row">
        {here && <button className="primary" onClick={() => selectSite(here.id)}>Open {here.name}</button>}
        {!here && land && (
          <button
            className="primary"
            disabled={!!near}
            title={near ? `Too close to ${near.name}` : undefined}
            onClick={() => {
              const made = newSite(w, plan.sites, tile);
              edit((p) => { p.sites.push(made); });
              selectSite(made.id);
            }}
          >
            {near ? `Too close to ${near.name} for a city` : "Plan a city here"}
          </button>
        )}
        {!here && land && capital && (
          <button onClick={() => edit((p) => { p.sites[0]!.x = x; p.sites[0]!.y = y; p.sites[0]!.locked = []; })}>Move capital here</button>
        )}
        {land && unit && unit.tile !== tile && (
          <button onClick={() => edit((p) => { p.unitOrders[unit.id] = { kind: "move", x, y, leave: turn }; })}>Send {label(unit)} here (turn {turn})</button>
        )}
        {land && <button onClick={() => edit((p) => { p.army = { x, y, leave: p.army?.leave ?? turn }; })}>Gather the army here</button>}
        {inReach && site && (
          <button
            aria-pressed={site.locked.includes(key)}
            onClick={() => edit((p) => {
              const target = p.sites.find((s) => s.id === site.id)!;
              target.locked = target.locked.includes(key) ? target.locked.filter((k) => k !== key) : [...target.locked, key];
            })}
          >
            {site.locked.includes(key) ? "Stop forcing" : "Always work this tile from"} {site.name}
          </button>
        )}
      </div>
      {jobs.length > 0 && !here && (
        <div className="row">
          <span className="muted">Worker:</span>
          {jobs.map((build) => {
            const queued = plan.workerJobs.some((j) => j.x === x && j.y === y && j.build === build);
            return (
              <button
                key={build}
                aria-pressed={queued}
                onClick={() => edit((p) => {
                  if (queued) p.workerJobs = p.workerJobs.filter((j) => !(j.x === x && j.y === y && j.build === build));
                  else p.workerJobs.push({ id: newId("w"), x, y, build });
                })}
              >
                {buildName(w, build)}
              </button>
            );
          })}
        </div>
      )}
    </div>
  );
}
