// Decodes every save given (default: all single-player saves) and checks that saves of
// the same game agree on everything that cannot change during play.
import { existsSync, globSync, readFileSync } from "node:fs";
import { basename, join } from "node:path";
import { mapTypeNames, type Rules } from "../src/rules/index.ts";
import { parseSave, type Save, type Tile } from "../src/save/index.ts";
import { requireUserDir, RULES_FILE } from "./paths.ts";

if (!existsSync(RULES_FILE)) throw new Error("No rules yet. Run `npm run extract-rules` first.");
const rules = JSON.parse(readFileSync(RULES_FILE, "utf8")) as Rules;
const names = mapTypeNames(rules);
// City-states bring these luxuries with them, so they appear and vanish during play.
const cityStateOnly = new Set(
  rules.tables.Resources!.filter((row) => row.OnlyMinorCivs === 1).map((row) => row.Type),
);

const args = process.argv.slice(2);
const files = args.length > 0 ? args : globSync(join(requireUserDir(), "Saves/**/*.Civ5Save")).sort();

const fixed = (t: Tile) => {
  const resource = cityStateOnly.has(t.resource ?? "") ? null : t.resource;
  return JSON.stringify([t.plot, t.terrain, resource, t.river, t.isStart]);
};

let failures = 0;
const games = new Map<string, { file: string; save: Save }[]>();
for (const path of files) {
  const file = basename(path);
  try {
    const save = parseSave(readFileSync(path), names);
    const { header, map } = save;
    const human = map.tiles.filter((t) => t.units.some((u) => u.owner === 0));
    const cities = map.tiles.filter((t) => t.city?.owner === 0).length;
    console.log(
      `ok    ${file.padEnd(42)} T${String(header.turn).padEnd(3)} ${header.civilization.slice(13).padEnd(8)} ` +
        `${map.width}x${map.height} ${map.tiles.filter((t) => t.explored).length} explored, ` +
        `${cities} cities, units on ${human.length} tiles`,
    );
    const group = games.get(map.guid) ?? [];
    group.push({ file, save });
    games.set(map.guid, group);
  } catch (error) {
    failures++;
    console.log(`FAIL  ${file}: ${(error as Error).message}`);
  }
}

console.log();
for (const [guid, group] of games) {
  const [first, ...rest] = group;
  let differences = 0;
  for (const { file, save } of rest) {
    save.map.tiles.forEach((tile, i) => {
      const before = first!.save.map.tiles[i]!;
      if (fixed(tile) === fixed(before)) return;
      if (++differences <= 5) {
        console.log(`  (${tile.x},${tile.y}) ${file}: ${fixed(tile)} vs ${first!.file}: ${fixed(before)}`);
      }
    });
  }
  console.log(`game ${guid.slice(0, 8)}: ${group.length} saves, ${differences} differing tiles`);
  if (differences > 0) failures++;
}
console.log(`\n${files.length} saves, ${failures} problems`);
process.exitCode = failures > 0 || files.length === 0 ? 1 : 0;
