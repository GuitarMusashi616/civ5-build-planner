// Other players' cities on their own. Only their capitals are simulated, and only roughly: each one is
// founded where its settler starts and grows like an AI city that builds nothing. It works its best
// tiles, needs less food at higher difficulties (AIGrowthPercent), and claims tiles with the palace's
// culture. That is enough to keep your plan away from their land.

import { growthThreshold, pickBorderTile } from "./empire.ts";
import { CULTURE, FOOD, GOLD, num, pct, PRODUCTION, type YieldVector } from "./rulebook.ts";
import { tileYield } from "./tiles.ts";
import type { ForeignCity, State } from "./types.ts";
import type { World } from "./world.ts";

/** The city's first ring, as when any city is founded. Tiles someone already owns stay theirs. */
export function claimFounding(w: World, s: State, f: ForeignCity): void {
  const tile = w.grid.index(f.x, f.y);
  if (tile < 0) return;
  for (const i of w.grid.within(tile, 1)) {
    if (s.owners[i] === undefined && s.foreignOwners[i] === undefined) s.foreignOwners[i] = f.id;
  }
  // Founding removes whatever grew on the tile.
  (s.tiles[tile] ??= {}).cleared = true;
}

/** Tiles the city's citizens work, best first. */
export function rivalWorked(w: World, s: State, f: ForeignCity, population: number): number[] {
  const tile = w.grid.index(f.x, f.y);
  const value = (y: YieldVector) => y[FOOD]! * 3 + y[PRODUCTION]! * 2 + y[GOLD]!;
  return w.grid
    .within(tile, 3)
    .filter((i) => i !== tile && s.foreignOwners[i] === f.id)
    .map((i) => ({ i, v: value(tileYield(w, s, i)) }))
    .filter((t) => t.v > 0)
    .sort((a, b) => b.v - a.v)
    .slice(0, population)
    .map((t) => t.i);
}

/** Food the city keeps each turn after feeding its citizens. */
export function rivalFoodSurplus(w: World, s: State, f: ForeignCity, population: number): number {
  const { book } = w;
  const tile = w.grid.index(f.x, f.y);
  const center = tileYield(w, s, tile);
  let food = Math.max(center[FOOD]!, num(book.get("Yields", "YIELD_FOOD"), "MinCity"));
  for (const i of rivalWorked(w, s, f, population)) food += tileYield(w, s, i)[FOOD]!;
  return food - population * book.define("FOOD_CONSUMPTION_PER_POPULATION");
}

/** AI players grow on a discount that depends on your difficulty level. */
export function rivalGrowthThreshold(w: World, population: number): number {
  return Math.max(1, pct(growthThreshold(w, population), num(w.handicap, "AIGrowthPercent") || 100));
}

/** Culture per turn: just the palace, since rivals are assumed to build nothing. */
export function rivalCulture(w: World): number {
  return Math.max(1, w.book.yieldsOf("Building_YieldChanges", { BuildingType: "BUILDING_PALACE" })[CULTURE]!);
}

export function rivalBorderThreshold(w: World, level: number): number {
  const { book } = w;
  const extra = Math.trunc((level * book.define("CULTURE_COST_LATER_PLOT_MULTIPLIER")) ** book.define("CULTURE_COST_LATER_PLOT_EXPONENT"));
  const cost = pct(book.define("CULTURE_COST_FIRST_PLOT") + extra, num(w.speed, "CulturePercent"));
  const round = book.define("CULTURE_COST_VISIBLE_DIVISOR");
  return Math.trunc(cost / round) * round;
}

/** One turn for every growing foreign city. Returns what happened, for the turn's notes. */
export function growRivals(w: World, s: State, foreign: readonly ForeignCity[]): string[] {
  const said: string[] = [];
  for (const f of foreign) {
    const there = s.foreign[f.id];
    if (!f.grows || !there || there.captured) continue;
    const surplus = rivalFoodSurplus(w, s, f, there.population);
    there.food100 = Math.max(0, there.food100 + surplus * 100);
    const needed = rivalGrowthThreshold(w, there.population) * 100;
    if (there.food100 >= needed) {
      there.food100 -= needed;
      there.population++;
      there.faiths.none += w.book.define("RELIGION_ATHEISM_PRESSURE_PER_POP");
    }
    there.cultureStored += rivalCulture(w);
    const cost = rivalBorderThreshold(w, there.cultureLevel);
    if (there.cultureStored >= cost) {
      const tile = pickBorderTile(w, s, { id: f.id, tile: w.grid.index(f.x, f.y) });
      if (tile !== null) {
        there.cultureStored -= cost;
        there.cultureLevel++;
        s.foreignOwners[tile] = f.id;
        said.push(`${f.name} claims (${w.grid.tile(tile).x}, ${w.grid.tile(tile).y})`);
      }
    }
  }
  return said;
}
