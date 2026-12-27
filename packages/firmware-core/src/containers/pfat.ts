import { DEFAULT_LIMITS, FirmwareError } from '@aptio/contracts';
import type { Limits } from '@aptio/contracts';
import { indexOfText, u16, u32 } from './bytes.ts';

/**
 * AMI BIOS Guard (PFAT) update file. Written from the format facts in BIOSUtilities
 * (`ami_pfat_extract.py`, BSD-2-Clause Plus Patent), no code copied.
 *
 * Layout: u32 size of header and text, u32 checksum, `_AMIPFAT`, u8 flags, then text lines.
 * Line 1 is a title, optionally followed by `II` and 4-digit hex flash positions.
 * Every other line is `flags parameter blockCount;file name`.
 * Then the blocks of all files in line order: 30h-byte Intel BIOS Guard header, script, data, and
 * a signature when attribute bit 0 (SFAM) is set. What follows the last block is out-of-band data.
 */
const AMI_HEADER = 0x11;
const BLOCK_HEADER = 0x30;
const SIGNATURE_2K = 8 + 256 + 4 + 256;
const SIGNATURE_3K = 8 + 384 + 4 + 384;
const MAX_FILES = 256;
const MAX_BLOCKS = 65_536;

export interface PfatFile { name: string; parameter: string; flags: number; blocks: number; data: Uint8Array }
export interface PfatPackage {
  offset: number;
  files: PfatFile[];
  outOfBand: Uint8Array;
  /** All files in header order, then the out-of-band data. */
  image: Uint8Array;
}

export function findPfat(b: Uint8Array): number {
  let i = -1;
  while ((i = indexOfText(b, '_AMIPFAT', i + 1)) >= 0) {
    if (i >= 8 && indexOfText(b, 'AMI_BIOS_GUARD_FLASH_CONFIGURATIONS', i + 8, i + 64) >= 0) return i - 8;
  }
  return -1;
}

function sameMarker(b: Uint8Array, a: number, c: number): boolean {
  if (c + 20 > b.length) return false;
  for (let i = 0; i < 20; i++) if (b[a + i] !== b[c + i]) return false;
  return true;
}

function signatureSize(b: Uint8Array, block: number, at: number): number {
  const kind = u32(b, at);
  if (kind === 1) return SIGNATURE_2K;
  if (kind === 2 || kind === 3) return SIGNATURE_3K;
  if (sameMarker(b, block, at + SIGNATURE_2K)) return SIGNATURE_2K;
  return SIGNATURE_3K;
}

export function unpackPfat(b: Uint8Array, offset: number, limits: Limits = DEFAULT_LIMITS): PfatPackage {
  const headerSize = u32(b, offset);
  if (headerSize < AMI_HEADER || headerSize > 0x10000 || offset + headerSize > b.length) {
    throw new FirmwareError('pfat-header', 'The AMI BIOS Guard header has an impossible size.');
  }
  let text = '';
  for (let i = offset + AMI_HEADER; i < offset + headerSize; i++) text += String.fromCharCode(b[i]!);
  const lines = text.replace(/\0+$/, '').split(/\r\n|\n|\r/).filter((l) => l.trim() !== '');
  const entries = lines.slice(1);
  if (entries.length === 0 || entries.length > MAX_FILES) {
    throw new FirmwareError('pfat-header', 'The AMI BIOS Guard file list is empty or too long.');
  }

  const parsed = entries.map((line) => {
    const [info = '', name = ''] = line.split(';');
    const [flags = '', parameter = '', count = ''] = info.trim().split(/\s+/);
    const blocks = Number(count);
    if (!Number.isInteger(blocks) || blocks < 0 || blocks > MAX_BLOCKS) {
      throw new FirmwareError('pfat-header', 'An AMI BIOS Guard file has an impossible block count.');
    }
    return { name: name.trim(), parameter, flags: Number(flags) || 0, blocks };
  });
  if (parsed.reduce((n, f) => n + f.blocks, 0) > MAX_BLOCKS) {
    throw new FirmwareError('pfat-header', 'The AMI BIOS Guard file has too many blocks.');
  }

  let at = offset + headerSize;
  let total = 0;
  const files: PfatFile[] = [];
  for (const entry of parsed) {
    const parts: Uint8Array[] = [];
    for (let i = 0; i < entry.blocks; i++) {
      const version = u16(b, at);
      const script = u32(b, at + 0x1c);
      const size = u32(b, at + 0x20);
      const attributes = u32(b, at + 0x14);
      const dataAt = at + BLOCK_HEADER + script;
      if (version < 0 || script < 0 || size < 0 || dataAt + size > b.length) {
        throw new FirmwareError('pfat-block', `Block ${i + 1} of "${entry.name}" does not fit in the file.`);
      }
      total += size;
      if (total > limits.maxInputBytes) {
        throw new FirmwareError('pfat-size', 'The unpacked AMI BIOS Guard image is too large.');
      }
      parts.push(b.subarray(dataAt, dataAt + size));
      let next = dataAt + size;
      if (attributes & 1) next += signatureSize(b, at, next);
      at = next;
    }
    files.push({ ...entry, data: concat(parts) });
  }
  const outOfBand = at < b.length ? b.subarray(at) : new Uint8Array(0);
  if (total + outOfBand.length > limits.maxInputBytes) {
    throw new FirmwareError('pfat-size', 'The unpacked AMI BIOS Guard image is too large.');
  }
  return { offset, files, outOfBand, image: concat([...files.map((f) => f.data), outOfBand]) };
}

function concat(parts: Uint8Array[]): Uint8Array {
  const out = new Uint8Array(parts.reduce((n, p) => n + p.length, 0));
  let o = 0;
  for (const p of parts) { out.set(p, o); o += p.length; }
  return out;
}
