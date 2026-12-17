import { globSync, readFileSync, statSync } from "node:fs";
import { basename, join } from "node:path";
import react from "@vitejs/plugin-react";
import { defineConfig, type Plugin } from "vite";
import { findUserDir } from "./scripts/paths.ts";

/** Lists and serves your own saves to the local page, so you can pick one without hunting for the folder. */
function localSaves(): Plugin {
  const list = () => {
    const dir = findUserDir();
    if (!dir) return [];
    return globSync(join(dir, "Saves/**/*.Civ5Save"))
      .map((path) => ({ path, name: basename(path, ".Civ5Save"), modified: statSync(path).mtimeMs }))
      .sort((a, b) => b.modified - a.modified);
  };
  return {
    name: "local-saves",
    configureServer(server) {
      server.middlewares.use("/api/saves", (request, response) => {
        const saves = list();
        const name = decodeURIComponent((request.url ?? "/").slice(1).split("?")[0]!);
        if (!name) {
          response.setHeader("Content-Type", "application/json");
          response.end(JSON.stringify(saves.map(({ path, ...rest }) => ({ ...rest, key: key(path) }))));
          return;
        }
        // Only files from the list can be read, never an arbitrary path.
        const save = saves.find(({ path }) => key(path) === name);
        if (!save) {
          response.statusCode = 404;
          response.end();
          return;
        }
        response.setHeader("Content-Type", "application/octet-stream");
        response.end(readFileSync(save.path));
      });
    },
  };
}

const key = (path: string) => path.split(/[\\/]Saves[\\/]/).at(-1)!.replaceAll(/[\\/]/g, "~");

// The public page is served from a folder named after the repository.
export default defineConfig(({ command }) => ({
  base: command === "build" ? "./" : "/",
  plugins: [react(), localSaves()],
  // data/rules.json is made by `npm run extract-rules` and served as /rules.json.
  // It holds the game's own data, so it must never end up in a build.
  publicDir: command === "build" ? false : "data",
  server: { port: 5175, strictPort: true },
}));
