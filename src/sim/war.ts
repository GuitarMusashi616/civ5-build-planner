import {
  attackStrength, cityHitPoints, cityRepair, cityShot, cityStrength, damage, foreignFortress, justWar, UNIT_HP, type Field, type Fighter,
} from "./combat.ts";
import { canResearch, happiness, isMilitary } from "./empire.ts";
import type { Game } from "./game.ts";
import { canEnter, mover, POINT, roomFor } from "./movement.ts";
import { generalThreshold } from "./people.ts";
import { cityBeliefs, majority, newCity } from "./religion.ts";
import { num, pct, str } from "./rulebook.ts";
import { coastal, impassable } from "./tiles.ts";
import type { City, ForeignCity, Unit } from "./types.ts";

const fighter = (u: Unit): Fighter => ({ type: u.type, promotions: u.promotions, damage: u.damage, fortified: u.fortified });

/** Moves soldiers and ships: first those with their own orders, then the army towards its meeting point or target. */
export function moveArmy(g: Game): void {
  const { w, s, plan } = g;
  const troops: Unit[] = [];
  for (const unit of s.units) {
    const row = w.book.get("Units", unit.type);
    const general = row.Class === "UNITCLASS_GREAT_GENERAL" || row.Class === "UNITCLASS_GREAT_ADMIRAL";
    if (!isMilitary(w, unit) && !general) continue;
    const order = plan.unitOrders[unit.id];
    if (order?.kind === "move") {
      if (s.turn < order.leave) continue;
      const goal = w.grid.index(order.x, order.y);
      if (goal < 0 || unit.tile === goal) continue;
      const left = g.travel(unit, goal);
      if (left === null) g.warn(`${g.unitName(unit)} cannot reach ${g.at(goal)}`, { tile: goal }, `${unit.id} ${goal}`);
      else if (unit.tile === goal) g.note("done", `${g.unitName(unit)} arrives at ${g.at(goal)}`, { tile: goal });
      continue;
    }
    if (general && plan.people.some((o) => o.person === row.Class && o.use !== "keep")) continue;
    if (row.CombatClass !== "UNITCOMBAT_RECON" && row.Domain !== "DOMAIN_AIR") troops.push(unit);
  }
  const assault = plan.assault;
  const target = assault && plan.foreign.find((f) => f.id === assault.city);
  s.atWar = target !== undefined && target !== null && s.turn >= assault!.turn && !s.foreign[target.id]!.captured;
  if (plan.army && s.turn === plan.army.leave && troops.length > 0) {
    const counts = new Map<string, number>();
    for (const unit of troops) counts.set(g.unitName(unit), (counts.get(g.unitName(unit)) ?? 0) + 1);
    const army = [...counts].map(([name, n]) => `${n} ${name}`).join(", ");
    g.note("do", `The army sets off for ${g.at(w.grid.index(plan.army.x, plan.army.y))}: ${army}`, { tile: w.grid.index(plan.army.x, plan.army.y) });
  }
  if (s.atWar) attackCity(g, target!, troops);
  else if (plan.army && s.turn >= plan.army.leave) gather(g, w.grid.index(plan.army.x, plan.army.y), troops);
}

/** Every unit gets its own tile around the meeting point, the nearest ones first. */
function gather(g: Game, center: number, troops: readonly Unit[]): void {
  if (center < 0) return;
  const spots = assignSpots(g, troops, g.w.grid.within(center, 8));
  for (const unit of troops) {
    const spot = spots.get(unit);
    if (spot === undefined || unit.tile === spot) continue;
    const left = g.travel(unit, spot);
    if (left === null) g.warn(`${g.unitName(unit)} cannot reach ${g.at(spot)}`, { tile: spot }, `${unit.id} ${spot}`);
    else if (unit.tile === spot) g.note("done", `${g.unitName(unit)} arrives at ${g.at(spot)}`, { tile: spot });
  }
}

/**
 * Hands out tiles in the given order. Units are served oldest first, so nobody's spot changes when a new
 * one joins. Ships and soldiers look for different tiles; generals share a tile with a soldier.
 */
function assignSpots(g: Game, troops: readonly Unit[], tiles: readonly number[]): Map<Unit, number> {
  const { w, s } = g;
  const out = new Map<Unit, number>();
  const taken = { fighter: new Set<number>(), civilian: new Set<number>() };
  const strangers = s.units.filter((u) => !troops.includes(u));
  for (const unit of troops) {
    const kind = isMilitary(w, unit) ? "fighter" : "civilian";
    const m = mover(w, s, unit.type, unit);
    const spot = tiles.find((i) => {
      if (taken[kind].has(i) || !canEnter(w, s, m, i) || (!m.sea && w.grid.tile(i).plot === "water")) return false;
      return !strangers.some((o) => o.tile === i && !roomFor(w, { ...s, units: [o, unit] }, unit, i));
    });
    if (spot === undefined) continue;
    taken[kind].add(spot);
    out.set(unit, spot);
  }
  return out;
}

// ---- Attacking a city -----------------------------------------------------------------------------

/**
 * One turn of a siege. Ranged units fire first, then melee units attack when the city can fall or when
 * they stay healthy. Damage is the average of what the dice allow. Enemy units in the field are unknown
 * and therefore not part of the calculation.
 */
function attackCity(g: Game, target: ForeignCity, troops: readonly Unit[]): void {
  const { w, s } = g;
  const { grid, book } = w;
  const there = s.foreign[target.id]!;
  const center = grid.index(target.x, target.y);
  const here = { tile: center };
  const full = cityHitPoints(w, target.buildings);
  const wall = () => cityStrength(w, foreignFortress(w, target, there.population));
  const happy = happiness(w, s, g.plan.foreign);
  const generals = s.units.filter((u) => ["UNITCLASS_GREAT_GENERAL", "UNITCLASS_GREAT_ADMIRAL"].includes(String(book.get("Units", u.type).Class)));
  g.warn(`Declare war and attack ${target.name}. Units that defend it are not part of this forecast`, here, `war ${target.id}`);

  const range = (u: Unit) => {
    const row = book.get("Units", u.type);
    return num(row, "RangedCombat") > 0 ? num(row, "Range") + promoSum(g, u, "RangeChange") : 1;
  };
  const shoots = (u: Unit) => num(book.get("Units", u.type), "RangedCombat") > 0;
  // Bushido and Elite Forces: wounds weaken these units less or not at all.
  const mends = s.policies.reduce((sum, p) => sum + num(book.get("Policies", p), "WoundedUnitDamageMod"), num(w.trait, "FightWellDamaged") === 1 ? book.define("TRAIT_WOUNDED_DAMAGE_MOD") : 0);
  const field = (u: Unit): Field => ({
    happiness: happy,
    general: generals.some((x) => grid.distance(x.tile, u.tile) <= book.define("GREAT_GENERAL_RANGE")),
    // Siege Towers help everyone around them, but not themselves.
    sapped: s.units.some((x) => x !== u && x.tile !== u.tile && promoSum(g, x, "Sapper") > 0 && grid.distance(x.tile, u.tile) <= book.define("SAPPER_BONUS_RANGE")),
    faithMod: !shoots(u) && majority(w, there.faiths, there.population) === "own" ? justWar(w, s) : 0,
    cityState: target.kind === "state",
    goldenAge: s.goldenAgeTurns > 0,
    attackBonus: s.attackBonusTurns > 0,
    friendAdjacent: s.units.some((x) => x !== u && isMilitary(w, x) && grid.distance(x.tile, u.tile) === 1),
    river: grid.riverBetween(u.tile, center),
    fromSea: grid.tile(u.tile).plot === "water",
  });

  // Melee units need the ring next to the city, so they choose first; shooters take the tiles behind them.
  const fighters = troops.filter((u) => isMilitary(w, u));
  const order = [...fighters.filter((u) => !shoots(u)), ...fighters.filter(shoots)];
  const claimed = new Set(s.units.filter((u) => isMilitary(w, u) && !fighters.includes(u)).map((u) => u.tile));
  const moves = new Map<Unit, number>();
  for (const unit of order) {
    const m = mover(w, s, unit.type, unit);
    const reach = range(unit);
    const usable = grid
      .within(center, shoots(unit) ? reach : 3)
      .filter((i) => i !== center && !claimed.has(i) && !impassable(w, i) && canEnter(w, s, m, i) && (m.sea || !shoots(unit) || grid.tile(i).plot !== "water"));
    // Shooters stay as far away as their range allows, others go next to the city, or wait behind.
    const rank = (i: number) => (shoots(unit) ? reach - grid.distance(i, center) : grid.distance(i, center)) * 100 + grid.distance(i, unit.tile) + (i === unit.tile ? -50 : 0);
    const spot = usable.includes(unit.tile) && (shoots(unit) || grid.distance(unit.tile, center) === 1) ? unit.tile : usable.sort((a, b) => rank(a) - rank(b))[0];
    if (spot === undefined) continue;
    claimed.add(spot);
    const left = g.travel(unit, spot, ` to attack ${target.name}`);
    if (left === null) g.warn(`${g.unitName(unit)} cannot reach ${target.name}`, here, `${unit.id} ${target.id}`);
    else moves.set(unit, left);
  }
  for (const general of generals.filter((u) => troops.includes(u))) {
    const front = order.find((u) => shoots(u) && grid.distance(u.tile, center) <= 3) ?? order[0];
    if (front && general.tile !== front.tile && book.get("Units", general.type).Domain === book.get("Units", front.type).Domain) g.travel(general, front.tile, null);
  }

  // Blitz and Logistics allow a second attack; every attack takes one movement point.
  const attacks = (u: Unit, left: number) => (left <= 0 ? 0 : Math.min(1 + promoSum(g, u, "ExtraAttacks"), Math.ceil(left / POINT)));
  const fought = new Set<Unit>();
  let dealt = 0;
  for (const unit of order.filter(shoots)) {
    let left = moves.get(unit) ?? 0;
    if (left <= 0 || grid.distance(unit.tile, center) > range(unit) || there.damage >= full - 1) continue;
    if (grid.tile(unit.tile).plot === "water" && book.get("Units", unit.type).Domain === "DOMAIN_LAND") continue;
    if (promoSum(g, unit, "MustSetUpToRangedAttack") > 0 && !unit.setUp) {
      unit.setUp = true;
      g.busy.add(unit.id);
      left -= POINT;
      if (left <= 0) continue;
    }
    fought.add(unit);
    g.busy.add(unit.id);
    for (let n = attacks(unit, left); n > 0 && there.damage < full - 1; n--) {
      const hit = damage(w, attackStrength(w, s, fighter(unit), null, field(unit), true), wall(), unit.damage, mends).average;
      const real = Math.min(hit, full - there.damage - 1);
      there.damage += real;
      dealt += real;
      experience(g, unit, book.define("EXPERIENCE_ATTACKING_CITY_RANGED"));
    }
  }

  let captor: Unit | null = null;
  for (const unit of order.filter((u) => !shoots(u)).flatMap((u) => Array<Unit>(attacks(u, moves.get(u) ?? 0)).fill(u))) {
    if ((moves.get(unit) ?? 0) <= 0 || grid.distance(unit.tile, center) !== 1 || promoSum(g, unit, "OnlyDefensive") > 0) continue;
    const attack = attackStrength(w, s, fighter(unit), null, field(unit), false);
    const hit = damage(w, attack, wall(), unit.damage, mends).average;
    const back = damage(w, wall(), attack).average;
    const falls = there.damage + hit >= full;
    if (!falls && unit.damage + back > UNIT_HP / 2) continue;
    there.damage = Math.min(full, there.damage + hit);
    dealt += hit;
    fought.add(unit);
    unit.damage += falls ? Math.min(back, UNIT_HP - 1 - unit.damage) : back;
    unit.fortified = 0;
    g.busy.add(unit.id);
    experience(g, unit, book.define("EXPERIENCE_ATTACKING_CITY_MELEE"));
    if (falls && promoSum(g, unit, "NoCapture") === 0) {
      captor = unit;
      break;
    }
  }
  const shots = fought.size;
  if (shots > 0 && !captor) g.note("do", `Attack ${target.name} with ${shots} unit${shots === 1 ? "" : "s"}: about ${dealt} damage, ${full - there.damage} of ${full} hit points left`, here);
  if (captor) {
    capture(g, target, captor);
    return;
  }

  // The city answers with one shot at the weakest unit it can reach.
  const exposed = fighters.filter((u) => grid.distance(u.tile, center) <= book.define("CITY_ATTACK_RANGE"));
  if (exposed.length > 0 && there.damage < full) {
    const fortress = foreignFortress(w, target, there.population);
    const shot = (u: Unit) => cityShot(w, s, fortress, fighter(u), { tile: u.tile, happiness: happy });
    const victim = exposed.reduce((a, b) => (b.damage + shot(b) > a.damage + shot(a) ? b : a));
    const hurt = shot(victim);
    victim.damage += hurt;
    experience(g, victim, book.define("EXPERIENCE_DEFENDING_UNIT_RANGED"));
    g.note("done", `${target.name} fires at ${g.unitName(victim)} for about ${hurt} damage (${Math.max(0, UNIT_HP - victim.damage)} health left)`, { tile: victim.tile });
    if (victim.damage >= UNIT_HP) {
      g.note("warning", `${g.unitName(victim)} is lost at ${target.name}`, { tile: victim.tile });
      g.remove(victim);
    }
  }
}

const promoSum = (g: Game, u: Unit, column: string) => u.promotions.reduce((sum, p) => sum + num(g.w.book.find("UnitPromotions", p), column), 0);

/** Experience counts for the unit and towards the next Great General or Admiral. */
function experience(g: Game, unit: Unit, amount: number): void {
  const { w, s } = g;
  const sea = w.book.get("Units", unit.type).Domain === "DOMAIN_SEA";
  const policies = (column: string) => s.policies.reduce((sum, p) => sum + num(w.book.get("Policies", p), column), 0);
  unit.xp += amount + pct(amount, policies("ExpModifier"));
  g.promote(unit);
  const mod = 100 + (sea ? policies("GreatAdmiralRateModifier") : policies("GreatGeneralRateModifier") + num(w.trait, "GreatGeneralRateModifier") + promoSum(g, unit, "GreatGeneralModifier"));
  const key = sea ? "admiralPoints" : "generalPoints";
  s[key] += pct(amount, mod);
  const cls = sea ? "UNITCLASS_GREAT_ADMIRAL" : "UNITCLASS_GREAT_GENERAL";
  const needed = generalThreshold(w, s, cls);
  const type = str(w.units.get(cls), "Type");
  if (s[key] < needed || !type) return;
  s[key] -= needed;
  const n = (s.born[cls] = (s.born[cls] ?? 0) + 1);
  // Generals appear in one of your best cities, admirals in a coastal one.
  const home = (sea ? s.cities.find((c) => coastal(w, c.tile)) : undefined) ?? g.capital;
  if (!home) return;
  g.addUnit(`${cls}#${n}`, type, null, home.tile);
  g.note("done", `A ${w.book.name("Units", type)} appears in ${home.name}`, { tile: home.tile, city: home.id });
}

function capture(g: Game, target: ForeignCity, unit: Unit): void {
  const { w, s, plan } = g;
  const { book, grid } = w;
  const there = s.foreign[target.id]!;
  const tile = grid.index(target.x, target.y);
  const here = { tile, city: target.id };
  const before = there.population;
  // The dice add up to 38 more. Cities younger than 50 turns give less, which the plan cannot know.
  let gold = book.define("BASE_CAPTURE_GOLD") + before * book.define("CAPTURE_GOLD_PER_POPULATION");
  gold += Math.trunc((book.define("CAPTURE_GOLD_RAND1") + book.define("CAPTURE_GOLD_RAND2") - 2) / 2);
  gold = Math.trunc((gold * Math.min(s.turn, book.define("CAPTURE_GOLD_MAX_TURNS"))) / book.define("CAPTURE_GOLD_MAX_TURNS"));
  for (const b of target.buildings) gold *= Math.trunc((100 + num(book.find("Buildings", b), "CapturePlunderModifier")) / 100);
  gold *= Math.trunc((100 + num(w.trait, "PlunderModifier")) / 100);
  s.gold100 += gold * 100;

  const population = Math.max(1, pct(before, book.define("CITY_CAPTURE_POPULATION_PERCENT")));
  let then = plan.assault!.then;
  // Assyria learns one technology the enemy knows.
  if (num(w.trait, "TechFromCityConquer") === 1 && target.techsAhead > 0) {
    const cost = (tech: string) => num(book.get("Technologies", tech), "Cost");
    const tech = book.table("Technologies").map((r) => String(r.Type)).filter((x) => canResearch(w, s.techs, x)).sort((a, b) => cost(a) - cost(b))[0];
    if (tech) {
      g.learn(tech);
      g.note("done", `You learn ${book.name("Technologies", tech)} in ${target.name}`, here);
    }
  }
  if (then === "raze" && target.kind === "state") {
    g.warn(`${target.name} is a capital and cannot be razed, so it becomes a puppet`, here);
    then = "puppet";
  }
  if (then === "annex" && num(w.trait, "NoAnnexing") === 1) then = "puppet";
  // Keep only what usually survives: no wonders of one kind, no culture buildings, two thirds of the rest.
  const kept = target.buildings.filter((b) => num(book.find("Buildings", b), "NeverCapture") !== 1 && num(book.find("Buildings", b), "ConquestProb") >= 50);
  const courthouse = then === "annex" ? s.policies.map((p) => str(book.get("Policies", p), "FreeBuildingOnConquest")).find((b) => b !== null) : null;
  if (courthouse) kept.push(courthouse);
  const city: City = {
    ...newCity(target.id, target.name, tile, s.turn, population),
    buildings: kept,
    faiths: { ...there.faiths },
    damage: Math.min(there.damage, pct(cityHitPoints(w, target.buildings), book.define("CITY_CAPTURE_DAMAGE_PERCENT"))),
    resistance: population,
  };
  if (then === "puppet") city.puppet = true;
  if (then === "annex") city.occupied = true;
  if (then === "raze") Object.assign(city, { razing: true, occupied: true });
  there.captured = true;
  s.atWar = false;
  s.cities.push(city);
  g.countCities();
  // The city's land comes with it.
  for (const [key, owner] of Object.entries(s.foreignOwners)) {
    if (owner !== target.id) continue;
    s.owners[Number(key)] ??= city.id;
    delete s.foreignOwners[Number(key)];
  }
  for (const i of grid.within(tile, 1)) if (s.foreignOwners[i] === undefined) s.owners[i] ??= city.id;
  s.mapVersion++;
  unit.tile = tile;
  unit.path = [];
  unit.goal = null;
  for (const p of s.policies) s.attackBonusTurns = Math.max(s.attackBonusTurns, num(book.get("Policies", p), "AttackBonusTurns"));
  g.note("do", `Capture ${target.name} and ${then} it: ${population} citizens remain, about ${gold} gold`, here);
}

// ---- End of the turn --------------------------------------------------------------------------------

/** Units that did nothing heal and dig in; cities repair. */
export function rest(g: Game): void {
  const { w, s, plan } = g;
  const { book, grid } = w;
  for (const unit of s.units) {
    const idle = !g.busy.has(unit.id);
    if (unit.damage > 0 && (idle || promoSum(g, unit, "AlwaysHeal") > 0)) unit.damage = Math.max(0, unit.damage - healing(g, unit));
    if (isMilitary(w, unit)) unit.fortified = idle ? Math.min(2, unit.fortified + 1) : 0;
  }
  for (const city of s.cities) if (city.damage > 0) city.damage = Math.max(0, city.damage - cityRepair(w, city.buildings, city.capital));
  for (const f of plan.foreign) {
    const there = s.foreign[f.id]!;
    if (!there.captured && there.damage > 0) there.damage = Math.max(0, there.damage - cityRepair(w, f.buildings, false));
  }
  if (s.attackBonusTurns > 0) s.attackBonusTurns--;

  function healing(game: Game, unit: Unit): number {
    const sea = book.get("Units", unit.type).Domain === "DOMAIN_SEA";
    const friendly = s.owners[unit.tile] !== undefined;
    if (sea && !friendly && promoSum(game, unit, "HealOutsideFriendly") === 0) return 0;
    const medics = s.units.filter((u) => u !== unit && grid.distance(u.tile, unit.tile) <= 1).map((u) => promoSum(game, u, "AdjacentTileHealChange"));
    const help = Math.max(0, ...medics);
    const near = s.cities.find((c) => grid.distance(c.tile, unit.tile) <= 1);
    const belief = near ? cityBeliefs(w, s, near).reduce((sum, b) => sum + num(book.get("Beliefs", b), "FriendlyHealChange"), 0) : 0;
    if (s.cities.some((c) => c.tile === unit.tile)) return book.define("CITY_HEAL_RATE") + promoSum(game, unit, "FriendlyHealChange") + belief + help;
    if (friendly) return book.define("FRIENDLY_HEAL_RATE") + promoSum(game, unit, "FriendlyHealChange") + belief + help;
    return book.define("NEUTRAL_HEAL_RATE") + promoSum(game, unit, "NeutralHealChange") + help;
  }
}
