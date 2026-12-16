const TABLE = Uint32Array.from({ length: 256 }, (_, n) => {
  let c = n;
  for (let k = 0; k < 8; k++) c = c & 1 ? (c >>> 1) ^ 0xedb88320 : c >>> 1;
  return c;
});

/** The ID Civ 5 writes to saves for a type name such as "FEATURE_FOREST": CRC32 without the final inversion. */
export function typeHash(name: string): number {
  let crc = 0xffffffff;
  for (let i = 0; i < name.length; i++) {
    crc = TABLE[(crc ^ name.charCodeAt(i)) & 0xff]! ^ (crc >>> 8);
  }
  return crc >>> 0;
}

export type TypeNames = ReadonlyMap<number, string>;

/** Builds the hash → name lookup, refusing to continue if two names collide. */
export function buildTypeNames(names: Iterable<string>): TypeNames {
  const map = new Map<number, string>();
  for (const name of names) {
    const hash = typeHash(name);
    const existing = map.get(hash);
    if (existing !== undefined && existing !== name) {
      throw new Error(`Hash collision between ${existing} and ${name}`);
    }
    map.set(hash, name);
  }
  return map;
}
