import type { World } from "./world.ts";

export type Described = "Buildings" | "Policies" | "Traits" | "Beliefs" | "UnitPromotions";

/**
 * Effects in the game's data that the simulator does not calculate. Both numeric columns and extra tables
 * are listed. A test compares this list with what the simulator reads, so it cannot go stale unnoticed.
 */
export const IGNORED: Record<Described, string[]> = {
  Buildings: [
    "TechEnhancedTourism", "LandmarksTourismPercent", "GreatWorksTourismModifier", "PlotBuyCostModifier", "GlobalPlotBuyCostModifier", "ExtraLuxuries",
    "TradeRouteRecipientBonus", "SpaceProductionModifier", "GlobalSpaceProductionModifier", "BorderObstacle", "ExtraLeagueVotes",
    "UnitUpgradeCostMod", "NukeModifier", "EspionageModifier", "GlobalEspionageModifier", "ExtraSpies", "SpyRankChange", "InstantSpyRankChange",
    "AffectSpiesNow", "NullifyInfluenceModifier", "Airlift", "AirModifier",
    "Building_DomainFreeExperiencePerGreatWork", "Building_ThemingBonuses",
  ],
  Policies: [
    "GarrisonedCityRangeStrikeModifier", "CultureFromBarbarianKills", "BarbarianCombatBonus", "AlwaysSeeBarbCamps", "UnitUpgradeCostMod", "SecondReligionPantheon",
    "MinorFriendshipDecayMod", "MinorGoldFriendshipMod", "MinorFriendshipMinimum", "MinorScienceAllies", "MinorResourceBonus", "MinorGreatPeopleAllies", "GoldFromKills",
    "SharedReligionTourismModifier", "TradeRouteTourismModifier", "OpenBordersTourismModifier", "ThemingBonusMultiplier", "RiggingElectionModifier", "SharedIdeologyTradeGoldChange",
    "MilitaryUnitGiftExtraInfluence", "ProtectedMinorPerTurnInfluence", "EnablesSSPartPurchase", "EnablesSSPartHurry", "CatchSpiesModifier", "SharedIdeologyTourismModifier",
    "LessHappyTourismModifier", "CityStateUnitFrequencyModifier", "StealTechFasterModifier", "CommonFoeTourismModifier", "AfraidMinorPerTurnInfluence", "MinorBullyScoreModifier",
    "Policy_BuildingClassTourismModifiers", "Policy_TourismOnUnitCreation",
  ],
  Traits: [
    "ExtraSpies", "CityStateBonusModifier", "CityStateFriendshipModifier", "LandBarbarianConversionPercent", "PlotBuyCostModifier", "CultureFromKills", "CapitalThemingBonusModifier",
    "NaturalWonderFirstFinderGold", "NaturalWonderSubsequentFinderGold", "NaturalWonderHappinessModifier", "NearbyImprovementCombatBonus", "NearbyImprovementBonusRange",
    "GreatPersonGiftInfluence", "DOFGreatPersonModifier", "AbleToAnnexCityStates", "CrossesMountainsAfterGreatGeneral", "LuxuryHappinessRetention", "CombatBonusVsLargerCiv",
    "GoldenAgeTourismModifier", "UniqueLuxuryCities", "UniqueLuxuryQuantity", "Trait_YieldChangesIncomingTradeRoute",
  ],
  Beliefs: [
    "FaithFromKills", "CityRangeStrikeModifier", "CombatModifierFriendlyCities", "FriendlyCityStateSpreadModifier", "CityStateMinimumInfluence", "CityStateInfluenceModifier",
    "ConvertsBarbarians", "FaithBuildingTourism", "SpyPressure", "InquisitorPressureRetention", "Belief_BuildingClassTourism",
  ],
  UnitPromotions: [
    "InstaHeal", "VisibilityChange", "EnemyHealChange", "RangeAttackIgnoreLOS", "InterceptionCombatModifier", "AirSweepCombatModifier", "NumInterceptionChange",
    "InterceptionDefenseDamageModifier", "ExtraWithdrawal", "CityAttackPlunderModifier", "CargoChange", "FriendlyLandsAttackModifier", "InterceptChanceChange",
    "EvasionChange", "HoveringUnit", "CanMoveImpassable", "FlatMovementCost", "DropRange", "FreePillageMoves", "HPHealedIfDestroyEnemy", "ExperiencePercent",
    "NearbyEnemyCombatMod", "CapitalDefenseModifier", "GreatGeneralReceivesMovement", "GreatGeneralCombatModifier", "CaptureDefeatedEnemy", "TradeMissionInfluenceModifier",
    "HeavyCharge", "GoldenAgeValueFromKills", "HasPostCombatPromotions", "EnemyDamageChance", "IgnoreZOC",
  ],
};

/** Columns that carry no effect of their own, or belong to an effect listed above. */
export const DESCRIPTIVE: Record<Described, RegExp> = {
  Buildings: /^(MinAreaSize|DisplayPosition|CityWall|NukeImmune|XBuiltTriggersIdeologyChoice|Espionage|Capital|AllowsRangeStrike)$/,
  Policies: /^(CultureCost|Grid[XY]|IncludesOneShotFreeUnits|OneShot|Level)$/,
  Traits: /^(Max(Global|Team|Player)BuildingProductionModifier|UniqueLuxuryRequiresNewArea|Trait_ExtraYieldThresholds|Trait_YieldChanges)$/,
  Beliefs: /^(MaxDistance)$/,
  UnitPromotions:
    /^(OrderPriority|AllowsEmbarkation|EmbarkExtraVisibility|LostWithUpgrade|Recon|AirSweepCapable|RivalTerritory|GreatGeneral|GreatAdmiral|HealIfDestroyExcludesBarbarians|NearbyEnemyCombatRange|CapitalDefenseFalloff|CityAttackOnly|ReligiousStrengthLossRivalTerritory|EnemyDamage|CanMoveAfterAttacking|(Open|Rough)(Attack|Defense)|UnitPromotions_(CivilianUnitType|PostCombatRandomPromotion))$/,
};

/** Table prefix and key column of the extra tables that belong to each main table. */
export const EXTRA: Record<Described, { prefix: string; key: string }> = {
  Buildings: { prefix: "Building_", key: "BuildingType" },
  Policies: { prefix: "Policy_", key: "PolicyType" },
  Traits: { prefix: "Trait_", key: "TraitType" },
  Beliefs: { prefix: "Belief_", key: "BeliefType" },
  UnitPromotions: { prefix: "UnitPromotions_", key: "PromotionType" },
};

/** Effects of this entry that the simulator ignores, so the app can say so. */
export function notSimulated(w: World, table: Described, type: string): string[] {
  const row = w.book.get(table, type);
  const { prefix, key } = EXTRA[table];
  return IGNORED[table]
    .filter((name) => (name.startsWith(prefix) ? w.book.rows(name, key, type).length > 0 : typeof row[name] === "number" && row[name] !== 0 && row[name] !== -1))
    .map((name) => name.replace(prefix, "").replace(/([a-z])([A-Z])/g, "$1 $2").toLowerCase());
}
