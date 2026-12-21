import { existsSync, readdirSync } from "node:fs";
import { homedir } from "node:os";
import { join, resolve } from "node:path";

const DOCUMENTS = ["Documents", "OneDrive/Documents"];
const GAME = "My Games/Sid Meier's Civilization 5";

/** Finds Civ 5's folder under Documents, on Windows or from WSL. CIV5_USER_DIR overrides the search. */
export function findUserDir(): string | null {
  const override = process.env.CIV5_USER_DIR;
  if (override) {
    if (!existsSync(override)) throw new Error(`CIV5_USER_DIR does not exist: ${override}`);
    return override;
  }
  const homes = [homedir()];
  const wslUsers = "/mnt/c/Users";
  if (existsSync(wslUsers)) homes.push(...readdirSync(wslUsers).map((name) => join(wslUsers, name)));
  for (const home of homes) {
    for (const documents of DOCUMENTS) {
      const dir = join(home, documents, GAME);
      if (existsSync(join(dir, "cache"))) return dir;
    }
  }
  return null;
}

export function requireUserDir(): string {
  const dir = findUserDir();
  if (!dir) {
    throw new Error("Could not find Civ 5's folder under Documents/My Games. Set CIV5_USER_DIR to its location.");
  }
  return dir;
}

export const RULES_FILE = join(import.meta.dirname, "../public/rules.json");

/** Plans shared between the MCP server and the local planner page. CIV5_PLANS_DIR overrides it. */
export const PLANS_DIR = resolve(process.env.CIV5_PLANS_DIR ?? join(import.meta.dirname, "../plans"));
