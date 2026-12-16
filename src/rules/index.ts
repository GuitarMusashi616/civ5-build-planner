import { buildTypeNames, type TypeNames } from "../save/hash.ts";

export const RULES_FORMAT = 1;

export type RulesValue = string | number;
/** One database row. Columns that are NULL in the database are left out. */
export type RulesRow = Readonly<Record<string, RulesValue>>;

/** A value we changed because the game's database does not hold the real one. */
export interface RulesCorrection {
  table: string;
  type: string;
  column: string;
  from: RulesValue | null;
  to: RulesValue;
  reason: string;
  /** False until checked against the running game. */
  confirmed: boolean;
}

export interface Rules {
  format: typeof RULES_FORMAT;
  extractedAt: string;
  corrections: RulesCorrection[];
  /** Tables and columns keep the game's own names. */
  tables: Record<string, RulesRow[]>;
  /** English text by TXT_KEY. */
  text: Record<string, string>;
}

/** Names for every object that can appear on a saved map tile. */
export function mapTypeNames(rules: Rules): TypeNames {
  return buildTypeNames(
    ["Features", "Resources", "Improvements", "Builds"].flatMap((table) =>
      (rules.tables[table] ?? []).map((row) => String(row.Type)),
    ),
  );
}
