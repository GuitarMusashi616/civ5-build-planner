import { zlibSync } from "fflate";
import { typeHash } from "../src/save/index.ts";

class Writer {
  private readonly out: number[] = [];
  bytes = (...values: number[]) => (this.out.push(...values.map((v) => v & 0xff)), this);
  zero = (n: number) => this.bytes(...new Array<number>(n).fill(0));
  i16 = (v: number) => this.bytes(v, v >> 8);
  i32 = (v: number) => this.bytes(v, v >> 8, v >> 16, v >> 24);
  text = (s: string) => this.i32(s.length).bytes(...new TextEncoder().encode(s));
  type = (name?: string) => this.i32(name ? typeHash(name) : 0);
  done = () => Uint8Array.from(this.out);
}

export interface FakeTile {
  plot?: number;
  terrain?: number;
  feature?: string;
  resource?: string;
  resourceCount?: number;
  improvement?: string;
  riverFlags?: [sw: number, e: number, se: number];
  cityOwner?: number;
  explored?: boolean;
  script?: string;
  building?: boolean;
  units?: [owner: number, id: number][];
}

function writeTile(w: Writer, x: number, y: number, t: FakeTile): void {
  w.i32(7).i16(x).i16(y).i32(5).zero(1 + 8 + 4);
  w.bytes(t.resourceCount ?? 0).zero(9 + 4 + 4);
  w.bytes(0, 0, ...(t.riverFlags ?? [0, 0, 0])).zero(7);
  w.bytes(-1, t.plot ?? 2, t.terrain ?? 0);
  w.type(t.feature).type(t.resource).type(t.improvement).type();
  w.bytes(-1, -1, -1, -1, -1, -1, 0, -1, -1, -1);
  w.i32(t.cityOwner ?? -1).i32(8192);
  for (let i = 0; i < 4; i++) w.i32(-1).i32(-1);
  for (const value of [2, 1, 0, 0, 0, 0]) w.i16(value);
  w.zero(320 + 80 + 160 + 80 + 1);
  w.bytes(t.explored ? 1 : 0).zero(15);
  w.zero(80 + 320 + 160 + 22);
  if (t.script === undefined) w.bytes(0);
  else w.bytes(1).text(t.script);
  if (t.building) w.i32(2).i32(2).type("BUILD_FARM").i16(300).type("BUILD_MINE").i16(0);
  else w.i32(0);
  w.zero(160);
  w.i32(t.units?.length ?? 0);
  for (const [owner, id] of t.units ?? []) w.i32(owner).i32(id);
  w.zero(1 + 24);
}

export interface FakeSave {
  width: number;
  height: number;
  tiles?: Record<string, FakeTile>;
  mods?: string[];
  /** Random-looking bytes before the map, to spread the data over several chunks. */
  padding?: number;
}

export function fakeSave({ width, height, tiles = {}, mods = [], padding = 0 }: FakeSave): Uint8Array {
  const head = new Writer().bytes(0x43, 0x49, 0x56, 0x35).i32(8);
  head.text("1.0.3.279 (403694)").text("403694").i32(12).bytes(0);
  for (const value of [
    "CIVILIZATION_ROME",
    "HANDICAP_PRINCE",
    "ERA_ANCIENT",
    "ERA_ANCIENT",
    "GAMESPEED_QUICK",
    "WORLDSIZE_DUEL",
    "Assets\\Maps\\Pangaea.lua",
  ]) {
    head.text(value);
  }
  head.i32(1).zero(16).i32(1).text("Expansion - Brave New World");
  head.i32(mods.length);
  for (const mod of mods) head.zero(16).i32(1).text(mod);
  head.zero(64);

  const body = new Writer();
  let seed = 1;
  for (let i = 0; i < padding; i++) {
    seed = (Math.imul(seed, 1103515245) + 12345) >>> 0;
    body.bytes(seed >>> 16);
  }
  body.i32(1).i32(width).i32(height).zero(20).bytes(1, 0);
  for (let i = 0; i < 16; i++) body.bytes(i);
  for (let i = 0; i < 2; i++) body.i32(2).type("RESOURCE_IRON").i32(4).type(); // second slot unused
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) writeTile(body, x, y, tiles[`${x},${y}`] ?? {});
  }
  body.zero(100);

  // The real game leaves its stream unfinished, so drop the checksum.
  const packed = zlibSync(body.done()).slice(0, -4);
  const parts = [head.done()];
  for (let at = 0; at < packed.length; at += 0x10000) {
    const chunk = packed.subarray(at, at + 0x10000);
    parts.push(new Writer().i32(chunk.length).done(), chunk);
  }
  return new Uint8Array(Buffer.concat(parts));
}
