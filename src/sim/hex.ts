import type { GameMap, Tile } from "../save/map.ts";

// Neighbours in clockwise order from north-east. Row 0 is the south; odd rows sit half a tile east.
const NE = 0, E = 1, SE = 2, SW = 3, W = 4, NW = 5;

export class Grid {
  readonly map: GameMap;
  private readonly adjacent: number[][];

  constructor(map: GameMap) {
    this.map = map;
    this.adjacent = map.tiles.map((t) => {
      const o = t.y & 1;
      return [
        this.index(t.x + o, t.y + 1),
        this.index(t.x + 1, t.y),
        this.index(t.x + o, t.y - 1),
        this.index(t.x - 1 + o, t.y - 1),
        this.index(t.x - 1, t.y),
        this.index(t.x - 1 + o, t.y + 1),
      ];
    });
  }

  /** Tile index, or -1 when off the map. */
  index(x: number, y: number): number {
    const { width, height, wrapX } = this.map;
    if (y < 0 || y >= height) return -1;
    if (wrapX) x = ((x % width) + width) % width;
    else if (x < 0 || x >= width) return -1;
    return y * width + x;
  }

  tile(index: number): Tile {
    return this.map.tiles[index]!;
  }

  neighbors(index: number): number[] {
    return this.adjacent[index]!.filter((i) => i >= 0);
  }

  distance(a: number, b: number): number {
    const { width, wrapX } = this.map;
    const p = this.tile(a);
    const q = this.tile(b);
    const dy = q.y - p.y;
    const column = (x: number, y: number) => x - (y >> 1);
    const steps = (shift: number) => {
      const dx = column(q.x + shift, q.y) - column(p.x, p.y);
      return Math.max(Math.abs(dx), Math.abs(dy), Math.abs(dx + dy));
    };
    return wrapX ? Math.min(steps(0), steps(width), steps(-width)) : steps(0);
  }

  /** All tiles up to `radius` away, nearest first, including the centre. */
  within(center: number, radius: number): number[] {
    const found = [center];
    const seen = new Set(found);
    let ring = [center];
    for (let r = 0; r < radius; r++) {
      const next: number[] = [];
      for (const i of ring) {
        for (const n of this.neighbors(i)) {
          if (!seen.has(n)) {
            seen.add(n);
            next.push(n);
          }
        }
      }
      found.push(...next);
      ring = next;
    }
    return found;
  }

  riverBetween(from: number, to: number): boolean {
    const direction = this.adjacent[from]!.indexOf(to);
    const a = this.tile(from).river;
    const b = this.tile(to).river;
    switch (direction) {
      case E: return a.e;
      case SE: return a.se;
      case SW: return a.sw;
      case W: return b.e;
      case NW: return b.se;
      case NE: return b.sw;
      default: return false;
    }
  }

  onRiver(index: number): boolean {
    return this.neighbors(index).some((n) => this.riverBetween(index, n));
  }
}
