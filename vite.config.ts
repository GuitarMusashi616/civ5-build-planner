import { existsSync, globSync, mkdirSync, readFileSync, renameSync, statSync, writeFileSync } from "node:fs";
import { basename, join } from "node:path";
import react from "@vitejs/plugin-react";
import { defineConfig, type Plugin } from "vite";
import { findUserDir, PLANS_DIR } from "./scripts/paths.ts";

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

/**
 * The plans folder, shared with the MCP server: GET /api/plans lists it, GET /api/plans/<id> reads a
 * plan (with its time in the Last-Modified header), PUT /api/plans/<id> writes one.
 */
function sharedPlans(): Plugin {
  const SUFFIX = ".civ5plan.json";
  const file = (id: string) => join(PLANS_DIR, `${id}${SUFFIX}`);
  return {
    name: "shared-plans",
    configureServer(server) {
      mkdirSync(PLANS_DIR, { recursive: true });
      server.middlewares.use("/api/plans", (request, response) => {
        const id = decodeURIComponent((request.url ?? "/").slice(1).split("?")[0]!);
        const json = (data: unknown) => {
          response.setHeader("Content-Type", "application/json");
          response.end(JSON.stringify(data));
        };
        if (!id) {
          json(
            globSync(join(PLANS_DIR, `*${SUFFIX}`)).flatMap((path) => {
              try {
                const plan = JSON.parse(readFileSync(path, "utf8")) as { id: string; name: string };
                return [{ id: plan.id, name: plan.name, modified: statSync(path).mtimeMs }];
              } catch {
                return [];
              }
            }),
          );
          return;
        }
        // IDs are made by the planner: letters and digits only, never a path.
        if (!/^[\w-]+$/.test(id)) {
          response.statusCode = 400;
          response.end();
          return;
        }
        if (request.method === "PUT") {
          const chunks: Buffer[] = [];
          request.on("data", (c: Buffer) => chunks.push(c));
          request.on("end", () => {
            const temp = `${file(id)}.tmp`;
            writeFileSync(temp, Buffer.concat(chunks));
            renameSync(temp, file(id));
            json({ modified: statSync(file(id)).mtimeMs });
          });
          return;
        }
        if (!existsSync(file(id))) {
          response.statusCode = 404;
          response.end();
          return;
        }
        response.setHeader("Content-Type", "application/json");
        response.setHeader("X-Modified", String(statSync(file(id)).mtimeMs));
        response.end(readFileSync(file(id)));
      });
    },
  };
}

const key = (path: string) => path.split(/[\\/]Saves[\\/]/).at(-1)!.replaceAll(/[\\/]/g, "~");

// The public page is served from a folder named after the repository.
export default defineConfig(({ command }) => ({
  base: command === "build" ? "./" : "/",
  plugins: [react(), localSaves(), sharedPlans()],
  server: { port: 5175, strictPort: true },
}));
