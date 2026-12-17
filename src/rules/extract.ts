import { RULES_FORMAT, type Rules, type RulesCorrection, type RulesRow } from "./index.ts";

/** The part of SQLite this needs, so it runs on Node's and in the browser. */
export interface Database {
  prepare(sql: string): { all(): Record<string, unknown>[]; get(key: string): Record<string, unknown> | undefined };
}

/** Gameplay tables. The rest of the database is art, sound, UI and AI personality. */
const TABLES =
  /^(Belief|Beliefs|Build|BuildFeatures|Builds|Building|BuildingClasses|Buildings|Civilization|Civilizations|Defines|Domains|Eras|Feature|Features|GameSpeeds|GameSpeed|GoodyHuts|HandicapInfos|HandicapInfo|HurryInfos|Improvement|Improvements|Leader|Leaders|Policies|Policy|PolicyBranch|PolicyBranchTypes|PostDefines|Process|Processes|Project|Projects|Resource|ResourceClasses|Resources|Route|Routes|SpecialistYields|Specialists|Technologies|Technology|Terrain|Terrains|Trait|Traits|Unit|UnitClasses|UnitCombatInfos|UnitPromotions|Units|Worlds|Yields)(_.*)?$/;
const SKIPPED_TABLES =
  /Flavor|AITypes|Approach|SpyNames|UniqueNames|Soundscape|Soundtrack|NewEraVO|AIFreeTechs/;
const SKIPPED_COLUMNS =
  /^(Civilopedia.*|Strategy|.*Atlas.*|PortraitIndex|.*Audio.*|.*Art(Info|Define|Style|DefineTag).*|.*Image.*|Quote|DawnOf.*|MapImage|IconString)$/;
const TEXT_COLUMNS = ["Description", "ShortDescription", "Help", "CityName"];

/** Tables that must be present, with a lower bound that catches an unfinished or wrong database. */
const MINIMUM_ROWS: Record<string, number> = {
  Technologies: 80,
  Policies: 100,
  Units: 100,
  Buildings: 100,
  Terrains: 9,
  Features: 20,
  Resources: 40,
  GameSpeeds: 4,
  Defines: 1000,
};

export function extractRules(game: Database, text: Database, now = new Date()): Rules {
  const names = game
    .prepare("SELECT name FROM sqlite_master WHERE type = 'table' ORDER BY name")
    .all()
    .map((row) => String(row.name))
    .filter((name) => TABLES.test(name) && !SKIPPED_TABLES.test(name));

  const tables: Record<string, RulesRow[]> = {};
  for (const name of names) {
    const rows = game.prepare(`SELECT * FROM "${name}"`).all();
    if (rows.length > 0) tables[name] = rows.map((row) => cleanRow(name, row));
  }
  validate(tables);
  const corrections = correct(tables);
  return {
    format: RULES_FORMAT,
    extractedAt: now.toISOString(),
    corrections,
    tables,
    text: collectText(tables, text),
  };
}

function cleanRow(table: string, row: Record<string, unknown>): RulesRow {
  const out: Record<string, string | number> = {};
  for (const [column, value] of Object.entries(row)) {
    if (value === null || SKIPPED_COLUMNS.test(column)) continue;
    if (typeof value !== "string" && typeof value !== "number") {
      throw new Error(`Unexpected ${typeof value} in ${table}.${column}`);
    }
    out[column] = value;
  }
  return out;
}

function validate(tables: Record<string, RulesRow[]>): void {
  for (const [table, minimum] of Object.entries(MINIMUM_ROWS)) {
    const count = tables[table]?.length ?? 0;
    if (count < minimum) {
      throw new Error(`The game database has only ${count} rows in ${table}. Start Civ 5 once and try again.`);
    }
  }
  if (!tables.Civilizations?.some((row) => row.Type === "CIVILIZATION_ZULU")) {
    throw new Error("The game database was built without Brave New World. Start the game with it enabled and try again.");
  }
}

function correct(tables: Record<string, RulesRow[]>): RulesCorrection[] {
  const units = tables.Units!;
  const index = units.findIndex((row) => row.Type === "UNIT_SETTLER");
  const settler = units[index];
  if (!settler) throw new Error("The game database has no Settler.");
  if (settler.Cost) return [];
  units[index] = { ...settler, Cost: 106 };
  return [
    {
      table: "Units",
      type: "UNIT_SETTLER",
      column: "Cost",
      from: settler.Cost ?? null,
      to: 106,
      reason: "The game's files give no Settler cost. 106 is the value Unciv uses.",
      confirmed: false,
    },
  ];
}

function collectText(tables: Record<string, RulesRow[]>, db: Database): Record<string, string> {
  const keys = new Set<string>();
  for (const rows of Object.values(tables)) {
    for (const row of rows) {
      for (const column of TEXT_COLUMNS) {
        const value = row[column];
        if (typeof value === "string" && value.startsWith("TXT_KEY_")) keys.add(value);
      }
    }
  }
  const lookup = db.prepare("SELECT Text FROM Language_en_US WHERE Tag = ?");
  const out: Record<string, string> = {};
  for (const key of [...keys].sort()) {
    const value = lookup.get(key)?.Text;
    if (typeof value === "string") out[key] = value;
  }
  return out;
}
