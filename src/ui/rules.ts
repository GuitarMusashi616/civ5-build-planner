import { extractRules, type Database } from "../rules/extract.ts";
import { RULES_FORMAT, type Rules } from "../rules/index.ts";
import { Rulebook } from "../sim/rulebook.ts";
import { storedRules, storeRules } from "./store.ts";

export const DATABASE = "Civ5DebugDatabase.db";
export const TEXTS = "Localization-Merged.db";

/** The rules shipped with the page (public/rules.json), else rules read earlier in this browser. Null when there are none. */
export async function loadRules(): Promise<Rulebook | null> {
  const response = await fetch(`${import.meta.env.BASE_URL}rules.json`).catch(() => null);
  if (response?.ok && response.headers.get("Content-Type")?.includes("json")) return new Rulebook(check((await response.json()) as Rules));
  const rules = await storedRules();
  return rules && rules.format === RULES_FORMAT ? new Rulebook(rules) : null;
}

function check(rules: Rules): Rules {
  if (rules?.format !== RULES_FORMAT || !rules.tables) throw new Error("These rules come from another version of the planner. Make them again.");
  return rules;
}

/** Reads the rules from the files the player chose. Nothing is uploaded. */
export async function readRules(files: readonly File[]): Promise<Rulebook> {
  const find = (name: string) => files.find((f) => f.name.toLowerCase() === name.toLowerCase());
  const json = files.find((f) => f.name.endsWith(".json"));
  let rules: Rules;
  if (json) rules = check(JSON.parse(await json.text()) as Rules);
  else {
    const missing = [DATABASE, TEXTS].filter((name) => !find(name));
    if (missing.length > 0) throw new Error(`Choose both files together. Missing: ${missing.join(" and ")}.`);
    const [game, text] = await Promise.all([openDatabase(find(DATABASE)!), openDatabase(find(TEXTS)!)]);
    try {
      rules = extractRules(game, text);
    } finally {
      game.close();
      text.close();
    }
  }
  await storeRules(rules);
  return new Rulebook(rules);
}

async function openDatabase(file: File): Promise<Database & { close(): void }> {
  // Loaded only here, because most visits already have the rules.
  const [{ default: start }, { default: wasm }] = await Promise.all([import("sql.js"), import("sql.js/dist/sql-wasm-browser.wasm?url")]);
  const sql = await start({ locateFile: () => wasm });
  const db = new sql.Database(new Uint8Array(await file.arrayBuffer()));
  return {
    prepare(query) {
      const statement = db.prepare(query);
      return {
        all() {
          const rows = [];
          while (statement.step()) rows.push(statement.getAsObject());
          statement.free();
          return rows;
        },
        get(key) {
          statement.bind([key]);
          return statement.step() ? statement.getAsObject() : undefined;
        },
      };
    },
    close: () => db.close(),
  };
}
