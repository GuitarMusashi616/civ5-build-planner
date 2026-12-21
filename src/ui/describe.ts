import { DESCRIPTIVE, IGNORED, notSimulated, type Described } from "../sim/coverage.ts";
import { PEOPLE_BRANCH } from "../sim/religion.ts";
import type { RulesRow } from "../rules/index.ts";
import { num, str } from "../sim/rulebook.ts";
import type { World } from "../sim/world.ts";

/** Something in the rules the player can read about. */
export interface InfoRef {
  table: InfoTable;
  type: string;
}
export type InfoTable = "Technologies" | "Units" | "Buildings" | "Policies" | "Beliefs" | "UnitPromotions" | "Improvements" | "Resources";

export interface Description {
  title: string;
  kind: string;
  facts: [string, string][];
  /** Paragraphs of the game's own help text. */
  text: string[];
  /** Named groups of related entries, each of which can be opened in turn. */
  links: { label: string; items: (InfoRef & { name: string; note?: string })[] }[];
  notSimulated: string[];
  /** Further named parts, such as what opening and completing a policy branch give. */
  sections: Section[];
}

/** One effect read from the rules, and whether the planner plays it out. */
export interface Effect {
  text: string;
  simulated: boolean;
}

export interface Section {
  label: string;
  text: string[];
  effects: Effect[];
}

const DESCRIBED = new Set<string>(["Buildings", "Policies", "Beliefs", "UnitPromotions"]);

export function describe(w: World, { table, type }: InfoRef): Description {
  const { book } = w;
  const row = book.find(table, type);
  const name = (t: InfoTable, ty: string) => book.name(t, ty);
  const ref = (t: InfoTable, ty: string, note?: string) => ({ table: t, type: ty, name: name(t, ty), note });
  const short = table === "Beliefs" ? str(row, "ShortDescription") : null;
  const title = (short && book.rules.text[short]) || name(table, type);
  const out: Description = { title, kind: KIND[table], facts: [], text: helpText(w, table, row), links: [], notSimulated: [], sections: [] };
  if (!row) return out;
  if (DESCRIBED.has(table)) out.notSimulated = notSimulated(w, table as Described, type);
  const tech = str(row, "PrereqTech");
  const needs = (label = "Requires") => tech && out.links.push({ label, items: [ref("Technologies", tech)] });

  switch (table) {
    case "Technologies": {
      out.kind = `${book.name("Eras", String(row.Era))} technology`;
      out.facts.push(["Cost", `${num(row, "Cost")} science`]);
      const owned = (rows: Iterable<RulesRow>) => [...rows].filter((r) => r.PrereqTech === type && num(r, "Cost") > 0);
      const units = owned(w.units.values());
      const buildings = owned(w.buildings.values());
      const isWonder = (b: RulesRow) => num(book.find("BuildingClasses", String(b.BuildingClass)), "MaxGlobalInstances") > 0;
      const unitNote = (u: RulesRow) => [num(u, "Combat") && `${num(u, "Combat")} strength`, num(u, "RangedCombat") && `${num(u, "RangedCombat")} ranged`, `${num(u, "Cost")} production`].filter(Boolean).join(" · ");
      const groups: [string, Description["links"][number]["items"]][] = [
        ["Units", units.map((u) => ref("Units", String(u.Type), unitNote(u)))],
        ["Buildings", buildings.filter((b) => !isWonder(b)).map((b) => ref("Buildings", String(b.Type), `${num(b, "Cost")} production`))],
        ["Wonders", buildings.filter(isWonder).map((b) => ref("Buildings", String(b.Type), `${num(b, "Cost")} production`))],
        ["Worker actions", book.rows("Builds", "PrereqTech", type).filter((b) => num(b, "ShowInTechTree") !== 0).map((b) => {
          const improvement = str(b, "ImprovementType");
          return improvement ? ref("Improvements", improvement) : { table: "Improvements" as const, type: "", name: book.name("Builds", String(b.Type)) };
        })],
        ["Reveals", book.rows("Resources", "TechReveal", type).map((r) => ref("Resources", String(r.Type)))],
        ["Improves", book.rows("Improvement_TechYieldChanges", "TechType", type).map((r) => ref("Improvements", String(r.ImprovementType), yieldText(r)))],
        ["Requires", book.rows("Technology_PrereqTechs", "TechType", type).map((r) => ref("Technologies", String(r.PrereqTech)))],
        ["Leads to", book.rows("Technology_PrereqTechs", "PrereqTech", type).map((r) => ref("Technologies", String(r.TechType)))],
      ];
      for (const [label, items] of groups) if (items.length > 0) out.links.push({ label, items });
      break;
    }
    case "Units": {
      const facts: [string, number, string][] = [["Strength", num(row, "Combat"), ""], ["Ranged", num(row, "RangedCombat"), ""], ["Range", num(row, "Range"), ""], ["Moves", num(row, "Moves"), ""], ["Cost", num(row, "Cost"), " production"], ["Faith cost", num(row, "FaithCost"), " faith"]];
      for (const [label, value, unit] of facts) if (value > 0) out.facts.push([label, `${value}${unit}`]);
      const resources = book.rows("Unit_ResourceQuantityRequirements", "UnitType", type).map((r) => ref("Resources", String(r.ResourceType), `${num(r, "Cost")}`));
      needs();
      if (resources.length > 0) out.links.push({ label: "Uses", items: resources });
      const upgrades = book.rows("Unit_ClassUpgrades", "UnitType", type).map((r) => book.find("UnitClasses", String(r.UnitClassType))).map((c) => c && str(c, "DefaultUnit")).filter((u): u is string => !!u);
      if (upgrades.length > 0) out.links.push({ label: "Upgrades to", items: upgrades.map((u) => ref("Units", u)) });
      break;
    }
    case "Buildings": {
      if (num(row, "Cost") > 0) out.facts.push(["Cost", `${num(row, "Cost")} production`]);
      if (num(row, "FaithCost") > 0) out.facts.push(["Faith cost", `${num(row, "FaithCost")} faith`]);
      if (num(row, "GoldMaintenance") > 0) out.facts.push(["Upkeep", `${num(row, "GoldMaintenance")} gold/turn`]);
      const yields = book.rows("Building_YieldChanges", "BuildingType", type).map(yieldText).filter(Boolean);
      if (yields.length > 0) out.facts.push(["Yields", yields.join(", ")]);
      needs();
      break;
    }
    case "Policies": {
      const branch = policyBranch(w, type);
      const branchType = branch && String(branch.Type);
      const opener = str(branch, "FreePolicy");
      const finisher = str(branch, "FreeFinishingPolicy");
      if (branchType) {
        const branchName = book.name("PolicyBranchTypes", branchType);
        out.kind = type === opener ? "Policy branch opener" : type === finisher ? "Policy branch completion" : `${branchName} policy`;
        const era = str(branch, "EraPrereq");
        if (era) out.facts.push(["Needs", `the ${book.name("Eras", era)}`]);
        if (type !== opener && type !== finisher) out.sections.push({ label: `Adopting ${out.title}`, text: [], effects: policyEffects(w, type) });
        // The branch's own help text says what opening and finishing it do, in that order.
        const paragraphs = helpText(w, "Policies", book.find("PolicyBranchTypes", branchType));
        const finishText = paragraphs.filter((p) => /\ball (the )?polic/i.test(p));
        const openText = paragraphs.slice(1).filter((p) => !finishText.includes(p));
        if (type === opener || type === finisher) out.text = paragraphs.slice(0, 1);
        else out.text = out.text.filter((p) => p !== out.title);
        if (opener) {
          const unlocks = book.table("Buildings").filter((b) => b.PolicyBranchType === branchType).map((b): Effect => ({ text: `Lets you build ${book.name("Buildings", String(b.Type))}`, simulated: true }));
          out.sections.push({ label: `Opening ${branchName}`, text: openText, effects: [...policyEffects(w, opener), ...unlocks] });
        }
        if (finisher) {
          const people = Object.entries(PEOPLE_BRANCH)
            .filter(([, b]) => b === branchType)
            .map(([cls]): Effect => ({ text: `Lets you buy ${book.name("UnitClasses", cls)}s with faith from the Industrial Era`, simulated: true }));
          out.sections.push({ label: `Completing ${branchName} (every policy in it)`, text: finishText, effects: [...policyEffects(w, finisher), ...people] });
        }
      } else out.sections.push({ label: "Effects", text: [], effects: policyEffects(w, type) });
      const prereqs = book.rows("Policy_PrereqPolicies", "PolicyType", type).map((r) => ref("Policies", String(r.PrereqPolicy)));
      if (prereqs.length > 0) out.links.push({ label: "Requires", items: prereqs });
      const next = book.rows("Policy_PrereqPolicies", "PrereqPolicy", type).map((r) => ref("Policies", String(r.PolicyType)));
      if (next.length > 0) out.links.push({ label: "Leads to", items: next });
      break;
    }
    case "Improvements": {
      const yields = book.rows("Improvement_Yields", "ImprovementType", type).map(yieldText).filter(Boolean);
      if (yields.length > 0) out.facts.push(["Yields", yields.join(", ")]);
      const build = book.rows("Builds", "ImprovementType", type)[0];
      const t = str(build, "PrereqTech");
      if (t) out.links.push({ label: "Requires", items: [ref("Technologies", t)] });
      const on = book.rows("Improvement_ResourceTypes", "ImprovementType", type).map((r) => ref("Resources", String(r.ResourceType)));
      if (on.length > 0) out.links.push({ label: "Improves resources", items: on });
      break;
    }
    case "Resources": {
      const yields = book.rows("Resource_YieldChanges", "ResourceType", type).map(yieldText).filter(Boolean);
      if (yields.length > 0) out.facts.push(["Yields", yields.join(", ")]);
      if (num(row, "Happiness") > 0) out.facts.push(["Happiness", `+${num(row, "Happiness")} (luxury)`]);
      const reveal = str(row, "TechReveal");
      if (reveal) out.links.push({ label: "Revealed by", items: [ref("Technologies", reveal)] });
      const improvement = book.rows("Improvement_ResourceTypes", "ResourceType", type).map((r) => ref("Improvements", String(r.ImprovementType)));
      if (improvement.length > 0) out.links.push({ label: "Improved by", items: improvement });
      break;
    }
  }
  return out;
}

const KIND: Record<InfoTable, string> = {
  Technologies: "Technology", Units: "Unit", Buildings: "Building", Policies: "Policy", Beliefs: "Belief", UnitPromotions: "Promotion", Improvements: "Improvement", Resources: "Resource",
};

function yieldText(r: RulesRow): string {
  const amount = num(r, "Yield");
  if (!amount) return "";
  const what = String(r.YieldType).replace("YIELD_", "").toLowerCase();
  return `${amount > 0 ? "+" : ""}${amount} ${what}`;
}

/** The game's help text as paragraphs, without markup. Beliefs keep theirs in Description. */
function helpText(w: World, table: InfoTable, row: RulesRow | undefined): string[] {
  if (!row) return [];
  const key = str(row, "Help") ?? (table === "Beliefs" ? str(row, "Description") : null);
  let text = key ? w.book.rules.text[key] : undefined;
  // Some entries just point at another entry's text.
  text = text?.replace(/\{(TXT_KEY_[A-Z0-9_]+)\}/g, (_, k: string) => w.book.rules.text[k] ?? "");
  if (!text) return [];
  return text
    .split(/\[NEWLINE\]/)
    .map((line) => line.replace(/\[(ICON|COLOR|ENDCOLOR|LINK|\\LINK)[^\]]*\]/g, "").replace(/\{[^}]*\}/g, "").replace(/\s+/g, " ").trim())
    .filter((line) => line && !/^-+$/.test(line));
}

/** The branch a policy belongs to, including the policies that open and complete it. */
export function policyBranch(w: World, policy: string): RulesRow | undefined {
  const own = str(w.book.find("Policies", policy), "PolicyBranchType");
  if (own) return w.book.find("PolicyBranchTypes", own);
  return w.book.table("PolicyBranchTypes").find((b) => b.FreePolicy === policy || b.FreeFinishingPolicy === policy);
}

const YIELD = (r: RulesRow) => String(r.YieldType ?? "").replace("YIELD_", "").toLowerCase();
const signed = (n: number) => `${n > 0 ? "+" : ""}${n}`;

/** How each extra policy table reads as a sentence. */
const POLICY_TABLES: Record<string, (w: World, r: RulesRow) => string> = {
  Policy_BuildingClassCultureChanges: (w, r) => `${signed(num(r, "CultureChange"))} culture from each ${w.book.name("BuildingClasses", String(r.BuildingClassType))}`,
  Policy_BuildingClassHappiness: (w, r) => `${signed(num(r, "Happiness"))} happiness from each ${w.book.name("BuildingClasses", String(r.BuildingClassType))}`,
  Policy_BuildingClassProductionModifiers: (w, r) => `${signed(num(r, "ProductionModifier"))}% production toward ${w.book.name("BuildingClasses", String(r.BuildingClassType))}`,
  Policy_BuildingClassTourismModifiers: (w, r) => `${signed(num(r, "TourismModifier"))}% tourism from ${w.book.name("BuildingClasses", String(r.BuildingClassType))}`,
  Policy_BuildingClassYieldChanges: (w, r) => `${signed(num(r, "YieldChange"))} ${YIELD(r)} from each ${w.book.name("BuildingClasses", String(r.BuildingClassType))}`,
  Policy_BuildingClassYieldModifiers: (w, r) => `${signed(num(r, "YieldMod"))}% ${YIELD(r)} in cities with a ${w.book.name("BuildingClasses", String(r.BuildingClassType))}`,
  Policy_CapitalYieldChanges: (_, r) => `${signed(num(r, "Yield"))} ${YIELD(r)} in the capital`,
  Policy_CapitalYieldModifiers: (_, r) => `${signed(num(r, "Yield"))}% ${YIELD(r)} in the capital`,
  Policy_CapitalYieldPerPopChanges: (_, r) => `${signed(num(r, "Yield") / 100)} ${YIELD(r)} per citizen in the capital`,
  Policy_CityYieldChanges: (_, r) => `${signed(num(r, "Yield"))} ${YIELD(r)} in every city`,
  Policy_CoastalCityYieldChanges: (_, r) => `${signed(num(r, "Yield"))} ${YIELD(r)} in every coastal city`,
  Policy_FreePromotions: (w, r) => `Units get ${w.book.name("UnitPromotions", String(r.PromotionType))}`,
  Policy_FreeUnitClasses: (w, r) => `${num(r, "Count")} free ${w.book.name("UnitClasses", String(r.UnitClassType))}`,
  Policy_GreatWorkYieldChanges: (_, r) => `${signed(num(r, "Yield"))} ${YIELD(r)} from each Great Work`,
  Policy_HurryModifiers: (_, r) => `${signed(num(r, "HurryCostModifier"))}% cost to buy things with gold`,
  Policy_ImprovementCultureChanges: (w, r) => `${signed(num(r, "CultureChange"))} culture from each ${w.book.name("Improvements", String(r.ImprovementType))}`,
  Policy_ImprovementYieldChanges: (w, r) => `${signed(num(r, "Yield"))} ${YIELD(r)} from each ${w.book.name("Improvements", String(r.ImprovementType))}`,
  Policy_SpecialistExtraYields: (_, r) => `${signed(num(r, "Yield"))} ${YIELD(r)} from each specialist`,
  Policy_TourismOnUnitCreation: (w, r) => `${num(r, "Tourism")} tourism when a ${w.book.name("UnitClasses", String(r.UnitClassType))} is born`,
  Policy_UnitCombatProductionModifiers: (w, r) => `${signed(num(r, "ProductionModifier"))}% production toward ${w.book.name("UnitCombatInfos", String(r.UnitCombatType))} units`,
};

/** Every effect a policy has in the rules, read straight from its columns and extra tables. */
export function policyEffects(w: World, policy: string): Effect[] {
  const row = w.book.find("Policies", policy);
  if (!row) return [];
  const ignored = new Set(IGNORED.Policies);
  const out: Effect[] = [];
  for (const [column, value] of Object.entries(row)) {
    if (typeof value !== "number" || value === 0 || value === -1 || column === "ID" || DESCRIPTIVE.Policies.test(column)) continue;
    out.push({ text: columnText(column, value), simulated: !ignored.has(column) });
  }
  for (const [table, say] of Object.entries(POLICY_TABLES)) {
    for (const r of w.book.rows(table, "PolicyType", policy)) out.push({ text: say(w, r), simulated: !ignored.has(table) });
  }
  return out;
}

/** Columns that read badly when spelled out word by word. */
const COLUMN_TEXT: Record<string, (v: number) => string> = {
  HappinessPerXPopulation: (v) => `+1 happiness for every ${v} citizens in a city`,
  NumCitiesFreeFoodBuilding: (v) => `A free food building (such as an Aqueduct) in your first ${v} cities`,
  NumCitiesFreeCultureBuilding: (v) => `A free culture building (such as a Monument) in your first ${v} cities`,
  PlotCultureExponentModifier: (v) => `${signed(v)}% to how fast border growth gets dearer`,
  PlotCultureCostModifier: (v) => `${signed(v)}% culture needed for border growth`,
  NumFreeTechs: (v) => `${v} free ${v === 1 ? "technology" : "technologies"}`,
  NumFreePolicies: (v) => `${v} free ${v === 1 ? "policy" : "policies"}`,
  NumFreeGreatPeople: (v) => `${v} free Great ${v === 1 ? "Person" : "People"} of your choice`,
  CulturePerCity: (v) => `${signed(v)} culture in every city`,
  ExtraHappinessPerCity: (v) => `${signed(v)} happiness per city`,
  GoldenAgeTurns: (v) => `A golden age of ${v} turns`,
  NewCityExtraPopulation: (v) => `${signed(v)} citizens in each new city`,
};

/** A column such as CityGrowthMod = 15 as "City growth +15%". */
function columnText(column: string, value: number): string {
  const special = COLUMN_TEXT[column];
  if (special) return special(value);
  const words = column.replace(/([a-z0-9])([A-Z])/g, "$1 $2").replace(/([A-Z]+)([A-Z][a-z])/g, "$1 $2").toLowerCase();
  const percent = /\b(mod|modifier|percent)\b/.test(words) || /^(happiness to|culture from|gold from)/.test(words);
  const label = words.replace(/\b(mod|modifier|change)\b/g, "").replace(/\bnum\b/, "number of").replace(/\s+/g, " ").trim();
  const flag = value === 1 && !percent && /^(half|always|reveal|garrison|enables|able|add|second|golden age culture bonus disabled|free specialist)/.test(label);
  return flag ? label[0]!.toUpperCase() + label.slice(1) : `${label[0]!.toUpperCase()}${label.slice(1)}: ${signed(value)}${percent ? "%" : ""}`;
}
