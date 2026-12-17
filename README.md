<img src="assets/icon.svg" width="64" height="64" alt="">

# Civ 5 build planner

Plan a Civilization V: Brave New World opening on your real map. See [PLAN.md](PLAN.md).

A first end-to-end version works: load a save, plan cities, builds, research, policies, workers and an
army, scrub through the turns, follow the checklist, and compare plans. Its turn numbers have **not**
been checked against a real game yet (step 3 of the plan).

## Setup

Needs Node 24 or newer, and Civ 5 with Brave New World started at least once on this PC.

```sh
npm install
npm run extract-rules   # reads your Civ 5 install into data/rules.json
npm run dev             # opens the planner at http://localhost:5175
```

Start a game in Civ 5, then pick its `AutoSave_Initial_0000` save in the planner. Plans are stored in
your browser; Export saves one as a file.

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
