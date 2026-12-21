import { runTrade } from "./caravans.ts";
import { ownFortress, cityStrength } from "./combat.ts";
import { moveWorkers } from "./crew.ts";
import {
  assignCitizens, borderThreshold, buildingUpkeep, empireSum, cityYields, connectionIncome100, foodKept, foodSurplus100, goldenAgeThreshold, growthThreshold, medianTechCost,
  happiness, itemModifier, itemRow, nextBorderTile, policyCost, policySum, productionCost, purchaseCost, settlerFoodProduction, strategicResources,
  techCost, tradeIncome, unitUpkeep, wonderKind, yield100, type CityYields, type TradeIncome,
} from "./empire.ts";
import { Game } from "./game.ts";
import { freePeople, growPeople, usePeople } from "./greatpeople.ts";
import { awaitProphet, chooseBeliefs, moveMissionaries, reward } from "./missions.ts";
import { blocker } from "./options.ts";
import { goldenAgeLength, peopleRates, peopleThreshold } from "./people.ts";
import { faithPrice, followers, founderBenefits, majority, newCity, noFaiths, noReligion, pantheonCost, peopleBorn, prophetCost, prophetsCome, spreadPressure } from "./religion.ts";
import { connections, routeUpkeep } from "./roads.ts";
import { CULTURE, FAITH, GOLD, noYield, num, pct, PRODUCTION, SCIENCE, str } from "./rulebook.ts";
import { claimFounding, growRivals } from "./rivals.ts";
import { impassable } from "./tiles.ts";
import { tradeSlots } from "./trade.ts";
import type { City, Plan, QueueItem, Report, Site, Snapshot, State, Unit } from "./types.ts";
import { lookAround } from "./vision.ts";
import { moveArmy, rest } from "./war.ts";
import type { World } from "./world.ts";

export function initialState(w: World, plan?: Plan): State {
  const civ = w.header.civilization;
  const perCitizen = w.book.define("RELIGION_ATHEISM_PRESSURE_PER_POP");
  const foreign: State["foreign"] = {};
  for (const f of plan?.foreign ?? []) {
    const faiths = { ...noFaiths(), none: f.population * perCitizen };
    if (f.otherReligion) faiths.other = f.population * w.book.define("RELIGION_INITIAL_FOUNDING_CITY_PRESSURE");
    foreign[f.id] = { kind: f.kind, population: f.population, faiths, damage: 0, captured: false, converted: false, food100: 0, cultureStored: 0, cultureLevel: 0 };
  }
  const state: State = {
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
    units: [],
    owners: {},
    seen: [],
    sighted: [],
    foreignOwners: {},
    tiles: {},
    mapVersion: 0,
    faith: 0,
    religion: noReligion(),
    foreign,
    routes: [],
    born: {},
    boughtWithFaith: {},
    generalPoints: 0,
    admiralPoints: 0,
    scienceLog: [],
    cultureLog: [],
    attackBonusTurns: 0,
    atWar: false,
    freeTechs: 0,
    freePolicyPicks: 0,
    freePeople: 0,
    freePeopleTaken: 0,
  };
  for (const f of plan?.foreign ?? []) claimFounding(w, state, f);
  return state;
}

/** Plays the plan from turn 0 and returns one snapshot per turn. */
export function simulate(w: World, plan: Plan, turns: number): Snapshot[] {
  const run = new Run(w, plan);
  const snapshots: Snapshot[] = [];
  for (let t = 0; t <= turns; t++) {
    const report = run.play();
    snapshots.push({ state: structuredClone(run.s), report, events: run.g.events });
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
  return null;
}

class Run {
  readonly g: Game;
  readonly s: State;
  private readonly w: World;
  private readonly plan: Plan;
  private lastResearch: string | null = null;
  private readonly lastBuilding = new Map<string, string | null>();
  private readonly spentOrders = new Set<string>();
  private readonly personOrders = new Map<string, string>();

  constructor(w: World, plan: Plan) {
    this.w = w;
    this.plan = plan;
    this.s = initialState(w, plan);
    this.g = new Game(w, plan, this.s);
    this.g.addUnit("start:0", String(w.units.get("UNITCLASS_SETTLER")!.Type), null, w.start);
    this.g.addUnit("start:1", String(w.units.get("UNITCLASS_WARRIOR")!.Type), null, w.warriorStart);
  }

  // ---- Your turn --------------------------------------------------------------------------

  play(): Report {
    const { w, s, g } = this;
    g.newTurn();
    for (const city of s.cities) city.boughtThisTurn = false;
    this.happenings();
    this.settlers();
    this.adoptPolicies();
    this.freeTechs();
    chooseBeliefs(g);
    longCount(g);
    freePeople(g);
    runTrade(g);
    usePeople(g, this.spentOrders, this.personOrders);
    moveMissionaries(g);
    moveWorkers(g);
    moveArmy(g);
    // Units cannot move on the turn you buy them.
    this.purchases();
    g.spreadOut();
    lookAround(w, s);

    const happy = happiness(w, s, this.plan.foreign);
    for (const city of s.cities) assignCitizens(w, s, city, g.site(city.id), happy);
    for (const city of s.cities) this.chooseProduction(city);
    const research = this.chooseResearch();
    return this.report(happy, research);
  }

  private happenings(): void {
    const { s, g } = this;
    for (const h of this.plan.happenings.filter((x) => x.turn === s.turn)) {
      if (h.kind === "gold") s.gold100 += h.amount * 100;
      else if (h.kind === "culture") s.culture += h.amount;
      else if (h.kind === "faith") s.faith += h.amount;
      else if (h.kind === "science") s.scienceOverflow100 += h.amount * 100;
      else if (h.tech) g.learn(h.tech);
      const what = h.kind === "tech" ? (h.tech ? this.w.book.name("Technologies", h.tech) : "a technology") : `${h.amount} ${h.kind}`;
      g.note("done", `You noted: gained ${what}`);
    }
  }

  private settlers(): void {
    const { w, s, plan, g } = this;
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
        if (s.turn >= order.leave) g.travel(unit, w.grid.index(order.x, order.y));
        continue;
      }
      const site = order ? g.site(order.site) : open.shift();
      if (!site || s.cities.some((c) => c.id === site.id)) {
        g.warn("A Settler has no city site to go to", { tile: unit.tile }, `homeless ${unit.id}`);
        continue;
      }
      const goal = w.grid.index(site.x, site.y);
      const problem = this.foundingProblem(goal);
      if (problem) {
        g.warn(`Cannot settle ${site.name}: ${problem}`, { tile: goal });
        continue;
      }
      const left = g.travel(unit, goal, ` to found ${site.name}`);
      if (left === null) g.warn(`A Settler cannot reach ${site.name}`, { tile: goal });
      else if (unit.tile === goal && left > 0) this.found(unit, site, goal);
    }
  }

  private foundingProblem(tile: number): string | null {
    const { w, s, plan } = this;
    if (w.grid.tile(tile).plot === "water" || impassable(w, tile)) return "cities need passable land";
    const claimed = s.foreignOwners[tile];
    if (claimed !== undefined) return `the tile belongs to ${plan.foreign.find((f) => f.id === claimed)?.name ?? "another player"}`;
    const others = plan.foreign.map((f) => ({ name: f.name, tile: w.grid.index(f.x, f.y) }));
    const near = [...s.cities, ...others].find((c) => w.grid.distance(c.tile, tile) <= w.book.define("MIN_CITY_RANGE"));
    if (near) return `too close to ${near.name} (needs 3 tiles in between)`;
    if (happiness(w, s, plan.foreign) <= w.book.define("VERY_UNHAPPY_THRESHOLD")) return "your people are too unhappy";
    return null;
  }

  private found(unit: Unit, site: Site, tile: number): void {
    const { w, s, g } = this;
    const capital = s.cities.length === 0;
    const population = 1 + policySum(w, s, "NewCityExtraPopulation");
    const faiths = noFaiths();
    const perCitizen = w.book.define("RELIGION_ATHEISM_PRESSURE_PER_POP");
    faiths.none = perCitizen * population;
    // New cities know your pantheon, but not your religion.
    if (s.religion.pantheon && !s.religion.founded) faiths.pantheon = perCitizen * population * 2;
    const city: City = { ...newCity(site.id, site.name, tile, s.turn, population), capital, faiths };
    if (capital) {
      for (const row of w.book.rows("Civilization_FreeBuildingClasses", "CivilizationType", w.header.civilization)) {
        const building = w.buildings.get(String(row.BuildingClassType));
        if (building) city.buildings.push(String(building.Type));
      }
    }
    g.remove(unit);
    s.cities.push(city);
    s.mapVersion++;
    g.countCities();
    for (const i of w.grid.within(tile, 1)) if (s.foreignOwners[i] === undefined) s.owners[i] ??= city.id;
    // Founding removes whatever grew on the tile.
    (s.tiles[tile] ??= {}).cleared = true;
    g.note("do", `Found ${site.name} at ${g.at(tile)}`, { tile, city: site.id });
    for (let n = num(w.trait, "ExtraFoundedCityTerritoryClaimRange"); n > 0; n--) {
      const next = nextBorderTile(w, s, city);
      if (next === null) break;
      s.owners[next] = city.id;
    }
    g.freeBuildings(city);
  }

  private adoptPolicies(): void {
    const { w, s, plan, g } = this;
    g.payOwedCulture();
    if (s.cities.length === 0) return;
    for (let cost = policyCost(w, s); s.freePolicyPicks > 0 || s.culture >= cost; cost = policyCost(w, s)) {
      const wanted = plan.policies.flatMap((goal) => policyChain(w, s.policies, goal));
      const next = wanted.find((policy) => {
        const problem = policyBlocker(w, s, policy);
        if (problem) g.warn(`${w.book.name("Policies", policy)} is postponed: ${problem}`);
        return !problem;
      });
      if (!next) {
        g.warn(wanted.length > 0 ? "A policy is available, but none on your list can be adopted yet" : "A policy is available, but none is planned");
        return;
      }
      const free = s.freePolicyPicks > 0;
      if (free) {
        s.freePolicyPicks--;
        s.freePolicies++;
      } else s.culture -= cost;
      this.adopt(next);
      g.note("do", `Adopt ${w.book.name("Policies", next)}${free ? " for free" : ""}`);
      this.finishBranch(next);
    }
  }

  private finishBranch(policy: string): void {
    const { w, s, g } = this;
    const type = str(w.book.get("Policies", policy), "PolicyBranchType");
    if (!type) return;
    const finisher = str(w.book.get("PolicyBranchTypes", type), "FreeFinishingPolicy");
    if (!finisher || s.policies.includes(finisher)) return;
    const members = w.book.rows("Policies", "PolicyBranchType", type).filter((row) => row.Type !== finisher);
    if (!members.every((row) => s.policies.includes(String(row.Type)))) return;
    s.freePolicies++;
    this.adopt(finisher);
    g.note("done", `${w.book.name("PolicyBranchTypes", type)} completed`);
  }

  private adopt(policy: string): void {
    const { w, s, g } = this;
    const { book } = w;
    const row = book.get("Policies", policy);
    s.policies.push(policy);
    const capital = g.capital ?? s.cities[0]!;
    for (const free of book.rows("Policy_FreeUnitClasses", "PolicyType", policy)) {
      const unit = w.units.get(String(free.UnitClassType));
      for (let n = 1; unit && n <= num(free, "Count"); n++) this.freeUnit(`policy:${policy}#${n}`, String(unit.Type), capital);
    }
    for (const r of book.rows("Policy_FreePromotions", "PolicyType", policy)) for (const unit of s.units) g.grantIfValid(unit, String(r.PromotionType));
    if (num(row, "GoldenAgeTurns") > 0) g.startGoldenAge(num(row, "GoldenAgeTurns"));
    s.freeCulture += num(row, "NumCitiesFreeCultureBuilding");
    s.freeFood += num(row, "NumCitiesFreeFoodBuilding");
    s.freePeople += num(row, "NumFreeGreatPeople");
    s.freeTechs += num(row, "NumFreeTechs");
    for (const city of s.cities) g.freeBuildings(city);
  }

  private freeUnit(id: string, type: string, city: City): void {
    const { w, s, g } = this;
    if (w.book.get("Units", type).Class === "UNITCLASS_PROPHET") s.religion.prophets++;
    g.addUnit(id, type, city);
  }

  private freeTechs(): void {
    const { w, s, g } = this;
    while (s.freeTechs > 0) {
      const tech = this.nextResearch();
      if (!tech) {
        g.warn("You can choose a free technology, but none is planned");
        return;
      }
      s.freeTechs--;
      g.learn(tech);
      g.note("do", `Choose ${w.book.name("Technologies", tech)} as your free technology`);
    }
  }

  private purchases(): void {
    const { w, s, g } = this;
    for (const city of s.cities) {
      if (city.puppet) continue;
      for (const item of g.site(city.id)?.queue ?? []) {
        if ((!item.buy && !item.faith) || city.boughtThisTurn || (!item.repeat && city.made[item.id])) continue;
        const here = { tile: city.tile, city: city.id };
        if (item.faith) {
          if (blocker(w, s, city, item.kind, item.type, true)) continue;
          const price = faithPrice(w, s, city, item.kind, item.type);
          if (typeof price !== "number" || s.faith < price) continue;
          s.faith -= price;
          const row = itemRow(w, item.kind, item.type);
          if (row.Special === "SPECIALUNIT_PEOPLE") s.boughtWithFaith[String(row.Class)] = (s.boughtWithFaith[String(row.Class)] ?? 0) + 1;
          if (row.Class === "UNITCLASS_PROPHET") s.religion.prophets++;
          g.note("do", `Buy ${this.itemName(item)} in ${city.name} for ${price} faith`, here);
        } else {
          const cost = purchaseCost(w, s, item.kind, item.type);
          if (cost === null) g.warn(`${this.itemName(item)} cannot be bought with gold`, { city: city.id });
          if (cost === null || s.gold100 < cost * 100 || blocker(w, s, city, item.kind, item.type)) continue;
          s.gold100 -= cost * 100;
          g.note("do", `Buy ${this.itemName(item)} in ${city.name} for ${cost} gold`, here);
        }
        city.boughtThisTurn = true;
        this.complete(city, item);
      }
    }
  }

  private itemName(item: QueueItem): string {
    return this.w.book.name(item.kind === "unit" ? "Units" : "Buildings", item.type);
  }

  private chooseProduction(city: City): void {
    const { w, s, g } = this;
    if (city.puppet || !g.site(city.id)) {
      city.current = this.ownChoice(city);
      return;
    }
    const queue = g.site(city.id)!.queue;
    let current: QueueItem | null = null;
    let waiting: { item: QueueItem; why: string } | null = null;
    for (const item of queue) {
      if (item.buy || item.faith || (!item.repeat && city.made[item.id])) continue;
      // Nothing to wait for: the city got it for free, or captured it with the building.
      if (item.kind === "building" && city.buildings.includes(item.type)) continue;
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
      g.warn(`${city.name}: ${this.itemName(waiting.item)} must wait (${waiting.why}), so the city ${instead}`, here, `wait ${city.id} ${waiting.item.id}`);
    } else if (!current && this.lastBuilding.get(city.id) !== null) {
      g.note("warning", `${city.name} has nothing to build`, here);
    }
    city.current = current?.id ?? null;
    const label = current && `${current.id}/${city.made[current.id] ?? 0}`;
    if (current && this.lastBuilding.get(city.id) !== label) {
      g.note("do", `${city.name}: build ${this.itemName(current)}`, here);
    }
    this.lastBuilding.set(city.id, label);
  }

  /** Captured cities have no queue of yours: a courthouse first, then the cheapest building. */
  private ownChoice(city: City): string | null {
    const { w, s } = this;
    if (city.current && !blocker(w, s, { ...city, puppet: false }, "building", city.current.slice(AUTO.length))) return city.current;
    const options = [...w.buildings.values()]
      .filter((row) => num(row, "Cost") > 0 && !wonderKind(w, String(row.Type)))
      .filter((row) => num(row, "NoOccupiedUnhappiness") === 0 || city.occupied === true)
      .filter((row) => !blocker(w, s, { ...city, puppet: false }, "building", String(row.Type)));
    const courthouse = options.find((row) => num(row, "NoOccupiedUnhappiness") === 1);
    const best = courthouse ?? options.sort((a, b) => num(a, "Cost") - num(b, "Cost"))[0];
    return best ? AUTO + String(best.Type) : null;
  }

  private nextResearch(): string | null {
    for (const goal of this.plan.research) {
      const next = nextStep(this.w, this.s.techs, goal);
      if (next) return next;
    }
    return null;
  }

  private chooseResearch(): string | null {
    const { w, s, g } = this;
    if (s.cities.length === 0) return null;
    const next = this.nextResearch();
    if (!next) g.warn("No research is planned from here on");
    else if (next !== this.lastResearch) g.note("do", `Research ${w.book.name("Technologies", next)}`);
    this.lastResearch = next;
    return next;
  }

  // ---- What the turn produces ---------------------------------------------------------------

  private yields = new Map<string, CityYields>();
  private trade: TradeIncome = { routes: [], cities: new Map() };

  private report(happy: number, research: string | null): Report {
    const { w, s, plan } = this;
    const { book } = w;
    this.yields = new Map(s.cities.map((city) => [city.id, cityYields(w, s, city, happy)]));
    this.trade = tradeIncome(w, s, plan.foreign, this.yields);
    for (const [id, extra] of this.trade.cities) this.yields.get(id)!.extra100 = extra;
    const total = (index: number) => s.cities.reduce((sum, city) => sum + yield100(this.yields.get(city.id)!, city, index), 0);
    // Morocco gains from every player it trades with.
    const partners = new Set(s.routes.filter((r) => r.kind === "gold").map((r) => r.to)).size;
    const perPartner = w.trait ? book.yieldsOf("Trait_YieldChangesPerTradePartner", { TraitType: String(w.trait.Type) }) : noYield();
    const founder = founderBenefits(w, s, plan.foreign);

    const gold100 = total(GOLD) + connectionIncome100(w, s) + (founder.gold + partners * perPartner[GOLD]!) * 100 - (buildingUpkeep(w, s) + unitUpkeep(w, s) + routeUpkeep(w, s)) * 100;
    let science = total(SCIENCE);
    if (happy >= 0) science += pct(science, policySum(w, s, "HappinessToScience"));
    // Debts are paid with science.
    science = Math.max(0, science + Math.min(0, s.gold100 + gold100));
    let culture = Math.trunc(total(CULTURE) / 100) + founder.culture + partners * perPartner[CULTURE]!;
    if (happy > 0) culture += pct(happy, policySum(w, s, "HappinessToCulture"));
    if (s.goldenAgeTurns > 0) culture += pct(culture, book.define("GOLDEN_AGE_CULTURE_MODIFIER"));
    const faith = Math.trunc(total(FAITH) / 100) + founder.faith;

    const cost = research ? techCost(w, s, research) : 0;
    const left100 = cost * 100 - (research ? (s.techProgress100[research] ?? 0) : 0) - s.scienceOverflow100;
    const links = connections(w, s);
    const { religion } = s;
    return {
      happiness: happy,
      goldPerTurn: gold100 / 100,
      sciencePerTurn: science / 100,
      culturePerTurn: culture,
      faithPerTurn: faith,
      faithGoal: !religion.pantheon ? pantheonCost(w, plan.religion.rivalPantheons) : prophetsCome(w, s) ? prophetCost(w, s) : null,
      tradeSlots: tradeSlots(w, s),
      tradeRoutes: this.trade.routes,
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
        const people: Report["cities"][number]["people"] = {};
        for (const { cls, rate100 } of peopleRates(w, s, city)) {
          people[cls] = { points: rate100 / 100, have: Math.trunc((city.people100[cls] ?? 0) / 100), needed: peopleThreshold(w, s, cls) };
        }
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
          faith: yield100(y, city, FAITH) / 100,
          connected: links.any.has(city.id),
          followers: followers(w, city.faiths, city.population),
          majority: majority(w, city.faiths, city.population),
          people,
          strength: Math.round(cityStrength(w, ownFortress(w, s, city)) / 100),
          building: item?.type ?? null,
          turnsLeft: item && rate > 0 ? Math.max(1, Math.ceil(left / rate)) : null,
        };
      }),
    };
  }

  private currentItem(city: City): QueueItem | null {
    if (city.current?.startsWith(AUTO)) return { id: city.current, kind: "building", type: city.current.slice(AUTO.length) };
    return this.g.site(city.id)?.queue.find((item) => item.id === city.current) ?? null;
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
    const { w, s, g, plan } = this;
    const happy = report.happiness;
    this.goldenAge(happy);
    for (const city of [...s.cities]) {
      let item = this.currentItem(city);
      const rate = this.production100(city, item, happy);
      // Cities finish one after the other, so an earlier one may have used the last iron or built the wonder.
      if (item && !city.puppet && !item.id.startsWith(AUTO) && blocker(w, s, city, item.kind, item.type)) item = null;
      const food = this.food100(city, item, happy);
      const culture = Math.trunc(yield100(this.yields.get(city.id)!, city, CULTURE) / 100);
      growPeople(g, city);
      this.grow(city, food);
      this.produce(city, item, rate);
      this.expand(city, culture);
      this.unrest(city);
    }
    s.gold100 += Math.round(report.goldPerTurn * 100);
    if (s.gold100 < 0) {
      s.gold100 = 0;
      g.warn("You run out of gold. This costs science, and the real game may disband units");
    }
    s.culture += report.culturePerTurn;
    s.cultureLog.push(report.culturePerTurn);
    s.scienceLog.push(Math.trunc(report.sciencePerTurn));
    this.study(report);
    s.faith += report.faithPerTurn;
    for (const text of growRivals(w, s, plan.foreign)) g.later(text);
    spreadPressure(w, s, plan.foreign);
    if (s.religion.founded) for (const id of [...s.cities.map((c) => c.id), ...Object.keys(s.foreign)]) reward(g, id);
    awaitProphet(g);
    rest(g);
    s.turn++;
  }

  /** Captured cities calm down turn by turn, and razed ones shrink until nothing is left. */
  private unrest(city: City): void {
    const { w, s, g } = this;
    if (city.resistance > 0) city.resistance--;
    if (!city.razing) return;
    city.population -= Math.trunc((100 + num(w.trait, "RazeSpeedModifier")) / 100);
    if (city.population > 0) return;
    s.cities = s.cities.filter((c) => c !== city);
    for (const key of Object.keys(s.owners)) if (s.owners[Number(key)] === city.id) delete s.owners[Number(key)];
    s.mapVersion++;
    g.later(`${city.name} is razed to the ground`, { tile: city.tile });
  }

  private goldenAge(happy: number): void {
    const { w, s, g } = this;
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
    s.goldenAgeTurns = goldenAgeLength(w, s, w.book.define("GOLDEN_AGE_LENGTH"));
    g.later("A golden age begins");
  }

  private grow(city: City, surplus100: number): void {
    const { w, g } = this;
    const here = { tile: city.tile, city: city.id };
    city.food100 += surplus100;
    const needed = growthThreshold(w, city.population) * 100;
    if (city.food100 >= needed) {
      city.food100 -= needed - pct(needed, foodKept(w, city));
      peopleBorn(w, city.faiths, city.population, 1);
      city.population++;
      g.later(`${city.name} grows to ${city.population}`, here);
    } else if (city.food100 < 0) {
      city.food100 = 0;
      if (city.population > 1) {
        city.population--;
        g.later(`${city.name} starves down to ${city.population}`, here);
      }
    }
  }

  private produce(city: City, item: QueueItem | null, rate: number): void {
    const { w, s, g } = this;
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
    // What exceeds the price of the finished item turns into gold.
    const extra = progress - needed;
    city.overflow100 = Math.min(extra, Math.max(needed, rate));
    s.gold100 += pct(extra - city.overflow100, w.book.define(item.kind === "unit" ? "MAXED_UNIT_GOLD_PERCENT" : "MAXED_BUILDING_GOLD_PERCENT"));
    delete city.progress[item.type];
    this.complete(city, item);
    g.later(`${city.name} finishes ${this.itemName(item)}`, { tile: city.tile, city: city.id });
  }

  private complete(city: City, item: QueueItem): void {
    const made = (city.made[item.id] ?? 0) + 1;
    city.made[item.id] = made;
    if (item.kind === "unit") this.g.addUnit(`${item.id}#${made}`, item.type, city);
    else {
      city.buildings.push(item.type);
      this.built(city, item.type);
    }
  }

  /** One-time effects of a new building. */
  private built(city: City, type: string): void {
    const { w, s, g } = this;
    const { book } = w;
    const row = book.get("Buildings", type);
    const version = (cls: string | null) => (cls ? str(w.buildings.get(cls), "Type") : null);
    const here = version(str(row, "FreeBuildingThisCity"));
    if (here) g.giveBuilding(city, here);
    const everywhere = version(str(row, "FreeBuilding"));
    if (everywhere) for (const c of s.cities) g.giveBuilding(c, everywhere);
    for (const r of book.rows("Building_FreeUnits", "BuildingType", type)) {
      const cls = String(book.get("Units", String(r.UnitType)).Class);
      const own = ownUnit(w, cls);
      for (let n = 1; own && n <= num(r, "NumUnits"); n++) this.freeUnit(`${type}#${n}`, own, city);
    }
    if (num(row, "AllowsWaterRoutes") === 1) s.mapVersion++;
    const promotion = str(row, "FreePromotion");
    if (promotion) for (const unit of s.units) g.grantIfValid(unit, promotion);
    if (str(row, "FreeGreatWork")) city.greatWorks.push(String(row.GreatWorkSlotType));
    if (city.capital && num(w.trait, "TechBoostFromCapitalScienceBuildings") === 1 && isScienceBuilding(w, type)) {
      // Half the price of a typical technology, more with the Porcelain Tower or Scientific Revolution.
      const percent = 50 + empireSum(w, s, "MedianTechPercentChange") + policySum(w, s, "MedianTechPercentChange");
      s.scienceOverflow100 += pct(medianTechCost(w, s), percent) * 100;
    }
    if (num(row, "InstantMilitaryIncrease") === 1) this.terracottaArmy(city, type);
    if (num(row, "GoldenAge") === 1) g.startGoldenAge(book.define("GOLDEN_AGE_LENGTH"));
    const people = num(row, "GlobalPopulationChange");
    if (people > 0) {
      for (const c of s.cities) {
        peopleBorn(w, c.faiths, c.population, people);
        c.population += people;
      }
    }
    s.freeTechs += num(row, "FreeTechs");
    s.freePolicyPicks += num(row, "FreePolicies");
    s.freePeople += num(row, "FreeGreatPeople");
  }

  /** One extra unit of every kind of land unit you have. */
  private terracottaArmy(city: City, source: string): void {
    const { w, s, g } = this;
    const kinds = new Set(
      s.units
        .map((u) => w.book.get("Units", u.type))
        .filter((row) => num(row, "Combat") > 0 && row.Domain === "DOMAIN_LAND")
        .map((row) => String(row.Type)),
    );
    for (const type of kinds) g.addUnit(`${source}:${type}`, type, city);
  }

  private expand(city: City, culture: number): void {
    const { w, s, g } = this;
    city.cultureStored += culture;
    const needed = borderThreshold(w, s, city);
    if (city.cultureStored < needed) return;
    const tile = nextBorderTile(w, s, city);
    if (tile === null) return;
    city.cultureStored -= needed;
    city.cultureLevel++;
    s.owners[tile] = city.id;
    g.later(`${city.name} claims ${g.at(tile)}`, { tile, city: city.id });
  }

  private study(report: Report): void {
    const { w, s, g } = this;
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
    g.learn(tech);
    s.scienceOverflow100 = progress - needed;
    g.later(`${w.book.name("Technologies", tech)} discovered`);
  }
}

/** Marks what a captured city chose by itself. */
const AUTO = "auto:";
const ownUnit = (w: World, cls: string): string | null => str(w.units.get(cls), "Type");

/** Korea counts every building whose own job is science. */
function isScienceBuilding(w: World, type: string): boolean {
  const { book } = w;
  if (num(book.get("Buildings", type), "Capital") === 1) return false;
  return ["Building_YieldChanges", "Building_YieldChangesPerPop", "Building_YieldChangesPerReligion", "Building_TechEnhancedYieldChanges", "Building_YieldModifiers"].some(
    (table) => book.yieldsOf(table, { BuildingType: type })[SCIENCE]! > 0,
  );
}

const BAKTUN = { start: -3112.3973, days: 144000, year: 365.242199 };

/** After Theology, the Maya choose a Great Person whenever a cycle of their calendar ends. */
function longCount(g: Game): void {
  const { w, s } = g;
  const tech = str(w.trait, "PrereqTech");
  if (num(w.trait, "MayaCalendarBonuses") !== 1 || (tech && !s.techs.includes(tech))) return;
  const cycle = (turn: number) => Math.max(0, Math.trunc(((gameYear(w, turn) - BAKTUN.start) * BAKTUN.year) / BAKTUN.days));
  if (s.turn === 0 || cycle(s.turn) === cycle(s.turn - 1)) return;
  s.freePeople++;
  g.note("done", "A cycle of the Maya calendar ends, which brings a free Great Person");
}

/** The calendar year of a turn. Early turns last decades, late ones months. */
export function gameYear(w: World, turn: number): number {
  let months = -4000 * 12;
  let left = turn;
  for (const row of w.book.rows("GameSpeed_Turns", "GameSpeedType", w.header.gameSpeed)) {
    const turns = Math.min(left, num(row, "TurnsPerIncrement"));
    months += turns * num(row, "MonthIncrement");
    left -= turns;
  }
  return Math.trunc(months / 12);
}
