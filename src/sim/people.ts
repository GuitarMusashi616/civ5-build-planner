import { addTo, CULTURE, num, pct, str, type YieldVector } from "./rulebook.ts";
import type { City, State } from "./types.ts";
import type { World } from "./world.ts";

// ---- Specialists ----------------------------------------------------------------------------

/** Buildings in the city with jobs for specialists, and how many. */
export function jobs(w: World, city: City): { building: string; specialist: string; slots: number }[] {
  const limit = w.book.define("MAX_SPECIALISTS_FROM_BUILDING");
  return city.buildings.flatMap((building) => {
    const row = w.book.get("Buildings", building);
    const specialist = str(row, "SpecialistType");
    const slots = Math.min(limit, num(row, "SpecialistCount"));
    return specialist && slots > 0 ? [{ building, specialist, slots }] : [];
  });
}

/** What one specialist of this kind gives. */
export function specialistYield(w: World, s: State, specialist: string): YieldVector {
  const { book, trait } = w;
  const where = { SpecialistType: specialist };
  const out = [...book.yieldsOf("SpecialistYields", where)];
  out[CULTURE]! += num(book.get("Specialists", specialist), "CulturePerTurn");
  if (trait) addTo(out, book.yieldsOf("Trait_SpecialistYieldChanges", { TraitType: String(trait.Type), ...where }));
  // Statue of Liberty and the like help specialists everywhere.
  for (const city of s.cities) for (const b of city.buildings) addTo(out, book.yieldsOf("Building_SpecialistYieldChanges", { BuildingType: b, ...where }));
  for (const p of s.policies) {
    out[CULTURE]! += num(book.get("Policies", p), "SpecialistCultureChange");
    if (specialist !== "SPECIALIST_CITIZEN") addTo(out, book.yieldsOf("Policy_SpecialistExtraYields", { PolicyType: p }));
  }
  return out;
}

export const specialistCount = (city: City): number => Object.values(city.specialists).reduce((a, b) => a + b, 0);

// ---- Great People -----------------------------------------------------------------------------

const RATE: Record<string, string> = {
  UNITCLASS_SCIENTIST: "GreatScientistRateModifier",
  UNITCLASS_MERCHANT: "GreatMerchantRateModifier",
  UNITCLASS_WRITER: "GreatWriterRateModifier",
  UNITCLASS_ARTIST: "GreatArtistRateModifier",
  UNITCLASS_MUSICIAN: "GreatMusicianRateModifier",
  UNITCLASS_ENGINEER: "GreatEngineerRateModifier",
};
const FESTIVE: Record<string, string> = {
  UNITCLASS_WRITER: "GoldenAgeGreatWriterRateModifier",
  UNITCLASS_ARTIST: "GoldenAgeGreatArtistRateModifier",
  UNITCLASS_MUSICIAN: "GoldenAgeGreatMusicianRateModifier",
};
/** Scientists, merchants and engineers share one counter, the artists each have their own. */
export const counter = (cls: string): string => (cls in FESTIVE || cls === "UNITCLASS_GREAT_GENERAL" || cls === "UNITCLASS_GREAT_ADMIRAL" ? cls : "shared");

export interface PeopleRate {
  specialist: string;
  cls: string;
  /** Points per turn, in hundredths. */
  rate100: number;
}

/** Points this city makes per turn towards each kind of Great Person. */
export function peopleRates(w: World, s: State, city: City): PeopleRate[] {
  const { book, trait } = w;
  const out: PeopleRate[] = [];
  const kinds = new Map(jobs(w, city).map((j) => [j.building, j.specialist]));
  let cityMod = 0;
  let playerMod = num(trait, "GreatPeopleRateModifier");
  for (const b of city.buildings) cityMod += num(book.get("Buildings", b), "GreatPeopleRateModifier");
  for (const c of s.cities) for (const b of c.buildings) playerMod += num(book.get("Buildings", b), "GlobalGreatPeopleRateModifier");
  for (const p of s.policies) playerMod += num(book.get("Policies", p), "GreatPeopleRateModifier");
  for (const row of book.table("Specialists")) {
    const cls = str(row, "GreatPeopleUnitClass");
    if (!cls) continue;
    const specialist = String(row.Type);
    let points = 0;
    for (const [building, count] of Object.entries(city.specialists)) if (kinds.get(building) === specialist) points += count * num(row, "GreatPeopleRateChange");
    for (const b of city.buildings) {
      const info = book.get("Buildings", b);
      if (info.SpecialistType === specialist) points += num(info, "GreatPeopleRateChange");
    }
    if (points <= 0) continue;
    const column = RATE[cls]!;
    let mod = cityMod + playerMod + num(trait, column);
    for (const p of s.policies) mod += num(book.get("Policies", p), column);
    if (s.goldenAgeTurns > 0 && FESTIVE[cls]) mod += num(trait, FESTIVE[cls]);
    out.push({ specialist, cls, rate100: pct(points * 100, 100 + mod) });
  }
  return out;
}

export function peopleThreshold(w: World, s: State, cls: string): number {
  const { book } = w;
  const born = s.born[counter(cls)] ?? 0;
  return pct(book.define("GREAT_PERSON_THRESHOLD_BASE") + born * book.define("GREAT_PERSON_THRESHOLD_INCREASE"), num(w.speed, "GreatPeoplePercent"));
}

/** Combat experience needed for the next Great General or Admiral. */
export function generalThreshold(w: World, s: State, cls: string): number {
  const { book } = w;
  // Both the player's own counter and the team's go up with every general.
  let percent = 100;
  for (let n = 1; n <= (s.born[cls] ?? 0); n++) percent += book.define("GREAT_GENERALS_THRESHOLD_INCREASE") * (Math.trunc(n / 10) + 1) + book.define("GREAT_GENERALS_THRESHOLD_INCREASE_TEAM");
  const points = pct(book.define("GREAT_GENERALS_THRESHOLD"), percent);
  return Math.max(1, Math.trunc((points * num(w.speed, "GreatPeoplePercent")) / Math.max(1, num(w.speed, "TrainPercent"))));
}

const recent = (log: readonly number[], turns: number) => log.slice(-turns).reduce((a, b) => a + b, 0);

/** Science from a Great Scientist: the last turns' output, so it pays to wait. */
export function discovery(w: World, s: State): number {
  const { book } = w;
  let mod = 100;
  for (const c of s.cities) for (const b of c.buildings) mod += num(book.get("Buildings", b), "GreatScientistBeakerModifier");
  const science = recent(s.scienceLog, num(book.get("Units", "UNIT_SCIENTIST"), "BaseBeakersTurnsToCount"));
  return pct(pct(science, mod), num(w.speed, "ResearchPercent"));
}

export const treatise = (w: World, s: State): number =>
  pct(recent(s.cultureLog, num(w.book.get("Units", "UNIT_WRITER"), "BaseCultureTurnsToCount")), num(w.speed, "CulturePercent"));

export function hurry(w: World, type: string, city: City): number {
  const row = w.book.get("Units", type);
  return pct(num(row, "BaseHurry") + num(row, "HurryMultiplier") * city.population, num(w.speed, "UnitHurryPercent"));
}

export function tradeMission(w: World, s: State, type: string, era: number): number {
  const row = w.book.get("Units", type);
  const mod = s.policies.reduce((sum, p) => sum + num(w.book.get("Policies", p), "TradeMissionGoldModifier"), 0);
  return pct(pct(num(row, "BaseGold") + num(row, "NumGoldPerEra") * era, num(w.speed, "UnitTradePercent")), 100 + mod);
}

export function goldenAgeLength(w: World, s: State, turns: number): number {
  const { book } = w;
  let mod = num(w.trait, "GoldenAgeDurationModifier");
  for (const c of s.cities) for (const b of c.buildings) mod += num(book.get("Buildings", b), "GoldenAgeModifier");
  for (const p of s.policies) mod += num(book.get("Policies", p), "GoldenAgeDurationMod");
  return Math.max(1, pct(mod > 0 ? pct(turns, 100 + mod) : turns, num(w.speed, "GoldenAgePercent")));
}
