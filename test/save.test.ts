import { describe, expect, it } from "vitest";
import { buildTypeNames, parseSave, SaveFormatError, typeHash } from "../src/save/index.ts";
import { fakeSave } from "./fake-save.ts";

const names = buildTypeNames([
  "FEATURE_FOREST",
  "RESOURCE_IRON",
  "IMPROVEMENT_MINE",
  "BUILD_FARM",
  "BUILD_MINE",
]);

describe("typeHash", () => {
  it("is the CRC32 without its final inversion", () => {
    expect(typeHash("123456789")).toBe(~0xcbf43926 >>> 0); // standard CRC32 check value
  });
  it("matches a hash taken from a real save", () => {
    expect(typeHash("FEATURE_ICE")).toBe(0x5bec0394);
  });
});

describe("parseSave", () => {
  it("reads the game setup", () => {
    const { header } = parseSave(fakeSave({ width: 2, height: 2, mods: ["Some Mod"] }), names);
    expect(header).toMatchObject({
      turn: 12,
      civilization: "CIVILIZATION_ROME",
      handicap: "HANDICAP_PRINCE",
      gameSpeed: "GAMESPEED_QUICK",
      worldSize: "WORLDSIZE_DUEL",
      dlc: ["Expansion - Brave New World"],
      mods: ["Some Mod"],
    });
  });

  it("reads tiles", () => {
    const { map } = parseSave(
      fakeSave({
        width: 3,
        height: 2,
        tiles: {
          "1,1": {
            plot: 1,
            terrain: 2,
            feature: "FEATURE_FOREST",
            resource: "RESOURCE_IRON",
            resourceCount: 6,
            improvement: "IMPROVEMENT_MINE",
            riverFlags: [0, 1, 0],
            cityOwner: 0,
            explored: true,
          },
        },
      }),
      names,
    );
    expect(map).toMatchObject({ width: 3, height: 2, wrapX: true, wrapY: false });
    expect(map.tiles).toHaveLength(6);
    expect(map.tiles[4]).toMatchObject({
      x: 1,
      y: 1,
      plot: "hills",
      terrain: 2,
      feature: "FEATURE_FOREST",
      resource: "RESOURCE_IRON",
      resourceCount: 6,
      improvement: "IMPROVEMENT_MINE",
      river: { sw: false, e: true, se: false },
      owner: null,
      city: { owner: 0, id: 8192 },
      yields: [2, 1, 0, 0, 0, 0],
      explored: true,
    });
    expect(map.tiles[0]).toMatchObject({ plot: "flat", feature: null, city: null, explored: false });
  });

  it("stays aligned after tiles with extra data", () => {
    const { map } = parseSave(
      fakeSave({
        width: 4,
        height: 1,
        tiles: {
          "0,0": { units: [[0, 8192], [0, 16385]] },
          "1,0": { building: true },
          "2,0": { script: "note" },
          "3,0": { resource: "RESOURCE_IRON", resourceCount: 2 },
        },
      }),
      names,
    );
    expect(map.tiles[0]!.units).toEqual([
      { owner: 0, id: 8192 },
      { owner: 0, id: 16385 },
    ]);
    expect(map.tiles[3]).toMatchObject({ resource: "RESOURCE_IRON", resourceCount: 2 });
  });

  it("removes the length prefixes between compressed chunks", () => {
    const file = fakeSave({ width: 4, height: 4, padding: 200_000 });
    expect(file.length).toBeGreaterThan(3 * 0x10000);
    expect(parseSave(file, names).map.tiles).toHaveLength(16);
  });

  it("refuses files it cannot fully understand", () => {
    const good = fakeSave({ width: 4, height: 4 });
    const unknown = fakeSave({ width: 2, height: 1, tiles: { "0,0": { feature: "FEATURE_MODDED" } } });
    expect(() => parseSave(new TextEncoder().encode("hello world"), names)).toThrow(/not a Civilization V save/);
    expect(() => parseSave(good.subarray(0, 60), names)).toThrow(SaveFormatError);
    expect(() => parseSave(good.subarray(0, good.length - 50), names)).toThrow(SaveFormatError);
    expect(() => parseSave(unknown, names)).toThrow(/Unknown game object/);
  });
});
