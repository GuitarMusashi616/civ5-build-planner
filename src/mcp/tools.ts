// The MCP tools. Each read tool answers one question about the map, the rules or the plan; each
// write tool changes the plan file, re-runs the simulation and reports what moved.

import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { z } from "zod";
import { newId, newSite, type PlanFile } from "../plan.ts";
import { fight, type Fighter } from "../sim/combat.ts";
import { freePromotions } from "../sim/movement.ts";
import { num, str } from "../sim/rulebook.ts";
import { nextStep, policyChain } from "../sim/simulate.ts";
import { wonderKind } from "../sim/empire.ts";
import type { BeliefSlot, Focus, Plan, PersonUse, QueueItem } from "../sim/types.ts";
import { buildName, buildsFor } from "../sim/workers.ts";
import type { World } from "../sim/world.ts";
import {
  at, civilizationInfo, describeRule, direction, evaluateSite, KINDS, MAP_LEGEND, Names, notable, ownerName, resourceClass, rivalSummary, suggestSites,
  textMap, tileReport, type Kind,
} from "./analysis.ts";
import { checklist, impact, planView, summary, turnReport } from "./report.ts";
import { Workspace, type Loaded } from "./workspace.ts";

type Result = { content: { type: "text"; text: string }[]; isError?: boolean };
const text = (data: unknown): Result => ({ content: [{ type: "text", text: typeof data === "string" ? data : JSON.stringify(data, null, 1) }] });

const planRef = z.string().describe("Plan ID or (part of) its name, from list_plans or create_plan.");
const dryRun = z.boolean().optional().describe("Try the change without saving it: the result shows its effect on the simulation.");
const coord = z.number().int();
const turnArg = z.number().int().min(0).optional();
const FOCUS = ["balanced", "food", "production", "gold", "science", "culture", "faith", "people"] as const;

export function registerTools(server: McpServer, ws: Workspace): void {
  const tool = <S extends z.ZodRawShape>(name: string, description: string, shape: S, run: (args: z.infer<z.ZodObject<S>>) => unknown, readOnly = true) => {
    server.registerTool(
      name,
      { description, inputSchema: shape, annotations: { readOnlyHint: readOnly, destructiveHint: false, openWorldHint: false } },
      (async (args: z.infer<z.ZodObject<S>>) => {
        try {
          return text(await run(args));
        } catch (error) {
          return { ...text(error instanceof Error ? error.message : String(error)), isError: true };
        }
      }) as never,
    );
  };

  const names = new WeakMap<World, Names>();
  const namesFor = (w: World) => {
    let n = names.get(w);
    if (!n) names.set(w, (n = new Names(w)));
    return n;
  };
  const snapAt = (l: Loaded, turn: number | undefined) => l.snaps[Math.max(0, Math.min(turn ?? 0, l.snaps.length - 1))]!;
  const tileIndex = (w: World, x: number, y: number) => {
    const i = w.grid.index(x, y);
    if (i < 0) throw new Error(`(${x},${y}) is off the map, which is ${w.grid.map.width}x${w.grid.map.height} (x 0–${w.grid.map.width - 1}, y 0–${w.grid.map.height - 1}).`);
    return i;
  };
  const capitalTile = (l: Loaded) => (l.file.plan.sites[0] ? l.w.grid.index(l.file.plan.sites[0].x, l.file.plan.sites[0].y) : l.w.start);
  /** A world for rules questions: the named plan, else the newest plan, else the built-in map. */
  let fallback: Loaded | null = null;
  const worldFor = (ref?: string): Loaded => {
    if (ref) return ws.load(ref);
    const newest = ws.list()[0];
    if (newest) return ws.load(newest.id);
    if (!fallback) {
      const { save } = ws.readSave();
      fallback = ws.wrap({ format: 1, id: "rules", name: "rules", turns: 1, header: save.header, map: save.map, plan: { research: [], policies: [], sites: [], unitOrders: {}, workerJobs: [], autoWorkers: false, roads: [], army: null, assault: null, foreign: [], trade: [], religion: { beliefs: {}, rivalPantheons: 0 }, people: [], freePeople: [], missions: [], promotions: {}, happenings: [] }, ticked: [] });
    }
    return fallback;
  };
  const site = (l: Loaded, plan: Plan, ref: string) => {
    const lower = ref.toLowerCase();
    const found = plan.sites.find((s) => s.id === ref) ?? plan.sites.find((s) => s.name.toLowerCase() === lower) ?? plan.sites.find((s) => s.name.toLowerCase().includes(lower));
    if (!found) throw new Error(`No city site "${ref}" in ${l.file.name}. Sites: ${plan.sites.map((s) => `${s.name} {${s.id}}`).join(", ")}`);
    return found;
  };
  const place = (plan: Plan, ref: string) => {
    const lower = ref.toLowerCase();
    const all = [...plan.sites, ...plan.foreign];
    const found = all.find((s) => s.id === ref) ?? all.find((s) => s.name.toLowerCase() === lower) ?? all.find((s) => s.name.toLowerCase().includes(lower));
    if (!found) throw new Error(`No city or site "${ref}". Yours: ${plan.sites.map((s) => s.name).join(", ")}. Others: ${plan.foreign.map((f) => f.name).join(", ")}`);
    return found.id;
  };

  /** Applies a change to a copy of the plan, simulates it, and saves it unless it is a trial. */
  const change = (ref: string, trial: boolean | undefined, apply: (draft: Plan, l: Loaded, file: PlanFile) => string | string[] | void, fileChange?: (file: PlanFile) => PlanFile) => {
    const l = ws.load(ref);
    const draft = structuredClone(l.file.plan);
    const note = apply(draft, l, l.file);
    let file: PlanFile = { ...l.file, plan: draft };
    if (fileChange) file = fileChange(file);
    const after = trial ? ws.wrap(file) : ws.save(file);
    return {
      saved: !trial,
      ...(note && { note }),
      effect: impact(l.w, l.snaps, after.snaps),
    };
  };

  const queueItems = (w: World, items: QueueInput[], existing: readonly QueueItem[]): QueueItem[] => {
    const n = namesFor(w);
    const unused = [...existing];
    const out: QueueItem[] = [];
    for (const raw of items) {
      const spec = typeof raw === "string" ? { item: raw } : raw;
      const { kind, type } = n.item(spec.item);
      for (let k = 0; k < (spec.count ?? 1); k++) {
        // Keep IDs of items that stay, so orders for the units they make survive.
        const reuse = unused.findIndex((q) => q.type === type && q.kind === kind);
        const id = reuse >= 0 ? unused.splice(reuse, 1)[0]!.id : newId("q");
        out.push({ id, kind, type, ...(spec.buy && { buy: true }), ...(spec.faith && { faith: true }), ...(spec.repeat && { repeat: true }) });
      }
    }
    return out;
  };

  // ---- Plans ----------------------------------------------------------------------------------

  tool("list_saves", "Civ 5 saves you can start a plan from: the built-in Rome start map and the user's own saves (newest first). Turn-0 autosaves (AutoSave_Initial) are the usual choice.", {}, () => ws.saves().map((s) => ({ name: s.name, modified: s.modified })));

  tool("list_plans", `Plans in the plans folder (${ws.dir}). The local planner page (npm run dev) shows the same plans and reloads them when you change them.`, {}, () => ws.list().map(({ path: _, ...p }) => p));

  tool(
    "create_plan",
    "Start a new plan from a save. Rival capitals are placed where their settlers start and grow on their own. By default the whole map is revealed so you can judge it; set reveal_map false to plan only with what the player has explored.",
    {
      save: z.string().optional().describe("Save name from list_saves, or a path. Default: the built-in Rome start map."),
      civilization: z.string().optional().describe("Civilization to play, e.g. 'Babylon'. Default: the one in the save."),
      name: z.string().optional(),
      start_from: z.enum(["empty", "example_rush"]).optional().describe("empty: just the capital. example_rush: a sample 3-city Liberty rush to edit."),
      reveal_map: z.boolean().optional(),
      turns: z.number().int().min(10).max(500).optional().describe("Turns to simulate (default 120)."),
    },
    (a) => {
      const l = ws.create({ save: a.save, civilization: a.civilization, name: a.name, example: a.start_from === "example_rush", revealMap: a.reveal_map, turns: a.turns });
      return { id: l.file.id, name: l.file.name, next: "Call game_overview with this plan ID." };
    },
    false,
  );

  tool(
    "copy_plan",
    "Duplicate a plan under a new name, e.g. to try an alternative and then compare_plans.",
    { plan: planRef, name: z.string() },
    (a) => {
      const l = ws.load(a.plan);
      const copy = ws.save({ ...structuredClone(l.file), id: newId("p"), name: a.name, ticked: [] });
      return { id: copy.file.id, name: copy.file.name };
    },
    false,
  );

  tool(
    "set_plan_options",
    "Rename a plan or change how many turns it simulates.",
    { plan: planRef, name: z.string().optional(), turns: z.number().int().min(10).max(500).optional() },
    (a) => change(a.plan, false, () => undefined, (f) => ({ ...f, ...(a.name && { name: a.name }), ...(a.turns && { turns: a.turns }) })),
    false,
  );

  // ---- The game and the map -------------------------------------------------------------------

  tool(
    "game_overview",
    "Start here. The game settings, your civilization's ability and unique units, your start position judged as a city site, every rival capital and city-state with distance and direction, and where the plan stands.",
    { plan: planRef },
    (a) => {
      const l = ws.load(a.plan);
      const { w, file } = l;
      const { book, grid } = w;
      const capital = capitalTile(l);
      const s0 = l.snaps[0]!;
      return {
        plan: { id: file.id, name: file.name, turns_simulated: file.turns },
        game: {
          difficulty: book.name("HandicapInfos", file.header.handicap),
          speed: book.name("GameSpeeds", file.header.gameSpeed),
          map_size: book.name("Worlds", file.header.worldSize),
          map_script: file.header.mapScript.replace(/^.*[\\/]/, "").replace(/\.lua$/i, ""),
          map: `${grid.map.width}x${grid.map.height}, x 0–${grid.map.width - 1} west→east${grid.map.wrapX ? " (wraps)" : ""}, y 0–${grid.map.height - 1} south→north`,
          explored_tiles: grid.map.tiles.filter((t) => t.explored).length,
        },
        you: civilizationInfo(w, file.header.civilization),
        start: { tile: at(w, w.start), capital_site: at(w, capital), evaluation: evaluateSite(w, l.snaps, file.plan, capital, 0, file.plan.sites[0]?.id) },
        other_players: rivalSummary(w, s0.state, file.plan, capital),
        plan_status: summary(w, file, l.snaps),
      };
    },
  );

  tool(
    "view_map",
    `A text map around a tile, plus the cities, resources and natural wonders in view. ${MAP_LEGEND}`,
    {
      plan: planRef,
      x: coord.optional().describe("Centre (default: your capital)."),
      y: coord.optional(),
      radius: z.number().int().min(2).max(16).optional().describe("Default 7."),
      turn: turnArg.describe("Show borders and cities as on this turn (default 0)."),
      hidden_resources: z.boolean().optional().describe("Also show resources your technologies have not revealed yet (default true)."),
    },
    (a) => {
      const l = ws.load(a.plan);
      const { w, file } = l;
      const c = w.grid.tile(capitalTile(l));
      const cx = a.x ?? c.x;
      const cy = a.y ?? c.y;
      const radius = a.radius ?? 7;
      const snap = snapAt(l, a.turn);
      const all = a.hidden_resources ?? true;
      return `${MAP_LEGEND}\n\nTurn ${snap.state.turn}, centred on (${cx},${cy}):\n${textMap(w, snap.state, file.plan, cx, cy, radius, all)}\n\n${JSON.stringify(notable(w, snap.state, file.plan, cx, cy, radius, all), null, 1)}`;
    },
  );

  tool(
    "tile_info",
    "Everything about one tile: terrain, resource and when it is revealed, yields now, what each possible improvement would yield, river and fresh water, who owns it on a turn, and the nearest cities.",
    { plan: planRef, x: coord, y: coord, turn: turnArg },
    (a) => {
      const l = ws.load(a.plan);
      return tileReport(l.w, snapAt(l, a.turn), l.file.plan, tileIndex(l.w, a.x, a.y));
    },
  );

  tool(
    "evaluate_site",
    "Judge a tile as a city site: legality (minimum distance, other players' land), food and production within 2 and 3 tiles, best tiles, resources, fresh water, hills, coast, settler travel time from the capital, nearby rivals and when their borders reach it, overlap with your other sites. Returns strengths, weaknesses and a score for comparing sites.",
    { plan: planRef, x: coord, y: coord, turn: turnArg.describe("Judge ownership as on this turn, e.g. the turn you expect to settle (default 0).") },
    (a) => {
      const l = ws.load(a.plan);
      const i = tileIndex(l.w, a.x, a.y);
      const here = l.file.plan.sites.find((s) => s.x === a.x && s.y === a.y);
      return evaluateSite(l.w, l.snaps, l.file.plan, i, a.turn ?? 0, here?.id);
    },
  );

  tool(
    "suggest_sites",
    "Rank the best legal city sites near a point (default: your capital), keeping them apart from each other and from your planned sites. Uses evaluate_site's score.",
    {
      plan: planRef,
      count: z.number().int().min(1).max(15).optional().describe("Default 5."),
      x: coord.optional(),
      y: coord.optional(),
      max_distance: z.number().int().min(3).max(20).optional().describe("Search radius in tiles (default 10)."),
      min_spacing: z.number().int().min(3).max(8).optional().describe("Tiles between suggestions (default 4)."),
      turn: turnArg,
    },
    (a) => {
      const l = ws.load(a.plan);
      const near = a.x !== undefined && a.y !== undefined ? tileIndex(l.w, a.x, a.y) : capitalTile(l);
      return suggestSites(l.w, l.snaps, l.file.plan, { count: a.count ?? 5, near, maxDistance: a.max_distance ?? 10, turn: a.turn ?? 0, minSpacing: a.min_spacing ?? 4 }).map((r) => ({
        tile: r.tile,
        score: r.score,
        distance_to_capital: r.distance_to_capital,
        settler_turns: r.settler_turns_from_capital,
        strengths: r.strengths,
        weaknesses: r.weaknesses,
        resources: r.resources,
        nearest_rival: r.nearest_rival,
      }));
    },
  );

  tool(
    "find_resources",
    "Where resources are: by name or class (luxury, strategic, bonus), nearest first, with who owns the tile and which technology reveals it.",
    {
      plan: planRef,
      name: z.string().optional().describe("e.g. 'Iron', 'Horses', 'Wine'."),
      class: z.enum(["luxury", "strategic", "bonus"]).optional(),
      x: coord.optional(),
      y: coord.optional(),
      max_distance: z.number().int().min(1).max(60).optional().describe("Default 12."),
      turn: turnArg.describe("Ownership on this turn (default: the last simulated turn)."),
    },
    (a) => {
      const l = ws.load(a.plan);
      const { w, file } = l;
      const { book, grid } = w;
      const from = a.x !== undefined && a.y !== undefined ? tileIndex(w, a.x, a.y) : capitalTile(l);
      const wanted = a.name ? namesFor(w).resolve("resource", a.name) : null;
      const snap = snapAt(l, a.turn ?? file.turns);
      const out = [];
      for (const i of grid.within(from, a.max_distance ?? 12)) {
        const t = grid.tile(i);
        if (!t.explored || !t.resource || !book.find("Resources", t.resource) || num(book.get("Resources", t.resource), "OnlyMinorCivs") === 1) continue;
        if (wanted && t.resource !== wanted) continue;
        const cls = resourceClass(w, t.resource);
        if (a.class && cls !== a.class) continue;
        const reveal = str(book.get("Resources", t.resource), "TechReveal");
        out.push({
          resource: book.name("Resources", t.resource),
          class: cls,
          amount: t.resourceCount || 1,
          tile: at(w, i),
          distance: grid.distance(from, i),
          direction: direction(w, from, i),
          owner_on_turn: `${ownerName(w, snap.state, file.plan, i) ?? "nobody"} (T${snap.state.turn})`,
          revealed_by: reveal ? book.name("Technologies", reveal) : null,
        });
      }
      return out.length ? out.slice(0, 80) : "None found. Unexplored tiles are not searched; plans made with reveal_map see everything.";
    },
  );

  // ---- Rules ----------------------------------------------------------------------------------

  tool(
    "lookup",
    "The rules for one thing: a technology, unit, building or wonder, policy or policy branch, belief, improvement, resource, promotion, civilization, terrain or feature. Costs are adjusted to the plan's game speed and map size. Names may be English ('Great Library', 'Legion') or rules types (BUILDING_GREAT_LIBRARY). Units and buildings resolve to your civilization's own version.",
    { name: z.string(), kind: z.enum(Object.keys(KINDS) as [Kind, ...Kind[]]).optional(), plan: planRef.optional() },
    (a) => {
      const l = worldFor(a.plan);
      const n = namesFor(l.w);
      const s = l.snaps[0]!.state;
      if (a.kind) return describeRule(l.w, s, a.kind, n.resolve(a.kind, a.name, false));
      const hit = n.any(a.name);
      if (!hit) throw new Error(`Nothing in the rules is called "${a.name}".`);
      return describeRule(l.w, s, hit.kind, hit.type);
    },
  );

  tool(
    "list_rules",
    "A compact list of one kind of thing, to see the options: units, buildings, wonders, techs, policy branches, beliefs (by slot), improvements, resources, civilizations. Filter by era or text. With a plan and a turn, units and buildings are limited to what your technologies allow by then.",
    {
      kind: z.enum(["unit", "building", "wonder", "tech", "branch", "policy", "belief", "improvement", "resource", "civilization", "promotion"]),
      plan: planRef.optional(),
      era: z.string().optional().describe("e.g. 'Ancient', 'Classical', 'Medieval'."),
      filter: z.string().optional().describe("Only entries whose name or effect contains this text."),
      available_on_turn: turnArg,
      belief_slot: z.enum(["pantheon", "founder", "follower", "enhancer", "reformation"]).optional(),
    },
    (a) => {
      const l = worldFor(a.plan);
      const { w } = l;
      const { book } = w;
      const s = a.available_on_turn !== undefined ? snapAt(l, a.available_on_turn).state : l.snaps[0]!.state;
      const era = a.era ? namesFor(w).resolve("era", a.era) : null;
      const techEra = (tech: string | null) => (tech ? String(book.get("Technologies", tech).Era) : "ERA_ANCIENT");
      const known = (tech: string | null) => a.available_on_turn === undefined || !tech || s.techs.includes(tech);
      const match = (name: string, more = "") => !a.filter || `${name} ${more}`.toLowerCase().includes(a.filter.toLowerCase());
      switch (a.kind) {
        case "unit":
          return [...w.units.values()]
            .filter((r) => num(r, "Cost") > 0 && (!era || techEra(str(r, "PrereqTech")) === era) && known(str(r, "PrereqTech")) && match(book.name("Units", String(r.Type))))
            .sort((x, y) => num(x, "Cost") - num(y, "Cost"))
            .map((r) => {
              const d = describeRule(w, s, "unit", String(r.Type));
              return `${d.name}: ${d.production_cost} prod, ${d.strength ?? 0} str${d.ranged_strength ? `/${d.ranged_strength} ranged` : ""}, ${d.moves} moves, ${d.requires_tech ?? "no tech"}${(d.needs_resources as string[]).length ? `, needs ${(d.needs_resources as string[]).join(" ")}` : ""}${d.replaces ? `, unique (replaces ${d.replaces})` : ""}`;
            });
        case "building":
        case "wonder":
          return [...w.buildings.values()]
            .filter((r) => num(r, "Cost") > 0 && (a.kind === "wonder" ? wonderKind(w, String(r.Type)) === "world" : wonderKind(w, String(r.Type)) !== "world"))
            .filter((r) => (!era || techEra(str(r, "PrereqTech")) === era) && known(str(r, "PrereqTech")) && match(book.name("Buildings", String(r.Type)), book.help("Buildings", String(r.Type))))
            .sort((x, y) => num(x, "Cost") - num(y, "Cost"))
            .map((r) => {
              const d = describeRule(w, s, "building", String(r.Type));
              const effect = String(d.effect ?? "").replace(/\s+/g, " ").slice(0, 160);
              return `${d.name}: ${d.production_cost} prod, upkeep ${d.upkeep}, ${d.requires_tech ?? "no tech"}${d.yields !== "nothing" ? `, +${d.yields}` : ""} — ${effect}`;
            });
        case "tech":
          return book.table("Technologies").filter((r) => (!era || r.Era === era) && match(book.name("Technologies", String(r.Type)))).map((r) => {
            const d = describeRule(w, s, "tech", String(r.Type));
            return `${d.name} (${d.era}, ${d.cost} science): needs ${(d.requires as string[]).join(", ") || "nothing"}; unlocks ${[...(d.units as string[]), ...(d.buildings as string[]), ...(d.improvements as string[])].join(", ") || "—"}`;
          });
        case "branch":
          return book.table("PolicyBranchTypes").filter((r) => !str(r, "PurchaseByLevel")).map((r) => `${book.name("PolicyBranchTypes", String(r.Type))}${str(r, "EraPrereq") ? ` (from the ${book.name("Eras", String(r.EraPrereq))})` : ""}: ${book.help("Policies", String(r.FreePolicy)).replace(/\s+/g, " ").slice(0, 200)}`);
        case "policy":
          return book.table("Policies").filter((r) => match(book.name("Policies", String(r.Type)), book.help("Policies", String(r.Type)))).map((r) => `${book.name("Policies", String(r.Type))} [${r.PolicyBranchType ? book.name("PolicyBranchTypes", String(r.PolicyBranchType)) : "opener"}]: ${book.help("Policies", String(r.Type)).replace(/\s+/g, " ").slice(0, 200)}`);
        case "belief": {
          const column = a.belief_slot ? a.belief_slot[0]!.toUpperCase() + a.belief_slot.slice(1) : null;
          return book.table("Beliefs").filter((r) => (!column || num(r, column) === 1) && match(book.name("Beliefs", String(r.Type)), book.rules.text[String(r.Description)] ?? "")).map((r) => {
            const slot = ["Pantheon", "Founder", "Follower", "Enhancer", "Reformation"].find((c) => num(r, c) === 1) ?? "?";
            return `${book.rules.text[String(r.ShortDescription)] ?? book.name("Beliefs", String(r.Type))} [${slot.toLowerCase()}]: ${(book.rules.text[String(r.Description)] ?? "").replace(/\s+/g, " ")}`;
          });
        }
        case "improvement":
          return book.table("Improvements").filter((r) => !str(r, "CivilizationType") || r.CivilizationType === w.header.civilization).filter((r) => match(book.name("Improvements", String(r.Type)))).map((r) => {
            const d = describeRule(w, s, "improvement", String(r.Type));
            return `${d.name}: ${d.yields}, built with ${d.built_with ?? "—"}${(d.connects as string[]).length ? `, connects ${(d.connects as string[]).join(" ")}` : ""}`;
          });
        case "resource":
          return book.table("Resources").filter((r) => num(r, "OnlyMinorCivs") !== 1 && match(book.name("Resources", String(r.Type)))).map((r) => {
            const d = describeRule(w, s, "resource", String(r.Type));
            return `${d.name} [${d.class}]: ${d.yields}${d.happiness ? `, +${d.happiness} happiness` : ""}, revealed by ${d.revealed_by ?? "—"}, improved by ${(d.improved_by as string[]).join("/") || "—"}`;
          });
        case "civilization":
          return book.table("Civilizations").filter((r) => r.Playable === 1).filter((r) => match(book.name("Civilizations", String(r.Type)))).map((r) => {
            const c = civilizationInfo(w, String(r.Type));
            return `${c.civilization} (${c.leader}): ${c.ability?.name} — uniques: ${[...c.unique_units, ...c.unique_buildings, ...c.unique_improvements].join(", ")}`;
          });
        case "promotion":
          return book.table("UnitPromotions").filter((r) => match(book.name("UnitPromotions", String(r.Type)), book.help("UnitPromotions", String(r.Type)))).slice(0, 120).map((r) => `${book.name("UnitPromotions", String(r.Type))}: ${book.help("UnitPromotions", String(r.Type)).replace(/\s+/g, " ").slice(0, 140)}`);
      }
    },
  );

  tool(
    "research_path",
    "The technologies needed to reach a goal, in the order the plan would study them, with each one's cost. Shows when the current plan learns each (if it does) and roughly how long the remaining ones take at the plan's science rate on a given turn.",
    { plan: planRef, goal: z.string().describe("Technology, or something it unlocks: a unit, building, wonder or improvement name works too."), from_turn: turnArg.describe("Start from what is known on this turn (default 0).") },
    (a) => {
      const l = ws.load(a.plan);
      const { w } = l;
      const { book } = w;
      const n = namesFor(w);
      let goal = n.find("tech", a.goal, false);
      if (!goal || !book.find("Technologies", goal)) {
        const thing = n.any(a.goal);
        const row = thing && book.get(KINDS[thing.kind], thing.type);
        const viaBuild = thing?.kind === "improvement" ? book.table("Builds").find((b) => b.ImprovementType === thing.type) : undefined;
        goal = str(row ?? undefined, "PrereqTech") ?? str(viaBuild, "PrereqTech");
        if (!goal) throw new Error(`"${a.goal}" is not a technology and needs none.`);
      }
      const start = snapAt(l, a.from_turn).state;
      const known = [...start.techs];
      const steps: string[] = [];
      for (let next = nextStep(w, known, goal); next; next = nextStep(w, known, goal)) {
        steps.push(next);
        known.push(next);
      }
      const learned = new Map<string, number>();
      for (const sn of l.snaps) for (const t of sn.state.techs) if (!learned.has(t)) learned.set(t, sn.state.turn);
      const rate = l.snaps[Math.min(l.snaps.length - 1, Math.max(a.from_turn ?? 0, 1))]!.report.sciencePerTurn || 1;
      let total = 0;
      const rows = steps.map((t) => {
        const d = describeRule(w, start, "tech", t);
        total += d.cost as number;
        return `${d.name} (${d.cost} science)${learned.has(t) ? ` — plan learns it T${learned.get(t)}` : " — not in the plan yet"}; unlocks ${[...(d.units as string[]), ...(d.buildings as string[]), ...(d.improvements as string[])].join(", ") || "—"}`;
      });
      return {
        goal: book.name("Technologies", goal),
        already_known: steps.length === 0,
        steps: rows,
        total_science: total,
        science_per_turn_then: rate,
        rough_turns_at_that_rate: Math.ceil(total / rate),
        note: "Costs rise with every city you found. To make the plan study these, add the goal with set_research; prerequisites are added automatically.",
      };
    },
  );

  tool(
    "battle_odds",
    "Average and range of damage when one unit attacks another, using the game's combat formulas. Useful to judge rushes and defenders.",
    {
      attacker: z.string(),
      defender: z.string(),
      plan: planRef.optional(),
      defender_on_hills: z.boolean().optional(),
      defender_fortified: z.boolean().optional(),
      across_river: z.boolean().optional(),
      flanking_units: z.number().int().min(0).max(5).optional(),
      attacker_damage: z.number().int().min(0).max(99).optional(),
      defender_damage: z.number().int().min(0).max(99).optional(),
      great_general: z.boolean().optional(),
    },
    (a) => {
      const l = worldFor(a.plan);
      const { w } = l;
      const n = namesFor(w);
      const atk = n.resolve("unit", a.attacker, false);
      const def = n.resolve("unit", a.defender, false);
      const fighter = (type: string, damage: number, fortified = 0): Fighter => ({ type, damage, fortified, promotions: freePromotions(w, type) });
      const tile = w.grid.map.tiles.findIndex((t) => t.plot === (a.defender_on_hills ? "hills" : "flat") && !t.feature);
      const ranged = num(w.book.get("Units", atk), "RangedCombat") > 0;
      const b = fight(w, null, fighter(atk, a.attacker_damage ?? 0), fighter(def, a.defender_damage ?? 0, a.defender_fortified ? 2 : 0), {
        attacker: { tile, river: a.across_river, general: a.great_general, flanking: a.flanking_units },
        defender: { tile },
      }, ranged);
      const left = 100 - (a.defender_damage ?? 0);
      return {
        attacker: w.book.name("Units", atk),
        defender: w.book.name("Units", def),
        ranged_attack: ranged,
        strength: `${b.attack / 100} vs ${b.defense / 100}`,
        defender_loses: b.dealt,
        attacker_loses: b.taken ?? "nothing (ranged)",
        attacks_to_kill_on_average: Math.ceil(left / Math.max(1, b.dealt.average)),
      };
    },
  );

  // ---- The plan and its outcome ---------------------------------------------------------------

  tool("get_plan", "The plan's decisions (research goals, policies, city sites with build queues, orders, religion…) with the turn each thing happens and the IDs edits refer to.", { plan: planRef }, (a) => {
    const l = ws.load(a.plan);
    return planView(l.w, l.file, l.snaps);
  });

  tool(
    "simulate_plan",
    "Run the plan and report what it achieves: milestones in turn order (cities, techs, policies, unit counts, religion, golden ages), empire numbers every 25 turns, and warnings about what holds it up.",
    { plan: planRef },
    (a) => {
      const l = ws.load(a.plan);
      return summary(l.w, l.file, l.snaps);
    },
  );

  tool(
    "turn_report",
    "The position at the end of one turn: research, policies, yields, every city (food, production, what it builds and how long it takes, worked tiles), every unit and where it goes, other players' cities, and that turn's events.",
    { plan: planRef, turn: z.number().int().min(0) },
    (a) => {
      const l = ws.load(a.plan);
      const { _grid, ...rest } = turnReport(l.w, l.file.plan, snapAt(l, a.turn));
      void _grid;
      return rest;
    },
  );

  tool(
    "checklist",
    "The complete list of what to do in the real game, turn by turn: research, builds, purchases, policies, worker jobs, settling, unit moves, gathering the army and the attack, plus warnings (!). By default it runs from turn 0 through the attack (or the army setting off, or the end of the plan when there is no army), so the player gets every step. [x] marks steps the player ticked in the planner.",
    {
      plan: planRef,
      from_turn: turnArg,
      to_turn: turnArg.describe("Last turn to list. Default: through the planned attack."),
      through: z.enum(["attack", "end"]).optional().describe("attack (default): stop once the target city falls; end: every simulated turn."),
      everything: z.boolean().optional().describe("Also list growth and border events."),
    },
    (a) => {
      const l = ws.load(a.plan);
      const from = a.from_turn ?? 0;
      const { to, why } = a.to_turn !== undefined ? { to: a.to_turn, why: "as asked" } : a.through === "end" ? { to: l.file.turns, why: "end of the plan" } : campaignEnd(l);
      const lines = checklist(l.snaps, l.file.ticked, from, to, a.everything ?? false);
      return lines.length ? [`Turns ${from}–${to} (${why}). Every step is listed; give them all to the player.`, ...lines].join("\n") : "Nothing happens in these turns.";
    },
  );

  tool(
    "compare_plans",
    "How two plans differ in outcome: each milestone's turn in both, and their empire numbers at the end.",
    { a: planRef, b: planRef },
    (args) => {
      const x = ws.load(args.a);
      const y = ws.load(args.b);
      return { a: x.file.name, b: y.file.name, from_a_to_b: impact(x.w, x.snaps, y.snaps) };
    },
  );

  // ---- Writing the plan -----------------------------------------------------------------------

  tool(
    "set_research",
    "Set the research goals, in order. Each goal brings its missing prerequisites with it, so list only what you want (e.g. ['Pottery', 'Iron Working', 'Philosophy']). Returns the effect on the plan.",
    { plan: planRef, techs: z.array(z.string()).describe("Technology names, or units/buildings/wonders whose technology you want."), mode: z.enum(["replace", "append", "prepend"]).optional(), dry_run: dryRun },
    (a) =>
      change(a.plan, a.dry_run, (draft, l) => {
        const n = namesFor(l.w);
        const list = a.techs.map((name) => {
          const t = n.find("tech", name, false);
          if (t) return t;
          const thing = n.any(name);
          const tech = thing && str(l.w.book.get(KINDS[thing.kind], thing.type), "PrereqTech");
          if (!tech) throw new Error(`"${name}" is not a technology.${n.suggest("tech", name)}`);
          return tech;
        });
        draft.research = a.mode === "append" ? [...draft.research, ...list] : a.mode === "prepend" ? [...list, ...draft.research] : list;
        draft.research = [...new Set(draft.research)];
        return `Research goals: ${draft.research.map((t) => l.w.book.name("Technologies", t)).join(" → ")}`;
      }),
    false,
  );

  tool(
    "set_policies",
    "Set the social policies to adopt, in order. Branch openers and prerequisite policies are added automatically, so ['Collective Rule', 'Republic'] opens Liberty first. A branch name means its opener.",
    { plan: planRef, policies: z.array(z.string()), mode: z.enum(["replace", "append", "prepend"]).optional(), dry_run: dryRun },
    (a) =>
      change(a.plan, a.dry_run, (draft, l) => {
        const n = namesFor(l.w);
        const list = a.policies.map((name) => {
          const p = n.find("policy", name, false);
          if (p) return p;
          const branch = n.find("branch", name, false);
          const opener = branch && str(l.w.book.get("PolicyBranchTypes", branch), "FreePolicy");
          if (opener) return opener;
          throw new Error(`Unknown policy "${name}".${n.suggest("policy", name)}`);
        });
        draft.policies = a.mode === "append" ? [...draft.policies, ...list] : a.mode === "prepend" ? [...list, ...draft.policies] : list;
        draft.policies = [...new Set(draft.policies)];
        const full = draft.policies.flatMap((p, k) => policyChain(l.w, draft.policies.slice(0, k).flatMap((q) => policyChain(l.w, [], q)), p));
        return `Order of adoption: ${[...new Set(full)].map((p) => l.w.book.name("Policies", p)).join(" → ")}`;
      }),
    false,
  );

  const queueInput = z.union([
    z.string(),
    z.object({
      item: z.string().describe("Unit or building name, e.g. 'Settler', 'Monument', 'Warrior'."),
      count: z.number().int().min(1).max(20).optional(),
      buy: z.boolean().optional().describe("Buy with gold as soon as affordable."),
      faith: z.boolean().optional().describe("Buy with faith."),
      repeat: z.boolean().optional().describe("Keep building copies for the rest of the plan."),
    }),
  ]);

  tool(
    "add_site",
    "Plan a new city at a tile. Settlers go to sites in the order they are listed (the first site is the capital). Refuses illegal sites unless force is set; check them first with evaluate_site.",
    {
      plan: planRef,
      x: coord,
      y: coord,
      name: z.string().optional(),
      queue: z.array(queueInput).optional().describe("Its build queue, e.g. ['Monument', {item: 'Warrior', count: 2}]."),
      focus: z.enum(FOCUS).optional(),
      position: z.number().int().min(1).optional().describe("Place in the settling order (1 = first after the capital). Default: last."),
      force: z.boolean().optional(),
      dry_run: dryRun,
    },
    (a) =>
      change(a.plan, a.dry_run, (draft, l) => {
        const i = tileIndex(l.w, a.x, a.y);
        const report = evaluateSite(l.w, l.snaps, draft, i, 0);
        if (!report.legal && !a.force) throw new Error(`Cannot settle (${a.x},${a.y}): ${report.problems.join("; ")}. Pass force: true to add it anyway.`);
        const made = newSite(l.w, draft.sites, i);
        if (a.name && draft.sites.some((s) => s.name.toLowerCase() === a.name!.toLowerCase())) throw new Error(`There is already a site called ${a.name}.`);
        if (a.name) made.name = a.name;
        if (a.focus) made.focus = a.focus;
        if (a.queue) made.queue = queueItems(l.w, a.queue, []);
        const k = Math.min(a.position ?? draft.sites.length, draft.sites.length);
        draft.sites.splice(Math.max(1, k), 0, made);
        const settlers = draft.sites[0]!.queue.filter((q) => num(l.w.book.find("Units", q.type), "Found") === 1).length + draft.sites.slice(1).reduce((sum, s) => sum + s.queue.filter((q) => num(l.w.book.find("Units", q.type), "Found") === 1).length, 0);
        return [
          `Added ${made.name} {${made.id}} at (${a.x},${a.y}), score ${report.score}.`,
          ...report.problems.map((p) => `Problem: ${p}`),
          ...(settlers < draft.sites.length - 1 ? [`There are ${draft.sites.length - 1} sites after the capital but only ${settlers} Settlers queued (plus any from policies such as Collective Rule): add Settlers with set_build_queue.`] : []),
        ];
      }),
    false,
  );

  tool(
    "update_site",
    "Change a city site: move it, rename it, set its citizen focus, lock tiles to be worked, or fix specialists. To make a different site the capital, move the first site.",
    {
      plan: planRef,
      site: z.string().describe("Site ID or name."),
      x: coord.optional(),
      y: coord.optional(),
      name: z.string().optional(),
      focus: z.enum(FOCUS).optional(),
      locked_tiles: z.array(z.object({ x: coord, y: coord })).optional().describe("Tiles its citizens must work. [] clears."),
      specialists: z.record(z.string(), z.number().int().min(0)).nullable().optional().describe("Building name → number of specialists. null lets the governor decide."),
      dry_run: dryRun,
    },
    (a) =>
      change(a.plan, a.dry_run, (draft, l) => {
        const target = site(l, draft, a.site);
        if (a.x !== undefined || a.y !== undefined) {
          const x = a.x ?? target.x;
          const y = a.y ?? target.y;
          tileIndex(l.w, x, y);
          Object.assign(target, { x, y });
        }
        if (a.name) target.name = a.name;
        if (a.focus) target.focus = a.focus as Focus;
        if (a.locked_tiles) target.locked = a.locked_tiles.map((t) => `${t.x},${t.y}`);
        if (a.specialists === null) delete target.specialists;
        else if (a.specialists) {
          const n = namesFor(l.w);
          target.specialists = Object.fromEntries(Object.entries(a.specialists).map(([b, count]) => [n.resolve("building", b), count]));
        }
        return `Updated ${target.name}.`;
      }),
    false,
  );

  tool(
    "remove_site",
    "Remove a planned city site and every order that refers to it.",
    { plan: planRef, site: z.string(), dry_run: dryRun },
    (a) =>
      change(a.plan, a.dry_run, (draft, l) => {
        const target = site(l, draft, a.site);
        if (draft.sites[0] === target) throw new Error("The capital cannot be removed. Move it with update_site instead.");
        draft.sites = draft.sites.filter((s) => s !== target);
        for (const [unit, order] of Object.entries(draft.unitOrders)) if (order.kind === "settle" && order.site === target.id) delete draft.unitOrders[unit];
        draft.roads = draft.roads.filter((r) => r.from !== target.id && r.to !== target.id);
        draft.trade = draft.trade.filter((t) => t.from !== target.id && t.to !== target.id);
        return `Removed ${target.name}.`;
      }),
    false,
  );

  tool(
    "set_build_queue",
    "Set what a city builds, in order. Items that cannot be built yet wait while the city builds the next possible one. Units and buildings resolve to your civilization's version ('Swordsman' becomes Legion for Rome).",
    {
      plan: planRef,
      site: z.string().describe("Site ID or name."),
      items: z.array(queueInput),
      mode: z.enum(["replace", "append", "prepend"]).optional(),
      dry_run: dryRun,
    },
    (a) =>
      change(a.plan, a.dry_run, (draft, l) => {
        const target = site(l, draft, a.site);
        const items = queueItems(l.w, a.items, a.mode && a.mode !== "replace" ? [] : target.queue);
        target.queue = a.mode === "append" ? [...target.queue, ...items] : a.mode === "prepend" ? [...items, ...target.queue] : items;
        return `${target.name} builds: ${target.queue.map((q) => l.w.book.name(q.kind === "unit" ? "Units" : "Buildings", q.type) + (q.buy ? " (buy)" : "") + (q.repeat ? " (repeat)" : "")).join(", ")}`;
      }),
    false,
  );

  tool(
    "set_worker_jobs",
    "Improvements for workers to build, in order, as soon as each becomes possible (the tile must be inside your borders). With auto_workers on, idle workers also improve useful tiles by themselves.",
    {
      plan: planRef,
      jobs: z.array(z.object({ x: coord, y: coord, improvement: z.string().describe("e.g. 'Farm', 'Mine', 'Pasture', 'Road', 'Remove Forest'.") })),
      mode: z.enum(["replace", "append"]).optional(),
      auto_workers: z.boolean().optional(),
      dry_run: dryRun,
    },
    (a) =>
      change(a.plan, a.dry_run, (draft, l) => {
        const { w } = l;
        const builds = [...new Set([...buildsFor(w, String(w.units.get("UNITCLASS_WORKER")?.Type)), ...buildsFor(w, String(w.units.get("UNITCLASS_WORKBOAT")?.Type))])];
        const byName = (name: string) => {
          const lower = name.toLowerCase().trim();
          return (
            builds.find((b) => buildName(w, b).toLowerCase() === lower || w.book.name("Builds", b).toLowerCase() === lower || b.toLowerCase() === lower) ??
            builds.find((b) => buildName(w, b).toLowerCase().includes(lower) || w.book.name("Builds", b).toLowerCase().includes(lower))
          );
        };
        const jobs = a.jobs.map((j) => {
          tileIndex(w, j.x, j.y);
          const build = byName(j.improvement);
          if (!build) throw new Error(`Workers cannot build "${j.improvement}". Options: ${builds.map((b) => buildName(w, b)).join(", ")}`);
          return { id: newId("j"), x: j.x, y: j.y, build };
        });
        draft.workerJobs = a.mode === "append" ? [...draft.workerJobs, ...jobs] : jobs;
        if (a.auto_workers !== undefined) draft.autoWorkers = a.auto_workers;
        return `${draft.workerJobs.length} worker jobs; automatic workers ${draft.autoWorkers ? "on" : "off"}.`;
      }),
    false,
  );

  tool(
    "set_unit_orders",
    "Give units orders by their ID (see turn_report: e.g. 'start:0' is your first settler, 'q123#1' the first unit from queue item q123). A settler can be sent to a specific site; any unit can be told to walk to a tile from a turn on. Settlers without orders take open sites in order.",
    {
      plan: planRef,
      orders: z.array(z.object({ unit: z.string(), settle_site: z.string().optional(), move_to: z.object({ x: coord, y: coord }).optional(), leave_turn: z.number().int().min(0).optional(), clear: z.boolean().optional() })),
      dry_run: dryRun,
    },
    (a) =>
      change(a.plan, a.dry_run, (draft, l) => {
        for (const o of a.orders) {
          if (o.clear) delete draft.unitOrders[o.unit];
          else if (o.settle_site) draft.unitOrders[o.unit] = { kind: "settle", site: site(l, draft, o.settle_site).id };
          else if (o.move_to) {
            tileIndex(l.w, o.move_to.x, o.move_to.y);
            draft.unitOrders[o.unit] = { kind: "move", x: o.move_to.x, y: o.move_to.y, leave: o.leave_turn ?? 0 };
          } else throw new Error(`Order for ${o.unit} needs settle_site, move_to or clear.`);
        }
        return `${Object.keys(draft.unitOrders).length} unit orders.`;
      }),
    false,
  );

  tool(
    "set_roads",
    "Roads (or railroads) for workers to build between pairs of your cities, in order. Connected cities pay gold to the capital.",
    { plan: planRef, roads: z.array(z.object({ from: z.string(), to: z.string(), railroad: z.boolean().optional() })), mode: z.enum(["replace", "append"]).optional(), dry_run: dryRun },
    (a) =>
      change(a.plan, a.dry_run, (draft, l) => {
        const roads = a.roads.map((r) => ({ id: newId("r"), from: site(l, draft, r.from).id, to: site(l, draft, r.to).id, build: r.railroad ? ("BUILD_RAILROAD" as const) : ("BUILD_ROAD" as const) }));
        draft.roads = a.mode === "append" ? [...draft.roads, ...roads] : roads;
        return `${draft.roads.length} roads planned.`;
      }),
    false,
  );

  tool(
    "set_trade_routes",
    "Trade routes for caravans and cargo ships to take as they are built, in order. Gold routes go to other players' cities; food and production routes go between your own cities.",
    { plan: planRef, routes: z.array(z.object({ from: z.string().describe("Your site."), to: z.string().describe("Your site or another player's city."), kind: z.enum(["gold", "food", "production"]) })), mode: z.enum(["replace", "append"]).optional(), dry_run: dryRun },
    (a) =>
      change(a.plan, a.dry_run, (draft, l) => {
        const routes = a.routes.map((r) => ({ id: newId("t"), from: site(l, draft, r.from).id, to: place(draft, r.to), kind: r.kind }));
        draft.trade = a.mode === "append" ? [...draft.trade, ...routes] : routes;
        return `${draft.trade.length} trade routes planned.`;
      }),
    false,
  );

  tool(
    "set_religion",
    "Choose beliefs: the pantheon when you have enough faith, the rest when a Great Prophet founds and enhances the religion. Pass null to clear a slot. rival_pantheons is how many other civs found a pantheon before you (it makes yours dearer).",
    {
      plan: planRef,
      pantheon: z.string().nullable().optional(),
      founder: z.string().nullable().optional(),
      follower: z.string().nullable().optional(),
      follower2: z.string().nullable().optional(),
      enhancer: z.string().nullable().optional(),
      bonus: z.string().nullable().optional().describe("Byzantium's extra belief."),
      reformation: z.string().nullable().optional(),
      rival_pantheons: z.number().int().min(0).max(20).optional(),
      dry_run: dryRun,
    },
    (a) =>
      change(a.plan, a.dry_run, (draft, l) => {
        const n = namesFor(l.w);
        const slots: BeliefSlot[] = ["pantheon", "founder", "follower", "follower2", "enhancer", "bonus", "reformation"];
        for (const slot of slots) {
          const v = a[slot];
          if (v === null) delete draft.religion.beliefs[slot];
          else if (v) draft.religion.beliefs[slot] = n.resolve("belief", v);
        }
        if (a.rival_pantheons !== undefined) draft.religion.rivalPantheons = a.rival_pantheons;
        return Object.entries(draft.religion.beliefs).map(([k, b]) => `${k}: ${l.w.book.name("Beliefs", b!)}`);
      }),
    false,
  );

  tool(
    "set_great_people",
    "What Great People do, taken in order by the first person of each kind: e.g. scientist 'discover' (a free tech) or 'improve' (Academy at x,y), engineer 'hurry' a wonder in a city, prophet 'found' a religion in a city. Also which free Great People to pick (e.g. from finishing Liberty).",
    {
      plan: planRef,
      orders: z
        .array(z.object({
          person: z.enum(["scientist", "engineer", "merchant", "writer", "artist", "musician", "prophet", "general", "admiral"]),
          use: z.enum(["improve", "discover", "hurry", "trade", "golden-age", "culture", "found", "enhance", "spread", "great-work", "keep"]),
          city: z.string().optional().describe("Site for hurry/found/enhance, other player's city for a trade mission."),
          x: coord.optional(),
          y: coord.optional(),
        }))
        .optional(),
      free_picks: z.array(z.enum(["scientist", "engineer", "merchant", "writer", "artist", "musician", "prophet"])).optional(),
      dry_run: dryRun,
    },
    (a) =>
      change(a.plan, a.dry_run, (draft) => {
        const cls = (p: string) => (p === "general" ? "UNITCLASS_GREAT_GENERAL" : p === "admiral" ? "UNITCLASS_GREAT_ADMIRAL" : `UNITCLASS_${p.toUpperCase()}`);
        if (a.orders) draft.people = a.orders.map((o) => ({ id: newId("g"), person: cls(o.person), use: o.use as PersonUse, ...(o.city && { city: place(draft, o.city) }), ...(o.x !== undefined && { x: o.x, y: o.y }) }));
        if (a.free_picks) draft.freePeople = a.free_picks.map(cls);
        return `${draft.people.length} Great Person orders, ${draft.freePeople.length} free picks.`;
      }),
    false,
  );

  tool(
    "set_military",
    "Where military units without orders gather and when they set off, which other player's city they attack and from which turn, and what to do with it after capture. Promotions to take per combat class can be set too.",
    {
      plan: planRef,
      gather: z.object({ x: coord, y: coord, leave_turn: z.number().int().min(0) }).nullable().optional(),
      attack: z.object({ city: z.string().describe("Another player's city."), turn: z.number().int().min(0), then: z.enum(["puppet", "annex", "raze"]) }).nullable().optional(),
      promotions: z.record(z.string(), z.array(z.string())).optional().describe("Combat class (e.g. 'Melee', 'Archery', 'Siege') → promotions in order."),
      dry_run: dryRun,
    },
    (a) =>
      change(a.plan, a.dry_run, (draft, l) => {
        const { book } = l.w;
        if (a.gather === null) draft.army = null;
        else if (a.gather) draft.army = { x: a.gather.x, y: a.gather.y, leave: a.gather.leave_turn };
        if (a.attack === null) draft.assault = null;
        else if (a.attack) {
          const id = place(draft, a.attack.city);
          if (!draft.foreign.some((f) => f.id === id)) throw new Error("Only other players' cities can be attacked.");
          draft.assault = { city: id, turn: a.attack.turn, then: a.attack.then };
        }
        if (a.promotions) {
          const n = namesFor(l.w);
          for (const [cls, list] of Object.entries(a.promotions)) {
            const combat = book.table("UnitCombatInfos").find((r) => book.name("UnitCombatInfos", String(r.Type)).toLowerCase().includes(cls.toLowerCase()) || String(r.Type) === cls);
            if (!combat) throw new Error(`Unknown combat class "${cls}".`);
            draft.promotions[String(combat.Type)] = list.map((p) => n.resolve("promotion", p));
          }
        }
        return [draft.army ? `Army gathers at (${draft.army.x},${draft.army.y}), leaves T${draft.army.leave}` : "No gathering point", draft.assault ? `Attack ${draft.foreign.find((f) => f.id === draft.assault!.city)?.name} from T${draft.assault.turn}` : "No attack"];
      }),
    false,
  );

  tool(
    "note_event",
    "Record something only the real game decides, so the plan accounts for it: gold, culture, science or faith from a ruin or city-state, or a free technology, on a turn. Pass remove_all to clear them.",
    { plan: planRef, turn: z.number().int().min(0).optional(), kind: z.enum(["gold", "culture", "science", "faith", "tech"]).optional(), amount: z.number().int().optional(), tech: z.string().optional(), remove_all: z.boolean().optional(), dry_run: dryRun },
    (a) =>
      change(a.plan, a.dry_run, (draft, l) => {
        if (a.remove_all) draft.happenings = [];
        if (a.turn !== undefined && a.kind) draft.happenings.push({ id: newId("h"), turn: a.turn, kind: a.kind, amount: a.amount ?? 0, ...(a.tech && { tech: namesFor(l.w).resolve("tech", a.tech) }) });
        return `${draft.happenings.length} noted events.`;
      }),
    false,
  );

  tool(
    "set_other_city",
    "Add or change another player's city you know about (rival capitals from the save are already there): its size, buildings, garrison, whether it grows by itself. Use remove to delete one.",
    {
      plan: planRef,
      city: z.string().optional().describe("Existing city to change. Leave out to add a new one at x,y."),
      x: coord.optional(),
      y: coord.optional(),
      name: z.string().optional(),
      kind: z.enum(["civ", "state"]).optional(),
      population: z.number().int().min(1).optional(),
      grows: z.boolean().optional(),
      buildings: z.array(z.string()).optional(),
      garrison: z.string().nullable().optional(),
      remove: z.boolean().optional(),
      dry_run: dryRun,
    },
    (a) =>
      change(a.plan, a.dry_run, (draft, l) => {
        const n = namesFor(l.w);
        let target = a.city ? draft.foreign.find((f) => f.id === place(draft, a.city!)) : undefined;
        if (a.city && !target) throw new Error(`${a.city} is not another player's city.`);
        if (a.remove && target) {
          draft.foreign = draft.foreign.filter((f) => f !== target);
          if (draft.assault?.city === target.id) draft.assault = null;
          draft.trade = draft.trade.filter((t) => t.to !== target!.id);
          return `Removed ${target.name}.`;
        }
        if (!target) {
          if (a.x === undefined || a.y === undefined) throw new Error("Give x and y for a new city.");
          tileIndex(l.w, a.x, a.y);
          target = { id: newId("f"), name: a.name ?? `Foreign city ${draft.foreign.length + 1}`, x: a.x, y: a.y, kind: "civ", population: 4, gold: 4, resources: 1, techsAhead: 2, techs: 12, buildings: [], garrison: null, otherReligion: false };
          draft.foreign.push(target);
        }
        if (a.name) target.name = a.name;
        if (a.kind) target.kind = a.kind;
        if (a.population) target.population = a.population;
        if (a.grows !== undefined) target.grows = a.grows;
        if (a.buildings) target.buildings = a.buildings.map((b) => n.resolve("building", b, false));
        if (a.garrison !== undefined) target.garrison = a.garrison ? n.resolve("unit", a.garrison, false) : null;
        return `${target.name} {${target.id}} at (${target.x},${target.y}).`;
      }),
    false,
  );


  /** The turn the war plan is done: the target falls, or the army sets off, or else the plan's last turn. */
  function campaignEnd(l: Loaded): { to: number; why: string } {
    const { plan, turns } = l.file;
    if (plan.assault) {
      const target = plan.foreign.find((f) => f.id === plan.assault!.city);
      const fallen = l.snaps.find((s) => s.state.foreign[plan.assault!.city]?.captured);
      if (fallen) return { to: fallen.state.turn, why: `through the capture of ${target?.name ?? "the target"}` };
      return { to: turns, why: `the attack on ${target?.name ?? "the target"} does not succeed within the plan, so to its end` };
    }
    if (plan.army) return { to: Math.min(turns, plan.army.leave + 10), why: "through the army setting off and arriving" };
    return { to: turns, why: "end of the plan; it has no army" };
  }
}

type QueueInput = string | { item: string; count?: number; buy?: boolean; faith?: boolean; repeat?: boolean };
