import { copyFileSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { extractRules } from "../src/rules/extract.ts";
import { requireUserDir, RULES_FILE } from "./paths.ts";

const cache = join(requireUserDir(), "cache");
// Work on copies so the game's own files are never opened by SQLite.
const temp = mkdtempSync(join(tmpdir(), "civ5-rules-"));
try {
  const open = (name: string) => {
    copyFileSync(join(cache, name), join(temp, name));
    return new DatabaseSync(join(temp, name), { readOnly: true });
  };
  const game = open("Civ5DebugDatabase.db");
  const text = open("Localization-Merged.db");
  const rules = extractRules(game, text);
  game.close();
  text.close();

  mkdirSync(dirname(RULES_FILE), { recursive: true });
  writeFileSync(RULES_FILE, JSON.stringify(rules));
  console.log(`Wrote ${RULES_FILE}`);
  console.log(`  ${Object.keys(rules.tables).length} tables, ${Object.keys(rules.text).length} texts`);
  for (const c of rules.corrections) {
    console.log(`  Corrected ${c.type} ${c.column}: ${c.from} -> ${c.to}${c.confirmed ? "" : " (unconfirmed)"}`);
  }
} finally {
  rmSync(temp, { recursive: true, force: true });
}
