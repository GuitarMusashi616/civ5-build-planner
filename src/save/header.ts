import { SaveFormatError } from "./errors.ts";
import { readPlayers } from "./players.ts";
import { Reader } from "./reader.ts";

export interface SaveHeader {
  gameVersion: string;
  turn: number;
  civilization: string;
  handicap: string;
  startEra: string;
  currentEra: string;
  gameSpeed: string;
  worldSize: string;
  mapScript: string;
  dlc: string[];
  mods: string[];
  /** Civilization (or MINOR_CIV_... for city-states) in each player slot. Missing in plans made before it was read. */
  players?: string[];
}

function readPackages(reader: Reader): string[] {
  const count = reader.u32();
  if (count > 1000) throw new SaveFormatError(`Unreasonable content list length ${count}`);
  return Array.from({ length: count }, () => {
    reader.skip(16); // package GUID
    reader.skip(4); // package version
    return reader.string(1000);
  });
}

/** Reads the uncompressed start of a save. Returns the offset at which it stopped. */
export function readHeader(file: Uint8Array): { header: SaveHeader; end: number } {
  if (new TextDecoder("latin1").decode(file.subarray(0, 4)) !== "CIV5") {
    throw new SaveFormatError("This is not a Civilization V save file.");
  }
  const reader = new Reader(file, 4);
  const saveVersion = reader.u32();
  if (saveVersion !== 8) {
    throw new SaveFormatError(`Unsupported save version ${saveVersion} (expected 8).`);
  }
  const text = () => reader.string(1000);
  const gameVersion = text();
  text(); // build number, repeated inside gameVersion
  const turn = reader.u32();
  reader.skip(1);
  const header: SaveHeader = {
    gameVersion,
    turn,
    civilization: text(),
    handicap: text(),
    startEra: text(),
    currentEra: text(),
    gameSpeed: text(),
    worldSize: text(),
    mapScript: text(),
    dlc: readPackages(reader),
    mods: readPackages(reader),
  };
  const players = readPlayers(file, reader.offset);
  if (players.length > 0) header.players = players;
  return { header, end: reader.offset };
}
