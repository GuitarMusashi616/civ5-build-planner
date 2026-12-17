import {
  assignCitizens, borderThreshold, buildingUpkeep, cityYields, foodKept, foodSurplus100,
  goldenAgeThreshold, growthThreshold, happiness, isMilitary, itemModifier, itemRow, nextBorderTile, policyCost,
  productionCost, purchaseCost, settlerFoodProduction, strategicResources, techCost, unitUpkeep, yield100,
  type CityYields, wonderKind,
} from "./empire.ts";
import { findPath, walk } from "./movement.ts";
import { blocker } from "./options.ts";
import { CULTURE, GOLD, num, pct, PRODUCTION, SCIENCE, str } from "./rulebook.ts";
import { impassable } from "./tiles.ts";
import type { City, EventKind, Plan, PlanEvent, QueueItem, Report, Site, Snapshot, State, Unit } from "./types.ts";
import { bestJob, buildBlocker, buildName, buildTime, finishBuild, workRate } from "./workers.ts";
import type { World } from "./world.ts";

export function initialState(w: World): State {
  const civ = w.header.civilization;
  const unit = (id: string, type: string, tile: number): Unit => ({ id, type, tile, path: [], goal: null, job: null });
  return {
    turn: 0,
    techs: w.book.rows("Civilization_FreeTechs", "CivilizationType", civ).map((row) => String(row.TechType)),
    techProgress100: {},
    scienceOverflow100: 0,
    policies: [],
    freePolicies: 0,
    culture: 0,
    gold100: 0,
    mostCities: 0,
    freeCulture: 0,
    freeFood: 0,
    owedCulture: [],
    goldenAgeTurns: 0,
    goldenAges: 0,
    goldenAgePoints: 0,
    cities: [],
    units: [
      unit("start:0", String(w.units.get("UNITCLASS_SETTLER")!.Type), w.start),
      unit("start:1", String(w.units.get("UNITCLASS_WARRIOR")!.Type), w.warriorStart),
    ],
    owners: {},
    tiles: {},
  };
}

/** Plays the plan from turn 0 and returns one snapshot per turn. */
export function simulate(w: World, plan: Plan, turns: number): Snapshot[] {
  const run = new Run(w, plan);
  const snapshots: Snapshot[] = [];
  for (let t = 0; t <= turns; t++) {
    const report = run.play();
    snapshots.push({ state: structuredClone(run.s), report, events: run.events });
    run.endTurn(report);
  }
  return snapshots;
}

/** The next technology to study for a goal: the goal itself or its first unknown requirement. */
export function nextStep(w: World, known: readonly string[], goal: string): string | null {
  if (known.includes(goal)) return null;
  for (const row of w.book.rows("Technology_PrereqTechs", "TechType", goal)) {
    const step = nextStep(w, known, String(row.PrereqTech));
    if (step) return step;
  }
  return goal;
}

/** Opener and earlier policies that must come first, in order, ending with the policy itself. */
export function policyChain(w: World, owned: readonly string[], goal: string): string[] {
  const out: string[] = [];
  const visit = (policy: string) => {
    if (owned.includes(policy) || out.includes(policy)) return;
    const branch = str(w.book.get("Policies", policy), "PolicyBranchType");
    const opener = branch && str(w.book.get("PolicyBranchTypes", branch), "FreePolicy");
    if (opener) visit(opener);
    for (const row of w.book.rows("Policy_PrereqPolicies", "PolicyType", policy)) visit(String(row.PrereqPolicy));
    out.push(policy);
  };
  visit(goal);
  return out;
}

export function policyBlocker(w: World, s: State, policy: string): string | null {
  const { book } = w;
  const own = str(book.get("Policies", policy), "PolicyBranchType");
  const branch = own ? book.get("PolicyBranchTypes", own) : book.table("PolicyBranchTypes").find((b) => b.FreePolicy === policy);
  if (!branch) return null;
  const eraId = (era: string) => num(book.get("Eras", era), "ID");
  const needed = str(branch, "EraPrereq");
  const reached = Math.max(0, ...s.techs.map((t) => eraId(String(book.get("Technologies", t).Era))));
  if (needed && eraId(needed) > reached) return `needs the ${book.name("Eras", needed)}`;
  if (num(branch, "LockedWithoutReligion") === 1) return "needs a religion, which is not simulated";
  return null;
}

class Run {
  readonly s: State;
  events: PlanEvent[] = [];
  private readonly w: World;
  private readonly plan: Plan;
  private readonly said = new Set<string>();
  private pending: PlanEvent[] = [];
  private lastResearch: string | null = null;
  private readonly lastBuilding = new Map<string, string | null>();

  constructor(w: World, plan: Plan) {
    this.w = w;
    this.plan = plan;
    this.s = initialState(w);
  }

  private note(kind: EventKind, text: string, at: { tile?: number; city?: string } = {}): void {
    this.events.push({ turn: this.s.turn, kind, text, ...at });
  }

  /** Something that finished while the turn was ending, so the player sees it next turn. */
  private later(text: string, at: { tile?: number; city?: string } = {}): void {
    this.pending.push({ turn: this.s.turn + 1, kind: "done", text, ...at });
  }

  /** Says each thing once, not on every turn it stays true. */
  private warn(text: string, at: { tile?: number; city?: string } = {}, key = text): void {
    if (this.said.has(key)) return;
    this.said.add(key);
    this.note("warning", text, at);
  }

  private at(tile: number): string {
    const { x, y } = this.w.grid.tile(tile);
    return `(${x}, ${y})`;
  }

  // ---- Your turn --------------------------------------------------------------------------

  play(): Report {
    const { w, s } = this;
    this.events = this.pending;
    this.pending = [];
    for (const city of s.cities) city.boughtThisTurn = false;
    this.happenings();
    this.settlers();
    this.adoptPolicies();
    this.purchases();
    this.army();
    this.workers();

    const happy = happiness(w, s);
    for (const city of s.cities) assignCitizens(w, s, city, this.site(city.id), happy);
    for (const city of s.cities) this.chooseProduction(city);
    const research = this.chooseResearch();
    return this.report(happy, research);
  }

  private site(id: string): Site | undefined {
    return this.plan.sites.find((site) => site.id === id);
  }

  private happenings(): void {
    const { s } = this;
    for (const h of this.plan.happenings.filter((x) => x.turn === s.turn)) {
      if (h.kind === "gold") s.gold100 += h.amount * 100;
      else if (h.kind === "culture") s.culture += h.amount;
      else if (h.kind === "science") s.scienceOverflow100 += h.amount * 100;
      else if (h.tech && !s.techs.includes(h.tech)) s.techs.push(h.tech);
      const what = h.kind === "tech" ? (h.tech ? this.w.book.name("Technologies", h.tech) : "a technology") : `${h.amount} ${h.kind}`;
      this.note("done", `You noted: gained ${what}`);
    }
  }

  private settlers(): void {
    const { w, s, plan } = this;
    const settlers = s.units.filter((u) => num(w.book.get("Units", u.type), "Found") === 1);
    const ordered = new Set(
      s.units.flatMap((u) => {
        const order = plan.unitOrders[u.id];
        return order?.kind === "settle" ? [order.site] : [];
      }),
    );
    const open = plan.sites.filter((site) => !s.cities.some((c) => c.id === site.id) && !ordered.has(site.id));
    for (const unit of settlers) {
      const order = plan.unitOrders[unit.id];
      if (order?.kind === "move") {
        this.travel(unit, w.grid.index(order.x, order.y), order.leave);
        continue;
      }
      const site = order ? this.site(order.site) : open.shift();
      if (!site || s.cities.some((c) => c.id === site.id)) {
        this.warn("A Settler has no city site to go to", { tile: unit.tile }, `homeless ${unit.id}`);
        continue;
      }
      const goal = w.grid.index(site.x, site.y);
      const problem = this.foundingProblem(goal);
      if (problem) {
        this.warn(`Cannot settle ${site.name}: ${problem}`, { tile: goal });
        continue;
      }
      const left = this.travel(unit, goal, 0, ` to found ${site.name}`);
      if (unit.tile === goal && left > 0) this.found(unit, site, goal);
    }
  }

  private foundingProblem(tile: number): string | null {
    const { w, s } = this;
    if (w.grid.tile(tile).plot === "water" || impassable(w, tile)) return "cities need passable land";
    const near = s.cities.find((c) => w.grid.distance(c.tile, tile) <= w.book.define("MIN_CITY_RANGE"));
    if (near) return `too close to ${near.name} (needs 3 tiles in between)`;
    if (happiness(w, s) <= w.book.define("VERY_UNHAPPY_THRESHOLD")) return "your people are too unhappy";
    return null;
  }

  private found(unit: Unit, site: Site, tile: number): void {
    const { w, s } = this;
    const capital = s.cities.length === 0;
    const city: City = {
      id: site.id, name: site.name, tile, capital, founded: s.turn, population: 1, food100: 0, overflow100: 0,
      progress: {}, buildings: [], free: [], cultureStored: 0, cultureLevel: 0, worked: [], made: {}, current: null, boughtThisTurn: false,
    };
    if (capital) {
      for (const row of w.book.rows("Civilization_FreeBuildingClasses", "CivilizationType", w.header.civilization)) {
        const building = w.buildings.get(String(row.BuildingClassType));
        if (building) city.buildings.push(String(building.Type));
      }
    }
    s.units = s.units.filter((u) => u !== unit);
    s.cities.push(city);
    s.mostCities = Math.max(s.mostCities, s.cities.length);
    for (const i of w.grid.within(tile, 1)) s.owners[i] ??= city.id;
    // Founding removes whatever grew on the tile.
    (s.tiles[tile] ??= {}).cleared = true;
    this.note("do", `Found ${site.name} at ${this.at(tile)}`, { tile, city: site.id });
    this.freeBuildings(city);
  }

  private freeBuildings(city: City): void {
    const { w, s } = this;
    if (s.freeCulture > 0) {
      s.freeCulture--;
      s.owedCulture.push(city.id);
      this.payOwedCulture();
    }
    if (s.freeFood > 0) {
      s.freeFood--;
      const aqueduct = w.buildings.get("BUILDINGCLASS_AQUEDUCT");
      if (aqueduct) this.giveBuilding(city, String(aqueduct.Type));
    }
  }

  private giveBuilding(city: City, type: string): void {
    if (!city.buildings.includes(type)) city.buildings.push(type);
    city.free.push(type);
    this.note("done", `${city.name} receives a free ${this.w.book.name("Buildings", type)}`, { tile: city.tile, city: city.id });
  }

  private payOwedCulture(): void {
    const { w, s } = this;
    s.owedCulture = s.owedCulture.filter((id) => {
      const city = s.cities.find((c) => c.id === id)!;
      let best: { type: string; weight: number } | null = null;
      for (const row of w.buildings.values()) {
        const type = String(row.Type);
        const culture = w.book.yieldsOf("Building_YieldChanges", { BuildingType: type })[CULTURE]!;
        const cost = num(row, "Cost");
        if (culture <= 0 || cost <= 0 || wonderKind(w, type) || blocker(w, s, city, "building", type)) continue;
        if (!best || culture / cost > best.weight) best = { type, weight: culture / cost };
      }
      if (best) this.giveBuilding(city, best.type);
      return !best;
    });
  }

  private adoptPolicies(): void {
    const { w, s, plan } = this;
    this.payOwedCulture();
    if (s.cities.length === 0) return;
    for (let cost = policyCost(w, s); s.culture >= cost; cost = policyCost(w, s)) {
      const wanted = plan.policies.flatMap((goal) => policyChain(w, s.policies, goal));
      const next = wanted.find((policy) => {
        const problem = policyBlocker(w, s, policy);
        if (problem) this.warn(`${w.book.name("Policies", policy)} is postponed: ${problem}`);
        return !problem;
      });
      if (!next) {
        this.warn(wanted.length > 0 ? "A policy is available, but none on your list can be adopted yet" : "A policy is available, but none is planned");
        return;
      }
      s.culture -= cost;
      this.adopt(next);
      this.note("do", `Adopt ${w.book.name("Policies", next)}`);
      this.finishBranch(next);
    }
  }

  private finishBranch(policy: string): void {
    const { w, s } = this;
    const type = str(w.book.get("Policies", policy), "PolicyBranchType");
    if (!type) return;
    const finisher = str(w.book.get("PolicyBranchTypes", type), "FreeFinishingPolicy");
    if (!finisher || s.policies.includes(finisher)) return;
    const members = w.book.rows("Policies", "PolicyBranchType", type).filter((row) => row.Type !== finisher);
    if (!members.every((row) => s.policies.includes(String(row.Type)))) return;
    s.freePolicies++;
    this.adopt(finisher);
    this.note("done", `${w.book.name("PolicyBranchTypes", type)} completed`);
  }

  private adopt(policy: string): void {
    const { w, s } = this;
    const row = w.book.get("Policies", policy);
    s.policies.push(policy);
    const capital = s.cities.find((c) => c.capital)!;
    for (const free of w.book.rows("Policy_FreeUnitClasses", "PolicyType", policy)) {
      const unit = w.units.get(String(free.UnitClassType));
      for (let n = 1; unit && n <= num(free, "Count"); n++) this.addUnit(`policy:${policy}#${n}`, String(unit.Type), capital);
    }
    if (num(row, "GoldenAgeTurns") > 0) this.startGoldenAge(num(row, "GoldenAgeTurns"));
    s.freeCulture += num(row, "NumCitiesFreeCultureBuilding");
    s.freeFood += num(row, "NumCitiesFreeFoodBuilding");
    for (const city of s.cities) this.freeBuildings(city);
  }

  private startGoldenAge(turns: number): void {
    this.s.goldenAgeTurns += pct(turns, num(this.w.speed, "GoldenAgePercent"));
    this.note("done", "A golden age begins");
  }

  private addUnit(id: string, type: string, city: City): void {
    this.s.units.push({ id, type, tile: city.tile, path: [], goal: null, job: null });
  }

  private purchases(): void {
    const { w, s } = this;
    for (const city of s.cities) {
      for (const item of this.site(city.id)?.queue ?? []) {
        if (!item.buy || city.boughtThisTurn || (!item.repeat && city.made[item.id])) continue;
        const cost = purchaseCost(w, s, item.kind, item.type);
        if (cost === null) this.warn(`${this.itemName(item)} cannot be bought with gold`, { city: city.id });
        if (cost === null || s.gold100 < cost * 100 || blocker(w, s, city, item.kind, item.type)) continue;
        s.gold100 -= cost * 100;
        city.boughtThisTurn = true;
        this.note("do", `Buy ${this.itemName(item)} in ${city.name} for ${cost} gold`, { tile: city.tile, city: city.id });
        this.complete(city, item);
      }
    }
  }

  private itemName(item: QueueItem): string {
    return this.w.book.name(item.kind === "unit" ? "Units" : "Buildings", item.type);
  }

  /** Moves one turn towards the goal and returns the movement left. */
  private travel(unit: Unit, goal: number, leave: number, purpose = ""): number {
    const { w, s } = this;
    const moves = num(w.book.get("Units", unit.type), "Moves");
    const name = w.book.name("Units", unit.type);
    if (goal < 0 || unit.tile === goal || s.turn < leave) return moves;
    if (unit.goal !== goal) {
      const path = findPath(w, s, unit.tile, goal, moves);
      if (!path) {
        this.warn(`${name} cannot reach ${this.at(goal)} by land`, { tile: goal });
        return moves;
      }
      unit.goal = goal;
      unit.path = path;
      this.note("do", `Send ${name} from ${this.at(unit.tile)} to ${this.at(goal)}${purpose}`, { tile: unit.tile });
    }
    const left = walk(w, s, unit, moves);
    if (unit.tile === goal) {
      unit.goal = null;
      if (isMilitary(w, unit)) this.note("done", `${name} arrives at ${this.at(goal)}`, { tile: goal });
    }
    return left;
  }

  private army(): void {
    const { w, s, plan } = this;
    for (const unit of s.units) {
      if (!isMilitary(w, unit)) continue;
      const scout = w.book.get("Units", unit.type).CombatClass === "UNITCOMBAT_RECON";
      const order = plan.unitOrders[unit.id];
      if (order?.kind === "move") this.travel(unit, w.grid.index(order.x, order.y), order.leave);
      else if (plan.army && !scout && w.book.get("Units", unit.type).Domain === "DOMAIN_LAND") {
        this.travel(unit, w.grid.index(plan.army.x, plan.army.y), plan.army.leave);
      }
    }
  }

  private workers(): void {
    const { w, s, plan } = this;
    const crew = s.units.filter((u) => u.type === w.units.get("UNITCLASS_WORKER")?.Type);
    const taken = new Set(crew.flatMap((u) => (u.job ? [u.job.tile] : [])));
    for (const unit of crew) {
      const order = plan.unitOrders[unit.id];
      if (order?.kind === "move") {
        unit.job = null;
        this.travel(unit, w.grid.index(order.x, order.y), order.leave);
        continue;
      }
      if (!unit.job) {
        unit.job = this.plannedJob(taken) ?? (plan.autoWorkers ? this.autoJob(unit, taken) : null);
        if (!unit.job) continue;
        taken.add(unit.job.tile);
        const build = buildName(w, unit.job.build);
        this.note("do", `Worker: ${build} at ${this.at(unit.job.tile)}`, { tile: unit.job.tile });
      }
      const { tile, build } = unit.job;
      const left = this.travelQuietly(unit, tile);
      if (left === null) {
        this.warn(`A worker cannot reach ${this.at(tile)}`, { tile });
        unit.job = null;
      } else if (unit.tile === tile && left > 0) {
        this.work(unit, tile, build);
      }
    }
  }

  private plannedJob(taken: Set<number>): Unit["job"] {
    const { w, s, plan } = this;
    for (const job of plan.workerJobs) {
      const tile = w.grid.index(job.x, job.y);
      if (tile < 0 || taken.has(tile) || buildBlocker(w, s, tile, job.build)) continue;
      return { tile, build: job.build, id: job.id };
    }
    return null;
  }

  private autoJob(unit: Unit, taken: Set<number>): Unit["job"] {
    const planned = this.plan.workerJobs.map((job) => this.w.grid.index(job.x, job.y));
    const job = bestJob(this.w, this.s, unit, new Set([...taken, ...planned]));
    return job && { ...job, id: null };
  }

  private travelQuietly(unit: Unit, goal: number): number | null {
    const { w, s } = this;
    const moves = num(w.book.get("Units", unit.type), "Moves");
    if (unit.tile === goal) return moves;
    if (unit.goal !== goal) {
      const path = findPath(w, s, unit.tile, goal, moves);
      if (!path) return null;
      unit.goal = goal;
      unit.path = path;
    }
    return walk(w, s, unit, moves);
  }

  private work(unit: Unit, tile: number, build: string): void {
    const { w, s } = this;
    const change = (s.tiles[tile] ??= {});
    if (change.building !== build) change.progress = 0;
    change.building = build;
    change.progress = (change.progress ?? 0) + workRate(w, s, unit);
    if (change.progress < buildTime(w, s, tile, build)) return;
    const { production } = finishBuild(w, s, tile, build);
    unit.job = null;
    unit.goal = null;
    this.later(`${buildName(w, build)} finished at ${this.at(tile)}`, { tile });
    const city = s.cities.find((c) => c.id === s.owners[tile]);
    if (production > 0 && city) city.overflow100 += production * 100;
  }

  private chooseProduction(city: City): void {
    const { w, s } = this;
    const queue = this.site(city.id)?.queue ?? [];
    let current: QueueItem | null = null;
    let waiting: { item: QueueItem; why: string } | null = null;
    for (const item of queue) {
      if (item.buy || (!item.repeat && city.made[item.id])) continue;
      const problem = blocker(w, s, city, item.kind, item.type);
      if (!problem) {
        current = item;
        break;
      }
      waiting ??= { item, why: problem.text };
    }
    const here = { tile: city.tile, city: city.id };
    if (waiting) {
      const instead = current ? `builds ${this.itemName(current)} meanwhile` : "has nothing else to build";
      this.warn(`${city.name}: ${this.itemName(waiting.item)} must wait (${waiting.why}), so the city ${instead}`, here);
    } else if (!current && this.lastBuilding.get(city.id) !== null) {
      this.note("warning", `${city.name} has nothing to build`, here);
    }
    city.current = current?.id ?? null;
    const label = current && `${current.id}/${city.made[current.id] ?? 0}`;
    if (current && this.lastBuilding.get(city.id) !== label) {
      this.note("do", `${city.name}: build ${this.itemName(current)}`, here);
    }
    this.lastBuilding.set(city.id, label);
  }

  private chooseResearch(): string | null {
    const { w, s, plan } = this;
    if (s.cities.length === 0) return null;
    let next: string | null = null;
    for (const goal of plan.research) {
      next = nextStep(w, s.techs, goal);
      if (next) break;
    }
    if (!next) this.warn("No research is planned from here on");
    else if (next !== this.lastResearch) this.note("do", `Research ${w.book.name("Technologies", next)}`);
    this.lastResearch = next;
    return next;
  }

  // ---- What the turn produces ---------------------------------------------------------------

  private yields = new Map<string, CityYields>();

  private report(happy: number, research: string | null): Report {
    const { w, s } = this;
    this.yields = new Map(s.cities.map((city) => [city.id, cityYields(w, s, city, happy)]));
    const total = (index: number) => s.cities.reduce((sum, city) => sum + yield100(this.yields.get(city.id)!, city, index), 0);
    const science = total(SCIENCE);
    let culture = Math.trunc(total(CULTURE) / 100);
    if (s.goldenAgeTurns > 0) culture = pct(culture, 100 + w.book.define("GOLDEN_AGE_CULTURE_MODIFIER"));
    const cost = research ? techCost(w, s, research) : 0;
    const left100 = cost * 100 - (research ? (s.techProgress100[research] ?? 0) : 0) - s.scienceOverflow100;
    return {
      happiness: happy,
      goldPerTurn: total(GOLD) / 100 - buildingUpkeep(w, s) - unitUpkeep(w, s),
      sciencePerTurn: science / 100,
      culturePerTurn: culture,
      policyCost: policyCost(w, s),
      researching: research,
      researchCost: cost,
      researchLeft: research && science > 0 ? Math.max(1, Math.ceil(left100 / science)) : null,
      resources: strategicResources(w, s),
      cities: s.cities.map((city) => {
        const y = this.yields.get(city.id)!;
        const item = this.currentItem(city);
        const rate = this.production100(city, item, happy);
        const needed = item ? productionCost(w, s, item.kind, item.type) * 100 : 0;
        const left = needed - (item ? (city.progress[item.type] ?? 0) : 0) - city.overflow100;
        return {
          id: city.id,
          population: city.population,
          foodSurplus: this.food100(city, item, happy) / 100,
          foodStored: city.food100 / 100,
          foodNeeded: growthThreshold(w, city.population),
          production: rate / 100,
          gold: yield100(y, city, GOLD) / 100,
          science: yield100(y, city, SCIENCE) / 100,
          culture: yield100(y, city, CULTURE) / 100,
          building: item?.type ?? null,
          turnsLeft: item && rate > 0 ? Math.max(1, Math.ceil(left / rate)) : null,
        };
      }),
    };
  }

  private currentItem(city: City): QueueItem | null {
    return this.site(city.id)?.queue.find((item) => item.id === city.current) ?? null;
  }

  private usesFood = (item: QueueItem | null) =>
    item?.kind === "unit" && num(itemRow(this.w, "unit", item.type), "Food") === 1;

  private food100(city: City, item: QueueItem | null, happy: number): number {
    return foodSurplus100(this.w, this.s, city, this.yields.get(city.id)!, happy, this.usesFood(item));
  }

  private production100(city: City, item: QueueItem | null, happy: number): number {
    const { w, s } = this;
    const y = this.yields.get(city.id)!;
    let rate = yield100(y, city, PRODUCTION, item ? itemModifier(w, s, city, item.kind, item.type) : 0);
    if (this.usesFood(item)) rate += settlerFoodProduction(Math.trunc(foodSurplus100(w, s, city, y, happy, false) / 100)) * 100;
    return rate;
  }

  // ---- Next turn --------------------------------------------------------------------------

  endTurn(report: Report): void {
    const { s } = this;
    const happy = report.happiness;
    this.goldenAge(happy);
    for (const city of s.cities) {
      const item = this.currentItem(city);
      const rate = this.production100(city, item, happy);
      this.grow(city, this.food100(city, item, happy));
      this.produce(city, item, rate);
      this.expand(city, Math.trunc(yield100(this.yields.get(city.id)!, city, CULTURE) / 100));
    }
    s.gold100 += Math.round(report.goldPerTurn * 100);
    if (s.gold100 < 0) {
      s.gold100 = 0;
      this.warn("You run out of gold. The real game then reduces science and may disband units");
    }
    s.culture += report.culturePerTurn;
    this.study(report);
    s.turn++;
  }

  private goldenAge(happy: number): void {
    const { w, s } = this;
    if (s.cities.length === 0) return;
    if (s.goldenAgeTurns > 0) {
      s.goldenAgeTurns--;
      return;
    }
    s.goldenAgePoints = Math.max(0, s.goldenAgePoints + happy);
    const needed = goldenAgeThreshold(w, s);
    if (s.goldenAgePoints < needed) return;
    s.goldenAgePoints -= needed;
    s.goldenAges++;
    s.goldenAgeTurns = pct(w.book.define("GOLDEN_AGE_LENGTH"), num(w.speed, "GoldenAgePercent"));
    this.later("A golden age begins");
  }

  private grow(city: City, surplus100: number): void {
    const { w } = this;
    const here = { tile: city.tile, city: city.id };
    city.food100 += surplus100;
    const needed = growthThreshold(w, city.population) * 100;
    if (city.food100 >= needed) {
      city.food100 -= needed - pct(needed, foodKept(w, city));
      city.population++;
      this.later(`${city.name} grows to ${city.population}`, here);
    } else if (city.food100 < 0) {
      city.food100 = 0;
      if (city.population > 1) {
        city.population--;
        this.later(`${city.name} starves down to ${city.population}`, here);
      }
    }
  }

  private produce(city: City, item: QueueItem | null, rate: number): void {
    const { w, s } = this;
    if (!item) {
      city.overflow100 += rate;
      return;
    }
    const needed = productionCost(w, s, item.kind, item.type) * 100;
    const progress = (city.progress[item.type] ?? 0) + rate + city.overflow100;
    city.overflow100 = 0;
    if (progress < needed) {
      city.progress[item.type] = progress;
      return;
    }
    city.overflow100 = Math.min(progress - needed, Math.max(needed, rate));
    delete city.progress[item.type];
    this.complete(city, item);
    this.later(`${city.name} finishes ${this.itemName(item)}`, { tile: city.tile, city: city.id });
  }

  private complete(city: City, item: QueueItem): void {
    const made = (city.made[item.id] ?? 0) + 1;
    city.made[item.id] = made;
    if (item.kind === "unit") this.addUnit(`${item.id}#${made}`, item.type, city);
    else city.buildings.push(item.type);
  }

  private expand(city: City, culture: number): void {
    const { w, s } = this;
    city.cultureStored += culture;
    const needed = borderThreshold(w, s, city);
    if (city.cultureStored < needed) return;
    const tile = nextBorderTile(w, s, city);
    if (tile === null) return;
    city.cultureStored -= needed;
    city.cultureLevel++;
    s.owners[tile] = city.id;
    this.later(`${city.name} claims ${this.at(tile)}`, { tile, city: city.id });
  }

  private study(report: Report): void {
    const { w, s } = this;
    const science100 = Math.round(report.sciencePerTurn * 100) + s.scienceOverflow100;
    const tech = report.researching;
    if (!tech) {
      s.scienceOverflow100 = science100;
      return;
    }
    s.scienceOverflow100 = 0;
    const progress = (s.techProgress100[tech] ?? 0) + science100;
    const needed = report.researchCost * 100;
    if (progress < needed) {
      s.techProgress100[tech] = progress;
      return;
    }
    delete s.techProgress100[tech];
    s.scienceOverflow100 = progress - needed;
    s.techs.push(tech);
    this.later(`${w.book.name("Technologies", tech)} discovered`);
  }
}
