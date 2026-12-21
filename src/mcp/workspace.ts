// Plans, saves and rules on disk, for the MCP server. Plans are the same files the planner exports
// (*.civ5plan.json), kept in one folder that the local planner page also reads and writes.

import { existsSync, globSync, mkdirSync, readFileSync, renameSync, statSync, writeFileSync } from "node:fs";
import { basename, join, resolve } from "node:path";
import { emptyPlan, newId, PLAN_FORMAT, readPlanFile, rushPlan, type PlanFile } from "../plan.ts";
import { mapTypeNames, type Rules } from "../rules/index.ts";
import { parseSave, type Save } from "../save/index.ts";
import { Rulebook } from "../sim/rulebook.ts";
import { simulate } from "../sim/simulate.ts";
import type { Snapshot } from "../sim/types.ts";
import { createWorld, type World } from "../sim/world.ts";
import { findUserDir, PLANS_DIR } from "../../scripts/paths.ts";

export { PLANS_DIR };

const ROOT = resolve(import.meta.dirname, "../..");
export const RULES_FILE = join(ROOT, "public/rules.json");
export const BUILT_IN_SAVE = join(ROOT, "public/Rome_Start.Civ5Save");
const SUFFIX = ".civ5plan.json";

export interface SaveEntry {
  name: string;
  path: string;
  modified: string;
}

export interface Loaded {
  file: PlanFile;
  w: World;
  path: string;
  /** One per turn, from turn 0 to file.turns. Computed when first needed. */
  readonly snaps: Snapshot[];
}

export class Workspace {
  readonly book: Rulebook;
  /** Where plans live. */
  readonly dir: string;
  private readonly cache = new Map<string, { mtime: number; loaded: Loaded }>();

  constructor(dir = PLANS_DIR) {
    this.dir = dir;
    if (!existsSync(RULES_FILE)) throw new Error(`The game rules are missing (${RULES_FILE}). Run \`npm run extract-rules\` first.`);
    this.book = new Rulebook(JSON.parse(readFileSync(RULES_FILE, "utf8")) as Rules);
    mkdirSync(dir, { recursive: true });
  }

  // ---- Saves ----------------------------------------------------------------------------------

  saves(): SaveEntry[] {
    const out: SaveEntry[] = [{ name: "Rome_Start (built in)", path: BUILT_IN_SAVE, modified: statSync(BUILT_IN_SAVE).mtime.toISOString() }];
    const dir = findUserDir();
    if (dir) {
      const found = globSync(join(dir, "Saves/**/*.Civ5Save")).map((path) => ({ path, mtime: statSync(path).mtime }));
      found.sort((a, b) => b.mtime.getTime() - a.mtime.getTime());
      for (const { path, mtime } of found) out.push({ name: basename(path, ".Civ5Save"), path, modified: mtime.toISOString() });
    }
    return out;
  }

  readSave(ref?: string): { entry: SaveEntry; save: Save } {
    const all = this.saves();
    let entry = all[0]!;
    if (ref) {
      const lower = ref.toLowerCase();
      const match = all.find((s) => s.path === ref || s.name.toLowerCase() === lower) ?? all.find((s) => s.name.toLowerCase().includes(lower));
      if (match) entry = match;
      else if (existsSync(ref)) entry = { name: basename(ref), path: ref, modified: statSync(ref).mtime.toISOString() };
      else throw new Error(`No save matches "${ref}". Use list_saves to see them.`);
    }
    return { entry, save: parseSave(readFileSync(entry.path), mapTypeNames(this.book.rules)) };
  }

  // ---- Plans ----------------------------------------------------------------------------------

  list(): { id: string; name: string; civilization: string; modified: string; path: string }[] {
    return globSync(join(this.dir, `*${SUFFIX}`))
      .map((path) => {
        try {
          const file = readPlanFile(readFileSync(path, "utf8"));
          return { id: file.id, name: file.name, civilization: this.book.name("Civilizations", file.header.civilization), modified: statSync(path).mtime.toISOString(), path };
        } catch {
          return null;
        }
      })
      .filter((p) => p !== null)
      .sort((a, b) => b.modified.localeCompare(a.modified));
  }

  /** Finds a plan by its ID, its exact name, or part of its name. */
  load(ref: string): Loaded {
    const all = this.list();
    const lower = ref.toLowerCase();
    const entry =
      all.find((p) => p.id === ref) ?? all.find((p) => p.name.toLowerCase() === lower) ?? all.find((p) => p.name.toLowerCase().includes(lower));
    if (!entry) {
      const names = all.map((p) => `"${p.name}" (${p.id})`).join(", ");
      throw new Error(`No plan matches "${ref}". ${names ? `Plans: ${names}` : "There are no plans yet: use create_plan."}`);
    }
    return this.open(entry.path);
  }

  private open(path: string): Loaded {
    const mtime = statSync(path).mtimeMs;
    const hit = this.cache.get(path);
    if (hit && hit.mtime === mtime) return hit.loaded;
    const file = readPlanFile(readFileSync(path, "utf8"));
    const loaded = this.wrap(file, path);
    this.cache.set(path, { mtime, loaded });
    return loaded;
  }

  /** A plan with its world, simulated lazily. Also used for trial changes that are not saved. */
  wrap(file: PlanFile, path = ""): Loaded {
    const w = createWorld(this.book, file.header, file.map);
    let snaps: Snapshot[] | null = null;
    return {
      file,
      w,
      path,
      get snaps() {
        snaps ??= simulate(w, file.plan, file.turns);
        return snaps;
      },
    };
  }

  save(file: PlanFile): Loaded {
    const path = join(this.dir, `${file.id}${SUFFIX}`);
    // Write then rename, so the planner page never reads half a file.
    const temp = `${path}.tmp`;
    writeFileSync(temp, JSON.stringify(file));
    renameSync(temp, path);
    const loaded = this.wrap(file, path);
    this.cache.set(path, { mtime: statSync(path).mtimeMs, loaded });
    return loaded;
  }

  create(options: { save?: string; civilization?: string; name?: string; example?: boolean; revealMap?: boolean; turns?: number }): Loaded {
    const { entry, save } = this.readSave(options.save);
    const civ = options.civilization ? this.civilization(options.civilization) : save.header.civilization;
    const header = { ...save.header, civilization: civ };
    const map = options.revealMap === false ? save.map : { ...save.map, tiles: save.map.tiles.map((t) => ({ ...t, explored: true })) };
    const w = createWorld(this.book, header, map);
    const known = (i: number) => map.tiles[i]!.explored;
    const file: PlanFile = {
      format: PLAN_FORMAT,
      id: newId("p"),
      name: options.name ?? `${this.book.name("Civilizations", civ)} plan on ${entry.name.replace(" (built in)", "")}`,
      turns: Math.max(10, Math.min(500, options.turns ?? 120)),
      header,
      map,
      plan: options.example ? rushPlan(w, known) : emptyPlan(w),
      ticked: [],
    };
    return this.save(file);
  }

  /** A playable civilization by type or English name. */
  civilization(ref: string): string {
    const lower = ref.toLowerCase().trim();
    const civs = this.book.table("Civilizations").filter((row) => row.Playable === 1);
    const name = (row: (typeof civs)[number]) => (this.book.rules.text[String(row.ShortDescription)] ?? "").toLowerCase();
    const match =
      civs.find((row) => String(row.Type).toLowerCase() === lower || String(row.Type).toLowerCase() === `civilization_${lower}`) ??
      civs.find((row) => name(row) === lower || this.book.name("Civilizations", String(row.Type)).toLowerCase() === lower) ??
      civs.find((row) => name(row).includes(lower) || this.book.name("Civilizations", String(row.Type)).toLowerCase().includes(lower));
    if (!match) throw new Error(`Unknown civilization "${ref}". Try e.g. "Rome", "Babylon", "Korea".`);
    return String(match.Type);
  }
}
