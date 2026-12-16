import { SaveFormatError } from "./errors.ts";
import type { TypeNames } from "./hash.ts";
import { Reader } from "./reader.ts";

// Array sizes in the Brave New World build of the game.
const PLAYER_SLOTS = 80; // also the number of team slots
const MAJOR_CIVS = 22;
const YIELDS = 6;
const REVEALED_BYTES = 16;

const MAP_VERSION = 1;
const TILE_VERSION = 7;
const MAX_SIDE = 256;

export const PLOT_TYPES = ["mountain", "hills", "flat", "water"] as const;
export type PlotType = (typeof PLOT_TYPES)[number];

/** Who owns something, and its ID within that player. */
export interface EntityRef {
  owner: number;
  id: number;
}

export interface Tile {
  x: number;
  y: number;
  plot: PlotType;
  /** Row ID in the game's Terrains table. */
  terrain: number;
  feature: string | null;
  resource: string | null;
  /** How much of the resource is here, e.g. 2 or 6 iron. */
  resourceCount: number;
  improvement: string | null;
  improvementUnderConstruction: string | null;
  pillaged: boolean;
  /** Row ID in the game's Routes table. */
  route: number | null;
  /**
   * Rivers along this tile's east, south-east and south-west edges. The other three edges are
   * stored on the neighbours. Odd rows sit half a tile further east than even rows.
   */
  river: { e: boolean; se: boolean; sw: boolean };
  /** Tiles on the same landmass or body of water share an area. */
  area: number;
  isStart: boolean;
  owner: number | null;
  city: EntityRef | null;
  workedBy: EntityRef | null;
  units: EntityRef[];
  /** Base yields as the game computed them: food, production, gold, science, culture, faith. */
  yields: number[];
  /** Explored by the requested player's team. */
  explored: boolean;
}

export interface GameMap {
  /** Identical for every save of the same game. */
  guid: string;
  width: number;
  height: number;
  wrapX: boolean;
  wrapY: boolean;
  /** Row by row from the south-west corner: index = y * width + x. */
  tiles: Tile[];
}

interface MapHeader extends Omit<GameMap, "tiles"> {}

function readMapHeader(reader: Reader): MapHeader {
  if (reader.u32() !== MAP_VERSION) throw new SaveFormatError("Unexpected map version");
  const width = reader.i32();
  const height = reader.i32();
  reader.skip(4 * 5); // land tiles, owned tiles, natural wonders, top and bottom latitude
  const wrapX = reader.bool();
  const wrapY = reader.bool();
  const guid = reader.hex(16);
  skipHashedArray(reader, 4); // resource totals
  skipHashedArray(reader, 4); // resource totals on land
  return { guid, width, height, wrapX, wrapY };
}

/** Skips a counted list of (type hash, value) pairs. An unused slot is a zero hash without a value. */
function skipHashedArray(reader: Reader, valueSize: number): void {
  const count = reader.u32();
  if (count > 1000) throw new SaveFormatError(`Unreasonable list length ${count}`);
  for (let i = 0; i < count; i++) {
    if (reader.u32() !== 0) reader.skip(valueSize);
  }
}

/** The map has no marker, so look for its header and confirm that the first tile follows. */
function findMap(body: Uint8Array): { header: MapHeader; tilesAt: number } {
  const view = new DataView(body.buffer, body.byteOffset, body.byteLength);
  for (let at = 0; at + 64 < body.length; at++) {
    if (body[at] !== MAP_VERSION || view.getUint32(at, true) !== MAP_VERSION) continue;
    const width = view.getUint32(at + 4, true);
    const height = view.getUint32(at + 8, true);
    if (width < 1 || width > MAX_SIDE || height < 1 || height > MAX_SIDE) continue;
    try {
      const reader = new Reader(body, at);
      const header = readMapHeader(reader);
      const tilesAt = reader.offset;
      if (reader.u32() === TILE_VERSION && reader.i16() === 0 && reader.i16() === 0) {
        return { header, tilesAt };
      }
    } catch (error) {
      if (!(error instanceof SaveFormatError)) throw error;
    }
  }
  throw new SaveFormatError("Could not find the map in this save. Only Brave New World saves are supported.");
}

export function readMap(body: Uint8Array, names: TypeNames, player: number): GameMap {
  const { header, tilesAt } = findMap(body);
  const reader = new Reader(body, tilesAt);
  const tiles: Tile[] = [];
  for (let y = 0; y < header.height; y++) {
    for (let x = 0; x < header.width; x++) {
      const tile = readTile(reader, names, player);
      if (tile.x !== x || tile.y !== y) {
        throw new SaveFormatError(`Expected tile (${x}, ${y}) but found (${tile.x}, ${tile.y})`);
      }
      tiles.push(tile);
    }
  }
  return { ...header, tiles };
}

function readTile(r: Reader, names: TypeNames, player: number): Tile {
  const version = r.u32();
  if (version !== TILE_VERSION) {
    throw new SaveFormatError(`Unsupported tile version ${version} at byte ${r.offset - 4}`);
  }

  const typeName = (): string | null => {
    const hash = r.u32();
    if (hash === 0) return null;
    const name = names.get(hash);
    if (name === undefined) {
      throw new SaveFormatError(
        `Unknown game object 0x${hash.toString(16)} on the map. The save probably uses a mod the rules were extracted without.`,
      );
    }
    return name;
  };
  const entity = (): EntityRef | null => {
    const owner = r.i32();
    const id = r.i32();
    return owner < 0 ? null : { owner, id };
  };

  const x = r.i16();
  const y = r.i16();
  const area = r.i32();
  r.skip(1); // feature variety (art)
  r.skip(2 * 4); // ownership, improvement and upgrade durations, culture
  r.skip(4); // civs revealed, city radius, recon and river crossing counts
  const resourceCount = r.i8();
  r.skip(1 + 2 + 2 + 4); // worker AI notes
  r.skip(4); // landmass
  r.skip(4); // trade routes

  const isStart = r.bool();
  r.bool(); // hills; the plot type below is authoritative
  const sw = r.bool();
  const e = r.bool();
  const se = r.bool();
  r.bool(); // could be worked by a city
  const pillaged = r.bool();
  r.bool(); // route pillaged
  r.bool(); // barbarian camp being cleared
  r.bool(); // rough feature
  r.bool(); // resource linked to a city
  r.bool(); // improved by a gift

  const owner = r.i8();
  const plotId = r.i8();
  const plot = PLOT_TYPES[plotId];
  if (plot === undefined) throw new SaveFormatError(`Unknown plot type ${plotId} at (${x}, ${y})`);
  const terrain = r.i8();
  const feature = typeName();
  const resource = typeName();
  const improvement = typeName();
  const improvementUnderConstruction = typeName();
  r.skip(4); // who built, improved, connected and cleared this tile
  const route = r.i8();
  r.skip(2); // world anchor
  r.skip(3); // river flow directions

  const city = entity();
  const workedBy = entity();
  entity(); // worked-by override
  entity(); // city linked to the resource
  entity(); // city that bought the tile

  const yields = Array.from({ length: YIELDS }, () => r.i16());
  r.skip(4 * PLAYER_SLOTS); // AI city site values
  r.skip(PLAYER_SLOTS); // city radius counts
  r.skip(2 * PLAYER_SLOTS); // visibility counts
  r.skip(PLAYER_SLOTS); // last seen owner
  r.skip(1); // river crossings

  const revealedAt = r.offset;
  r.skip(REVEALED_BYTES);
  const explored = ((r.bytes[revealedAt + (player >> 3)]! >> (player & 7)) & 1) === 1;

  r.skip(PLAYER_SLOTS); // resource shown by force
  r.skip(4 * PLAYER_SLOTS); // last seen improvement
  r.skip(2 * PLAYER_SLOTS); // last seen route
  r.skip(MAJOR_CIVS); // "no settling" flags
  if (r.bool()) r.string(100_000); // script data

  if (r.i32() > 0) skipHashedArray(r, 2); // progress of worker builds
  r.skip(2 * PLAYER_SLOTS); // sight of invisible units

  const unitCount = r.u32();
  if (unitCount > 1000) throw new SaveFormatError(`Unreasonable unit count ${unitCount} at (${x}, ${y})`);
  const units = Array.from({ length: unitCount }, () => ({ owner: r.i32(), id: r.i32() }));
  r.skip(1); // continent art style
  r.skip(4 * 6); // archaeology

  return {
    x,
    y,
    plot,
    terrain,
    feature,
    resource,
    resourceCount: resource === null ? 0 : resourceCount,
    improvement,
    improvementUnderConstruction,
    pillaged,
    route: route < 0 ? null : route,
    river: { e, se, sw },
    area,
    isStart,
    owner: owner < 0 ? null : owner,
    city,
    workedBy,
    units,
    yields,
    explored,
  };
}
