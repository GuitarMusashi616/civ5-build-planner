import { readdirSync, readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { DESCRIPTIVE, EXTRA, IGNORED, type Described } from "../src/sim/coverage.ts";
import { ready, world } from "./world.ts";

const folder = new URL("../src/sim/", import.meta.url);
const source = readdirSync(folder).filter((f) => f !== "coverage.ts").map((f) => readFileSync(new URL(f, folder), "utf8")).join("\n");
/** The simulator names every column and table it reads. */
const used = (name: string) => new RegExp(`["\`.]${name}\\b`).test(source);

describe.skipIf(!ready)("list of effects that are not simulated", () => {
  it.each(Object.keys(IGNORED) as Described[])("is complete and current for %s", (table) => {
    const { rules } = world().book;
    const columns = new Set(
      rules.tables[table]!.flatMap((row) => Object.entries(row).filter(([, v]) => typeof v === "number" && v !== 0 && v !== -1).map(([c]) => c)),
    );
    const tables = Object.keys(rules.tables).filter((name) => name.startsWith(EXTRA[table].prefix));
    const missing = [...columns, ...tables].filter((name) => !used(name) && !DESCRIPTIVE[table].test(name) && !IGNORED[table].includes(name));
    expect(missing).toEqual([]);
    expect(IGNORED[table].filter(used)).toEqual([]);
  });
});
