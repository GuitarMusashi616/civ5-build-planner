import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { InMemoryTransport } from "@modelcontextprotocol/sdk/inMemory.js";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { ready } from "./world.ts";

const dir = mkdtempSync(join(tmpdir(), "civ5-plans-"));

describe.skipIf(!ready)("MCP server", () => {
  const client = new Client({ name: "test", version: "1" });
  const call = async (name: string, args: Record<string, unknown> = {}) => {
    const r = (await client.callTool({ name, arguments: args })) as { content: { text: string }[]; isError?: boolean };
    const text = r.content.map((c) => c.text).join("\n");
    if (r.isError) throw new Error(text);
    try {
      return JSON.parse(text) as Record<string, unknown>;
    } catch {
      return text;
    }
  };

  beforeAll(async () => {
    const { registerTools } = await import("../src/mcp/tools.ts");
    const { Workspace } = await import("../src/mcp/workspace.ts");
    const server = new McpServer({ name: "civ5", version: "0" });
    registerTools(server, new Workspace(dir));
    const [a, b] = InMemoryTransport.createLinkedPair();
    await Promise.all([server.connect(a), client.connect(b)]);
  });
  afterAll(() => rmSync(dir, { recursive: true, force: true }));

  it("creates a plan with rival capitals and reads it back", async () => {
    const made = (await call("create_plan", { name: "Test" })) as { id: string };
    const overview = (await call("game_overview", { plan: made.id })) as { other_players: { name: string }[] };
    expect(overview.other_players.length).toBe(17);
    expect(await call("view_map", { plan: "Test", radius: 3 })).toContain("@");
  });

  it("refuses a site inside a rival's land and accepts a good one", async () => {
    await expect(call("add_site", { plan: "Test", x: 24, y: 20 })).rejects.toThrow(/Buenos Aires/);
    const added = (await call("add_site", { plan: "Test", x: 19, y: 23, queue: ["Monument"] })) as { saved: boolean };
    expect(added.saved).toBe(true);
  });

  it("reports what an edit changes", async () => {
    await call("set_build_queue", { plan: "Test", site: "Rome", items: ["Warrior", "Settler"] });
    const r = (await call("set_research", { plan: "Test", techs: ["Legion"], dry_run: true })) as { saved: boolean; effect: { milestone_changes: string[] } };
    expect(r.saved).toBe(false);
    expect(r.effect.milestone_changes.some((c) => c.includes("Iron Working"))).toBe(true);
    const plan = (await call("get_plan", { plan: "Test" })) as { research_goals: string[]; sites: { founded: string }[] };
    expect(plan.research_goals).toEqual([]);
    expect(plan.sites[1]!.founded).toMatch(/^T\d+/);
  });

  it("looks up rules by English name, in the player's own version", async () => {
    const unit = (await call("lookup", { name: "Swordsman", kind: "unit" })) as { your_version: string };
    expect(unit.your_version).toBe("Legion");
    const branch = (await call("lookup", { name: "Liberty" })) as { kind: string };
    expect(branch.kind).toBe("branch");
  });
});
