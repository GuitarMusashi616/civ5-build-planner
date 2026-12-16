import { DatabaseSync } from "node:sqlite";
import { describe, expect, it } from "vitest";
import { extractRules } from "../src/rules/extract.ts";

function databases({ civ = "CIVILIZATION_ZULU", settlerCost = 0, techs = 81 } = {}) {
  const game = new DatabaseSync(":memory:");
  const fill = (table: string, prefix: string, count: number) => {
    game.exec(`CREATE TABLE ${table} (ID INTEGER, Type TEXT, Description TEXT, IconAtlas TEXT, Cost INTEGER)`);
    const insert = game.prepare(`INSERT INTO ${table} VALUES (?, ?, ?, 'ATLAS', 10)`);
    for (let i = 0; i < count; i++) insert.run(i, `${prefix}_${i}`, `TXT_KEY_${prefix}_${i}`);
  };
  fill("Technologies", "TECH", techs);
  fill("Policies", "POLICY", 111);
  fill("Units", "UNIT", 148);
  fill("Buildings", "BUILDING", 140);
  fill("Terrains", "TERRAIN", 9);
  fill("Features", "FEATURE", 25);
  fill("Resources", "RESOURCE", 42);
  fill("GameSpeeds", "GAMESPEED", 4);
  fill("Defines", "DEFINE", 1703);
  fill("Unit_Flavors", "FLAVOR", 1);
  fill("ArtDefine_UnitInfos", "ART", 1);
  game.exec("CREATE TABLE Civilizations (Type TEXT)");
  game.prepare("INSERT INTO Civilizations VALUES (?)").run(civ);
  game.prepare("UPDATE Units SET Type = 'UNIT_SETTLER', Cost = ? WHERE ID = 0").run(settlerCost);
  const text = new DatabaseSync(":memory:");
  text.exec("CREATE TABLE Language_en_US (Tag TEXT, Text TEXT)");
  text.exec("INSERT INTO Language_en_US VALUES ('TXT_KEY_TECH_1', 'Mining'), ('TXT_KEY_UNUSED', 'x')");
  return [game, text] as const;
}

describe("extractRules", () => {
  it("keeps gameplay tables and text, without art or AI data", () => {
    const rules = extractRules(...databases());
    expect(rules.tables.Technologies).toHaveLength(81);
    expect(rules.tables.Technologies![1]).toEqual({
      ID: 1,
      Type: "TECH_1",
      Description: "TXT_KEY_TECH_1",
      Cost: 10,
    });
    expect(rules.tables.Unit_Flavors).toBeUndefined();
    expect(rules.tables.ArtDefine_UnitInfos).toBeUndefined();
    expect(rules.text).toEqual({ TXT_KEY_TECH_1: "Mining" });
  });

  it("fills in the missing Settler cost and records that it did", () => {
    const rules = extractRules(...databases());
    expect(rules.tables.Units![0]!.Cost).toBe(106);
    expect(rules.corrections).toMatchObject([{ type: "UNIT_SETTLER", from: 0, to: 106, confirmed: false }]);
  });

  it("leaves a real Settler cost alone", () => {
    const rules = extractRules(...databases({ settlerCost: 90 }));
    expect(rules.tables.Units![0]!.Cost).toBe(90);
    expect(rules.corrections).toEqual([]);
  });

  it("rejects an unfinished database or one without Brave New World", () => {
    expect(() => extractRules(...databases({ techs: 3 }))).toThrow(/only 3 rows in Technologies/);
    expect(() => extractRules(...databases({ civ: "CIVILIZATION_ROME" }))).toThrow(/Brave New World/);
  });
});
