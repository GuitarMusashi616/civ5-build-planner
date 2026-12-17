import type { Rules, RulesRow } from "../rules/index.ts";

export const YIELDS = ["FOOD", "PRODUCTION", "GOLD", "SCIENCE", "CULTURE", "FAITH"] as const;
export const FOOD = 0;
export const PRODUCTION = 1;
export const GOLD = 2;
export const SCIENCE = 3;
export const CULTURE = 4;
export const FAITH = 5;
export type YieldVector = number[];

export const noYield = (): YieldVector => [0, 0, 0, 0, 0, 0];
export function addTo(target: YieldVector, add: readonly number[] | undefined): void {
  if (!add) return;
  for (let i = 0; i < target.length; i++) target[i]! += add[i]!;
}

/** Reads the extracted rules through lookups instead of table scans. */
export class Rulebook {
  readonly rules: Rules;
  private readonly byType = new Map<string, Map<string, RulesRow>>();
  private readonly groups = new Map<string, Map<string, RulesRow[]>>();
  private readonly yields = new Map<string, Map<string, YieldVector>>();
  private readonly defines: Map<string, number>;

  constructor(rules: Rules) {
    this.rules = rules;
    this.defines = new Map(this.table("Defines").map((row) => [String(row.Name), Number(row.Value)]));
  }

  table(name: string): readonly RulesRow[] {
    return this.rules.tables[name] ?? [];
  }

  define(name: string): number {
    const value = this.defines.get(name);
    if (value === undefined) throw new Error(`Missing game constant ${name}`);
    return value;
  }

  find(table: string, type: string): RulesRow | undefined {
    let index = this.byType.get(table);
    if (!index) {
      index = new Map(this.table(table).map((row) => [String(row.Type), row]));
      this.byType.set(table, index);
    }
    return index.get(type);
  }

  get(table: string, type: string): RulesRow {
    const row = this.find(table, type);
    if (!row) throw new Error(`${type} is not in the rules (${table})`);
    return row;
  }

  /** Rows of `table` whose `column` equals `value`. */
  rows(table: string, column: string, value: string): readonly RulesRow[] {
    const key = `${table}.${column}`;
    let group = this.groups.get(key);
    if (!group) {
      group = new Map();
      for (const row of this.table(table)) {
        const id = String(row[column]);
        const list = group.get(id);
        if (list) list.push(row);
        else group.set(id, [row]);
      }
      this.groups.set(key, group);
    }
    return group.get(value) ?? [];
  }

  /** Sums the yields in `table` for the given column values, e.g. (Terrain_Yields, TerrainType: TERRAIN_GRASS). */
  yieldsOf(table: string, where: Record<string, string>, valueColumn = "Yield"): YieldVector {
    // This runs hundreds of thousands of times per simulation, so the key is put together by hand.
    let key = valueColumn;
    for (const column in where) key += "|" + where[column];
    let cache = this.yields.get(table);
    if (!cache) this.yields.set(table, (cache = new Map()));
    let vector = cache.get(key);
    if (!vector) {
      vector = noYield();
      const [[column, value] = ["", ""], ...others] = Object.entries(where);
      for (const row of this.rows(table, column, value)) {
        if (others.some(([c, v]) => row[c] !== v)) continue;
        const index = YIELDS.indexOf(String(row.YieldType).slice(6) as (typeof YIELDS)[number]);
        if (index >= 0) vector[index]! += num(row, valueColumn);
      }
      cache.set(key, vector);
    }
    return vector;
  }

  name(table: string, type: string): string {
    const row = this.find(table, type);
    const text = row && this.rules.text[String(row.Description ?? row.ShortDescription)];
    return text ? plain(text) : titleCase(type);
  }

  help(table: string, type: string): string {
    const row = this.find(table, type);
    return plain((row && this.rules.text[String(row.Help)]) ?? "");
  }
}

export function num(row: RulesRow | undefined, column: string): number {
  return Number(row?.[column] ?? 0);
}

export function str(row: RulesRow | undefined, column: string): string | null {
  const value = row?.[column];
  return typeof value === "string" && value !== "" && value !== "NULL" ? value : null;
}

/** Integer percentage the way the game does it: multiply, then drop the remainder. */
export function pct(value: number, percent: number): number {
  return Math.trunc((value * percent) / 100);
}

function plain(text: string): string {
  return text
    .replace(/\[NEWLINE\]/g, " ")
    .replace(/\[(ICON|COLOR|ENDCOLOR|LINK|\\LINK)[^\]]*\]/g, "")
    .replace(/\{[^}]*\}/g, "")
    .replace(/\s+/g, " ")
    .trim();
}

function titleCase(type: string): string {
  return type
    .split("_")
    .slice(1)
    .map((word) => word.charAt(0) + word.slice(1).toLowerCase())
    .join(" ");
}
