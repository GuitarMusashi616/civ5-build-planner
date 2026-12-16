import { Unzlib } from "fflate";
import { SaveFormatError } from "./errors.ts";

const CHUNK = 0x10000;

function u32(bytes: Uint8Array, at: number): number {
  return (bytes[at]! | (bytes[at + 1]! << 8) | (bytes[at + 2]! << 16) | (bytes[at + 3]! << 24)) >>> 0;
}

function isZlibHeader(bytes: Uint8Array, at: number): boolean {
  return bytes[at] === 0x78 && ((0x78 << 8) | bytes[at + 1]!) % 31 === 0;
}

/**
 * Reads the length-prefixed chunks starting at `start`, or returns null if the
 * prefixes do not lead exactly to the end of the file.
 */
function readChunks(file: Uint8Array, start: number): Uint8Array[] | null {
  const chunks: Uint8Array[] = [];
  let at = start;
  while (at < file.length) {
    if (at + 4 > file.length) return null;
    const length = u32(file, at);
    at += 4;
    if (length === 0 || length > CHUNK || at + length > file.length) return null;
    chunks.push(file.subarray(at, at + length));
    at += length;
  }
  return chunks;
}

/**
 * Inflates the compressed part of a save. The zlib stream is cut into chunks of at
 * most 64 KB, each with a length prefix that must be removed before inflating.
 */
export function inflateBody(file: Uint8Array, searchFrom: number): Uint8Array {
  for (let at = searchFrom; at + 6 <= file.length; at++) {
    if (!isZlibHeader(file, at + 4)) continue;
    const chunks = readChunks(file, at);
    if (chunks) return inflate(chunks);
  }
  throw new SaveFormatError("Could not find the compressed game data. The save may be incomplete.");
}

function inflate(chunks: Uint8Array[]): Uint8Array {
  const parts: Uint8Array[] = [];
  let total = 0;
  const stream = new Unzlib((part) => {
    parts.push(part);
    total += part.length;
  });
  try {
    // The game never finishes the stream, so it must not be marked as final.
    for (const chunk of chunks) stream.push(chunk, false);
  } catch (cause) {
    throw new SaveFormatError("The save's compressed data is damaged.", { cause });
  }
  const out = new Uint8Array(total);
  let offset = 0;
  for (const part of parts) {
    out.set(part, offset);
    offset += part.length;
  }
  return out;
}
