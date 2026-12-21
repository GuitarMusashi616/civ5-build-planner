import { newForeignCity, type PlanFile } from "./plan.ts";
import type { Save } from "./save/index.ts";
import type { ForeignCity, Snapshot } from "./sim/types.ts";
import type { World } from "./sim/world.ts";

/** Turn each milestone is reached, in the order it happens. */
export function milestones(w: World, snaps: readonly Snapshot[]): Map<string, number> {
  const out = new Map<string, number>();
  const reach = (label: string, turn: number) => {
    if (!out.has(label)) out.set(label, turn);
  };
  for (const { state } of snaps) {
    state.cities.forEach((_, n) => reach(`City ${n + 1} founded`, state.turn));
    const counts = new Map<string, number>();
    for (const unit of state.units) counts.set(unit.type, (counts.get(unit.type) ?? 0) + 1);
    for (const [type, count] of counts) {
      for (const n of [1, 3, 5, 10, 15, 20]) if (count >= n) reach(`${n} × ${w.book.name("Units", type)}`, state.turn);
    }
    for (const tech of state.techs) reach(w.book.name("Technologies", tech), state.turn);
    for (const policy of state.policies) reach(`Policy: ${w.book.name("Policies", policy)}`, state.turn);
    const { religion } = state;
    if (religion.pantheon) reach("Pantheon", state.turn);
    if (religion.founded) reach("Religion founded", state.turn);
    if (religion.enhanced) reach("Religion enhanced", state.turn);
    if (state.goldenAges > 0) reach("First golden age", state.turn);
    for (const n of [1, 2, 4, 6, 8]) if (state.routes.length >= n) reach(`${n} trade route${n > 1 ? "s" : ""}`, state.turn);
    for (const city of state.cities) if (state.foreign[city.id]) reach(`${city.name} captured`, state.turn);
    const people = state.cities.reduce((sum, c) => sum + c.population, 0);
    for (const n of [5, 10, 20, 30, 40]) if (people >= n) reach(`${n} citizens`, state.turn);
  }
  return out;
}

export interface Check {
  what: string;
  planned: string;
  actual: string;
  ok: boolean;
}

/** Compares a newer save of the same game with the plan on that turn. */
export function checkAgainstSave(w: World, snaps: readonly Snapshot[], save: Save): Check[] {
  const snap = snaps[save.header.turn];
  if (!snap) throw new Error(`The save is on turn ${save.header.turn}, beyond the end of this plan. Make the plan longer first.`);
  const { state } = snap;
  const place = (i: number) => `(${w.grid.tile(i).x}, ${w.grid.tile(i).y})`;
  const list = (tiles: number[]) => tiles.map(place).sort().join(" ") || "none";
  const actualCities = save.map.tiles.flatMap((t, i) => (t.city?.owner === 0 ? [i] : []));
  const plannedCities = state.cities.map((c) => c.tile);
  const owned = save.map.tiles.filter((t) => t.owner === 0).length;
  const plannedOwned = Object.keys(state.owners).length;
  const improved = save.map.tiles.filter((t) => t.owner === 0 && t.improvement).length;
  const plannedImproved = Object.entries(state.tiles).filter(([i, t]) => t.improvement && state.owners[Number(i)]).length;
  const line = (what: string, planned: string | number, actual: string | number): Check => ({
    what, planned: String(planned), actual: String(actual), ok: String(planned) === String(actual),
  });
  const checks = [
    line("Cities", list(plannedCities), list(actualCities)),
    line("Tiles owned", plannedOwned, owned),
    line("Tiles improved", plannedImproved, improved),
  ];
  for (const city of state.cities) {
    if (!actualCities.includes(city.tile)) continue;
    const worked = save.map.tiles.filter((t) => t.workedBy?.owner === 0 && save.map.tiles[city.tile]!.city?.id === t.workedBy.id).length;
    if (worked > 0) checks.push(line(`${city.name}: tiles worked`, city.worked.length, worked));
  }
  return checks;
}

/** Adds what you have explored since the plan was made. */
export function mergeExplored(file: PlanFile, save: Save): PlanFile {
  const tiles = file.map.tiles.map((tile, i) => (save.map.tiles[i]!.explored && !tile.explored ? { ...tile, explored: true } : tile));
  return { ...file, map: { ...file.map, tiles }, plan: { ...file.plan, foreign: [...file.plan.foreign, ...foundCities(file, save)] } };
}

// The first 22 players in a save are civilizations, the rest are city-states and barbarians.
const CITY_STATES_FROM = 22;

/** Other players' cities you have discovered since. Their size and wealth are not read, so those stay typical values. */
function foundCities(file: PlanFile, save: Save): ForeignCity[] {
  const { foreign, sites } = file.plan;
  const known = new Set([...foreign, ...sites].map((c) => `${c.x},${c.y}`));
  return save.map.tiles
    .filter((t) => t.explored && t.city && t.city.owner !== 0 && !known.has(`${t.x},${t.y}`))
    .map((t, n) => ({ ...newForeignCity(t, foreign.length + n), kind: t.city!.owner >= CITY_STATES_FROM ? "state" as const : "civ" as const }));
}

/** When each technology, policy, queue item and city first appears. */
export function indexSnapshots(snaps: readonly Snapshot[]) {
  const learned = new Map<string, number>();
  const made = new Map<string, number[]>();
  const founded = new Map<string, number>();
  for (const { state } of snaps) {
    for (const type of [...state.techs, ...state.policies]) if (!learned.has(type)) learned.set(type, state.turn);
    for (const city of state.cities) {
      if (!founded.has(city.id)) founded.set(city.id, state.turn);
      for (const [item, count] of Object.entries(city.made)) {
        const turns = made.get(item) ?? [];
        while (turns.length < count) turns.push(state.turn);
        made.set(item, turns);
      }
    }
  }
  return { learned, made, founded };
}
