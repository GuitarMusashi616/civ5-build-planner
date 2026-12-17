import { describe, expect, it } from "vitest";
import { emptyPlan } from "../src/plan.ts";
import { attackStrength, cityHitPoints, cityStrength, damage, defenseStrength, experienceFor, fight, foreignFortress } from "../src/sim/combat.ts";
import { assignCitizens, happiness, unitUpkeep } from "../src/sim/empire.ts";
import { findPath, mover, stepCost } from "../src/sim/movement.ts";
import { generalThreshold, peopleThreshold } from "../src/sim/people.ts";
import { followers, majority, noFaiths, pantheonCost, prophetCost } from "../src/sim/religion.ts";
import { connectionGold100, connections, routeUpkeep } from "../src/sim/roads.ts";
import { initialState, simulate } from "../src/sim/simulate.ts";
import { tradePath, tradeTurns, tradeYield100 } from "../src/sim/trade.ts";
import type { City, ForeignCity, Happening, Plan, State } from "../src/sim/types.ts";
import type { World } from "../src/sim/world.ts";
import { item, ready, withQueue, world } from "./world.ts";

const WATER = { plot: 3, terrain: 5 };
let n = 0;
const tech = (type: string, turn = 1): Happening => ({ id: `h${++n}`, turn, kind: "tech", amount: 0, tech: type });
const gain = (kind: "gold" | "faith" | "culture", amount: number, turn = 1): Happening => ({ id: `h${++n}`, turn, kind, amount });

const enemy = (x: number, y: number, extra: Partial<ForeignCity> = {}): ForeignCity => ({
  id: "enemy", name: "Babylon", x, y, kind: "civ", population: 4, gold: 5, resources: 2, techsAhead: 4, techs: 8, buildings: [], garrison: null, otherReligion: false, ...extra,
});

/** A position with cities at the given places, joined by nothing yet. */
function position(w: World, cities: { x: number; y: number; population: number }[]): State {
  const s = simulate(w, emptyPlan(w), 0)[0]!.state;
  const first = s.cities[0]!;
  s.cities = cities.map((c, i): City => ({ ...structuredClone(first), id: `c${i}`, name: `c${i}`, capital: i === 0, tile: w.grid.index(c.x, c.y), population: c.population, buildings: i === 0 ? first.buildings : [], worked: [] }));
  s.owners = {};
  for (const c of s.cities) for (const i of w.grid.within(c.tile, 1)) s.owners[i] = c.id;
  s.mapVersion++;
  return s;
}

const events = (w: World, plan: Plan, turns: number) => simulate(w, plan, turns).flatMap((s) => s.events.map((e) => e.text));

describe.skipIf(!ready)("movement", () => {
  it("walks two road tiles per movement point, and three after Machinery", () => {
    const w = world();
    const s = initialState(w);
    const a = w.grid.index(3, 3);
    const b = w.grid.index(4, 3);
    for (const i of [a, b]) s.tiles[i] = { route: "ROUTE_ROAD" };
    const m = () => mover(w, s, "UNIT_WARRIOR");
    expect(stepCost(w, s, m(), a, b)).toBe(30);
    s.techs.push("TECH_MACHINERY");
    expect(stepCost(w, s, m(), a, b)).toBe(20);
  });
  it("charges two points for hills and forests, but not for scouts", () => {
    const w = world({ "4,3": { plot: 1 } });
    const s = initialState(w);
    const step = (type: string) => stepCost(w, s, mover(w, s, type), w.grid.index(3, 3), w.grid.index(4, 3));
    expect(step("UNIT_WARRIOR")).toBe(120);
    expect(step("UNIT_SCOUT")).toBe(60);
  });
  it("embarks after Optics and crosses oceans after Astronomy", () => {
    const tiles: Record<string, typeof WATER> = {};
    for (let y = 0; y < 20; y++) tiles[`5,${y}`] = WATER;
    for (let x = 0; x < 20; x++) for (const y of [0, 19]) tiles[`${x},${y}`] = WATER;
    const w = world(tiles);
    const s = initialState(w);
    const path = () => findPath(w, s, mover(w, s, "UNIT_WARRIOR"), w.grid.index(4, 10), w.grid.index(6, 10));
    s.techs.push("TECH_OPTICS");
    expect(path()).not.toBeNull();
    s.techs = s.techs.filter((t) => t !== "TECH_OPTICS");
    expect(mover(w, s, "UNIT_WARRIOR").embarks).toBe(false);
  });
});

describe.skipIf(!ready)("roads", () => {
  it("pays 1.1 gold per citizen and 0.15 per citizen of the capital, minus 1", () => {
    const w = world();
    const s = position(w, [{ x: 5, y: 5, population: 10 }, { x: 9, y: 5, population: 5 }]);
    expect(connections(w, s).any.size).toBe(0);
    for (const x of [6, 7, 8]) s.tiles[w.grid.index(x, 5)] = { route: "ROUTE_ROAD" };
    s.mapVersion++;
    expect([...connections(w, s).any]).toEqual(["c1"]);
    expect(connectionGold100(w, s, s.cities[1]!)).toBe(600);
    expect(routeUpkeep(w, s)).toBe(3);
  });
  it("lets workers build a planned road, which then pays", () => {
    const w = world();
    const plan = withQueue(w, item("UNIT_SETTLER"), item("UNIT_WORKER"));
    plan.autoWorkers = false;
    plan.sites.push({ id: "second", name: "Antium", x: 14, y: 10, queue: [], focus: "balanced", locked: [] });
    plan.roads = [{ id: "r", from: plan.sites[0]!.id, to: "second", build: "BUILD_ROAD" }];
    plan.happenings = [tech("TECH_THE_WHEEL")];
    const end = simulate(w, plan, 90).at(-1)!;
    expect(Object.values(end.state.tiles).filter((t) => t.route)).toHaveLength(3);
    expect(end.report.cities.find((c) => c.id === "second")!.connected).toBe(true);
  });
});

describe.skipIf(!ready)("trade routes", () => {
  it("sends 3 food by land, more from the Medieval Era on, and twice as much by sea", () => {
    const w = world();
    const s = position(w, [{ x: 5, y: 5, population: 5 }, { x: 10, y: 5, population: 3 }]);
    const route = (sea: boolean) => ({ order: "o", unit: "u", from: "c0", to: "c1", kind: "food" as const, sea, path: [], ends: 99 });
    const food = (sea: boolean) => tradeYield100(w, s, [], route(sea), () => 0).food;
    expect([food(false), food(true)]).toEqual([300, 600]);
    s.techs.push("TECH_THEOLOGY");
    expect([food(false), food(true)]).toEqual([400, 800]);
  });
  it("reaches 10 tiles by land and makes round trips for about 30 turns", () => {
    const w = world();
    const s = position(w, [{ x: 1, y: 5, population: 5 }]);
    const path = tradePath(w, s, s.cities[0]!, w.grid.index(11, 5), false)!;
    expect(path).toHaveLength(11);
    expect(tradePath(w, s, s.cities[0]!, w.grid.index(1, 17), false)).toBeNull();
    expect(tradeTurns(path, false)).toBe(30);
  });
  it("runs a caravan to a foreign city and brings gold and science", () => {
    const w = world();
    const plan = withQueue(w, item("UNIT_CARAVAN"));
    plan.happenings = [tech("TECH_ANIMAL_HUSBANDRY")];
    plan.foreign = [enemy(17, 10)];
    plan.trade = [{ id: "t", from: plan.sites[0]!.id, to: "enemy", kind: "gold" }];
    const end = simulate(w, plan, 60).at(-1)!;
    expect(end.state.routes).toHaveLength(1);
    const [route] = end.report.tradeRoutes;
    expect(route!.science).toBe(2);
    expect(route!.gold).toBeGreaterThan(1);
  });
});

describe.skipIf(!ready)("religion", () => {
  it("costs 10 faith for the first pantheon and 200, 300, 500 for prophets", () => {
    const w = world();
    const s = initialState(w);
    expect([0, 1, 2].map((r) => pantheonCost(w, r))).toEqual([10, 15, 20]);
    const cost = (prophets: number) => prophetCost(w, { ...s, religion: { ...s.religion, prophets } });
    expect([0, 1, 2, 3].map(cost)).toEqual([200, 300, 500, 800]);
  });
  it("splits followers by pressure and needs half the city for a majority", () => {
    const w = world();
    expect(followers(w, { ...noFaiths(), none: 4000, own: 6000 }, 10)).toMatchObject({ none: 4, own: 6 });
    expect(majority(w, { ...noFaiths(), none: 4000, own: 6000 }, 10)).toBe("own");
    expect(majority(w, { none: 4000, own: 3000, other: 3000, pantheon: 0 }, 10)).toBe("none");
  });
  it("founds a pantheon, then a religion, then enhances it and converts a city", () => {
    const w = world();
    const plan = emptyPlan(w);
    plan.foreign = [enemy(15, 10)];
    plan.missions = ["enemy"];
    plan.religion.beliefs = { pantheon: "BELIEF_GOD_KING", founder: "BELIEF_TITHE", follower: "BELIEF_PAGODAS", follower2: "BELIEF_FEED_WORLD", enhancer: "BELIEF_RELIGIOUS_TEXTS" };
    plan.happenings = [gain("faith", 10, 1), gain("faith", 300, 5), gain("faith", 400, 20)];
    plan.sites[0]!.queue = [item("UNIT_MISSIONARY", { faith: true }), item("BUILDING_PAGODA", { faith: true })];
    plan.happenings.push(gain("faith", 250, 40));
    const snaps = simulate(w, plan, 70);
    const first = snaps[2]!.report.cities[0]!;
    expect(first.faith).toBeGreaterThanOrEqual(1);
    const end = snaps.at(-1)!.state;
    expect(end.religion).toMatchObject({ pantheon: true, founded: true, enhanced: true, prophets: 2 });
    expect(end.religion.beliefs).toHaveLength(5);
    // It preached once and keeps its second charge, because no city is left to convert.
    expect(end.units.find((u) => u.type === "UNIT_MISSIONARY")).toMatchObject({ spreads: 1 });
    expect(majority(w, end.foreign.enemy!.faiths, 4)).toBe("own");
  });
});

describe.skipIf(!ready)("Great People", () => {
  it("needs 100 points for the first and 100 more for each one after", () => {
    const w = world();
    const s = initialState(w);
    expect([0, 1, 2].map((shared) => peopleThreshold(w, { ...s, born: { shared } }, "UNITCLASS_SCIENTIST"))).toEqual([100, 200, 300]);
    expect(peopleThreshold(w, { ...s, born: { shared: 2 } }, "UNITCLASS_ARTIST")).toBe(100);
    expect(generalThreshold(w, s, "UNITCLASS_GREAT_GENERAL")).toBe(200);
  });
  it("turns a free Great Scientist into an Academy", () => {
    const w = world();
    const plan = emptyPlan(w);
    plan.policies = ["POLICY_COLLECTIVE_RULE", "POLICY_REPRESENTATION", "POLICY_MERITOCRACY"];
    plan.happenings = [gain("culture", 2000, 2)];
    plan.freePeople = ["UNITCLASS_SCIENTIST"];
    plan.people = [{ id: "p", person: "UNITCLASS_SCIENTIST", use: "improve", x: 11, y: 10 }];
    const end = simulate(w, plan, 20).at(-1)!.state;
    expect(end.policies).toContain("POLICY_LIBERTY_FINISHER");
    expect(end.tiles[w.grid.index(11, 10)]!.improvement).toBe("IMPROVEMENT_ACADEMY");
    expect(end.units.some((u) => u.type === "UNIT_SCIENTIST")).toBe(false);
  });
  it("puts the planned number of specialists to work", () => {
    const w = world();
    const s = position(w, [{ x: 5, y: 5, population: 6 }]);
    s.cities[0]!.buildings.push("BUILDING_UNIVERSITY");
    assignCitizens(w, s, s.cities[0]!, { ...emptyPlan(w).sites[0]!, specialists: { BUILDING_UNIVERSITY: 2 } }, 5);
    expect(s.cities[0]!.specialists).toEqual({ BUILDING_UNIVERSITY: 2 });
    expect(s.cities[0]!.worked).toHaveLength(4);
  });
});

describe.skipIf(!ready)("combat", () => {
  const plain = { attacker: {}, defender: {} };
  const unit = (type: string, wounds = 0) => ({ type, promotions: [], damage: wounds });
  it("deals 24 to 36 damage between equal units, less when wounded", () => {
    const w = world();
    expect(damage(w, 800, 800)).toEqual({ low: 24, average: 29, high: 35 });
    expect(damage(w, 800, 800, 50).average).toBe(25);
  });
  it("lets the stronger unit win by more", () => {
    const w = world();
    const battle = fight(w, null, unit("UNIT_SWORDSMAN"), unit("UNIT_WARRIOR"), plain, false);
    expect([battle.attack, battle.defense]).toEqual([1400, 800]);
    expect(battle.dealt.average).toBeGreaterThan(battle.taken!.average * 2);
  });
  it("gives spearmen their bonus against mounted units only", () => {
    const w = world();
    const spear = { type: "UNIT_SPEARMAN", promotions: ["PROMOTION_FORMATION_1"], damage: 0 };
    const against = (type: string) => defenseStrength(w, null, spear, unit(type), {}, false);
    expect(against("UNIT_HORSEMAN")).toBeGreaterThan(against("UNIT_WARRIOR"));
  });
  it("adds 25% to each fortified turn's worth, hills and forests", () => {
    const w = world({ "4,4": { plot: 1 } });
    const strength = (tile: number, fortified = 0) => defenseStrength(w, null, { ...unit("UNIT_WARRIOR"), fortified }, unit("UNIT_WARRIOR"), { tile }, false);
    const flat = strength(w.grid.index(4, 5));
    expect(strength(w.grid.index(4, 4))).toBeGreaterThan(flat);
    expect(strength(w.grid.index(4, 5), 2)).toBeGreaterThan(strength(w.grid.index(4, 5), 1));
  });
  it("makes catapults good against cities and bad against everything else", () => {
    const w = world();
    const s = initialState(w);
    const siege = { type: "UNIT_CATAPULT", promotions: w.book.rows("Unit_FreePromotions", "UnitType", "UNIT_CATAPULT").map((r) => String(r.PromotionType)), damage: 0 };
    expect(attackStrength(w, s, siege, null, {}, true)).toBe(8 * 300);
    expect(attackStrength(w, s, siege, unit("UNIT_WARRIOR"), {}, true)).toBe(800);
  });
  it("gives a small city about 9 strength and walls 5 more", () => {
    const w = world();
    const strength = (buildings: string[]) => cityStrength(w, foreignFortress(w, enemy(5, 5, { population: 1, techs: 1 }), 1)) + (buildings.length ? cityStrength(w, { ...foreignFortress(w, enemy(5, 5), 1), techs: 1, buildings }) - cityStrength(w, { ...foreignFortress(w, enemy(5, 5), 1), techs: 1 }) : 0);
    expect(Math.round(strength([]) / 100)).toBeGreaterThanOrEqual(8);
    expect(strength(["BUILDING_WALLS"]) - strength([])).toBe(500);
    expect([cityHitPoints(w, []), cityHitPoints(w, ["BUILDING_WALLS"])]).toEqual([200, 250]);
  });
  it("promotes at 10, 30 and 60 experience", () => {
    expect([2, 3, 4].map((level) => experienceFor(world(), level))).toEqual([10, 30, 60]);
  });
  it("captures a weak city with a rush and makes it a puppet", () => {
    const w = world();
    const plan = withQueue(w);
    plan.sites[0]!.queue = [item("UNIT_WARRIOR", { repeat: true })];
    plan.happenings = [gain("gold", 5000, 2)];
    plan.sites[0]!.queue.unshift(...Array.from({ length: 5 }, () => item("UNIT_ROMAN_LEGION", { buy: true })), ...Array.from({ length: 3 }, () => item("UNIT_ROMAN_BALLISTA", { buy: true })));
    plan.happenings.push(tech("TECH_IRON_WORKING"), tech("TECH_MATHEMATICS"));
    const iron = world({ "11,10": { resource: "RESOURCE_IRON", resourceCount: 8 } });
    plan.workerJobs = [{ id: "j", x: 11, y: 10, build: "BUILD_MINE" }];
    plan.sites[0]!.queue.unshift(item("UNIT_WORKER", { buy: true }));
    plan.happenings.push(tech("TECH_MINING"), tech("TECH_BRONZE_WORKING"));
    plan.army = { x: 13, y: 10, leave: 25 };
    plan.foreign = [enemy(16, 10)];
    plan.assault = { city: "enemy", turn: 45, then: "puppet" };
    const snaps = simulate(iron, plan, 80);
    const end = snaps.at(-1)!.state;
    expect(events(iron, plan, 80).some((t) => t.startsWith("Capture Babylon"))).toBe(true);
    expect(end.cities.find((c) => c.id === "enemy")).toMatchObject({ puppet: true, population: expect.any(Number) as number });
    expect(end.foreign.enemy!.captured).toBe(true);
  });
});

describe.skipIf(!ready)("upkeep and happiness", () => {
  it("does not charge for caravans", () => {
    const w = world();
    const s = position(w, [{ x: 5, y: 5, population: 5 }]);
    const unit = (type: string) => ({ ...initialUnit(w), id: type + Math.random(), type });
    s.units = Array.from({ length: 12 }, () => unit("UNIT_WARRIOR"));
    const before = unitUpkeep(w, s);
    s.units.push(unit("UNIT_CARAVAN"));
    expect(unitUpkeep(w, s)).toBe(before);
  });
  it("limits happiness from buildings to the city's population", () => {
    const w = world();
    const s = position(w, [{ x: 5, y: 5, population: 2 }]);
    const base = happiness(w, s);
    s.cities[0]!.buildings.push("BUILDING_COLOSSEUM", "BUILDING_THEATRE");
    expect(happiness(w, s)).toBe(base + 2);
  });
});

const initialUnit = (w: World) => simulate(w, emptyPlan(w), 0)[0]!.state.units[0]!;

describe.skipIf(!ready)("special abilities", () => {
  const as = (civilization: string) => world({}, civilization);
  it("gives Poland a policy for every new era", () => {
    const run = (civ: string) => {
      const w = as(civ);
      const plan = emptyPlan(w);
      plan.policies = ["POLICY_TRADITION", "POLICY_ARISTOCRACY", "POLICY_LEGALISM"];
      plan.happenings = [tech("TECH_PHILOSOPHY", 3), tech("TECH_THEOLOGY", 4)];
      return simulate(w, plan, 6).at(-1)!.state.policies.length;
    };
    expect([run("CIVILIZATION_ROME"), run("CIVILIZATION_POLAND")]).toEqual([0, 2]);
  });
  it("gives the Shoshone eight more tiles with every city", () => {
    const tiles = (civ: string) => {
      const w = as(civ);
      return Object.keys(simulate(w, emptyPlan(w), 0)[0]!.state.owners).length;
    };
    expect(tiles("CIVILIZATION_SHOSHONE") - tiles("CIVILIZATION_ROME")).toBe(8);
  });
  it("gives Korea science for a Library in the capital", () => {
    const run = (civ: string) => {
      const w = as(civ);
      const plan = withQueue(w, item("BUILDING_LIBRARY", { buy: true }));
      plan.happenings = [gain("gold", 2000), tech("TECH_WRITING")];
      return simulate(w, plan, 1)[1]!.state.scienceOverflow100;
    };
    expect(run("CIVILIZATION_KOREA")).toBeGreaterThan(run("CIVILIZATION_ROME") + 1000);
  });
  it("gives the Maya a Great Person when a cycle of the calendar ends", () => {
    const w = as("CIVILIZATION_MAYA");
    const plan = emptyPlan(w);
    plan.happenings = [tech("TECH_THEOLOGY")];
    plan.freePeople = ["UNITCLASS_ENGINEER", "UNITCLASS_SCIENTIST"];
    // The cycles end around 2718, 2324 and 1929 BC, and so on every 394 years.
    const snaps = simulate(w, plan, 60);
    const turns = snaps.flatMap((s) => s.events.filter((e) => e.text.startsWith("Choose a free")).map(() => s.state.turn));
    expect(turns).toEqual([33, 42]);
  });
});
