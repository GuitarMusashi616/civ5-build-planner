import type { Game } from "./game.ts";
import { followers, majority, addPressure, beliefSum, dialogueScience, pantheonCost, prophetCost, prophetsCome, spreadTo } from "./religion.ts";
import { num, pct } from "./rulebook.ts";
import type { BeliefSlot, City, Faiths, Unit } from "./types.ts";

// ---- Pantheon and beliefs -----------------------------------------------------------------------

/** Takes the pantheon as soon as there is enough faith, and later the reformation belief. */
export function chooseBeliefs(g: Game): void {
  const { w, s, plan } = g;
  const { religion } = s;
  if (!religion.pantheon && s.cities.length > 0) {
    const cost = pantheonCost(w, plan.religion.rivalPantheons);
    if (s.faith >= cost) {
      const belief = plan.religion.beliefs.pantheon;
      if (!belief) g.warn("You can found a pantheon, but no belief is planned");
      else {
        s.faith -= cost;
        religion.pantheon = true;
        religion.beliefs.push(belief);
        for (const city of s.cities) addPressure(city.faiths, "pantheon", w.book.define("RELIGION_ATHEISM_PRESSURE_PER_POP") * city.population * 2);
        g.note("do", `Found a pantheon: ${beliefName(g, belief)}`);
      }
    }
  }
  if (religion.founded && !religion.reformed && s.policies.some((p) => num(w.book.get("Policies", p), "AddReformationBelief") === 1)) {
    if (take(g, ["reformation"])) religion.reformed = true;
  }
}

const beliefName = (g: Game, belief: string) => g.w.book.rules.text[String(g.w.book.get("Beliefs", belief).ShortDescription)] ?? g.w.book.name("Beliefs", belief);

/** Adds the planned beliefs for these slots. A slot without a plan is reported and left empty. */
function take(g: Game, slots: BeliefSlot[]): boolean {
  const { religion } = g.s;
  let any = false;
  for (const slot of slots) {
    const belief = g.plan.religion.beliefs[slot];
    if (!belief || religion.beliefs.includes(belief)) {
      g.warn(`No ${slot.replace(/2$/, "")} belief is planned`, {}, `belief ${slot}`);
      continue;
    }
    religion.beliefs.push(belief);
    any = true;
    g.note("do", `Choose the belief ${beliefName(g, belief)}`);
  }
  return any;
}

// ---- Prophets and missionaries --------------------------------------------------------------------

/** Founds the religion with a prophet standing in one of your cities. Returns true once the prophet is used up. */
export function found(g: Game, unit: Unit, city: City): boolean {
  const { w, s, plan } = g;
  const { religion } = s;
  const fresh = !religion.pantheon;
  religion.founded = true;
  religion.pantheon = true;
  religion.holyCity = city.id;
  g.note("do", `Found your religion in ${city.name}`, { tile: city.tile, city: city.id });
  if (fresh) take(g, ["pantheon"]);
  const extra: BeliefSlot[] = num(w.trait, "BonusReligiousBelief") === 1 ? ["bonus"] : [];
  take(g, ["founder", "follower", ...extra]);
  city.faiths.own += w.book.define("RELIGION_INITIAL_FOUNDING_CITY_PRESSURE") * city.population;
  if (plan.religion.beliefs.enhancer === undefined) g.warn("Plan follower and enhancer beliefs for your second prophet", {}, "enhance plan");
  g.remove(unit);
  return true;
}

export function enhance(g: Game, unit: Unit, city: City): boolean {
  const { religion } = g.s;
  religion.enhanced = true;
  g.note("do", `Enhance your religion in ${city.name}`, { tile: city.tile, city: city.id });
  take(g, ["follower2", "enhancer"]);
  g.remove(unit);
  return true;
}

interface Target {
  id: string;
  name: string;
  tile: number;
  faiths: Faiths;
  population: number;
}

/** Cities to convert: the planned ones first, then any of your own that do not follow you yet. */
function targets(g: Game): Target[] {
  const { w, s, plan } = g;
  const out: Target[] = [];
  const add = (id: string) => {
    if (out.some((t) => t.id === id)) return;
    const city = g.city(id);
    const other = s.foreign[id];
    const place = g.place(id);
    if (!place) return;
    const found = city ?? (other && !other.captured ? other : null);
    if (found && majority(w, found.faiths, found.population) !== "own") out.push({ id, ...place, faiths: found.faiths, population: found.population });
  };
  for (const id of plan.missions) add(id);
  for (const city of s.cities) add(city.id);
  return out;
}

/** Walks to the city and preaches there. Works from the city itself or any tile next to it. */
export function preach(g: Game, unit: Unit, id?: string): void {
  const { w, s } = g;
  const list = targets(g);
  const taken = new Set(s.units.flatMap((u) => (u !== unit && u.goal !== null && u.spreads > 0 ? [u.goal] : [])));
  const reserved = (t: Target) => [t.tile, ...w.grid.neighbors(t.tile)].some((i) => taken.has(i));
  const target = list.find((t) => t.id === id) ?? list.find((t) => !reserved(t)) ?? list[0];
  if (!target) {
    g.warn(`${g.unitName(unit)} has no city left to convert`, { tile: unit.tile }, `idle ${unit.id}`);
    return;
  }
  if (w.grid.distance(unit.tile, target.tile) > 1) {
    const spot = [...w.grid.neighbors(target.tile)].sort((a, b) => w.grid.distance(unit.tile, a) - w.grid.distance(unit.tile, b)).find((i) => w.grid.tile(i).plot !== "water" && w.grid.tile(i).plot !== "mountain");
    const left = g.travel(unit, spot ?? target.tile, ` to convert ${target.name}`);
    if (left === null) g.warn(`${g.unitName(unit)} cannot reach ${target.name}`, { tile: target.tile });
    if (!left || w.grid.distance(unit.tile, target.tile) > 1) return;
  }
  const prophet = w.book.get("Units", unit.type).Class === "UNITCLASS_PROPHET";
  const before = followers(w, target.faiths, target.population);
  const science = dialogueScience(w, s, before);
  if (science > 0) s.scienceOverflow100 += science * 100;
  // Unity of the Prophets is your own belief, so it never shields others from you.
  spreadTo(w, s, target.faiths, prophet);
  unit.spreads--;
  unit.goal = null;
  g.busy.add(unit.id);
  g.note("do", `${g.unitName(unit)} spreads your religion to ${target.name}`, { tile: target.tile });
  reward(g, target.id);
  if (unit.spreads <= 0) g.remove(unit);
}

/** Initiation Rites pays once for every city that comes to follow you. */
export function reward(g: Game, id: string): void {
  const { w, s } = g;
  const place = g.city(id) ?? s.foreign[id];
  if (!place || s.religion.converted.includes(id) || majority(w, place.faiths, place.population) !== "own") return;
  s.religion.converted.push(id);
  const gold = pct(beliefSum(w, s.religion.beliefs, "GoldPerFirstCityConversion"), num(w.speed, "GoldPercent"));
  if (gold > 0) s.gold100 += gold * 100;
}

/** Missionaries preach; inquisitors drive other religions out of your cities. */
export function moveMissionaries(g: Game): void {
  const { w, s, plan } = g;
  for (const unit of [...s.units]) {
    const row = w.book.get("Units", unit.type);
    if (row.Class === "UNITCLASS_PROPHET" || (num(row, "SpreadReligion") !== 1 && num(row, "RemoveHeresy") !== 1)) continue;
    const order = plan.unitOrders[unit.id];
    if (order?.kind === "move") {
      if (s.turn >= order.leave) g.travel(unit, w.grid.index(order.x, order.y));
    } else if (num(row, "SpreadReligion") === 1) preach(g, unit);
    else {
      const city = s.cities.find((c) => followers(w, c.faiths, c.population).other > 0);
      if (!city) continue;
      const left = g.travel(unit, city.tile, ` to remove heresy in ${city.name}`);
      if (unit.tile !== city.tile || !left) continue;
      city.faiths.other = 0;
      g.note("do", `Remove heresy in ${city.name}`, { tile: city.tile, city: city.id });
      g.remove(unit);
    }
  }
}

// ---- End of the turn --------------------------------------------------------------------------------

/**
 * Once there is enough faith a prophet appears with a chance that grows every turn. The plan expects it on
 * the turn by which it is more likely than not.
 */
export function awaitProphet(g: Game): void {
  const { w, s } = g;
  const { religion } = s;
  if (!religion.pantheon || !prophetsCome(w, s)) return;
  const cost = prophetCost(w, s);
  if (s.faith < cost) {
    religion.waiting = 1;
    return;
  }
  const chance = Math.min(100, w.book.define("RELIGION_BASE_CHANCE_PROPHET_SPAWN") + (s.faith - cost));
  religion.waiting *= 1 - chance / 100;
  if (religion.waiting > 0.5) return;
  const city = g.city(religion.holyCity ?? "") ?? g.capital;
  const type = w.units.get("UNITCLASS_PROPHET")?.Type;
  if (!city || !type) return;
  religion.waiting = 1;
  religion.prophets++;
  s.faith = 0;
  g.addUnit(`prophet#${religion.prophets}`, String(type), city);
  g.later(`A Great Prophet appears in ${city.name} (the exact turn is random)`, { tile: city.tile, city: city.id });
}
