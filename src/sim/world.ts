import type { RulesRow } from "../rules/index.ts";
import type { GameMap, SaveHeader } from "../save/index.ts";
import { Grid } from "./hex.ts";
import { num, Rulebook, str } from "./rulebook.ts";

/** Everything that stays the same for the whole plan. */
export interface World {
  book: Rulebook;
  grid: Grid;
  header: SaveHeader;
  speed: RulesRow;
  handicap: RulesRow;
  size: RulesRow;
  trait: RulesRow | undefined;
  lakes: Set<number>;
  /** Where the capital goes unless the plan says otherwise. */
  start: number;
  warriorStart: number;
  /** Turns in a full game at this speed. Unit upkeep rises as it progresses. */
  gameLength: number;
  units: Map<string, RulesRow>;
  buildings: Map<string, RulesRow>;
}

// The game numbers a player's units and cities 8192, 16385, 24578, ... in the order created.
const FIRST_ID = 8192;
const SECOND_ID = 16385;

export function createWorld(book: Rulebook, header: SaveHeader, map: GameMap): World {
  const grid = new Grid(map);
  const civ = header.civilization;
  const leader = str(book.rows("Civilization_Leaders", "CivilizationType", civ)[0], "LeaderheadType");
  const traitType = leader && str(book.rows("Leader_Traits", "LeaderType", leader)[0], "TraitType");
  const start = findStart(map);
  return {
    book,
    grid,
    header,
    speed: book.get("GameSpeeds", header.gameSpeed),
    handicap: book.get("HandicapInfos", header.handicap),
    size: book.get("Worlds", header.worldSize),
    trait: traitType ? book.find("Traits", traitType) : undefined,
    lakes: findLakes(grid, book.define("LAKE_MAX_AREA_SIZE")),
    start,
    warriorStart: findWarrior(map, header.turn) ?? start,
    gameLength: book
      .rows("GameSpeed_Turns", "GameSpeedType", header.gameSpeed)
      .reduce((sum, row) => sum + num(row, "TurnsPerIncrement"), 0),
    units: ownVersions(book, civ, "Unit"),
    buildings: ownVersions(book, civ, "Building"),
  };
}

/** For every unit or building class, the version this civilization builds. */
function ownVersions(book: Rulebook, civ: string, kind: "Unit" | "Building"): Map<string, RulesRow> {
  const classColumn = `${kind}ClassType`;
  const typeColumn = `${kind}Type`;
  const overrides = new Map(
    book
      .rows(`Civilization_${kind}ClassOverrides`, "CivilizationType", civ)
      .map((row) => [String(row[classColumn]), str(row, typeColumn)]),
  );
  const out = new Map<string, RulesRow>();
  for (const row of book.table(`${kind}Classes`)) {
    const cls = String(row.Type);
    const type = overrides.has(cls) ? overrides.get(cls) : str(row, `Default${kind}`);
    const entry = type ? book.find(`${kind}s`, type) : undefined;
    if (entry) out.set(cls, entry);
  }
  return out;
}

function findStart(map: GameMap): number {
  const mine = (test: (id: number) => boolean) =>
    map.tiles.findIndex((t) => t.city?.owner === 0 && test(t.city.id));
  const capital = mine((id) => id === FIRST_ID);
  if (capital >= 0) return capital;
  const settler = map.tiles.findIndex((t) => t.units.some((u) => u.owner === 0 && u.id === FIRST_ID));
  if (settler >= 0) return settler;
  const explored = map.tiles.findIndex((t) => t.isStart && t.explored);
  if (explored >= 0) return explored;
  throw new Error("Could not find your starting position in this save.");
}

function findWarrior(map: GameMap, turn: number): number | null {
  if (turn > 0) return null;
  const index = map.tiles.findIndex((t) => t.units.some((u) => u.owner === 0 && u.id === SECOND_ID));
  return index >= 0 ? index : null;
}

function findLakes(grid: Grid, maxSize: number): Set<number> {
  const lakes = new Set<number>();
  const seen = new Set<number>();
  for (let i = 0; i < grid.map.tiles.length; i++) {
    if (seen.has(i) || grid.tile(i).plot !== "water") continue;
    const body = [i];
    seen.add(i);
    for (const at of body) {
      for (const n of grid.neighbors(at)) {
        if (!seen.has(n) && grid.tile(n).plot === "water") {
          seen.add(n);
          body.push(n);
        }
      }
    }
    if (body.length <= maxSize) for (const at of body) lakes.add(at);
  }
  return lakes;
}
