import { canPromote, levelOf, picked, trainingXp } from "./combat.ts";
import { wonderKind } from "./empire.ts";
import { allowance, canEnter, findPath, freePromotions, freeSpot, mover, roomFor, walk } from "./movement.ts";
import { blocker } from "./options.ts";
import { goldenAgeLength } from "./people.ts";
import { eraIndex } from "./trade.ts";
import { CULTURE, num, pct, str } from "./rulebook.ts";
import type { City, EventKind, Plan, PlanEvent, Site, State, Unit } from "./types.ts";
import type { World } from "./world.ts";

interface Where {
  tile?: number;
  city?: string;
}

/** A game in progress: the position, the plan, and everything that several parts of a turn need to do. */
export class Game {
  readonly w: World;
  readonly plan: Plan;
  readonly s: State;
  events: PlanEvent[] = [];
  /** Units that moved, fought or worked this turn and so do not rest. */
  readonly busy = new Set<string>();
  private readonly said = new Set<string>();
  private pending: PlanEvent[] = [];

  constructor(w: World, plan: Plan, s: State) {
    this.w = w;
    this.plan = plan;
    this.s = s;
  }

  // ---- Telling the player -------------------------------------------------------------------

  newTurn(): void {
    this.events = this.pending;
    this.pending = [];
    this.busy.clear();
  }

  note(kind: EventKind, text: string, at: Where = {}): void {
    this.events.push({ turn: this.s.turn, kind, text, ...at });
  }

  /** Something that finished while the turn was ending, so the player sees it next turn. */
  later(text: string, at: Where = {}): void {
    this.pending.push({ turn: this.s.turn + 1, kind: "done", text, ...at });
  }

  /** Says each thing once, not on every turn it stays true. */
  warn(text: string, at: Where = {}, key = text): void {
    if (this.said.has(key)) return;
    this.said.add(key);
    this.note("warning", text, at);
  }

  at(tile: number): string {
    const { x, y } = this.w.grid.tile(tile);
    return `(${x}, ${y})`;
  }

  unitName = (unit: Unit): string => this.w.book.name("Units", unit.type);
  site = (id: string): Site | undefined => this.plan.sites.find((site) => site.id === id);
  city = (id: string): City | undefined => this.s.cities.find((city) => city.id === id);
  get capital(): City | undefined {
    return this.s.cities.find((c) => c.capital);
  }

  /** Where a planned target is: one of your cities, a planned site, or another player's city. */
  place(id: string): { name: string; tile: number } | null {
    const { grid } = this.w;
    const city = this.city(id);
    if (city) return { name: city.name, tile: city.tile };
    const other = this.site(id) ?? this.plan.foreign.find((f) => f.id === id);
    return other ? { name: other.name, tile: grid.index(other.x, other.y) } : null;
  }

  // ---- Units ----------------------------------------------------------------------------------

  addUnit(id: string, type: string, city: City | null, tile = city!.tile): Unit {
    const { w, s } = this;
    const { book } = w;
    const row = book.get("Units", type);
    const combat = str(row, "CombatClass");
    const unit: Unit = {
      id, type, tile, path: [], goal: null, job: null, version: -1, damage: 0, xp: 0, promotions: freePromotions(w, type), fortified: 0, setUp: false,
      spreads: num(row, "ReligionSpreads"),
    };
    for (const r of w.trait ? book.rows("Trait_FreePromotionUnitCombats", "TraitType", String(w.trait.Type)) : []) {
      if (r.UnitCombatType === combat) this.grant(unit, String(r.PromotionType));
    }
    for (const c of s.cities) for (const b of c.buildings) this.grantIfValid(unit, str(book.get("Buildings", b), "FreePromotion"));
    for (const p of s.policies) for (const r of book.rows("Policy_FreePromotions", "PolicyType", p)) this.grantIfValid(unit, String(r.PromotionType));
    if (city) {
      unit.xp = trainingXp(w, s, city, type);
      for (const b of city.buildings) {
        this.grantIfValid(unit, str(book.get("Buildings", b), "TrainedFreePromotion"));
        if (unit.spreads > 0) unit.spreads += num(book.get("Buildings", b), "ExtraMissionarySpreads");
      }
    }
    s.units.push(unit);
    this.promote(unit);
    return unit;
  }

  remove(unit: Unit): void {
    this.s.units = this.s.units.filter((u) => u !== unit);
  }

  private grant(unit: Unit, promotion: string): void {
    if (!unit.promotions.includes(promotion)) unit.promotions.push(promotion);
  }

  grantIfValid(unit: Unit, promotion: string | null): void {
    const combat = str(this.w.book.get("Units", unit.type), "CombatClass");
    if (promotion && combat && this.w.book.rows("UnitPromotions_UnitCombats", "PromotionType", promotion).some((r) => r.UnitCombatType === combat)) this.grant(unit, promotion);
  }

  /** Takes the promotions planned for this kind of unit as soon as it has the experience. */
  promote(unit: Unit): void {
    const { w, s } = this;
    const cls = str(w.book.get("Units", unit.type), "CombatClass");
    if (!cls) return;
    while (picked(w, unit).length < levelOf(w, unit.xp) - 1) {
      const next = this.plan.promotions[cls]?.find((p) => canPromote(w, s, unit, p));
      if (!next) {
        this.warn(`${this.unitName(unit)} can take a promotion, but none is planned for ${w.book.name("UnitCombatInfos", cls)}`, { tile: unit.tile }, `promotion ${cls}`);
        return;
      }
      unit.promotions.push(next);
      unit.version = -1;
      this.note("do", `Promote ${this.unitName(unit)}: ${w.book.name("UnitPromotions", next)}`, { tile: unit.tile });
    }
  }

  /**
   * Moves one turn towards the goal. Returns the movement left, or null when there is no way. Announces the
   * trip once, unless `purpose` is null.
   */
  travel(unit: Unit, goal: number, purpose: string | null = ""): number | null {
    const { w, s } = this;
    const m = mover(w, s, unit.type, unit);
    if (unit.tile === goal) {
      unit.goal = null;
      unit.path = [];
      return allowance(w, m, goal);
    }
    const fresh = unit.goal !== goal;
    if (fresh || unit.version !== s.mapVersion) {
      const path = findPath(w, s, m, unit.tile, goal);
      if (!path) return null;
      if (fresh && purpose !== null) this.note("do", `Send ${this.unitName(unit)} from ${this.at(unit.tile)} to ${this.at(goal)}${purpose}`, { tile: unit.tile });
      unit.goal = goal;
      unit.path = path;
      unit.version = s.mapVersion;
    }
    this.busy.add(unit.id);
    const left = walk(w, s, m, unit);
    if (unit.tile === goal) unit.goal = null;
    return left;
  }

  /** Two units of a kind cannot end the turn on one tile, so the later ones step aside. */
  spreadOut(): void {
    const { w, s } = this;
    for (const unit of [...s.units].reverse()) {
      if (roomFor(w, s, unit, unit.tile)) continue;
      const from = unit.tile;
      const m = mover(w, s, unit.type, unit);
      const spot = freeSpot(w, s, m, from, new Set([from]), 6);
      if (spot === null || !canEnter(w, s, m, spot)) continue;
      unit.tile = spot;
      unit.version = -1;
      this.busy.add(unit.id);
      this.note("do", `Move ${this.unitName(unit)} aside from ${this.at(from)} to ${this.at(spot)}: a tile holds only one unit of a kind`, { tile: spot });
    }
  }

  // ---- Empire -----------------------------------------------------------------------------------

  /** Costs follow the most cities you ever had. Puppets and burning cities do not count. */
  countCities(): void {
    const { s } = this;
    s.mostCities = Math.max(s.mostCities, s.cities.filter((c) => !c.puppet && !c.razing).length);
  }

  learn(tech: string): void {
    const { s } = this;
    if (s.techs.includes(tech)) return;
    const era = eraIndex(this.w, s);
    s.techs.push(tech);
    // Poland picks a policy whenever a new era begins.
    if (eraIndex(this.w, s) > era && num(this.w.trait, "FreeSocialPoliciesPerEra") > 0) s.freePolicyPicks++;
    delete s.techProgress100[tech];
    s.mapVersion++;
  }

  startGoldenAge(turns: number): void {
    this.s.goldenAgeTurns += goldenAgeLength(this.w, this.s, turns);
    this.note("done", "A golden age begins");
  }

  /** Gold and faith for using up a Great Person. */
  expended(): void {
    const { w, s } = this;
    let gold = 0;
    for (const c of s.cities) for (const b of c.buildings) gold += num(w.book.get("Buildings", b), "GreatPersonExpendGold");
    s.gold100 += gold * 100;
    for (const b of s.religion.beliefs) s.faith += pct(num(w.book.get("Beliefs", b), "GreatPersonExpendedFaith"), num(w.speed, "TrainPercent"));
  }

  giveBuilding(city: City, type: string): void {
    if (city.buildings.includes(type)) return;
    city.buildings.push(type);
    city.free.push(type);
    if (num(this.w.book.get("Buildings", type), "AllowsWaterRoutes") === 1) this.s.mapVersion++;
    this.note("done", `${city.name} receives a free ${this.w.book.name("Buildings", type)}`, { tile: city.tile, city: city.id });
  }

  /** Free culture and food buildings that policies promise to the first cities. */
  freeBuildings(city: City): void {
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

  payOwedCulture(): void {
    const { w, s } = this;
    s.owedCulture = s.owedCulture.filter((id) => {
      const city = this.city(id);
      if (!city) return false;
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
}
