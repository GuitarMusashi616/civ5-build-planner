// MCP server for the Civ 5 build planner. Run with `npm run mcp` (stdio).
// An AI can read the map, the rules and the simulated plan, and write plans the planner page opens.

import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { StdioServerTransport } from "@modelcontextprotocol/sdk/server/stdio.js";
import { z } from "zod";
import { registerTools } from "./tools.ts";
import { Workspace } from "./workspace.ts";

const ws = new Workspace();

const INSTRUCTIONS = `
Civilization V (Brave New World) build planner. It simulates a plan turn by turn from the start of a real game, using the game's own rules and formulas.

How it works
- A plan holds the player's decisions: research goals, social policies, city sites (the first is the capital) each with a build queue, worker jobs, unit orders, religion, trade routes, Great People, an attack. Everything else (growth, production, science, borders, when things finish) is computed. Every write tool re-runs the simulation and returns what moved ("effect"): milestones that came earlier or later and new or solved warnings. Use dry_run to try a change without saving, or copy_plan + compare_plans for bigger alternatives.
- Other players: every rival capital and city-state is placed where its settler starts, founded on turn 0, and grows by itself (food from its best tiles, borders from palace culture; it builds nothing, so the real ones grow larger). Cities cannot be founded inside their land or within 3 tiles of any city.
- Coordinates are (x, y): x grows to the east, y grows to the NORTH (y 0 is the south edge). Odd rows sit half a tile east. Distances are in hex steps. Cities work tiles up to 3 steps away.
- Names can be English ("Monument", "Iron Working", "Collective Rule") or rules types (BUILDING_MONUMENT). Units and buildings resolve to the player's unique version.
- Plans are files in ${ws.dir}; the local planner page (npm run dev) opens the same files and picks up your changes.

Suggested workflow
1. list_plans, or create_plan (default: the built-in Rome start map; pick a civilization if asked).
2. game_overview: civ ability, start evaluation, rivals with distance and direction.
3. view_map around the capital (radius 8–10), find_resources for luxuries and strategic resources, suggest_sites / evaluate_site for city spots. Weigh food, production, fresh water, luxuries, hills, coast, distance, and closeness to rivals.
4. lookup / list_rules / research_path / battle_odds to reason about techs, units, wonders and policies.
5. Write the plan: set_research, set_policies, add_site, set_build_queue (include Settlers for each new site), set_worker_jobs, set_religion, ...
6. simulate_plan and turn_report to check it and fix warnings.
7. When you present a plan, finish with the COMPLETE checklist from turn 0 through amassing the army and the attack: call checklist without from_turn/to_turn and pass on every step. Do not cut it short or summarise it as "the first N turns"; the player follows it turn by turn in the real game. You may group a turn's steps on one line.

Limits: no AI behaviour, barbarians, ruins or city-state friendship; battles use average damage; turn numbers have not yet been checked against a real game, so treat them as estimates (±a few turns).
`.trim();

const server = new McpServer({ name: "civ5-build-planner", version: "0.1.0" }, { instructions: INSTRUCTIONS });
registerTools(server, ws);

server.registerPrompt(
  "plan_strategy",
  {
    description: "Analyse a start (strengths, weaknesses, ideas) and optionally build a full plan for it.",
    argsSchema: {
      plan: z.string().optional().describe("Existing plan ID or name. Leave out to create one."),
      civilization: z.string().optional(),
      goal: z.string().optional().describe("e.g. 'early domination rush', 'tall science', 'wide Liberty', 'religion'."),
      build: z.string().optional().describe("'yes' to also write the plan."),
    },
  },
  (args) => ({
    messages: [
      {
        role: "user",
        content: {
          type: "text",
          text: [
            args.plan ? `Use the plan "${args.plan}".` : `Create a plan${args.civilization ? ` as ${args.civilization}` : ""} with create_plan.`,
            "Read game_overview, then study the land around the capital with view_map, find_resources and suggest_sites.",
            "List the start's strengths and weaknesses: food, production, luxuries, strategic resources, fresh water, coast, room to expand, and which rivals are close and in which direction.",
            "Then propose a strategy that fits the civilization's ability and unique units" + (args.goal ? ` with the goal: ${args.goal}` : "") + ": city sites with reasons, research order, policies, early builds, and when to expand or attack.",
            args.build === "yes"
              ? "Write the whole plan with the write tools, check it with simulate_plan, fix the warnings, and finish with the complete checklist from turn 0 through amassing the army and the attack (call checklist with no turn range and list every step)."
              : "Do not change the plan unless asked; use dry_run to test ideas.",
          ].join("\n"),
        },
      },
    ],
  }),
);

await server.connect(new StdioServerTransport());
