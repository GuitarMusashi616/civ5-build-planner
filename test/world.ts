import { existsSync, readFileSync } from "node:fs";
import { emptyPlan } from "../src/plan.ts";
import { mapTypeNames, type Rules } from "../src/rules/index.ts";
import { parseSave } from "../src/save/index.ts";
import { Rulebook } from "../src/sim/rulebook.ts";
import type { Plan, QueueItem } from "../src/sim/types.ts";
import { createWorld, type World } from "../src/sim/world.ts";
import { RULES_FILE } from "../scripts/paths.ts";
import { fakeSave, type FakeTile } from "./fake-save.ts";

// These tests need the rules from your own copy of the game, which are not in the repository.
export const ready = existsSync(RULES_FILE);

const GRASS = 0;
const PLAINS = 1;
const SIZE = 20;
const START = { x: 10, y: 10 };

export function world(tiles: Record<string, FakeTile> = {}, civilization = "CIVILIZATION_ROME"): World {
  const rules = JSON.parse(readFileSync(RULES_FILE, "utf8")) as Rules;
  const all: Record<string, FakeTile> = {};
  for (let y = 0; y < SIZE; y++) for (let x = 0; x < SIZE; x++) all[`${x},${y}`] = { plot: 2, terrain: (x + y) % 2 ? PLAINS : GRASS, explored: true };
  all[`${START.x},${START.y}`]!.units = [[0, 8192], [0, 16385]];
  for (const [key, tile] of Object.entries(tiles)) all[key] = { ...all[key], ...tile };
  const { header, map } = parseSave(fakeSave({ width: SIZE, height: SIZE, tiles: all }), mapTypeNames(rules));
  return createWorld(new Rulebook(rules), {
    ...header, turn: 0, civilization, gameSpeed: "GAMESPEED_STANDARD", handicap: "HANDICAP_PRINCE", worldSize: "WORLDSIZE_STANDARD",
  }, map);
}

let n = 0;
export const item = (type: string, extra: Partial<QueueItem> = {}): QueueItem => ({ id: `q${++n}`, kind: type.startsWith("UNIT") ? "unit" : "building", type, ...extra });
export const withQueue = (w: World, ...queue: QueueItem[]): Plan => {
  const plan = emptyPlan(w);
  plan.sites[0]!.queue = queue;
  return plan;
};
