import { num, pct, str, Rulebook } from "./rulebook.ts";
import { eraIndex } from "./trade.ts";
import type { BeliefSlot, City, Faith, Faiths, ForeignCity, ReligionState, State } from "./types.ts";
import type { World } from "./world.ts";

const FAITHS: Faith[] = ["none", "pantheon", "own", "other"];
export const noFaiths = (): Faiths => ({ none: 0, pantheon: 0, own: 0, other: 0 });

/** A city on its first turn. */
export const newCity = (id: string, name: string, tile: number, founded: number, population: number): City => ({
  id, name, tile, capital: false, founded, population, food100: 0, overflow100: 0, progress: {}, buildings: [], free: [], cultureStored: 0, cultureLevel: 0,
  worked: [], made: {}, current: null, boughtThisTurn: false, specialists: {}, people100: {}, faiths: noFaiths(), damage: 0, resistance: 0, greatWorks: [],
});

export const noReligion = (): ReligionState => ({
  beliefs: [], pantheon: false, founded: false, enhanced: false, reformed: false, holyCity: null, prophets: 0, waiting: 1, converted: [],
});

// ---- Followers ----------------------------------------------------------------------------

/** Splits the citizens over the faiths by pressure: whole shares first, then the largest remainders. */
export function followers(w: World, faiths: Faiths, population: number): Faiths {
  const total = FAITHS.reduce((sum, f) => sum + faiths[f], 0);
  if (total <= 0) return { ...noFaiths(), none: population };
  const share = Math.max(1, Math.trunc(total / population));
  const out = noFaiths();
  const rest = noFaiths();
  let left = population;
  for (const f of FAITHS) {
    out[f] = Math.trunc(faiths[f] / share);
    rest[f] = faiths[f] - out[f] * share;
    left -= out[f];
  }
  for (; left > 0; left--) {
    let best: Faith | null = null;
    for (const f of FAITHS) if (rest[f] > (best ? rest[best] : 0)) best = f;
    if (!best) break;
    out[best]++;
    rest[best] = 0;
  }
  return out;
}

/** The faith at least half the city follows. Without one, no belief has any effect there. */
export function majority(w: World, faiths: Faiths, population: number): Faith {
  const count = followers(w, faiths, population);
  const total = FAITHS.reduce((sum, f) => sum + count[f], 0);
  let best: Faith = "none";
  for (const f of FAITHS) {
    if (count[f] > count[best] || (count[f] === count[best] && faiths[f] > faiths[best])) best = f;
  }
  return count[best] * 2 >= total ? best : "none";
}

export function addPressure(faiths: Faiths, faith: Faith, amount: number): void {
  faiths[faith] += amount;
  // A real religion pushes a pantheon aside.
  if (faith === "own" || faith === "other") faiths.pantheon = Math.max(0, faiths.pantheon - amount);
}

/** New citizens follow whatever the city already follows. */
export function peopleBorn(w: World, faiths: Faiths, populationBefore: number, count: number): void {
  addPressure(faiths, majority(w, faiths, populationBefore), count * w.book.define("RELIGION_ATHEISM_PRESSURE_PER_POP"));
}

/** A prophet wipes out every other religion in the city; a missionary only adds its own. */
export function spreadTo(w: World, s: State, faiths: Faiths, prophet: boolean, retained = 0): void {
  const { book } = w;
  const strength = num(book.get("Units", prophet ? "UNIT_PROPHET" : "UNIT_MISSIONARY"), "ReligiousStrength") * book.define("RELIGION_MISSIONARY_PRESSURE_MULTIPLIER");
  const amount = pct(strength, 100 + beliefSum(w, s.religion.beliefs, prophet ? "ProphetStrengthModifier" : "MissionaryStrengthModifier"));
  if (prophet) {
    faiths.other = retained;
    faiths.pantheon = 0;
    faiths.own += amount;
  } else {
    addPressure(faiths, "own", amount);
    faiths.other = Math.max(0, faiths.other - pct(amount, beliefSum(w, s.religion.beliefs, "OtherReligionPressureErosion")));
  }
}

// ---- Beliefs ------------------------------------------------------------------------------

export const beliefSum = (w: World, beliefs: readonly string[], column: string): number =>
  beliefs.reduce((sum, b) => sum + num(w.book.get("Beliefs", b), column), 0);

/** Beliefs at work in this city. */
export function cityBeliefs(w: World, s: State, city: City): readonly string[] {
  if (s.religion.beliefs.length === 0) return [];
  const faith = majority(w, city.faiths, city.population);
  const pantheon = s.religion.beliefs[0]!;
  if (faith === "pantheon") return [pantheon];
  if (faith === "own") return s.religion.beliefs;
  return [];
}

const SLOT_COLUMN: Record<BeliefSlot, string[]> = {
  pantheon: ["Pantheon"],
  founder: ["Founder"],
  follower: ["Follower"],
  follower2: ["Follower"],
  enhancer: ["Enhancer"],
  bonus: ["Founder", "Follower", "Enhancer", "Pantheon"],
  reformation: ["Reformation"],
};

export const beliefsFor = (book: Rulebook, slot: BeliefSlot): string[] =>
  book.table("Beliefs").filter((row) => SLOT_COLUMN[slot].some((column) => num(row, column) === 1)).map((row) => String(row.Type));

// ---- Costs --------------------------------------------------------------------------------

export function pantheonCost(w: World, rivals: number): number {
  const speed = num(w.speed, "TrainPercent");
  return pct(w.book.define("RELIGION_MIN_FAITH_FIRST_PANTHEON"), speed) + rivals * pct(w.book.define("RELIGION_GAME_FAITH_DELTA_NEXT_PANTHEON"), speed);
}

export function prophetCost(w: World, s: State, forSpeed = true): number {
  const { book } = w;
  let cost = book.define("RELIGION_MIN_FAITH_FIRST_PROPHET");
  for (let n = 1; n <= s.religion.prophets; n++) cost += book.define("RELIGION_FAITH_DELTA_NEXT_PROPHET") * n;
  if (s.religion.founded) cost = pct(cost, 100 + beliefSum(w, s.religion.beliefs, "ProphetCostModifier"));
  return forSpeed ? pct(cost, num(w.speed, "TrainPercent")) : cost;
}

const industrial = (w: World) => num(w.book.get("Eras", "ERA_INDUSTRIAL"), "ID");
export const prophetsCome = (w: World, s: State) => eraIndex(w, s) < industrial(w);

/** Faith price of a unit or building here, or why it cannot be had. */
export function faithPrice(w: World, s: State, city: City, kind: "unit" | "building", type: string): number | string {
  const { book } = w;
  const row = book.get(kind === "unit" ? "Units" : "Buildings", type);
  const faith = majority(w, city.faiths, city.population);
  if (city.puppet) return "puppets cannot buy anything";
  if (faith !== "own") return faith === "other" ? "the city follows another religion" : "the city must follow your religion";
  const beliefs = s.religion.beliefs;
  const era = eraIndex(w, s);
  const multiplier = num(book.table("Eras").find((r) => num(r, "ID") === era), "FaithCostMultiplier");
  const speed = (cost: number) => {
    const full = pct(cost, num(w.speed, "TrainPercent"));
    const round = book.define("GOLD_PURCHASE_VISIBLE_DIVISOR");
    return Math.trunc(full / round) * round;
  };
  if (kind === "building") {
    const cls = String(row.BuildingClass);
    if (num(row, "FaithCost") <= 0) return "cannot be bought with faith";
    if (!beliefs.some((b) => book.rows("Belief_BuildingClassFaithPurchase", "BeliefType", b).some((r) => r.BuildingClassType === cls))) {
      return "none of your beliefs allow it";
    }
    return speed(pct(num(row, "FaithCost"), multiplier));
  }
  const cls = String(row.Class);
  if (row.Special === "SPECIALUNIT_PEOPLE") {
    if (era < industrial(w)) return "needs the Industrial Era";
    if (cls === "UNITCLASS_PROPHET") return speed(prophetCost(w, s, false));
    const branch = PEOPLE_BRANCH[cls];
    if (beliefSum(w, beliefs, "FaithPurchaseAllGreatPeople") === 0 && !(branch && branchDone(w, s, branch))) {
      return `needs ${branch ? book.name("PolicyBranchTypes", branch) : "a belief"} completed`;
    }
    const n = s.boughtWithFaith[cls] ?? 0;
    let cost = book.define("RELIGION_MIN_FAITH_FIRST_GREAT_PERSON");
    for (let k = 1; k <= n; k++) cost += book.define("RELIGION_FAITH_DELTA_NEXT_GREAT_PERSON") * k;
    return speed(cost);
  }
  if (num(row, "FaithCost") <= 0) return "cannot be bought with faith";
  if (num(row, "RequiresEnhancedReligion") === 1 && !s.religion.enhanced) return "needs an enhanced religion";
  let cost = pct(num(row, "FaithCost"), multiplier);
  if (num(row, "SpreadReligion") === 1 || num(row, "RemoveHeresy") === 1) {
    cost = pct(cost, 100 + s.policies.reduce((sum, p) => sum + num(book.get("Policies", p), "FaithCostModifier"), 0));
    cost = pct(cost, 100 + beliefSum(w, beliefs, "MissionaryCostModifier"));
  } else {
    const tech = str(row, "PrereqTech");
    const eraType = tech ? String(book.get("Technologies", tech).Era) : "ERA_ANCIENT";
    if (!beliefs.some((b) => book.rows("Belief_EraFaithUnitPurchase", "BeliefType", b).some((r) => r.EraType === eraType))) return "none of your beliefs allow it";
  }
  return speed(cost);
}

export const PEOPLE_BRANCH: Record<string, string> = {
  UNITCLASS_WRITER: "POLICY_BRANCH_AESTHETICS",
  UNITCLASS_ARTIST: "POLICY_BRANCH_AESTHETICS",
  UNITCLASS_MUSICIAN: "POLICY_BRANCH_AESTHETICS",
  UNITCLASS_SCIENTIST: "POLICY_BRANCH_RATIONALISM",
  UNITCLASS_MERCHANT: "POLICY_BRANCH_COMMERCE",
  UNITCLASS_ENGINEER: "POLICY_BRANCH_TRADITION",
  UNITCLASS_GREAT_GENERAL: "POLICY_BRANCH_HONOR",
  UNITCLASS_GREAT_ADMIRAL: "POLICY_BRANCH_EXPLORATION",
};

export function branchDone(w: World, s: State, branch: string): boolean {
  const finisher = str(w.book.get("PolicyBranchTypes", branch), "FreeFinishingPolicy");
  return finisher !== null && s.policies.includes(finisher);
}

// ---- Every turn -----------------------------------------------------------------------------

interface Place {
  id: string;
  tile: number;
  faiths: Faiths;
  population: number;
  majority: Faith;
  pressureModifier: number;
}

/** Cities press their religion on others within 10 tiles and along trade routes. */
export function spreadPressure(w: World, s: State, foreign: readonly ForeignCity[]): void {
  const { book, grid } = w;
  const places: Place[] = s.cities.map((c) => ({
    id: c.id, tile: c.tile, faiths: c.faiths, population: c.population, majority: majority(w, c.faiths, c.population),
    pressureModifier: c.buildings.reduce((sum, b) => sum + num(book.get("Buildings", b), "ReligiousPressureModifier"), 0),
  }));
  for (const f of foreign) {
    const there = s.foreign[f.id];
    if (!there || there.captured) continue;
    places.push({ id: f.id, tile: grid.index(f.x, f.y), faiths: there.faiths, population: there.population, majority: majority(w, there.faiths, there.population), pressureModifier: 0 });
  }
  const base = num(w.speed, "ReligiousPressureAdjacentCity");
  const beliefs = s.religion.beliefs;
  const doubled = beliefs.some((b) => { const tech = str(book.get("Beliefs", b), "SpreadModifierDoublingTech"); return tech !== null && s.techs.includes(tech); });
  const strength = beliefSum(w, beliefs, "SpreadStrengthModifier") * (doubled ? 2 : 1);
  const reach = book.define("RELIGION_ADJACENT_CITY_DISTANCE");
  const ownReach = pct(reach, 100 + beliefSum(w, beliefs, "SpreadDistanceModifier"));
  for (const to of places) {
    if (to.id === s.religion.holyCity) to.faiths.own += base * book.define("RELIGION_PER_TURN_FOUNDING_CITY_PRESSURE");
    for (const from of places) {
      if (from === to || (from.majority !== "own" && from.majority !== "other")) continue;
      const own = from.majority === "own";
      const trades = s.routes.filter((r) => (r.from === from.id && r.to === to.id) || (r.from === to.id && r.to === from.id));
      if (grid.distance(from.tile, to.tile) > (own ? ownReach : reach) && trades.length === 0) continue;
      let pressure = base;
      if (trades.some((r) => r.from === from.id)) pressure = pct(pressure, 100 + num(w.trait, "TradeReligionModifier"));
      if (own) pressure = pct(pressure, 100 + strength);
      addPressure(to.faiths, from.majority, pct(pressure, 100 + from.pressureModifier));
    }
  }
}

/** What founding a religion brings you, apart from effects inside cities. */
export function founderBenefits(w: World, s: State, foreign: readonly ForeignCity[]) {
  const out = { gold: 0, happiness: 0, science: 0, culture: 0, faith: 0 };
  const { religion } = s;
  if (!religion.founded) return out;
  const { book } = w;
  let following = 0;
  let people = 0;
  let abroad = 0;
  let abroadCities = 0;
  let others = 0;
  for (const c of s.cities) {
    people += followers(w, c.faiths, c.population).own;
    if (majority(w, c.faiths, c.population) === "own") following++;
  }
  for (const f of foreign) {
    const there = s.foreign[f.id];
    if (!there || there.captured) continue;
    const count = followers(w, there.faiths, there.population);
    people += count.own;
    abroad += count.own;
    if (majority(w, there.faiths, there.population) === "own") {
      following++;
      abroadCities++;
    }
    others += count.other;
  }
  for (const b of religion.beliefs) {
    const row = book.get("Beliefs", b);
    out.gold += following * num(row, "GoldPerFollowingCity");
    if (num(row, "GoldPerXFollowers") > 0) out.gold += Math.trunc(people / num(row, "GoldPerXFollowers"));
    out.happiness += Math.trunc(following * num(row, "HappinessPerFollowingCity"));
    if (num(row, "HappinessPerXPeacefulForeignFollowers") > 0) out.happiness += Math.trunc(abroad / num(row, "HappinessPerXPeacefulForeignFollowers"));
    for (const r of book.rows("Belief_YieldChangePerForeignCity", "BeliefType", b)) if (r.YieldType === "YIELD_FAITH") out.faith += abroadCities * num(r, "Yield");
    for (const r of book.rows("Belief_YieldChangePerXForeignFollowers", "BeliefType", b)) {
      if (r.YieldType === "YIELD_CULTURE" && num(r, "ForeignFollowers") > 0) out.culture += Math.trunc(abroad / num(r, "ForeignFollowers"));
    }
  }
  return out;
}

/** Interfaith Dialogue: science when a missionary or prophet speaks to followers of other religions. */
export const dialogueScience = (w: World, s: State, count: Faiths): number => beliefSum(w, s.religion.beliefs, "SciencePerOtherReligionFollower") * count.other;
