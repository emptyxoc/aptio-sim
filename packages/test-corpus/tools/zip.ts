import { inflateRawSync } from 'node:zlib';

export interface ZipEntry { name: string; method: number; packed: number; size: number; offset: number }

/** Central directory only. No ZIP64, no encryption: vendor BIOS archives use neither. */
export function listZip(b: Uint8Array): ZipEntry[] {
  const v = new DataView(b.buffer, b.byteOffset, b.byteLength);
  let eocd = -1;
  for (let i = b.length - 22; i >= Math.max(0, b.length - 65557); i--) {
    if (v.getUint32(i, true) === 0x06054b50) { eocd = i; break; }
  }
  if (eocd < 0) throw new Error('no ZIP directory');
  const count = Math.min(v.getUint16(eocd + 10, true), 4096);
  let at = v.getUint32(eocd + 16, true);
  const out: ZipEntry[] = [];
  for (let n = 0; n < count; n++) {
    if (at + 46 > b.length || v.getUint32(at, true) !== 0x02014b50) throw new Error('bad ZIP directory');
    const nameLen = v.getUint16(at + 28, true);
    if (v.getUint16(at + 8, true) & 1) throw new Error('encrypted ZIP');
    out.push({
      name: new TextDecoder('latin1').decode(b.subarray(at + 46, at + 46 + nameLen)),
      method: v.getUint16(at + 10, true),
      packed: v.getUint32(at + 20, true),
      size: v.getUint32(at + 24, true),
      offset: v.getUint32(at + 42, true),
    });
    at += 46 + nameLen + v.getUint16(at + 30, true) + v.getUint16(at + 32, true);
  }
  return out;
}

export function readZipEntry(b: Uint8Array, e: ZipEntry): Uint8Array {
  const v = new DataView(b.buffer, b.byteOffset, b.byteLength);
  if (e.offset + 30 > b.length || v.getUint32(e.offset, true) !== 0x04034b50) throw new Error('bad ZIP entry');
  const start = e.offset + 30 + v.getUint16(e.offset + 26, true) + v.getUint16(e.offset + 28, true);
  const packed = b.subarray(start, start + e.packed);
  if (e.method === 0) return packed.slice();
  if (e.method !== 8) throw new Error(`ZIP method ${e.method}`);
  const out = inflateRawSync(packed, { maxOutputLength: e.size });
  if (out.length !== e.size) throw new Error('ZIP entry has the wrong size');
  return new Uint8Array(out);
}
