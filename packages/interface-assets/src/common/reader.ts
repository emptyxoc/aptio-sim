import { FirmwareError } from '@aptio/contracts';

/** Bounds-checked little-endian view. Every read outside the data throws FirmwareError('read-bounds'). */
export class ByteReader {
  readonly data: Uint8Array;
  private readonly view: DataView;

  constructor(data: Uint8Array) {
    this.data = data;
    this.view = new DataView(data.buffer, data.byteOffset, data.byteLength);
  }

  get length(): number { return this.data.length; }

  has(offset: number, size: number): boolean {
    return Number.isInteger(offset) && Number.isInteger(size) && offset >= 0 && size >= 0
      && offset + size <= this.data.length;
  }

  private need(offset: number, size: number): void {
    if (!this.has(offset, size)) {
      throw new FirmwareError('read-bounds', `Read of ${size} bytes at ${offset} is outside ${this.data.length} bytes`);
    }
  }

  u8(o: number): number { this.need(o, 1); return this.data[o]!; }
  u16(o: number): number { this.need(o, 2); return this.view.getUint16(o, true); }
  i16(o: number): number { this.need(o, 2); return this.view.getInt16(o, true); }
  u32(o: number): number { this.need(o, 4); return this.view.getUint32(o, true); }
  i32(o: number): number { this.need(o, 4); return this.view.getInt32(o, true); }
  u16be(o: number): number { this.need(o, 2); return this.view.getUint16(o, false); }
  u32be(o: number): number { this.need(o, 4); return this.view.getUint32(o, false); }

  /** 64-bit value as a number, or null when it is not a safe integer. */
  u64(o: number): number | null {
    this.need(o, 8);
    const hi = this.view.getUint32(o + 4, true);
    if (hi > 0x1fffff) return null;
    return hi * 0x1_0000_0000 + this.view.getUint32(o, true);
  }

  /** View without a copy. */
  slice(o: number, size: number): Uint8Array { this.need(o, size); return this.data.subarray(o, o + size); }

  ascii(o: number, size: number): string {
    this.need(o, size);
    let s = '';
    for (let i = 0; i < size; i++) {
      const c = this.data[o + i]!;
      if (c === 0) break;
      s += c >= 0x20 && c < 0x7f ? String.fromCharCode(c) : '?';
    }
    return s;
  }

  startsWith(o: number, sig: ArrayLike<number>): boolean {
    if (!this.has(o, sig.length)) return false;
    for (let i = 0; i < sig.length; i++) if (this.data[o + i] !== sig[i]) return false;
    return true;
  }
}

/** Index of `needle` in `data` at or after `from`, or -1. */
export function indexOfBytes(data: Uint8Array, needle: ArrayLike<number>, from = 0): number {
  const n = needle.length;
  if (n === 0) return -1;
  const first = needle[0]!;
  const last = data.length - n;
  let i = Math.max(0, from);
  while (i <= last) {
    i = data.indexOf(first, i);
    if (i < 0 || i > last) return -1;
    let k = 1;
    while (k < n && data[i + k] === needle[k]) k++;
    if (k === n) return i;
    i++;
  }
  return -1;
}

/** GUID as stored by EFI (mixed endian), upper-case with dashes. */
export function guidAt(r: ByteReader, o: number): string {
  const h = (n: number, w: number): string => n.toString(16).toUpperCase().padStart(w, '0');
  let tail = '';
  for (let i = 8; i < 16; i++) tail += (i === 10 ? '-' : '') + h(r.u8(o + i), 2);
  return `${h(r.u32(o), 8)}-${h(r.u16(o + 4), 4)}-${h(r.u16(o + 6), 4)}-${tail}`;
}
