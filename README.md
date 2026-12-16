<img src="assets/icon.svg" width="64" height="64" alt="">

# Civ 5 build planner

Plan a Civilization V: Brave New World opening on your real map. See [PLAN.md](PLAN.md).

Working so far: reading your save's map and the game's rules. There is no interface yet.

## Setup

Needs Node 24 or newer, and Civ 5 with Brave New World started at least once on this PC.

```sh
npm install
npm run extract-rules   # reads your Civ 5 install into data/rules.json
npm run check-saves     # decodes all your saves and cross-checks them
npm test
npm run typecheck
```

Civ 5's folder is found automatically on Windows and WSL. If it is somewhere else, set
`CIV5_USER_DIR` to your `My Games/Sid Meier's Civilization 5` folder.

`check-saves` also accepts specific files: `npm run check-saves -- path/to/My.Civ5Save`
