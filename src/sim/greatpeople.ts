import { eraIndex } from "./trade.ts";
import type { Game } from "./game.ts";
import { enhance, found, preach } from "./missions.ts";
import { counter, discovery, goldenAgeLength, hurry, peopleRates, peopleThreshold, tradeMission, treatise } from "./people.ts";
import { num, str } from "./rulebook.ts";
import type { City, PersonOrder, PersonUse, Unit } from "./types.ts";
import { buildBlocker, buildName, buildsFor, finishBuild } from "./workers.ts";

const SLOT: Record<string, string> = {
  UNITCLASS_WRITER: "GREAT_WORK_SLOT_LITERATURE",
  UNITCLASS_ARTIST: "GREAT_WORK_SLOT_ART_ARTIFACT",
  UNITCLASS_MUSICIAN: "GREAT_WORK_SLOT_MUSIC",
};

/** What each kind of Great Person can be used for, best known use first. */
export const USES: Record<string, PersonUse[]> = {
  UNITCLASS_SCIENTIST: ["improve", "discover", "keep"],
  UNITCLASS_ENGINEER: ["hurry", "improve", "keep"],
  UNITCLASS_MERCHANT: ["trade", "improve", "keep"],
  UNITCLASS_WRITER: ["great-work", "culture", "keep"],
  UNITCLASS_ARTIST: ["great-work", "golden-age", "keep"],
  UNITCLASS_MUSICIAN: ["great-work", "keep"],
  UNITCLASS_PROPHET: ["found", "enhance", "spread", "improve", "keep"],
  UNITCLASS_GREAT_GENERAL: ["keep", "improve"],
  UNITCLASS_GREAT_ADMIRAL: ["keep"],
};

export const isPerson = (g: Game, unit: Unit): boolean => String(g.w.book.get("Units", unit.type).Class) in USES;

/** Gives each Great Person the next order for its kind. Orders that are done stay done: each is used once. */
export function usePeople(g: Game, spent: Set<string>, assigned: Map<string, string>): void {
  const { w, s, plan } = g;
  for (const unit of [...s.units]) {
    const cls = String(w.book.get("Units", unit.type).Class);
    if (!(cls in USES)) continue;
    const own = plan.unitOrders[unit.id];
    if (own?.kind === "move") {
      if (s.turn >= own.leave) g.travel(unit, w.grid.index(own.x, own.y));
      continue;
    }
    let order = plan.people.find((o) => o.id === assigned.get(unit.id));
    if (!order) {
      order = plan.people.find((o) => o.person === cls && !spent.has(o.id) && ![...assigned.values()].includes(o.id));
      if (order) assigned.set(unit.id, order.id);
    }
    if (!order) order = fallback(g, cls);
    if (!order) {
      if (cls !== "UNITCLASS_GREAT_GENERAL" && cls !== "UNITCLASS_GREAT_ADMIRAL") g.warn(`${g.unitName(unit)} has no orders`, { tile: unit.tile }, `idle ${unit.id}`);
      continue;
    }
    if (order.use === "keep") continue;
    const problem = act(g, unit, cls, order);
    if (problem) g.warn(`${g.unitName(unit)}: ${problem}`, { tile: unit.tile }, `${unit.id} ${problem}`);
    if (!s.units.includes(unit)) {
      spent.add(order.id);
      g.expended();
    }
  }
}

/** Prophets found and then enhance the religion without being told. */
function fallback(g: Game, cls: string): PersonOrder | undefined {
  if (cls !== "UNITCLASS_PROPHET") return undefined;
  const { religion } = g.s;
  const use: PersonUse = !religion.founded ? "found" : !religion.enhanced ? "enhance" : "spread";
  return { id: `auto ${use}`, person: cls, use };
}

/** Carries out the order if the person is in place, otherwise walks there. Returns what is in the way. */
function act(g: Game, unit: Unit, cls: string, order: PersonOrder): string | null {
  const { w, s } = g;
  const here = { tile: unit.tile };
  const name = g.unitName(unit);
  const goTo = (tile: number, why: string): boolean | string => {
    const left = g.travel(unit, tile, ` ${why}`);
    if (left === null) return `cannot reach ${g.at(tile)}`;
    return unit.tile === tile && left > 0;
  };
  const inCity = (why: string, pick: (c: City) => boolean = () => true): City | string | null => {
    const wanted = order.city ? g.city(order.city) : undefined;
    if (order.city && !wanted) return "the city does not exist yet";
    const near = [...s.cities].filter(pick).sort((a, b) => w.grid.distance(unit.tile, a.tile) - w.grid.distance(unit.tile, b.tile))[0];
    const city = wanted && pick(wanted) ? wanted : near;
    if (!city) return "no city is suitable";
    const there = goTo(city.tile, why);
    return there === true ? city : there === false ? null : there;
  };

  switch (order.use) {
    case "improve": {
      const build = buildsFor(w, unit.type)[0];
      const tile = order.x === undefined ? -1 : w.grid.index(order.x, order.y!);
      if (!build) return "cannot improve tiles";
      if (tile < 0) return "no tile is chosen";
      const blocked = buildBlocker(w, s, tile, build);
      if (blocked) return `${buildName(w, build)} at ${g.at(tile)} is not possible yet: ${blocked}`;
      const there = goTo(tile, `to build a ${buildName(w, build)}`);
      if (typeof there === "string") return there;
      if (!there) return null;
      finishBuild(w, s, tile, build);
      if (build === "BUILD_CITADEL") {
        const owner = s.owners[tile] ?? s.owners[w.grid.neighbors(tile).find((n) => s.owners[n] !== undefined)!]!;
        for (const i of w.grid.within(tile, num(w.book.get("Improvements", "IMPROVEMENT_CITADEL"), "CultureBombRadius"))) {
          // A citadel takes the tiles around it, even from other players.
          s.owners[i] ??= owner;
          delete s.foreignOwners[i];
        }
      }
      g.note("do", `${name}: build ${buildName(w, build)} at ${g.at(tile)}`, { tile });
      break;
    }
    case "discover": {
      const science = discovery(w, s);
      s.scienceOverflow100 += science * 100;
      g.note("do", `${name}: discover technology for ${science} science`, here);
      break;
    }
    case "hurry": {
      const city = inCity("to hurry production");
      if (city === null || typeof city === "string") return city;
      if (g.site(city.id)?.queue.find((item) => item.id === city.current)?.kind !== "building") return "can only speed up a building, so put one at the front of the queue";
      const amount = hurry(w, unit.type, city);
      city.overflow100 += amount * 100;
      g.note("do", `${name}: hurry production in ${city.name} for ${amount}`, { tile: city.tile, city: city.id });
      break;
    }
    case "trade": {
      const goal = order.city ? g.plan.foreign.find((f) => f.id === order.city) : g.plan.foreign.find((f) => f.kind === "state");
      if (!goal) return "needs a city-state to trade with";
      if (goal.kind !== "state") return "trade missions are only possible at city-states";
      const center = w.grid.index(goal.x, goal.y);
      if (w.grid.distance(unit.tile, center) > 1) {
        const near = w.grid.neighbors(center).filter((i) => w.grid.tile(i).plot === "flat" || w.grid.tile(i).plot === "hills");
        near.sort((a, b) => w.grid.distance(unit.tile, a) - w.grid.distance(unit.tile, b));
        if (near.length === 0) return `cannot reach ${goal.name}`;
        const there = goTo(near[0]!, `for a trade mission to ${goal.name}`);
        if (there !== true) return there || null;
      }
      const gold = tradeMission(w, s, unit.type, eraIndex(w, s));
      s.gold100 += gold * 100;
      g.note("do", `${name}: trade mission to ${goal.name} for ${gold} gold`, { tile: center });
      break;
    }
    case "golden-age":
      g.note("do", `${name}: start a golden age of ${goldenAgeLength(w, s, num(w.book.get("Units", unit.type), "GoldenAgeTurns"))} turns`, here);
      g.startGoldenAge(num(w.book.get("Units", unit.type), "GoldenAgeTurns"));
      break;
    case "culture": {
      const culture = treatise(w, s);
      s.culture += culture;
      g.note("do", `${name}: write a political treatise for ${culture} culture`, here);
      break;
    }
    case "great-work": {
      const slot = SLOT[cls];
      if (!slot) return "cannot create Great Works";
      const free = (c: City) => slots(g, c, slot) > c.greatWorks.filter((x) => x === slot).length;
      if (!s.cities.some(free)) return "no building has a free slot for a Great Work";
      const city = inCity("to create a Great Work", free);
      if (city === null || typeof city === "string") return city;
      city.greatWorks.push(slot);
      g.note("do", `${name}: create a Great Work in ${city.name}`, { tile: city.tile, city: city.id });
      break;
    }
    case "found": {
      if (s.religion.founded) return "your religion already exists";
      const city = inCity("to found your religion");
      if (city === null || typeof city === "string") return city;
      found(g, unit, city);
      return null;
    }
    case "enhance": {
      if (!s.religion.founded) return "found a religion first";
      if (s.religion.enhanced) return "your religion is already enhanced";
      const city = inCity("to enhance your religion");
      if (city === null || typeof city === "string") return city;
      enhance(g, unit, city);
      return null;
    }
    case "spread":
      if (!s.religion.founded) return "found a religion first";
      preach(g, unit, order.city);
      return null;
    case "keep":
      return null;
  }
  g.remove(unit);
  return null;
}

const slots = (g: Game, city: City, slot: string): number =>
  city.buildings.reduce((sum, b) => {
    const row = g.w.book.get("Buildings", b);
    return sum + (row.GreatWorkSlotType === slot ? num(row, "GreatWorkCount") : 0);
  }, 0);

// ---- How people appear --------------------------------------------------------------------------

/** Great People chosen freely, e.g. for completing Liberty. */
export function freePeople(g: Game): void {
  const { w, s, plan } = g;
  while (s.freePeople > 0 && g.capital) {
    const cls = plan.freePeople[s.freePeopleTaken];
    const type = cls && str(w.units.get(cls), "Type");
    if (!type) {
      g.warn("You can choose a free Great Person, but none is planned", {}, `free person ${s.freePeopleTaken}`);
      return;
    }
    s.freePeople--;
    s.freePeopleTaken++;
    g.addUnit(`free#${s.freePeopleTaken}`, type, g.capital);
    if (cls === "UNITCLASS_PROPHET") s.religion.prophets++;
    g.note("do", `Choose a free ${w.book.name("Units", type)}`);
  }
}

/** Adds this turn's points in one city. A finished person resets only their own counter. */
export function growPeople(g: Game, city: City): void {
  const { w, s } = g;
  for (const { cls, rate100 } of peopleRates(w, s, city)) {
    const have = (city.people100[cls] ?? 0) + rate100;
    city.people100[cls] = have;
    if (have < peopleThreshold(w, s, cls) * 100) continue;
    const type = str(w.units.get(cls), "Type");
    if (!type) continue;
    city.people100[cls] = 0;
    const key = counter(cls);
    const n = (s.born[key] = (s.born[key] ?? 0) + 1);
    g.addUnit(`${key}:${cls}#${n}`, type, city);
    g.later(`A ${w.book.name("Units", type)} is born in ${city.name}`, { tile: city.tile, city: city.id });
  }
}
