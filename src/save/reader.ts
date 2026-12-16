import { SaveFormatError } from "./errors.ts";

const utf8 = new TextDecoder();

/** Sequential little-endian reader. Reading past the end throws SaveFormatError. */
export class Reader {
  readonly bytes: Uint8Array;
  offset: number;
  private readonly view: DataView;

  constructor(bytes: Uint8Array, offset = 0) {
    this.bytes = bytes;
    this.offset = offset;
    this.view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  }

  private take(size: number): number {
    const at = this.offset;
    if (at + size > this.bytes.length) {
      throw new SaveFormatError(`Save ends unexpectedly at byte ${at}`);
    }
    this.offset = at + size;
    return at;
  }

  skip(size: number): void {
    this.take(size);
  }
  u8(): number {
    return this.view.getUint8(this.take(1));
  }
  i8(): number {
    return this.view.getInt8(this.take(1));
  }
  i16(): number {
    return this.view.getInt16(this.take(2), true);
  }
  i32(): number {
    return this.view.getInt32(this.take(4), true);
  }
  u32(): number {
    return this.view.getUint32(this.take(4), true);
  }

  bool(): boolean {
    const value = this.u8();
    if (value > 1) {
      throw new SaveFormatError(`Expected true/false at byte ${this.offset - 1}, found ${value}`);
    }
    return value === 1;
  }

  string(maxLength: number): string {
    const length = this.u32();
    if (length > maxLength) {
      throw new SaveFormatError(`Unreasonable text length ${length} at byte ${this.offset - 4}`);
    }
    const at = this.take(length);
    return utf8.decode(this.bytes.subarray(at, at + length));
  }

  hex(size: number): string {
    const at = this.take(size);
    return Array.from(this.bytes.subarray(at, at + size), (b) => b.toString(16).padStart(2, "0")).join("");
  }
}
