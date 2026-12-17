import type { RulesRow } from "../rules/index.ts";
import type { World } from "./world.ts";

// Columns the simulator uses, or that only describe the entry.
const KNOWN: Record<"Buildings" | "Policies" | "Traits", RegExp> = {
  Buildings:
    /^(ID|Type|Description|ShortDescription|Help|BuildingClass|Cost|GoldMaintenance|PrereqTech|PolicyBranchType|Water|River|FreshWater|Hill|Flat|NearbyMountainRequired|FoodKept|Happiness|UnmoddedHappiness|CultureRateModifier|PlotCultureCostModifier|WonderProductionModifier|BuildingProductionModifier|MilitaryProductionModifier|NumCityCostMod|HurryCostModifier|.*Flavor.*|IconIndex|Never(Capture)|Conquest.*|MinAreaSize|Art.*|Display.*|WonderSplash.*|AdvancedStartCost|.*Artifact.*|Capital|UnlockedBy.*|IsDummy|CitiesPrereq|LevelPrereq|XBuiltTriggersIdeologyChoice)$/,
  Policies:
    /^(ID|Type|Description|ShortDescription|Help|PolicyBranchType|CultureCost|Grid.*|Icon.*|Portrait.*|IncludesOneShotFreeUnits|OneShot|Level|PlotCulture.*|CapitalGrowthMod|CityGrowthMod|CapitalUnhappinessMod|HappinessPerXPopulation|NumCitiesFree.*|CulturePerCity|BuildingProductionModifier|WonderProductionModifier|CapitalSettlerProductionModifier|SettlerProductionModifier|WorkerSpeedModifier|GoldenAgeTurns|NumCitiesPolicyCostDiscount|PolicyCostModifier|UnhappinessMod|CityCountUnhappinessMod|ExtraHappiness|ExtraHappinessPerCity|ExtraHappinessPerLuxury|BaseFreeUnits|UnitGoldMaintenanceMod|BuildingGoldMaintenanceMod|UnitPurchaseCostModifier|BuildingPurchaseCostModifier|MilitaryProductionModifier)$/,
  Traits:
    /^(ID|Type|Description|ShortDescription|Help|CityUnhappinessModifier|PopulationUnhappinessModifier|CityCultureBonus|PlotCultureCostModifier|PolicyCostModifier|WonderProductionModifier|CapitalBuildingModifier|WorkerSpeedModifier)$/,
};

const KNOWN_TABLES =
  /^(Building_(YieldChanges|YieldChangesPerPop|YieldModifiers|ClassesNeededInCity|PrereqBuildingClasses|LocalResourceOrs|ResourceQuantityRequirements|LakePlotYieldChanges|SeaPlotYieldChanges|SeaResourceYieldChanges|RiverPlotYieldChanges|FeatureYieldChanges|TerrainYieldChanges|ResourceYieldChanges|UnitCombatProductionModifiers|DomainProductionModifiers)|Policy_(BuildingClassCultureChanges|BuildingClassHappiness|BuildingClassProductionModifiers|BuildingClassYieldChanges|BuildingClassYieldModifiers|CapitalYieldChanges|CapitalYieldModifiers|CapitalYieldPerPopChanges|CityYieldChanges|FreeUnitClasses|ImprovementYieldChanges|PrereqPolicies|UnitCombatProductionModifiers))$/;

const COLUMN = { Buildings: "BuildingType", Policies: "PolicyType", Traits: "TraitType" } as const;
const PREFIX = { Buildings: "Building_", Policies: "Policy_", Traits: "Trait_" } as const;

/** Effects in the game's data that the simulator ignores, so the app can say so. */
export function notSimulated(w: World, table: "Buildings" | "Policies" | "Traits", type: string): string[] {
  const row: RulesRow = w.book.get(table, type);
  const found = Object.entries(row)
    .filter(([column, value]) => value !== 0 && value !== -1 && value !== "" && typeof value === "number" && !KNOWN[table].test(column))
    .map(([column]) => column);
  for (const name of Object.keys(w.book.rules.tables)) {
    if (!name.startsWith(PREFIX[table]) || KNOWN_TABLES.test(name)) continue;
    if (w.book.rows(name, COLUMN[table], type).length > 0) found.push(name.slice(PREFIX[table].length));
  }
  return found.map((name) => name.replace(/([a-z])([A-Z])/g, "$1 $2").toLowerCase());
}
