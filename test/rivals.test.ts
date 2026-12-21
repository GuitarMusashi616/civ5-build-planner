import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { emptyPlan, newSite, rivalCapitals } from "../src/plan.ts";
import { mapTypeNames, type Rules } from "../src/rules/index.ts";
import { parseSave } from "../src/save/index.ts";
import { readPlayers } from "../src/save/players.ts";
import { readHeader } from "../src/save/header.ts";
import { Rulebook } from "../src/sim/rulebook.ts";
import { simulate } from "../src/sim/simulate.ts";
import { createWorld, type World } from "../src/sim/world.ts";
import { RULES_FILE } from "../scripts/paths.ts";
import { ready, world } from "./world.ts";

const ROME = join(import.meta.dirname, "../public/Rome_Start.Civ5Save");

describe("player slots", () => {
  it("reads who plays in each slot from the game setup", () => {
    const file = readFileSync(ROME);
    const players = readPlayers(file, readHeader(file).end);
    expect(players).toHaveLength(64);
    expect(players.slice(0, 6)).toEqual(["CIVILIZATION_ROME", "CIVILIZATION_ETHIOPIA", "CIVILIZATION_SPAIN", "CIVILIZATION_SIAM", "CIVILIZATION_CHINA", "CIVILIZATION_OTTOMAN"]);
    expect(players[22]).toBe("MINOR_CIV_MONACO");
  });
});

describe.skipIf(!ready)("rival capitals", () => {
  // A rival settler five tiles east of yours.
  const w = ready ? world({ "15,10": { units: [[1, 8192], [1, 16385]] } }) : (null as unknown as World);

  it("are placed where the rival settlers start", () => {
    const rivals = rivalCapitals(w);
    expect(rivals).toHaveLength(1);
    expect(rivals[0]).toMatchObject({ x: 15, y: 10, kind: "civ", population: 1, grows: true, rival: { player: 1 } });
    expect(emptyPlan(w).foreign).toEqual(rivals);
  });

  it("are founded on turn 0 and grow by themselves", () => {
    const plan = emptyPlan(w);
    const snaps = simulate(w, plan, 60);
    const id = plan.foreign[0]!.id;
    const owned = (t: number) => Object.values(snaps[t]!.state.foreignOwners).filter((o) => o === id).length;
    expect(owned(0)).toBe(7);
    expect(snaps[60]!.state.foreign[id]!.population).toBeGreaterThan(1);
    expect(owned(60)).toBeGreaterThan(7);
  });

  it("keep your settlers and borders out of their land", () => {
    const plan = emptyPlan(w);
    // Two tiles from the rival capital: inside its first ring's reach and too close.
    plan.sites.push(newSite(w, plan.sites, w.grid.index(13, 10)));
    plan.sites[0]!.queue = [{ id: "s", kind: "unit", type: "UNIT_SETTLER" }];
    const snaps = simulate(w, plan, 60);
    const last = snaps.at(-1)!;
    expect(last.state.cities).toHaveLength(1);
    expect(snaps.flatMap((s) => s.events).some((e) => e.kind === "warning" && /too close to|belongs to/.test(e.text))).toBe(true);
    for (const [tile, owner] of Object.entries(last.state.owners)) {
      expect(last.state.foreignOwners[Number(tile)], `tile ${tile} of ${owner}`).toBeUndefined();
    }
  });

  it("are named after their civilization and first city in a real save", () => {
    const rules = JSON.parse(readFileSync(RULES_FILE, "utf8")) as Rules;
    const save = parseSave(readFileSync(ROME), mapTypeNames(rules));
    const rome = createWorld(new Rulebook(rules), save.header, save.map);
    const rivals = rivalCapitals(rome);
    expect(rivals.filter((r) => r.kind === "civ")).toHaveLength(5);
    expect(rivals.filter((r) => r.kind === "state")).toHaveLength(12);
    expect(rivals[0]!.name).toMatch(/Addis Ababa/);
    expect(rivals.find((r) => r.rival?.civ === "MINOR_CIV_BUENOS_AIRES")?.name).toBe("Buenos Aires");
  });
});
