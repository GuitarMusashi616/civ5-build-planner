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
