// Who sits in each player slot. The game setup stored before the compressed part of a save has
// several lists with one text entry per slot (64 slots): civilizations, leaders, city-state types,
// colours. They are not at a fixed offset, so look for them by their shape.

const SLOTS = 64;
const MAX_TEXT = 200;
const SEARCH = 32_000;

/** First player slot used by city-states. Slots 0–21 are civilizations; 63 is the barbarians. */
export const CITY_STATES_FROM = 22;
export const BARBARIANS = 63;

function readList(bytes: Uint8Array, view: DataView, at: number): string[] | null {
  if (at + 4 > bytes.length || view.getUint32(at, true) !== SLOTS) return null;
  const out: string[] = [];
  let p = at + 4;
  const latin = new TextDecoder("latin1");
  for (let i = 0; i < SLOTS; i++) {
    if (p + 4 > bytes.length) return null;
    const length = view.getUint32(p, true);
    if (length > MAX_TEXT || p + 4 + length > bytes.length) return null;
    const text = latin.decode(bytes.subarray(p + 4, p + 4 + length));
    if (!/^[A-Z0-9_]*$/.test(text)) return null;
    out.push(text);
    p += 4 + length;
  }
  return out;
}

/**
 * The civilization of every player slot, with city-states given as their own type (MINOR_CIV_...).
 * Empty when the save does not have the lists, e.g. an unusual or hand-made file.
 */
export function readPlayers(file: Uint8Array, from: number): string[] {
  const view = new DataView(file.buffer, file.byteOffset, file.byteLength);
  let civs: string[] | null = null;
  let minors: string[] | null = null;
  const end = Math.min(file.length, from + SEARCH);
  for (let at = from; at < end && !(civs && minors); at++) {
    if (file[at] !== SLOTS) continue;
    const list = readList(file, view, at);
    if (!list) continue;
    if (!civs && list[0]?.startsWith("CIVILIZATION_")) civs = list;
    else if (!minors && list.some((t) => t.startsWith("MINOR_CIV_"))) minors = list;
  }
  if (!civs) return [];
  return civs.map((civ, slot) => (minors?.[slot] ? minors[slot] : civ));
}
