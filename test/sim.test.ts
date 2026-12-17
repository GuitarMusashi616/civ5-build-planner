import { describe, expect, it } from "vitest";
import { existsSync, readFileSync } from "node:fs";
import { cityName, emptyPlan, readPlanFile } from "../src/plan.ts";
import { mapTypeNames, type Rules } from "../src/rules/index.ts";
import { parseSave } from "../src/save/index.ts";
import { growthThreshold, happiness, policyCost, productionCost, settlerFoodProduction, techCost } from "../src/sim/empire.ts";
import { Grid } from "../src/sim/hex.ts";
import { findPath } from "../src/sim/movement.ts";
import { num, Rulebook } from "../src/sim/rulebook.ts";
import { initialState, nextStep, policyChain, simulate } from "../src/sim/simulate.ts";
import { tileYield } from "../src/sim/tiles.ts";
import type { Plan, QueueItem } from "../src/sim/types.ts";
import { createWorld, type World } from "../src/sim/world.ts";
import { RULES_FILE } from "../scripts/paths.ts";
import { fakeSave, type FakeTile } from "./fake-save.ts";

// These tests need the rules from your own copy of the game, which are not in the repository.
const ready = existsSync(RULES_FILE);

const GRASS = 0;
const PLAINS = 1;
const SIZE = 20;
const START = { x: 10, y: 10 };

function world(tiles: Record<string, FakeTile> = {}): World {
  const rules = JSON.parse(readFileSync(RULES_FILE, "utf8")) as Rules;
  const all: Record<string, FakeTile> = {};
  for (let y = 0; y < SIZE; y++) for (let x = 0; x < SIZE; x++) all[`${x},${y}`] = { plot: 2, terrain: (x + y) % 2 ? PLAINS : GRASS, explored: true };
  all[`${START.x},${START.y}`]!.units = [[0, 8192], [0, 16385]];
  for (const [key, tile] of Object.entries(tiles)) all[key] = { ...all[key], ...tile };
  const { header, map } = parseSave(fakeSave({ width: SIZE, height: SIZE, tiles: all }), mapTypeNames(rules));
  return createWorld(new Rulebook(rules), {
    ...header, turn: 0, civilization: "CIVILIZATION_ROME", gameSpeed: "GAMESPEED_STANDARD", handicap: "HANDICAP_PRINCE", worldSize: "WORLDSIZE_STANDARD",
  }, map);
}

let n = 0;
const item = (type: string, extra: Partial<QueueItem> = {}): QueueItem => ({ id: `q${++n}`, kind: type.startsWith("UNIT") ? "unit" : "building", type, ...extra });
const withQueue = (w: World, ...queue: QueueItem[]): Plan => {
  const plan = emptyPlan(w);
  plan.sites[0]!.queue = queue;
  return plan;
};

describe.skipIf(!ready)("costs at standard speed", () => {
  const w = ready ? world() : (null as unknown as World);
  it("matches the food needed for the first citizens", () => {
    expect([1, 2, 3, 4, 5].map((p) => growthThreshold(w, p))).toEqual([15, 24, 33, 44, 55]);
  });
  it("matches the cost of the first policies with one city", () => {
    const s = initialState(w);
    const costs = [0, 1, 2, 3].map((k) => policyCost(w, { ...s, mostCities: 1, policies: Array<string>(k).fill("POLICY_LIBERTY") }));
    expect(costs).toEqual([25, 30, 60, 105]);
  });
  it("raises technology costs with every city", () => {
    const s = initialState(w);
    const one = techCost(w, { ...s, mostCities: 1 }, "TECH_POTTERY");
    expect(techCost(w, { ...s, mostCities: 3 }, "TECH_POTTERY")).toBeGreaterThan(one);
  });
  it("turns surplus food into production for settlers with diminishing returns", () => {
    expect([-1, 0, 1, 2, 3, 4, 5, 8].map(settlerFoodProduction)).toEqual([0, 0, 1, 2, 2, 3, 3, 4]);
  });
  it("gives Rome its own units and nobody else's", () => {
    expect(w.units.get("UNITCLASS_SWORDSMAN")!.Type).toBe("UNIT_ROMAN_LEGION");
    expect(w.units.get("UNITCLASS_CATAPULT")!.Type).toBe("UNIT_ROMAN_BALLISTA");
    expect([...w.units.values()].some((u) => u.Type === "UNIT_MONGOLIAN_KESHIK")).toBe(false);
  });
  it("names cities in the game's order", () => {
    expect(cityName(w, [])).toBe("Rome");
  });
});

describe.skipIf(!ready)("map", () => {
  it("measures distance between neighbours and across rows", () => {
    const grid = new Grid(world().grid.map);
    const a = grid.index(10, 10);
    expect(grid.neighbors(a)).toHaveLength(6);
    expect(grid.neighbors(a).every((b) => grid.distance(a, b) === 1)).toBe(true);
    for (const r of [1, 2, 3]) expect(grid.within(a, r)).toHaveLength(1 + 3 * r * (r + 1));
  });
  it("walks around mountains and refuses water", () => {
    const w = world({ "11,10": { plot: 0 }, "15,15": { plot: 3, terrain: 5 } });
    const s = initialState(w);
    const from = w.grid.index(10, 10);
    expect(findPath(w, s, from, w.grid.index(12, 10), 2)).toHaveLength(3);
    expect(findPath(w, s, from, w.grid.index(15, 15), 2)).toBeNull();
  });
  it("hides strategic resources until their technology is known", () => {
    const w = world({ "12,10": { resource: "RESOURCE_IRON", resourceCount: 6 } });
    const s = initialState(w);
    const i = w.grid.index(12, 10);
    const before = tileYield(w, s, i)[1]!;
    expect(tileYield(w, { ...s, techs: [...s.techs, "TECH_BRONZE_WORKING"] }, i)[1]).toBe(before + 1);
  });
});

describe.skipIf(!ready)("playing a plan", () => {
  it("founds the capital on turn 0 and delivers production the turn after it is paid for", () => {
    const w = world();
    const warrior = item("UNIT_WARRIOR");
    const snaps = simulate(w, withQueue(w, warrior), 40);
    expect(snaps[0]!.state.cities[0]).toMatchObject({ name: "Rome", capital: true, population: 1 });
    const first = snaps.findIndex((s) => s.state.units.some((u) => u.id === `${warrior.id}#1`));
    const paid = snaps.slice(0, first).reduce((sum, s) => sum + s.report.cities[0]!.production, 0);
    const cost = productionCost(w, snaps[0]!.state, "unit", "UNIT_WARRIOR");
    expect(paid).toBeGreaterThanOrEqual(cost);
    expect(paid - snaps[first - 1]!.report.cities[0]!.production).toBeLessThan(cost);
  });

  it("starts unhappiness at 3 per city and 1 per citizen", () => {
    const w = world();
    const [snap] = simulate(w, emptyPlan(w), 0);
    expect(snap!.report.happiness).toBe(num(w.handicap, "HappinessDefault") - 4);
    expect(happiness(w, initialState(w))).toBe(num(w.handicap, "HappinessDefault"));
  });

  it("sends a settler that does not exist yet to a planned site, where the city runs its own queue", () => {
    const w = world();
    const plan = withQueue(w, item("UNIT_SETTLER"));
    const monument = item("BUILDING_MONUMENT");
    plan.sites.push({ id: "second", name: "Antium", x: 15, y: 10, queue: [monument], focus: "balanced", locked: [] });
    const end = simulate(w, plan, 100).at(-1)!.state;
    expect(end.cities.map((c) => c.id)).toEqual([plan.sites[0]!.id, "second"]);
    expect(end.cities[1]!.buildings).toContain("BUILDING_MONUMENT");
    expect(end.units.some((u) => u.type === "UNIT_SETTLER")).toBe(false);
  });

  it("warns about a blocked item, builds the next one, and returns once it is unlocked", () => {
    const w = world({ "11,10": { resource: "RESOURCE_IRON", resourceCount: 6 } });
    const legion = item("UNIT_ROMAN_LEGION");
    const plan = withQueue(w, item("UNIT_WORKER"), legion, item("UNIT_WARRIOR", { repeat: true }));
    plan.research = ["TECH_IRON_WORKING"];
    const snaps = simulate(w, plan, 120);
    expect(snaps.flatMap((s) => s.events).find((e) => e.kind === "warning")!.text).toContain("Legion must wait (Needs Iron Working)");
    const at = snaps.findIndex((s) => s.state.units.some((u) => u.id === `${legion.id}#1`));
    expect(at).toBeGreaterThan(snaps.findIndex((s) => s.state.techs.includes("TECH_IRON_WORKING")));
    expect(snaps[at]!.state.units.some((u) => u.type === "UNIT_WARRIOR" && u.id.startsWith("q"))).toBe(true);
    expect(snaps[at]!.report.resources.RESOURCE_IRON).toEqual({ have: 6, used: 1 });
  });

  it("gives the free settler from Collective Rule to the next site", () => {
    const w = world();
    const plan = withQueue(w, item("BUILDING_MONUMENT"));
    plan.policies = ["POLICY_COLLECTIVE_RULE"];
    plan.sites.push({ id: "second", name: "Antium", x: 15, y: 10, queue: [], focus: "balanced", locked: [] });
    const end = simulate(w, plan, 80).at(-1)!.state;
    expect(end.policies).toEqual(["POLICY_LIBERTY", "POLICY_REPUBLIC", "POLICY_COLLECTIVE_RULE"]);
    expect(end.cities).toHaveLength(2);
  });

  it("marches later units to the army's gathering point", () => {
    const w = world();
    const plan = withQueue(w, item("UNIT_WARRIOR", { repeat: true }));
    plan.army = { x: 16, y: 14, leave: 20 };
    const snaps = simulate(w, plan, 60);
    const target = w.grid.index(16, 14);
    expect(snaps[19]!.state.units.every((u) => u.tile === w.start)).toBe(true);
    expect(snaps[60]!.state.units.filter((u) => u.tile === target).length).toBeGreaterThan(1);
  });

  it("never lets an edit change what happened before it", () => {
    const w = world();
    const plan = withQueue(w, item("UNIT_SCOUT"), item("BUILDING_MONUMENT"));
    const before = simulate(w, plan, 40);
    const later = structuredClone(plan);
    later.happenings.push({ id: "h", turn: 25, kind: "gold", amount: 50 });
    const after = simulate(w, later, 40);
    expect(after.slice(0, 25).map((s) => s.state)).toEqual(before.slice(0, 25).map((s) => s.state));
    expect(after[25]!.state.gold100).toBe(before[25]!.state.gold100 + 5000);
  });
});

describe.skipIf(!ready)("warnings", () => {
  it("says once that a city is idle", () => {
    const w = world();
    const idle = simulate(w, emptyPlan(w), 30).flatMap((s) => s.events).filter((e) => e.text === "Rome has nothing to build");
    expect(idle).toHaveLength(1);
  });
});

describe.skipIf(!ready)("goals", () => {
  it("finds the first missing requirement", () => {
    const w = world();
    expect(nextStep(w, ["TECH_AGRICULTURE"], "TECH_IRON_WORKING")).toBe("TECH_MINING");
    expect(nextStep(w, ["TECH_AGRICULTURE", "TECH_MINING"], "TECH_IRON_WORKING")).toBe("TECH_BRONZE_WORKING");
    expect(policyChain(w, [], "POLICY_REPRESENTATION")).toEqual(["POLICY_LIBERTY", "POLICY_CITIZENSHIP", "POLICY_REPRESENTATION"]);
  });
});

describe("plan files", () => {
  it("rejects files that are not plans", () => {
    expect(() => readPlanFile("nope")).toThrow("not valid JSON");
    expect(() => readPlanFile("{}")).toThrow("not a plan file");
    expect(() => readPlanFile('{"format":1,"plan":{}}')).toThrow("damaged");
  });
});
