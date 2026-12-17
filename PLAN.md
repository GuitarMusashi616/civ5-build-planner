# Civ 5 BNW build planner: plan

Load your turn-0 save, queue up techs, policies, cities, builds and units, then scrub
through the turns to see when everything lands. Save the plan and follow it in the real game.

## 1. What was checked first

Tested against the Civ 5 install and 17 saves on this PC.

| Question | Result |
|---|---|
| Can we load the real map? | **Yes, straight from a `.Civ5Save`.** A prototype located every tile in all 17 saves (66×42 and 80×52 maps) and read terrain, hills, features, resources and improvements. The finished parser follows the original source's exact layout and leaves nothing unresolved. |
| Can we read the game setup? | Yes. Civ, opponents, difficulty, speed and map size are plain text in the save header. |
| Can we get exact BNW rules? | Mostly. `cache/Civ5DebugDatabase.db` is a SQLite file with 81 techs, 111 policies, 148 units, 140 buildings, 43 playable civs and 1,703 constants. |
| Can we get the formulas? | **Yes.** The original Firaxis BNW game-logic source is public (section 3a). |
| Is anything missing? | The Settler's cost is 0 in the database and in all three shipped unit files. Unciv uses 106. Confirm it in game. |

Conclusion: no hand-drawn maps, no hand-typed stats and no guessed formulas. The hard part is
re-implementing the turn-by-turn logic faithfully.

## 2. How you would use it (Rome example)

1. **Load.** Start the game, then drop `AutoSave_Initial_0000 BC-4000.Civ5Save` onto the page.
   The map, civ, speed and difficulty fill in.
2. **Research tab.** Click Iron Working and Mathematics. Prerequisites are added
   automatically and you drag to reorder. Each tech shows its finish turn.
3. **Policies tab.** Same idea, with a projected turn per policy.
4. **Map.** Click tiles to place future cities. Each site shows its yields, resources and
   whether it breaks the minimum distance rule.
5. **Cities tab.** Queue the capital's builds, including settlers.
6. **Units tab.** Every queued settler is listed before it exists. Assign each one a site.
   You get its completion, arrival and founding turns.
7. **Future cities.** Select a city that does not exist yet and queue its builds. The menu
   shows what will be unlocked *on the turn that queue slot starts*. Items that unlock soon
   appear greyed with their turn ("Legion, T41").
8. **Timeline.** Drag the slider or press play. Cities appear, borders grow, units spawn and march.
9. **Warnings** name what is holding you up: "Rome idle T38–41: Legion waits for Iron Working."
10. **Save** the plan, then use the **Play** view, a turn-by-turn checklist for a second screen.

### What gates this rush, according to the database

- Iron Working and Mathematics together need 7 techs and 495 base science (Standard speed).
- Iron is only *revealed* at Bronze Working, so you may settle before you can see it in game.
- **Each Legion uses 1 iron. Ballistas use none.** Iron supply, not production, may cap Legions.
  The planner must track iron and the worker time to mine it.
- Collective Rule (Liberty) gives a free Settler and +50% Settler production in the capital.
- Settlers stop the city growing while they are being built, and the city must be size 2.

This means workers, happiness and gold have to be in the first useful version, even though
they were not in the original request.

## 3. Design

**A local web app**: TypeScript, React, canvas hex map. It runs in the browser on this PC and
needs no server. Saves are never uploaded.

```
Civ5 install ──extract script──▶ rules.json ─┐
.Civ5Save ─────save parser─────▶ start state ┼─▶ simulator ─▶ one snapshot per turn ─▶ UI
your queues ───────────────────▶ plan.json ──┘                 + events + warnings
```

- **Simulator**: a pure function, `step(state, orders, rules) → next state + events`. No UI code,
  so it can be tested alone. Every turn is kept, which makes scrubbing instant. Editing turn 30
  only re-runs turn 30 onward.
- **Orders refer to things that do not exist yet.** "Settler #2 from Rome" and "City at (31,18)"
  have permanent IDs, so reordering an earlier queue moves their dates without losing their orders.
- **Orders are never silently dropped.** If a change makes an item impossible on its turn, it
  stays in the queue marked *blocked*, with the reason. You choose: wait, or build something else meanwhile.
- **Plans are small files** holding only your decisions plus the start state, so they are easy to
  save, duplicate and compare.
- **Game data stays out of the repo.** It is extracted from your own install and git-ignored.

### 3a. Where the rules come from

| Source | Use it for | Limits |
|---|---|---|
| **Your install's database** | All numbers: costs, yields, unlocks, speeds, difficulty | No formulas |
| **Firaxis DLL source**: commit `84de31b` of [Vox Populi](https://github.com/LoneGazebo/Community-Patch-DLL), folder `CvGameCoreDLL_Expansion2` | All formulas, order of events in a turn, citizen assignment, save layout | "All rights reserved". Later commits are modded, so use only this one |
| **[Unciv](https://github.com/yairm210/Unciv)** | Readable second opinion, missing values, test cases | Targets Gods & Kings. Its docs say BNW mechanics are not planned |

Numbers: all 75 tech costs matched by name are identical between Unciv and the BNW database. Of
62 units matched by name, 6 differ (Settler, Artillery, 4 spaceship parts).

Formulas are where Unciv is unsafe for this tool. Example: Firaxis raises tech costs for *every*
city, including the first and puppets. Unciv skips the first city and puppets. On a Small map that
makes every Unciv tech about 5% too cheap, which is enough to shift a turn.

Functions to port first: `CvPlayer::getGrowthThreshold`, `CvPlayer::getProductionNeeded`,
`CvCity::doGrowth`, `CvCity::foodDifferenceTimes100`, `CvCity::GetFoodProduction` (settlers),
`CvPlayerTechs::GetResearchCost`, `CvPlayerPolicies::GetNextPolicyCost`,
`CvCityCitizens::GetPlotValue`. The game rounds down with whole numbers after each step, so the
port must round in the same places.

**Licensing.** Read the Firaxis source to learn the rules, and write our own code. Do not copy it
into this repo. Unciv is MPL-2.0: copied files would have to stay under that license, so treat it
as a reference too.

### What it cannot predict

AI behaviour, barbarians, combat, goody huts, city-states and losing a wonder race. Instead:

- **Manual events**: "T12: +20 culture from a ruin", "T30: worker captured".
- **Re-sync**: load a later autosave to replace the prediction with reality, and re-plan from there.
- **March targets** are markers you place. The tool gives arrival turns, not battle results.

### Spoilers

The save contains the *whole* map, including unseen resources and enemy starts. By default the
tool will show only explored tiles and hide resources until their tech, with a "reveal all"
switch. The save does record this: in one game's saves, explored tiles went 30 → 190 → 292 → 311
over turns 0–30.

## 4. Build order

**Status 2026-12-16: walking skeleton.** A thin version of steps 2, 4 and 5 runs end to end. Still open:

- Step 3 has not happened. Only tile yields are checked against saves (198 of 204 unimproved tiles match).
- Step 5's re-sync compares cities, owned tiles and improvements with a newer save, and adds explored
  tiles. It does not re-plan from that position yet.
- Step 6 is only the labelling of ignored building, policy and trait effects. The Checklist tab lists the
  larger gaps: roads, trade routes, religion, Great People, ships, combat, unit stacking.

Each step ends with something checkable.

**Step 1: Real data in.** Rules extractor, and a save parser that follows `CvPlot::write`.
*Done when* all 17 saves decode with no unresolved IDs, and saves from the same game agree on terrain.
**Done 2026-12-16.** Check again any time with `npm run check-saves`.

**Step 2: One city, scrubbable.** Map view, research queue, capital build queue, growth,
citizens, timeline slider.
*Done when* you can load your save, queue techs and builds, and scrub 60 turns.

**Step 3: Accuracy check.** Compare Step 2 with a real game before building on top of it.
*Done when* capital growth, techs and builds are within ±1 turn through turn 60.

**Step 4: The full Rome rush.** Policies, settlers, future cities with "available by then" menus,
workers and improvements, iron, happiness, gold and purchases, border growth, unit marching, warnings.
*Done when* the example in section 2 works start to finish, and is checked against a real Rome game.

**Step 5: Play along.** Save/load, duplicate and compare plans side by side, turn checklist,
re-sync from autosave.

**Step 6: Breadth.** Remaining civ abilities, wonders, trade routes, religion, specialists and
Great People, then later eras. Effects not yet simulated are labelled in the UI, not ignored silently.

First target: roughly the first 100 turns, Ancient to early Medieval. All speeds come from the
database, but Quick is tested first because all 17 saves use it.

## 5. Risks

| Risk | Handling |
|---|---|
| Simulation drifts from the game | Step 3 comes before the bigger features. Formulas are ported from the original Firaxis source, then checked against real games. |
| Automatic citizen assignment changes food and production every turn | Port the original algorithm (`CvCityCitizens`), and let you lock tiles by hand as you can in game. |
| The source predates the current game build (hotfix installed 2026-12-16) | Firaxis describes the hotfix as a security update with gameplay expected to be unchanged. Step 3 would expose any difference. |
| Cities and units sit in harder parts of the save than tiles | Turn 0 barely needs them. Only re-sync (Step 5) does. |
| Mods change the rules | The extractor reads whatever the game last loaded. Plain BNW is the supported target. |

## 6. Needed from you

1. **One short test game** for Step 3: about 60 turns as Rome on Quick, noting when techs, builds
   and growth happen and keeping the autosaves. Existing saves help, but do not record your choices.
2. **Any objection to these defaults**: local web app, unexplored map hidden, Rome first.

## Appendix: save format notes

Worked out from the saves on this PC, for the Step 1 parser.

- Starts with `CIV5`, then a plain-text header (civ, difficulty, era, speed, world size, map script).
- The body is a zlib stream cut into chunks, each prefixed by a little-endian `uint32` length
  (65536 except the last). Strip the prefixes *before* inflating, otherwise the output is silently
  corrupt partway through. The stream has no end marker, so use a streaming inflate.
- Tiles are stored row by row. A record is normally 1,569 bytes and longer when it holds extra data
  (1,577 and 1,783 are common). `CvPlot::write` in the Firaxis source gives the full field order,
  including the variable-length parts. Each record is preceded by a `uint32` version (7).
- The map starts with version `1`, width, height, then counts, wrap flags, a 16-byte ID shared by
  every save of the same game, and two resource lists. The tiles follow directly.
- The full tile layout is in `src/save/map.ts`. There are 80 player slots, and the explored-by-team
  bits take 16 bytes.
- River edges were checked against the river count the game stores on each tile: all agree.
- City-state-only luxuries (Jewelry, Porcelain) appear and vanish during a game. Other resources do not.
- Hash = bitwise NOT of the CRC32 of the type name, e.g. `FEATURE_FOREST`. 0 means none.
