import { Inflate } from 'fflate';
import { DEFAULT_LIMITS, FirmwareError } from '@aptio/contracts';
import type { Limits } from '@aptio/contracts';
import { u16, u32 } from './bytes.ts';

/** ZIP reading by central directory, with limits on entries, size and ratio (plan section 11). */
const MAX_ENTRIES = 4096;
const CHUNK = 0x4000;

export interface ZipEntry {
  path: string;
  method: number;
  encrypted: boolean;
  crc: number;
  compressedSize: number;
  size: number;
  localOffset: number;
}

export function isZip(b: Uint8Array): boolean {
  const sig = u32(b, 0);
  return sig === 0x04034b50 || sig === 0x06054b50;
}

export function readZipDirectory(b: Uint8Array): ZipEntry[] {
  let end = -1;
  for (let i = b.length - 22; i >= 0 && i >= b.length - 22 - 0xffff; i--) {
    if (u32(b, i) === 0x06054b50) { end = i; break; }
  }
  if (end < 0) throw new FirmwareError('zip-truncated', 'The ZIP file is incomplete.');
  const count = u16(b, end + 10);
  let at = u32(b, end + 16);
  if (count === 0xffff || at === 0xffffffff) throw new FirmwareError('zip-64', 'ZIP64 files are not supported.');
  if (count > MAX_ENTRIES) throw new FirmwareError('zip-entries', 'The ZIP file has too many entries.');
  const out: ZipEntry[] = [];
  for (let i = 0; i < count; i++) {
    if (u32(b, at) !== 0x02014b50) throw new FirmwareError('zip-damaged', 'The ZIP file list is damaged.');
    const nameLength = u16(b, at + 28);
    const next = at + 46 + nameLength + u16(b, at + 30) + u16(b, at + 32);
    if (next > b.length) throw new FirmwareError('zip-damaged', 'The ZIP file list is damaged.');
    const flags = u16(b, at + 8);
    const nameBytes = b.subarray(at + 46, at + 46 + nameLength);
    out.push({
      path: new TextDecoder(flags & 0x800 ? 'utf-8' : 'latin1').decode(nameBytes),
      method: u16(b, at + 10),
      encrypted: (flags & 1) !== 0,
      crc: u32(b, at + 16),
      compressedSize: u32(b, at + 20),
      size: u32(b, at + 24),
      localOffset: u32(b, at + 42),
    });
    at = next;
  }
  return out;
}

export interface ExtractedEntry { bytes: Uint8Array; dataOffset: number; crcOk: boolean }

export function extractZipEntry(b: Uint8Array, e: ZipEntry, limits: Limits = DEFAULT_LIMITS): ExtractedEntry {
  if (e.encrypted) throw new FirmwareError('zip-encrypted', `"${e.path}" is protected with a password.`);
  if (e.size > limits.maxInputBytes) throw new FirmwareError('zip-size', `"${e.path}" is too large.`);
  if (u32(b, e.localOffset) !== 0x04034b50) throw new FirmwareError('zip-damaged', 'The ZIP file is damaged.');
  const dataOffset = e.localOffset + 30 + u16(b, e.localOffset + 26) + u16(b, e.localOffset + 28);
  const packed = b.subarray(dataOffset, dataOffset + e.compressedSize);
  if (packed.length !== e.compressedSize) throw new FirmwareError('zip-truncated', 'The ZIP file is incomplete.');
  if (e.method === 0) {
    if (e.size !== e.compressedSize) throw new FirmwareError('zip-damaged', 'The ZIP file is damaged.');
    return { bytes: packed, dataOffset, crcOk: crc32(packed) === e.crc };
  }
  if (e.method !== 8) throw new FirmwareError('zip-method', `"${e.path}" uses a ZIP compression this app cannot read.`);
  // Small files may legitimately be almost all FFh, so the ratio only counts above 4 MB.
  if (e.size > 0x400000 && e.size > e.compressedSize * limits.maxRatio) {
    throw new FirmwareError('zip-ratio', `"${e.path}" expands far more than a firmware file does.`);
  }

  const out = new Uint8Array(e.size);
  let used = 0;
  let done = false;
  const inflate = new Inflate((chunk, final) => {
    if (used + chunk.length > e.size) throw new FirmwareError('zip-size', `"${e.path}" is larger than the ZIP says.`);
    out.set(chunk, used);
    used += chunk.length;
    if (final) done = true;
  });
  try {
    for (let i = 0; i < packed.length && !done; i += CHUNK) {
      inflate.push(packed.subarray(i, i + CHUNK), i + CHUNK >= packed.length);
    }
  } catch (err) {
    if (err instanceof FirmwareError) throw err;
    throw new FirmwareError('zip-damaged', `"${e.path}" cannot be unpacked. The ZIP file is damaged.`);
  }
  if (used !== e.size) throw new FirmwareError('zip-damaged', `"${e.path}" is incomplete. The ZIP file is damaged.`);
  return { bytes: out, dataOffset, crcOk: crc32(out) === e.crc };
}

let table: Uint32Array | null = null;

export function crc32(b: Uint8Array): number {
  if (!table) {
    table = new Uint32Array(256);
    for (let n = 0; n < 256; n++) {
      let c = n;
      for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
      table[n] = c >>> 0;
    }
  }
  let crc = 0xffffffff;
  for (let i = 0; i < b.length; i++) crc = (crc >>> 8) ^ table[(crc ^ b[i]!) & 0xff]!;
  return (crc ^ 0xffffffff) >>> 0;
}
