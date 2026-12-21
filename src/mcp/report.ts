// The plan and its simulated outcome in words and small JSON objects.

import { indexSnapshots, milestones } from "../compare.ts";
import type { PlanFile } from "../plan.ts";
import { productionCost } from "../sim/empire.ts";
import { buildName } from "../sim/workers.ts";
import type { Plan, Snapshot } from "../sim/types.ts";
import type { World } from "../sim/world.ts";
import { at } from "./analysis.ts";

const itemName = (w: World, kind: "unit" | "building", type: string) => w.book.name(kind === "unit" ? "Units" : "Buildings", type);

/** The decisions in a plan, with names instead of rules types and the IDs edits refer to. */
export function planView(w: World, file: PlanFile, snaps: readonly Snapshot[]) {
  const { book } = w;
  const plan = file.plan;
  const { learned, made, founded } = indexSnapshots(snaps);
  const place = (id: string) => plan.sites.find((s) => s.id === id)?.name ?? plan.foreign.find((f) => f.id === id)?.name ?? id;
  return {
    id: file.id,
    name: file.name,
    civilization: book.name("Civilizations", file.header.civilization),
    turns_simulated: file.turns,
    research_goals: plan.research.map((t) => `${book.name("Technologies", t)}${learned.has(t) ? ` (T${learned.get(t)})` : " (not reached)"}`),
    policies: plan.policies.map((p) => `${book.name("Policies", p)}${learned.has(p) ? ` (T${learned.get(p)})` : " (not reached)"}`),
    sites: plan.sites.map((site, n) => ({
      id: site.id,
      name: site.name,
      tile: { x: site.x, y: site.y },
      capital: n === 0,
      founded: founded.has(site.id) ? `T${founded.get(site.id)}` : "never in this plan",
      focus: site.focus,
      locked_tiles: site.locked,
      specialists: site.specialists,
      queue: site.queue.map((item) => {
        const turns = made.get(item.id) ?? [];
        const flags = [item.buy && "buy with gold", item.faith && "buy with faith", item.repeat && "repeat"].filter(Boolean).join(", ");
        return `${itemName(w, item.kind, item.type)}${flags ? ` [${flags}]` : ""} → ${turns.length ? turns.map((t) => `T${t}`).slice(0, 6).join(" ") + (turns.length > 6 ? ` …(${turns.length} total)` : "") : "not finished"} {id ${item.id}}`;
      }),
    })),
    unit_orders: Object.entries(plan.unitOrders).map(([unit, o]) => (o.kind === "settle" ? `${unit}: settle ${place(o.site)}` : `${unit}: move to (${o.x},${o.y}) from T${o.leave}`)),
    auto_workers: plan.autoWorkers,
    worker_jobs: plan.workerJobs.map((j) => `${buildName(w, j.build)} at (${j.x},${j.y}) {id ${j.id}}`),
    roads: plan.roads.map((r) => `${r.build === "BUILD_RAILROAD" ? "Railroad" : "Road"} ${place(r.from)} → ${place(r.to)}`),
    army: plan.army && `gather at (${plan.army.x},${plan.army.y}), leave T${plan.army.leave}`,
    assault: plan.assault && `attack ${place(plan.assault.city)} from T${plan.assault.turn}, then ${plan.assault.then}`,
    trade_routes: plan.trade.map((t) => `${t.kind} route ${place(t.from)} → ${place(t.to)}`),
    religion: { ...Object.fromEntries(Object.entries(plan.religion.beliefs).map(([slot, b]) => [slot, book.name("Beliefs", b!)])), rival_pantheons: plan.religion.rivalPantheons },
    great_people: plan.people.map((p) => `${book.name("UnitClasses", p.person)}: ${p.use}${p.city ? ` at ${place(p.city)}` : ""}${p.x !== undefined ? ` (${p.x},${p.y})` : ""}`),
    free_great_people: plan.freePeople.map((c) => book.name("UnitClasses", c)),
    missions: plan.missions.map(place),
    promotions: Object.fromEntries(Object.entries(plan.promotions).map(([cls, list]) => [book.name("UnitCombatInfos", cls), list.map((p) => book.name("UnitPromotions", p))])),
    noted_events: plan.happenings.map((h) => `T${h.turn}: ${h.kind === "tech" ? book.name("Technologies", h.tech ?? "") : `${h.amount} ${h.kind}`}`),
    other_players_cities: plan.foreign.map((f) => `${f.name} (${f.x},${f.y}) ${f.kind === "state" ? "city-state" : "civ"}${f.grows ? ", grows by itself" : `, size ${f.population}`} {id ${f.id}}`),
  };
}

export function warnings(snaps: readonly Snapshot[]): string[] {
  const seen = new Set<string>();
  const out: string[] = [];
  for (const s of snaps) {
    for (const e of s.events) {
      if (e.kind !== "warning" || seen.has(e.text)) continue;
      seen.add(e.text);
      out.push(`T${e.turn}: ${e.text}`);
    }
  }
  return out;
}

export function empireAt(w: World, snap: Snapshot) {
  const { state: s, report: r } = snap;
  return {
    turn: s.turn,
    cities: s.cities.length,
    citizens: s.cities.reduce((sum, c) => sum + c.population, 0),
    techs: s.techs.length,
    policies: s.policies.length,
    science_per_turn: r.sciencePerTurn,
    culture_per_turn: r.culturePerTurn,
    gold_per_turn: r.goldPerTurn,
    gold: Math.floor(s.gold100 / 100),
    faith_per_turn: r.faithPerTurn,
    happiness: r.happiness,
    military_units: s.units.filter((u) => Number(w.book.get("Units", u.type).Combat ?? 0) > 0).length,
  };
}

/** What the plan achieves, in turn order. */
export function summary(w: World, file: PlanFile, snaps: readonly Snapshot[]) {
  const reached = [...milestones(w, snaps).entries()].sort((a, b) => a[1] - b[1]).map(([label, turn]) => `T${turn}: ${label}`);
  const last = snaps.at(-1)!;
  const checkpoints = [25, 50, 75, 100, 150, 200].filter((t) => t < snaps.length).map((t) => empireAt(w, snaps[t]!));
  const list = warnings(snaps);
  return {
    plan: file.name,
    turns_simulated: file.turns,
    milestones: reached,
    progress: [...checkpoints, empireAt(w, last)],
    warnings: list.slice(0, 40),
    ...(list.length > 40 && { more_warnings: list.length - 40 }),
  };
}

/** The position at the end of one of your turns. */
export function turnReport(w: World, plan: Plan, snap: Snapshot) {
  const { book, grid } = w;
  const { state: s, report: r } = snap;
  const researching = r.researching ? `${book.name("Technologies", r.researching)} (${r.researchLeft ?? "∞"} turns left)` : "nothing";
  return {
    ...empireAt(w, snap),
    researching,
    techs_known: s.techs.map((t) => book.name("Technologies", t)),
    policies: s.policies.map((p) => book.name("Policies", p)),
    next_policy_costs: r.policyCost,
    culture_stored: s.culture,
    faith_stored: s.faith,
    golden_age_turns_left: s.goldenAgeTurns,
    religion: s.religion.founded ? "founded" : s.religion.pantheon ? "pantheon" : "none",
    resources: Object.fromEntries(Object.entries(r.resources).map(([k, v]) => [book.name("Resources", k), `${v.used}/${v.have} used`])),
    cities: s.cities.map((c) => {
      const cr = r.cities.find((x) => x.id === c.id)!;
      return {
        name: c.name,
        id: c.id,
        tile: at(w, c.tile),
        population: c.population,
        food: `${cr.foodStored}/${cr.foodNeeded} (+${cr.foodSurplus}/turn)`,
        production: cr.production,
        gold: cr.gold,
        science: cr.science,
        culture: cr.culture,
        faith: cr.faith,
        building: cr.building ? `${book.name(book.find("Units", cr.building) ? "Units" : "Buildings", cr.building)} (${cr.turnsLeft ?? "∞"} turns, costs ${productionCost(w, s, book.find("Units", cr.building) ? "unit" : "building", cr.building)})` : "nothing",
        buildings: c.buildings.map((b) => book.name("Buildings", b)),
        working: c.worked.map((i) => at(w, i)),
        land_tiles: Object.values(s.owners).filter((o) => o === c.id).length,
        connected_to_capital: cr.connected,
        ...(c.puppet && { puppet: true }),
      };
    }),
    units: s.units.map((u) => `${book.name("Units", u.type)} [${u.id}] at ${at(w, u.tile)}${u.goal !== null ? ` heading to ${at(w, u.goal)}` : ""}${u.job ? ` building ${buildName(w, u.job.build)}` : ""}${u.damage ? ` damaged ${u.damage}` : ""}`),
    other_players: plan.foreign.filter((f) => s.foreign[f.id]).map((f) => `${f.name}: size ${s.foreign[f.id]!.population}, ${Object.values(s.foreignOwners).filter((o) => o === f.id).length} tiles${s.foreign[f.id]!.captured ? ", captured by you" : ""}`),
    events_this_turn: snap.events.map((e) => `${e.kind}: ${e.text}`),
    _grid: `${grid.map.width}x${grid.map.height}`,
  };
}

/** What to do in the real game, turn by turn. */
export function checklist(snaps: readonly Snapshot[], ticked: readonly string[], from: number, to: number, everything: boolean): string[] {
  const out: string[] = [];
  for (const { state, events } of snaps.slice(from, to + 1)) {
    const rows = events.filter((e) => everything || (e.kind !== "done" ? true : !/ claims | grows to /.test(e.text)));
    const shown = rows.filter((e) => everything || !/ claims /.test(e.text));
    if (shown.length === 0) continue;
    out.push(`T${state.turn}:`);
    for (const e of shown) {
      const mark = e.kind === "do" ? (ticked.includes(`${e.turn}|${e.text}`) ? "[x]" : "[ ]") : e.kind === "warning" ? "(!)" : "   ";
      out.push(`  ${mark} ${e.text}`);
    }
  }
  return out;
}

/** How a change moved things: milestones earlier or later, new and solved warnings. */
export function impact(w: World, before: readonly Snapshot[], after: readonly Snapshot[]) {
  const a = milestones(w, before);
  const b = milestones(w, after);
  const changes: string[] = [];
  for (const [label, turn] of b) {
    const old = a.get(label);
    if (old === undefined) changes.push(`new: ${label} on T${turn}`);
    else if (old !== turn) changes.push(`${label}: T${old} → T${turn} (${turn < old ? `${old - turn} earlier` : `${turn - old} later`})`);
  }
  for (const [label, turn] of a) if (!b.has(label)) changes.push(`lost: ${label} (was T${turn})`);
  const wa = new Set(warnings(before).map((x) => x.replace(/^T\d+: /, "")));
  const wb = warnings(after);
  const newWarnings = wb.filter((x) => !wa.has(x.replace(/^T\d+: /, "")));
  const wbText = new Set(wb.map((x) => x.replace(/^T\d+: /, "")));
  const solved = [...wa].filter((x) => !wbText.has(x));
  return {
    milestone_changes: changes.slice(0, 40),
    ...(changes.length > 40 && { more_changes: changes.length - 40 }),
    new_warnings: newWarnings.slice(0, 20),
    solved_warnings: solved.slice(0, 20),
    end_state: endState(w, before, after),
  };
}

/** The empire at the end of the plan, with "before → after" where the change moved a number. */
function endState(w: World, before: readonly Snapshot[], after: readonly Snapshot[]) {
  const a = empireAt(w, before.at(-1)!);
  const b = empireAt(w, after.at(-1)!);
  return Object.fromEntries(Object.entries(b).map(([key, value]) => {
    const old = a[key as keyof typeof a];
    return [key, old === value || key === "turn" ? value : `${old} → ${value}`];
  }));
}
