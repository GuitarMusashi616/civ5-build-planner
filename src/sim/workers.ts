import type { RulesRow } from "../rules/index.ts";
import { empireSum, policySum } from "./empire.ts";
import { coastal, feature, freshWater, impassable, tileYield, visibleResource } from "./tiles.ts";
import { num, pct, str } from "./rulebook.ts";
import type { State, Unit } from "./types.ts";
import type { World } from "./world.ts";

/** "Construct a Farm" → "Farm". */
export function buildName(w: World, build: string): string {
  const row = w.book.get("Builds", build);
  const improvement = str(row, "ImprovementType");
  const route = str(row, "RouteType");
  if (route) return w.book.name("Routes", route);
  return improvement ? w.book.name("Improvements", improvement) : w.book.name("Builds", build);
}

/** Why this improvement cannot be started here yet, or null. Only owned land tiles can be improved. */
export function buildBlocker(w: World, s: State, i: number, build: string): string | null {
  const { book } = w;
  const row = book.get("Builds", build);
  const tile = w.grid.tile(i);
  const route = str(row, "RouteType");
  const citadel = row.ImprovementType === "IMPROVEMENT_CITADEL";
  const bordering = w.grid.neighbors(i).some((n) => s.owners[n] !== undefined);
  if (s.owners[i] === undefined && !route && !(citadel && bordering)) return "outside your borders";
  if (impassable(w, i)) return "nobody can go there";
  if ((tile.plot === "water") !== (num(row, "Water") === 1)) return tile.plot === "water" ? "needs a Work Boat" : "only possible at sea";
  if (s.cities.some((c) => c.tile === i)) return "there is a city here";
  const tech = str(row, "PrereqTech");
  if (tech && !s.techs.includes(tech)) return `needs ${book.name("Technologies", tech)}`;
  if (route) return s.tiles[i]?.route === route || s.tiles[i]?.route === "ROUTE_RAILROAD" ? "already built" : null;
  const growth = feature(w, s, i);
  const clear = growth ? clearing(w, build, growth) : undefined;
  const clearTech = str(clear, "PrereqTech");
  if (clearTech && !s.techs.includes(clearTech)) return `needs ${book.name("Technologies", clearTech)}`;
  const improvement = str(row, "ImprovementType");
  if (!improvement) return clear ? null : "nothing to remove";
  if (s.tiles[i]?.improvement === improvement) return "already built";
  return validImprovement(w, s, i, improvement, clear ? null : growth) ? null : "not possible on this tile";
}

function clearing(w: World, build: string, growth: string): RulesRow | undefined {
  const row = w.book.rows("BuildFeatures", "BuildType", build).find((r) => r.FeatureType === growth);
  return row && num(row, "Remove") === 1 ? row : undefined;
}

function validImprovement(w: World, s: State, i: number, improvement: string, growth: string | null): boolean {
  const { book } = w;
  const row = book.get("Improvements", improvement);
  const tile = w.grid.tile(i);
  const civ = str(row, "CivilizationType");
  if (civ && civ !== w.header.civilization) return false;
  if (num(row, "OnlyCityStateTerritory") === 1) return false;
  if (num(row, "Coastal") === 1 && !coastal(w, i)) return false;
  const around = w.grid.neighbors(i);
  if (num(row, "NoTwoAdjacent") === 1 && around.some((n) => s.tiles[n]?.improvement === improvement)) return false;
  const luxury = (n: number) => num(book.find("Resources", visibleResource(w, s, n) ?? ""), "Happiness") > 0;
  if (num(row, "AdjacentLuxury") === 1 && !around.some(luxury)) return false;
  const resource = visibleResource(w, s, i);
  if (resource) {
    const fits = book.rows("Improvement_ResourceTypes", "ImprovementType", improvement);
    if (fits.some((r) => r.ResourceType === resource && num(r, "ResourceMakesValid") === 1)) return true;
  }
  const fresh = freshWater(w, i);
  const hills = tile.plot === "hills";
  if (num(row, "NoFreshWater") === 1 && fresh) return false;
  if (num(row, "RequiresFlatlands") === 1 && hills) return false;
  if (num(row, "RequiresFlatlandsOrFreshWater") === 1 && hills && !fresh) return false;
  const features = book.rows("Improvement_ValidFeatures", "ImprovementType", improvement);
  const onFeature = growth !== null && features.some((r) => r.FeatureType === growth);
  if (num(row, "RequiresFeature") === 1 && !onFeature) return false;
  const terrain = String(book.table("Terrains")[tile.terrain]!.Type);
  return (
    onFeature ||
    (hills && num(row, "HillsMakesValid") === 1) ||
    (fresh && num(row, "FreshWaterMakesValid") === 1) ||
    book.rows("Improvement_ValidTerrains", "ImprovementType", improvement).some((r) => r.TerrainType === terrain)
  );
}

/** Work needed, in the same units as workRate. */
export function buildTime(w: World, s: State, i: number, build: string): number {
  const growth = feature(w, s, i);
  const extra = growth ? num(clearing(w, build, growth), "Time") : 0;
  return pct(num(w.book.get("Builds", build), "Time") + extra, num(w.speed, "BuildPercent"));
}

export function workRate(w: World, s: State, unit: Unit): number {
  let mod = 100 + policySum(w, s, "WorkerSpeedModifier") + num(w.trait, "WorkerSpeedModifier");
  mod += empireSum(w, s, "WorkerSpeedModifier");
  for (const tech of s.techs) mod += num(w.book.get("Technologies", tech), "WorkerSpeedModifier");
  return pct(num(w.book.get("Units", unit.type), "WorkRate"), mod);
}

export interface Finished {
  improvement: string | null;
  /** Production from a cleared forest. */
  production: number;
}

/** Applies a finished job to the map. */
export function finishBuild(w: World, s: State, i: number, build: string): Finished {
  const growth = feature(w, s, i);
  const clear = growth ? clearing(w, build, growth) : undefined;
  const improvement = str(w.book.get("Builds", build), "ImprovementType");
  const route = str(w.book.get("Builds", build), "RouteType");
  const change = (s.tiles[i] ??= {});
  if (clear) change.cleared = true;
  if (improvement) change.improvement = improvement;
  if (route) change.route = route as "ROUTE_ROAD" | "ROUTE_RAILROAD";
  if (clear || route) s.mapVersion++;
  delete change.work?.[build];
  return { improvement, production: pct(num(clear, "Production"), num(w.speed, "FeatureProductionPercent")) };
}

export function buildsFor(w: World, type: string): string[] {
  return w.book.rows("Unit_Builds", "UnitType", type).map((row) => String(row.BuildType));
}

/** The sea tile a Work Boat should go to next. Resources near the city come first. */
export function boatJob(w: World, s: State, unit: Unit, taken: ReadonlySet<number>): { tile: number; build: string } | null {
  const builds = buildsFor(w, unit.type);
  const open = Object.keys(s.owners).map(Number).filter((i) => w.grid.tile(i).plot === "water" && !taken.has(i) && visibleResource(w, s, i) !== null && !s.tiles[i]?.improvement);
  open.sort((a, b) => w.grid.distance(unit.tile, a) - w.grid.distance(unit.tile, b));
  for (const tile of open) {
    const build = builds.find((b) => !buildBlocker(w, s, tile, b));
    if (build) return { tile, build };
  }
  return null;
}

const VALUE = [14, 12, 8, 7, 15, 5];

/** The most worthwhile improvement for an idle worker: biggest gain for the time it takes. */
export function bestJob(w: World, s: State, unit: Unit, taken: Set<number>): { tile: number; build: string } | null {
  const { book, grid } = w;
  const moves = num(book.get("Units", unit.type), "Moves");
  const rate = Math.max(1, workRate(w, s, unit));
  const builds = buildsFor(w, unit.type).filter((b) => str(book.get("Builds", b), "ImprovementType"));
  let best: { tile: number; build: string } | null = null;
  let bestScore = 0;
  for (const key of Object.keys(s.owners)) {
    const i = Number(key);
    if (taken.has(i) || s.tiles[i]?.improvement) continue;
    if (!s.cities.some((c) => grid.distance(c.tile, i) <= 3)) continue;
    const resource = visibleResource(w, s, i);
    const growth = feature(w, s, i);
    for (const build of builds) {
      if (buildBlocker(w, s, i, build)) continue;
      const improvement = String(book.get("Builds", build).ImprovementType);
      const suits =
        resource !== null &&
        book
          .rows("Improvement_ResourceTypes", "ImprovementType", improvement)
          .some((r) => r.ResourceType === resource && num(r, "ResourceTrade") === 1);
      // Never bury a resource under the wrong improvement, and keep forests unless a resource needs them gone.
      if (resource && !suits) continue;
      const clears = growth !== null && clearing(w, build, growth) !== undefined;
      if (clears && !suits) continue;
      const before = tileYield(w, s, i);
      const after = tileYield(w, { ...s, tiles: { ...s.tiles, [i]: { improvement, cleared: clears } } }, i);
      let value = after.reduce((sum, y, k) => sum + (y - before[k]!) * VALUE[k]!, 0);
      if (suits) value += num(book.get("Resources", resource!), "ResourceUsage") > 0 ? 80 : 10;
      const turns = buildTime(w, s, i, build) / rate + grid.distance(unit.tile, i) / Math.max(1, moves);
      const score = value / (turns + 2);
      if (score > bestScore) {
        bestScore = score;
        best = { tile: i, build };
      }
    }
  }
  return best;
}
