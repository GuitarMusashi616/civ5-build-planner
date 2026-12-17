import type { Game } from "./game.ts";
import { roadReady, roadWork } from "./roads.ts";
import type { Unit } from "./types.ts";
import { bestJob, boatJob, buildBlocker, buildName, buildTime, finishBuild, workRate } from "./workers.ts";

/** Workers and Work Boats: planned improvements first, then roads, then whatever is most useful. */
export function moveWorkers(g: Game): void {
  const { w, s, plan } = g;
  const is = (unit: Unit, cls: string) => w.book.get("Units", unit.type).Class === cls;
  const crew = s.units.filter((u) => is(u, "UNITCLASS_WORKER") || is(u, "UNITCLASS_WORKBOAT"));
  const taken = new Set(crew.flatMap((u) => (u.job ? [u.job.tile] : [])));
  for (const unit of crew) {
    const boat = is(unit, "UNITCLASS_WORKBOAT");
    const order = plan.unitOrders[unit.id];
    if (order?.kind === "move") {
      unit.job = null;
      if (s.turn >= order.leave) g.travel(unit, w.grid.index(order.x, order.y));
      continue;
    }
    // Two attempts, so that a worker whose job became impossible does not lose the turn.
    for (let attempt = 0; attempt < 2; attempt++) {
      if (unit.job && buildBlocker(w, s, unit.job.tile, unit.job.build)) {
        taken.delete(unit.job.tile);
        unit.job = null;
      }
      if (!unit.job) {
        unit.job = planned(g, taken, boat) ?? (boat ? null : road(g, unit, taken)) ?? (plan.autoWorkers ? spare(g, unit, taken, boat) : null);
        if (!unit.job) break;
        taken.add(unit.job.tile);
        g.note("do", `${g.unitName(unit)}: ${buildName(w, unit.job.build)} at ${g.at(unit.job.tile)}`, { tile: unit.job.tile });
      }
      const { tile, build } = unit.job;
      const left = g.travel(unit, tile, null);
      if (left === null) {
        g.warn(`A ${g.unitName(unit)} cannot reach ${g.at(tile)}`, { tile });
        unit.job = null;
        continue;
      }
      if (unit.tile === tile && left > 0) work(g, unit, tile, build);
      break;
    }
  }
}

function planned(g: Game, taken: ReadonlySet<number>, boat: boolean): Unit["job"] {
  const { w, s } = g;
  for (const job of g.plan.workerJobs) {
    const tile = w.grid.index(job.x, job.y);
    if (tile < 0 || taken.has(tile) || (w.grid.tile(tile).plot === "water") !== boat || buildBlocker(w, s, tile, job.build)) continue;
    return { tile, build: job.build, id: job.id };
  }
  return null;
}

/** Next open tile of the first planned road that still has work. */
function road(g: Game, unit: Unit, taken: ReadonlySet<number>): Unit["job"] {
  const { w, s } = g;
  for (const order of g.plan.roads) {
    if (!roadReady(w, s, order)) continue;
    const tiles = roadWork(w, s, order);
    if (tiles === null) {
      const [from, to] = [g.city(order.from), g.city(order.to)];
      if (from && to) g.warn(`No road can join ${from.name} and ${to.name}`);
      continue;
    }
    const open = tiles.filter((i) => !taken.has(i));
    open.sort((a, b) => w.grid.distance(unit.tile, a) - w.grid.distance(unit.tile, b));
    if (open.length > 0) return { tile: open[0]!, build: order.build, id: order.id };
  }
  return null;
}

function spare(g: Game, unit: Unit, taken: ReadonlySet<number>, boat: boolean): Unit["job"] {
  const { w, s } = g;
  if (boat) {
    const job = boatJob(w, s, unit, taken);
    return job && { ...job, id: null };
  }
  const reserved = g.plan.workerJobs.map((job) => w.grid.index(job.x, job.y));
  const job = bestJob(w, s, unit, new Set([...taken, ...reserved]));
  return job && { ...job, id: null };
}

function work(g: Game, unit: Unit, tile: number, build: string): void {
  const { w, s } = g;
  g.busy.add(unit.id);
  const needed = buildTime(w, s, tile, build);
  const change = (s.tiles[tile] ??= {});
  const done = ((change.work ??= {})[build] = (change.work[build] ?? 0) + workRate(w, s, unit));
  if (done < needed) return;
  const { production } = finishBuild(w, s, tile, build);
  unit.job = null;
  unit.goal = null;
  g.later(`${buildName(w, build)} finished at ${g.at(tile)}`, { tile });
  if (production > 0) {
    const city = g.city(s.owners[tile] ?? "");
    if (city) city.overflow100 += production * 100;
  }
  if (Number(w.book.get("Builds", build).Kill) === 1) g.remove(unit);
}
