<img src="assets/icon.svg" width="64" height="64" alt="">

# Civ 5 build planner

Plan a Civilization V: Brave New World game on your real map, then follow the plan as you play.

**Open it: https://guitarmusashi616.github.io/civ5-build-planner/**

Queue research, policies, cities, builds and units, including for cities that do not exist yet. Then
scrub through the turns to see when everything lands. It covers workers and roads, trade routes,
religion, Great People, ships, and sieges.

The turn numbers have **not** been checked against a real game yet. The rules follow the original game's
source code and database. [PLAN.md](PLAN.md) lists what was checked and what is left out.

## Use it

Open the page and start planning. It comes with the game rules and a Rome start map built in, so there is
nothing to load. Pick any civilization to play on that map.

To plan on your own map, start a game in Civ 5, then choose its `AutoSave_Initial_0000` save on the page.
Your plans stay in your browser; Export saves one as a file.

Every rival capital and city-state from the save is placed where its settler starts, as if founded on turn
0, and grows on its own, so the plan never settles inside their land or too close to them.

## Ask an AI (MCP server)

`npm run mcp` starts an [MCP](https://modelcontextprotocol.io) server (stdio) that lets an AI read the map
and tiles, judge city sites, look up techs, units, wonders and policies, run the plan, and write plans
itself. Each edit re-runs the simulation and reports which milestones moved and which warnings appeared.
Plans are files in `plans/` (or `CIV5_PLANS_DIR`); with `npm run dev` the page lists them and picks up
the AI's changes while a plan is open.

For Claude Code, the repository's `.mcp.json` registers it. Other clients:

```json
{ "mcpServers": { "civ5-planner": { "command": "node", "args": ["src/mcp/server.ts"], "cwd": "/path/to/civ5-build-planner" } } }
```

Or ask from the terminal (uses `ANTHROPIC_API_KEY`, or `ANTHROPIC_AUTH_TOKEN` + `ANTHROPIC_BASE_URL`):

```sh
npm run ask -- "What are the strengths and weaknesses of my start? Then build a 4-city Liberty plan."
```

## Run it yourself

Needs Node 24 or newer.

```sh
npm install
npm run extract-rules   # reads your Civ 5 install into public/rules.json
npm run dev             # opens the planner at http://localhost:5175
```

Pushing to `main` updates the public page.

## Checks

```sh
npm run check-saves     # decodes all your saves and cross-checks them
npm run check-yields    # compares our tile yields with those stored in your saves
npm test
npm run typecheck
```

Civ 5's folder is found automatically on Windows and WSL. If it is somewhere else, set
`CIV5_USER_DIR` to your `My Games/Sid Meier's Civilization 5` folder.

`check-saves` also accepts specific files: `npm run check-saves -- path/to/My.Civ5Save`
