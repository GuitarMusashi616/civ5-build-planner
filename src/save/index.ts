import { inflateBody } from "./body.ts";
import type { TypeNames } from "./hash.ts";
import { readHeader, type SaveHeader } from "./header.ts";
import { readMap, type GameMap } from "./map.ts";

export { SaveFormatError } from "./errors.ts";
export { buildTypeNames, typeHash, type TypeNames } from "./hash.ts";
export type { SaveHeader } from "./header.ts";
export { BARBARIANS, CITY_STATES_FROM } from "./players.ts";
export type { EntityRef, GameMap, PlotType, Tile } from "./map.ts";

/** In single-player saves the human always has slot 0. */
export const HUMAN_PLAYER = 0;

export interface Save {
  header: SaveHeader;
  map: GameMap;
}

/** Reads a .Civ5Save. Throws SaveFormatError rather than returning a partly understood map. */
export function parseSave(file: Uint8Array, names: TypeNames): Save {
  const { header, end } = readHeader(file);
  return { header, map: readMap(inflateBody(file, end), names, HUMAN_PLAYER) };
}
