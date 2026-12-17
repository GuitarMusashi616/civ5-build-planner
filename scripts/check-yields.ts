// Compares our tile yields with the ones Civ 5 stored in your saves, to catch wrong rules.
// The save does not say which technologies you know, so tiles that depend on one may differ.
import { globSync, readFileSync } from "node:fs";
import { basename, join } from "node:path";
import { mapTypeNames, type Rules } from "../src/rules/index.ts";
import { parseSave } from "../src/save/index.ts";
import { Rulebook } from "../src/sim/rulebook.ts";
import { initialState } from "../src/sim/simulate.ts";
import { tileYield } from "../src/sim/tiles.ts";
import type { State } from "../src/sim/types.ts";
import { createWorld } from "../src/sim/world.ts";
import { requireUserDir, RULES_FILE } from "./paths.ts";

const rules = JSON.parse(readFileSync(RULES_FILE, "utf8")) as Rules;
const book = new Rulebook(rules);
const names = mapTypeNames(rules);
const allTechs = book.table("Technologies").map((row) => String(row.Type));
const reveals = new Set(book.table("Resources").map((row) => row.TechReveal));
const differences = new Map<string, number>();
let same = 0;
let total = 0;

for (const path of globSync(join(requireUserDir(), "Saves/**/*.Civ5Save")).sort()) {
  const { header, map } = parseSave(readFileSync(path), names);
  const world = createWorld(book, header, map);
  const before: State = initialState(world);
  const after: State = { ...before, techs: allTechs.filter((t) => reveals.has(t)), tiles: {} };
  map.tiles.forEach((tile, i) => {
    // Yields are only kept up to date for tiles a city has claimed.
    if (tile.owner !== 0 || tile.city || tile.improvement || !tile.yields.some((v) => v > 0)) return;
    total++;
    const ours = [before, after].map((state) => tileYield(world, state, i).join(","));
    const theirs = tile.yields.join(",");
    if (ours.includes(theirs)) same++;
    else {
      const terrain = String(book.table("Terrains")[tile.terrain]?.Type);
      const key = `${header.civilization.slice(13)} ${tile.plot} ${terrain} ${tile.feature} ${tile.resource}: game ${theirs}, ours ${ours[0]}`;
      differences.set(key, (differences.get(key) ?? 0) + 1);
    }
  });
  console.log(`${basename(path)}: ${same}/${total} so far`);
}
for (const [key, count] of [...differences].sort((a, b) => b[1] - a[1])) console.log(`${count}x ${key}`);
console.log(`\n${same} of ${total} unimproved tiles match (food, production, gold, science, culture, faith)`);
