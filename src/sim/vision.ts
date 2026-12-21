import { num } from "./rulebook.ts";
import type { State, Unit } from "./types.ts";
import type { World } from "./world.ts";

/**
 * What your units and cities have seen of the map that the save had not explored yet.
 * Tiles stay revealed once seen, as in the game.
 */

/** Tiles seen so far, looked up quickly. Rebuilt from the state's list whenever the state is a fresh copy. */
const cache = new WeakMap<State, Set<number>>();
const sightedCache = new WeakMap<State, Set<number>>();

function seenSet(s: State): Set<number> {
  let set = cache.get(s);
  if (!set || set.size !== s.seen.length) {
    set = new Set(s.seen);
    cache.set(s, set);
  }
  return set;
}

function sightedSet(s: State): Set<number> {
  s.sighted ??= [];
  let set = sightedCache.get(s);
  if (!set || set.size !== s.sighted.length) {
    set = new Set(s.sighted);
    sightedCache.set(s, set);
  }
  return set;
}

/** How high a tile is for looking out from: flat land and water 1, hills 2, mountains 3. */
function seeFrom(w: World, i: number): number {
  const { plot } = w.grid.tile(i);
  return 1 + (plot === "hills" ? w.book.define("HILLS_SEE_FROM_CHANGE") : plot === "mountain" ? w.book.define("MOUNTAIN_SEE_FROM_CHANGE") : 0);
}

/** How much a tile blocks the view past it: hills, mountains, forest and jungle do. */
function seeThrough(w: World, s: State, i: number): number {
  const tile = w.grid.tile(i);
  let level = tile.plot === "hills" ? w.book.define("HILLS_SEE_THROUGH_CHANGE") : tile.plot === "mountain" ? w.book.define("MOUNTAIN_SEE_THROUGH_CHANGE") : 0;
  if (tile.feature && !s.tiles[i]?.cleared) level += num(w.book.find("Features", tile.feature), "SeeThrough");
  return level;
}

/** Tiles in sight from `from`, out to `range`. A tile is hidden when everything between blocks the view. */
export function inSight(w: World, s: State, from: number, range: number): number[] {
  const { grid } = w;
  const height = seeFrom(w, from);
  const visible = new Set([from]);
  let ring = [from];
  for (let d = 1; d <= range; d++) {
    const next = new Set<number>();
    for (const i of ring) {
      // The view carries on past a tile only when it is lower than where we look from.
      if (i !== from && seeThrough(w, s, i) >= height) continue;
      for (const n of grid.neighbors(i)) if (!visible.has(n) && grid.distance(from, n) === d) next.add(n);
    }
    for (const n of next) visible.add(n);
    ring = [...next];
  }
  return [...visible];
}

function mark(w: World, s: State, tiles: Iterable<number>): void {
  const set = seenSet(s);
  const sighted = sightedSet(s);
  for (const i of tiles) {
    if (!sighted.has(i)) {
      sighted.add(i);
      s.sighted.push(i);
    }
    if (w.grid.tile(i).explored || set.has(i)) continue;
    set.add(i);
    s.seen.push(i);
  }
}

/** Reveals what one unit can see from where it stands. */
export function look(w: World, s: State, unit: Unit): void {
  const row = w.book.get("Units", unit.type);
  let range = num(row, "BaseSightRange");
  for (const p of s.policies) range += num(w.book.get("Policies", p), "UnitSightRangeChange");
  for (const p of unit.promotions) range += num(w.book.get("UnitPromotions", p), "VisibilityChange");
  range = Math.max(1, range);
  mark(w, s, inSight(w, s, unit.tile, range));
}

/** Reveals what every unit and city sees. Cities watch their own land and one tile past it. */
export function lookAround(w: World, s: State): void {
  for (const unit of s.units) look(w, s, unit);
  for (const city of s.cities) mark(w, s, inSight(w, s, city.tile, 2));
  const owned = Object.keys(s.owners).map(Number);
  const near = new Set<number>();
  for (const i of owned) for (const n of w.grid.within(i, w.book.define("PLOT_VISIBILITY_RANGE"))) near.add(n);
  mark(w, s, near);
}

/** Whether the player has seen a tile by this point: explored in the save, or seen by the plan. */
export function seenBy(s: State): (w: World, i: number) => boolean {
  const set = seenSet(s);
  return (w, i) => w.grid.tile(i).explored || set.has(i);
}

/** Whether the plan's own units and cities have seen a tile by this point, ignoring what the save had explored. */
export function sightedBy(s: State): (w: World, i: number) => boolean {
  const set = sightedSet(s);
  return (_w, i) => set.has(i);
}
