import { feature, impassable } from "./tiles.ts";
import { num } from "./rulebook.ts";
import type { State } from "./types.ts";
import type { World } from "./world.ts";

/** Movement points to step between neighbouring land tiles, or null if a land unit cannot. Roads are not modelled. */
function stepCost(w: World, s: State, from: number, to: number, moves: number): number | null {
  const tile = w.grid.tile(to);
  if (tile.plot === "water" || impassable(w, to)) return null;
  const growth = feature(w, s, to);
  let cost = growth ? num(w.book.get("Features", growth), "Movement") : num(w.book.table("Terrains")[tile.terrain], "Movement");
  if (tile.plot === "hills" && !s.cities.some((c) => c.tile === to)) cost += w.book.define("HILLS_EXTRA_MOVEMENT");
  if (w.grid.riverBetween(from, to)) cost += w.book.define("RIVER_EXTRA_MOVEMENT");
  return Math.min(moves, Math.max(1, cost));
}

/** Fastest land route as the tiles to step on, or null. A unit with any movement left may always take one more step. */
export function findPath(w: World, s: State, from: number, to: number, moves: number): number[] | null {
  if (from === to) return [];
  if (w.grid.tile(to).plot === "water" || impassable(w, to)) return null;
  // Cost counts movement points, with leftovers lost when a step overruns the turn.
  const cost = new Map<number, number>([[from, 0]]);
  const previous = new Map<number, number>();
  const buckets: number[][] = [[from]];
  for (let c = 0; c < buckets.length; c++) {
    for (const at of buckets[c] ?? []) {
      if (cost.get(at) !== c) continue;
      if (at === to) {
        const path = [];
        for (let p = to; p !== from; p = previous.get(p)!) path.push(p);
        return path.reverse();
      }
      const left = moves - (c % moves);
      for (const n of w.grid.neighbors(at)) {
        const step = stepCost(w, s, at, n, moves);
        if (step === null) continue;
        const total = c + Math.min(step, left);
        if (total < (cost.get(n) ?? Infinity)) {
          cost.set(n, total);
          previous.set(n, at);
          (buckets[total] ??= []).push(n);
        }
      }
    }
  }
  return null;
}

/** Walks along `path` for one turn. Returns the movement left. */
export function walk(w: World, s: State, unit: { tile: number; path: number[] }, moves: number): number {
  let left = moves;
  while (left > 0 && unit.path.length > 0) {
    const next = unit.path[0]!;
    left -= stepCost(w, s, unit.tile, next, moves) ?? moves;
    unit.tile = next;
    unit.path.shift();
  }
  return Math.max(0, left);
}
