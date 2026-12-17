import { num, pct, str } from "./rulebook.ts";
import { beliefSum } from "./religion.ts";
import { feature } from "./tiles.ts";
import { eraIndex } from "./trade.ts";
import type { City, ForeignCity, State, Unit } from "./types.ts";
import type { World } from "./world.ts";
import type { RulesRow } from "../rules/index.ts";

/** Hit points of a unit. Cities have 200 and more. */
export const UNIT_HP = 100;

export interface Fighter {
  type: string;
  promotions: readonly string[];
  damage: number;
  fortified?: number;
}

/** Where and how a fight happens. Everything not given counts as "no". */
export interface Field {
  /** Tile under the defender. */
  tile?: number;
  river?: boolean;
  fromSea?: boolean;
  /** Friends of the side being computed that stand next to the enemy. */
  flanking?: number;
  general?: boolean;
  /** Happiness below zero weakens everyone. */
  happiness?: number;
  friendlyLand?: boolean;
  /** The enemy city follows your religion (Just War), or your city does (Defender of the Faith). */
  faithMod?: number;
  attackBonus?: boolean;
  sapped?: boolean;
  cityState?: boolean;
  goldenAge?: boolean;
  friendAdjacent?: boolean;
  /** Missing strategic resources, as a percentage below zero. */
  shortage?: number;
}

const promo = (w: World, f: Fighter, column: string) => f.promotions.reduce((sum, p) => sum + num(w.book.find("UnitPromotions", p), column), 0);

function versus(w: World, f: Fighter, enemy: RulesRow | null, column: "Attack" | "Defense"): number {
  if (!enemy) return 0;
  const { book } = w;
  let mod = 0;
  for (const p of f.promotions) {
    for (const r of book.rows("UnitPromotions_UnitCombatMods", "PromotionType", p)) if (r.UnitCombatType === enemy.CombatClass) mod += num(r, "Modifier");
    for (const r of book.rows("UnitPromotions_Domains", "PromotionType", p)) if (r.DomainType === enemy.Domain) mod += num(r, "Modifier");
    for (const r of book.rows("UnitPromotions_UnitClasses", "PromotionType", p)) if (r.UnitClassType === enemy.Class) mod += num(r, "Modifier") + num(r, column);
  }
  return mod;
}

/** Bonuses that apply to both attack and defence. Shots know neither neighbours nor, against a city or in defence, whose land it is. */
function general(w: World, f: Fighter, at: Field, enemy: RulesRow | null, shot: "no" | "attack" | "defense" = "no"): number {
  const { book, trait } = w;
  let mod = promo(w, f, "CombatPercent") + versus(w, f, enemy, "Attack") + (at.shortage ?? 0) + (at.faithMod ?? 0);
  if ((at.happiness ?? 0) < 0) {
    mod += Math.max(-at.happiness! * book.define("VERY_UNHAPPY_COMBAT_PENALTY_PER_UNHAPPY"), book.define("VERY_UNHAPPY_MAX_COMBAT_PENALTY"));
  }
  if (at.general) mod += book.define("GREAT_GENERAL_STRENGTH_MOD") + num(trait, "GreatGeneralExtraBonus");
  if (at.goldenAge) mod += num(trait, "GoldenAgeCombatModifier");
  if (at.friendAdjacent && shot === "no") mod += promo(w, f, "AdjacentMod");
  if (shot === "no" || (shot === "attack" && enemy)) mod += promo(w, f, at.friendlyLand ? "FriendlyLandsModifier" : "OutsideFriendlyLandsModifier");
  if (at.cityState) mod += num(trait, "CityStateCombatModifier");
  return mod;
}

function ground(w: World, s: State | null, tile: number | undefined) {
  if (tile === undefined) return null;
  const growth = s ? feature(w, s, tile) : w.grid.tile(tile).feature;
  const hills = w.grid.tile(tile).plot === "hills";
  return { growth, hills, rough: hills || (growth !== null && num(w.book.get("Features", growth), "Rough") === 1), terrain: String(w.book.table("Terrains")[w.grid.tile(tile).terrain]!.Type) };
}

function terrainPromotions(w: World, f: Fighter, g: NonNullable<ReturnType<typeof ground>>, side: "Attack" | "Defense"): number {
  const { book } = w;
  let mod = promo(w, f, g.rough ? `Rough${side}` : `Open${side}`);
  for (const p of f.promotions) {
    if (g.growth) {
      for (const r of book.rows("UnitPromotions_Features", "PromotionType", p)) if (r.FeatureType === g.growth) mod += num(r, side);
    } else {
      for (const r of book.rows("UnitPromotions_Terrains", "PromotionType", p)) {
        if (r.TerrainType === g.terrain || (g.hills && r.TerrainType === "TERRAIN_HILL")) mod += num(r, side);
      }
    }
  }
  return mod;
}

const strength = (base: number, mod: number) => (base === 0 ? 0 : Math.max(1, base * (100 + Math.max(-90, mod))));

/** Attack strength in hundredths. `enemy` is null when attacking a city. */
export function attackStrength(w: World, s: State | null, f: Fighter, enemy: Fighter | null, at: Field, ranged: boolean): number {
  const { book } = w;
  const row = book.get("Units", f.type);
  const other = enemy ? book.get("Units", enemy.type) : null;
  let mod = general(w, f, at, other, ranged ? "attack" : "no") + promo(w, f, "AttackMod");
  if (enemy && (enemy.fortified ?? 0) > 0) mod += promo(w, f, "AttackFortifiedMod");
  if (enemy && enemy.damage > 0) mod += promo(w, f, "AttackWoundedMod");
  if (!enemy) mod += promo(w, f, "CityAttack") + (at.sapped ? book.define("SAPPED_CITY_ATTACK_MODIFIER") : 0);
  const g = enemy ? ground(w, s, at.tile) : null;
  if (ranged) {
    mod += promo(w, f, "RangedAttackModifier");
    if (g) mod += promo(w, f, g.rough ? "RoughRangedAttackMod" : "OpenRangedAttackMod");
    // Units with supporting fire, like the Impi, shoot with half their melee strength.
    return strength(promo(w, f, "RangedSupportFire") > 0 ? Math.trunc(num(row, "Combat") / 2) : num(row, "RangedCombat"), mod);
  }
  if (g) mod += terrainPromotions(w, f, g, "Attack");
  if (at.attackBonus) mod += book.define("POLICY_ATTACK_BONUS_MOD");
  if (at.river && promo(w, f, "River") === 0) mod += book.define("RIVER_ATTACK_MODIFIER");
  if (at.fromSea && row.Domain === "DOMAIN_LAND" && promo(w, f, "Amphib") === 0) mod += book.define("AMPHIB_ATTACK_MODIFIER");
  mod += pct((at.flanking ?? 0) * book.define("BONUS_PER_ADJACENT_FRIEND"), 100 + promo(w, f, "FlankAttackModifier"));
  return strength(num(row, "Combat"), mod);
}

/** Defence strength in hundredths against a unit or a city's shot. */
export function defenseStrength(w: World, s: State | null, f: Fighter, enemy: Fighter | null, at: Field, ranged: boolean): number {
  const { book, grid } = w;
  const row = book.get("Units", f.type);
  const other = enemy ? book.get("Units", enemy.type) : null;
  const wet = at.tile !== undefined && grid.tile(at.tile).plot === "water";
  if (wet && row.Domain === "DOMAIN_LAND") {
    const era = s ? book.table("Eras").find((r) => num(r, "ID") === eraIndex(w, s)) : book.get("Eras", "ERA_ANCIENT");
    return num(era, "EmbarkedUnitDefense") * (100 + promo(w, f, "EmbarkDefenseModifier"));
  }
  const own = num(row, "RangedCombat");
  // Ranged units defend with their ranged strength against other ranged attacks, but not while at sea.
  const shootsBack = ranged && own > 0 && row.Domain !== "DOMAIN_SEA" && promo(w, f, "RangedSupportFire") === 0;
  let mod = general(w, f, at, other, shootsBack ? "defense" : "no") + promo(w, f, "DefenseMod");
  if (other) mod += versus(w, f, other, "Defense") - versus(w, f, other, "Attack");
  if (ranged) mod += promo(w, f, "RangedDefenseMod");
  const g = ground(w, s, at.tile);
  if (g) {
    const cover = g.hills
      ? book.define("HILLS_EXTRA_DEFENSE")
      : g.growth
        ? num(book.get("Features", g.growth), "Defense")
        : num(book.get("Terrains", g.terrain), "Defense") + (wet ? 0 : book.define("FLAT_LAND_EXTRA_DEFENSE"));
    if (promo(w, f, "NoDefensiveBonus") === 0 || cover < 0) mod += cover;
  }
  if (shootsBack) return strength(own, mod);
  mod += (f.fortified ?? 0) * book.define("FORTIFY_MODIFIER_PER_TURN");
  if (g) mod += terrainPromotions(w, f, g, "Defense");
  if (!ranged) mod += pct((at.flanking ?? 0) * book.define("BONUS_PER_ADJACENT_FRIEND"), 100 + promo(w, f, "FlankAttackModifier"));
  return strength(num(row, "Combat"), mod);
}

// ---- Damage -----------------------------------------------------------------------------------

export interface Damage {
  low: number;
  average: number;
  high: number;
}

/** Damage dealt. Equal strength does 24 to 36; being stronger counts for a lot. Wounded units hit less hard, cities do not. */
export function damage(w: World, attacker: number, defender: number, wounds = 0, mends = 0): Damage {
  const { book } = w;
  const health = UNIT_HP - Math.trunc((wounds * (book.define("WOUNDED_DAMAGE_MULTIPLIER") + mends)) / 100);
  const base = Math.trunc((book.define("ATTACK_SAME_STRENGTH_MIN_DAMAGE") * health) / UNIT_HP);
  const extra = Math.trunc(((book.define("ATTACK_SAME_STRENGTH_POSSIBLE_EXTRA_DAMAGE") - 1) * health) / UNIT_HP);
  const ratio = Math.max(attacker, defender) / Math.max(1, Math.min(attacker, defender));
  const curve = (((ratio + 3) / 4) ** 4 + 1) / 2;
  const factor = attacker >= defender ? curve : 1 / curve;
  const of = (roll: number) => Math.max(1, Math.trunc(Math.trunc((base + roll) * factor) / 100));
  return { low: of(0), average: of(Math.trunc(extra / 2)), high: of(extra) };
}

export interface Battle {
  attack: number;
  defense: number;
  dealt: Damage;
  taken: Damage | null;
}

/** A fight between two units: what each side loses. */
export function fight(w: World, s: State | null, a: Fighter, d: Fighter, at: { attacker: Field; defender: Field }, ranged: boolean): Battle {
  const attack = attackStrength(w, s, a, d, at.attacker, ranged);
  const defense = defenseStrength(w, s, d, a, at.defender, ranged);
  if (num(w.book.get("Units", d.type), "Combat") === 0) {
    const flat = w.book.define("NONCOMBAT_UNIT_RANGED_DAMAGE");
    return { attack, defense, dealt: ranged ? { low: flat, average: flat, high: flat } : { low: 100, average: 100, high: 100 }, taken: null };
  }
  return { attack, defense, dealt: damage(w, attack, defense, a.damage), taken: ranged ? null : damage(w, defense, attack, d.damage) };
}

// ---- Cities -----------------------------------------------------------------------------------

export interface Fortress {
  population: number;
  buildings: readonly string[];
  techs: number;
  hills: boolean;
  garrison: { type: string; damage: number } | null;
  /** Policies such as Their Finest Hour, in percent. */
  mod?: number;
  /** Extra strength of walls and castles in percent, e.g. from the Red Fort. */
  wallsMod?: number;
}

const walls = (w: World, buildings: readonly string[], column: string) => buildings.reduce((sum, b) => sum + num(w.book.find("Buildings", b), column), 0);

export function cityStrength(w: World, c: Fortress): number {
  const { book } = w;
  let value = book.define("CITY_STRENGTH_DEFAULT") + c.population * book.define("CITY_STRENGTH_POPULATION_CHANGE");
  value += pct(walls(w, c.buildings, "Defense"), 100 + (c.wallsMod ?? 0));
  if (c.garrison) {
    const unit = Math.trunc((num(book.get("Units", c.garrison.type), "Combat") * 100 * (UNIT_HP - c.garrison.damage)) / UNIT_HP);
    value += Math.trunc((unit * 100) / book.define("CITY_STRENGTH_UNIT_DIVISOR"));
  }
  const progress = Math.trunc((c.techs * 100) / book.table("Technologies").length);
  value += Math.trunc(((progress / 100) * book.define("CITY_STRENGTH_TECH_BASE")) ** book.define("CITY_STRENGTH_TECH_EXPONENT") * book.define("CITY_STRENGTH_TECH_MULTIPLIER") * 100 + 0.005);
  value = pct(value, 100 + (c.mod ?? 0));
  return value + (c.hills ? book.define("CITY_STRENGTH_HILL_CHANGE") : 0);
}

export const cityHitPoints = (w: World, buildings: readonly string[]): number => w.book.define("MAX_CITY_HIT_POINTS") + walls(w, buildings, "ExtraCityHitPoints");

/** Hit points a city repairs every turn. */
export const cityRepair = (w: World, buildings: readonly string[], capital: boolean): number =>
  w.book.define("CITY_HIT_POINTS_HEALED_PER_TURN") + (capital ? 1 : 0) + Math.trunc(walls(w, buildings, "Defense") / 500);

/** Average damage of a city's shot at a unit. */
export function cityShot(w: World, s: State | null, c: Fortress, target: Fighter, at: Field): number {
  const { book } = w;
  const power = pct(cityStrength(w, c) - walls(w, c.buildings, "Defense"), book.define("CITY_RANGED_ATTACK_STRENGTH_MULTIPLIER"));
  return Math.max(book.define("MIN_CITY_STRIKE_DAMAGE"), damage(w, power, defenseStrength(w, s, target, null, at, true)).average);
}

export const foreignFortress = (w: World, f: ForeignCity, population: number): Fortress => ({
  population,
  buildings: f.buildings,
  techs: f.techs,
  hills: w.grid.tile(w.grid.index(f.x, f.y)).plot === "hills",
  garrison: f.garrison ? { type: f.garrison, damage: 0 } : null,
});

export function ownFortress(w: World, s: State, city: City): Fortress {
  const guard = s.units.find((u) => u.tile === city.tile && num(w.book.get("Units", u.type), "Combat") > 0 && w.book.get("Units", u.type).Domain === "DOMAIN_LAND");
  return {
    population: city.population,
    buildings: city.buildings,
    techs: s.techs.length,
    hills: w.grid.tile(city.tile).plot === "hills",
    garrison: guard ? { type: guard.type, damage: guard.damage } : null,
    mod: s.policies.reduce((sum, p) => sum + num(w.book.get("Policies", p), "CityStrengthMod"), 0),
    wallsMod: s.cities.reduce((sum, c) => sum + walls(w, c.buildings, "GlobalDefenseMod"), 0),
  };
}

// ---- Experience ------------------------------------------------------------------------------

/** Experience needed to reach a level; the first promotion comes at 10. */
export function experienceFor(w: World, level: number): number {
  let total = 0;
  for (let n = 1; n < level; n++) total += n * w.book.define("EXPERIENCE_PER_LEVEL");
  return Math.ceil((total * (100 + num(w.trait, "LevelExperienceModifier"))) / 100);
}

export function levelOf(w: World, xp: number): number {
  let level = 1;
  while (xp >= experienceFor(w, level + 1)) level++;
  return level;
}

/** Experience a new unit gets from buildings in its city and from policies. */
export function trainingXp(w: World, s: State, city: City, type: string): number {
  const { book } = w;
  const row = book.get("Units", type);
  if (num(row, "Combat") === 0) return 0;
  let xp = s.policies.reduce((sum, p) => sum + num(book.get("Policies", p), "FreeExperience"), 0);
  for (const b of city.buildings) {
    for (const r of book.rows("Building_DomainFreeExperiences", "BuildingType", b)) if (r.DomainType === row.Domain) xp += num(r, "Experience");
    for (const r of book.rows("Building_UnitCombatFreeExperiences", "BuildingType", b)) if (r.UnitCombatType === row.CombatClass) xp += num(r, "Experience");
  }
  return xp;
}

const PREREQS = ["PromotionPrereqOr1", "PromotionPrereqOr2", "PromotionPrereqOr3", "PromotionPrereqOr4", "PromotionPrereqOr5", "PromotionPrereqOr6", "PromotionPrereqOr7", "PromotionPrereqOr8", "PromotionPrereqOr9"];

/** Promotions a unit of this class could ever pick. */
export function promotionsFor(w: World, combatClass: string): string[] {
  const { book } = w;
  return book
    .rows("UnitPromotions_UnitCombats", "UnitCombatType", combatClass)
    .map((r) => String(r.PromotionType))
    .filter((p) => num(book.get("UnitPromotions", p), "CannotBeChosen") !== 1);
}

export function canPromote(w: World, s: State, unit: Unit, promotion: string): boolean {
  const { book } = w;
  const row = book.find("UnitPromotions", promotion);
  const cls = str(book.get("Units", unit.type), "CombatClass");
  if (!row || !cls || unit.promotions.includes(promotion) || num(row, "CannotBeChosen") === 1) return false;
  if (!book.rows("UnitPromotions_UnitCombats", "PromotionType", promotion).some((r) => r.UnitCombatType === cls)) return false;
  const tech = str(row, "TechPrereq");
  if (tech && !s.techs.includes(tech)) return false;
  const must = str(row, "PromotionPrereq");
  if (must && !unit.promotions.includes(must)) return false;
  const any = PREREQS.map((c) => str(row, c)).filter((p) => p !== null);
  return any.length === 0 || any.some((p) => unit.promotions.includes(p));
}

/** Promotions picked so far, i.e. without the ones the unit was born with. */
export const picked = (w: World, unit: Unit): string[] =>
  unit.promotions.filter((p) => num(w.book.find("UnitPromotions", p), "CannotBeChosen") !== 1 && !w.book.rows("Unit_FreePromotions", "UnitType", unit.type).some((r) => r.PromotionType === p));

export const justWar = (w: World, s: State) => beliefSum(w, s.religion.beliefs, "CombatModifierEnemyCities");
