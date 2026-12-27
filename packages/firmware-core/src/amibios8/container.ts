import type { Limits, Warning } from '@aptio/contracts';
import { FirmwareError } from '@aptio/contracts';
import { asciiAt, findAll, hexSize, latin1, u16, u32 } from '../containers/bytes.ts';
import { decodeLh5 } from './lh5.ts';

/** One entry of the module chain. */
export interface Part {
  id: number;
  /** Place of its header in the file. */
  offset: number;
  /** PCI id of an option ROM, two letters of a language module, else the load address. */
  tag: number;
  compressed: boolean;
  data: Uint8Array;
}

/** A piece of the main module at its real-mode address. */
export interface Segment { address: number; data: Uint8Array }

const MAX_PARTS = 256;
const MAX_SEGMENTS = 1024;
const MAX_PART = 0x1000000;

export const PART = { main: 0x1b, setup: 0x04, dmi: 0x06, tag: 0x0c, font: 0x19, graphics: 0x1a, language: 0x21, asus: 0x30 } as const;

/** `AMIBIOSC` with a version of four digits, then CRC data and the place of the first module. */
export function findAmibios8(b: Uint8Array): { offset: number; version: string; first: number; base: number } | null {
  for (const at of findAll(b, latin1('AMIBIOSC'), 16)) {
    const version = /^AMIBIOSC(\d{4})/.exec(asciiAt(b, at, 12))?.[1];
    if (!version || Number(version) < 700 || Number(version) > 899) continue;
    const lo = u16(b, at + 18);
    const hi = u16(b, at + 20);
    if (lo < 0 || hi < 0) continue;
    // Some files hold the 1 MB BIOS behind other data; the place then counts from the start of that megabyte.
    for (const base of [0, at & ~0xfffff]) {
      const first = base + hi * 0x10000 + lo;
      if (isHeader(b, first) && (last(b, first) || isHeader(b, next(b, first, base)))) return { offset: at, version, first, base };
    }
  }
  return null;
}

function isHeader(b: Uint8Array, o: number): boolean {
  const size = u16(b, o + 4);
  // An erased place reads as FFh.
  return size > 0 && o + 20 <= b.length && b[o + 6] !== 0xff;
}
const last = (b: Uint8Array, o: number): boolean => u32(b, o) === 0xffffffff;
const next = (b: Uint8Array, o: number, base: number): number => base + u16(b, o + 2) * 0x10000 + u16(b, o);

/** Follows the chain of module headers. Every header names the next one, counted from `base`. */
export function readParts(b: Uint8Array, first: number, limits: Limits, warnings: Warning[], base = 0): Part[] {
  const parts: Part[] = [];
  const seen = new Set<number>();
  let at = first;
  let total = 0;
  while (parts.length < MAX_PARTS && isHeader(b, at) && !seen.has(at)) {
    seen.add(at);
    const packed = u16(b, at + 4);
    const id = b[at + 6]!;
    const flags = b[at + 7]!;
    const tag = u32(b, at + 8);
    if (flags & 0x80) parts.push({ id, offset: at, tag, compressed: false, data: b.subarray(at + 12, Math.min(b.length, at + 12 + packed)) });
    else {
      const stored = u32(b, at + 12);
      const size = u32(b, at + 16);
      total += Math.max(0, size);
      if (total > limits.maxTotalOutputBytes) throw new FirmwareError('output-limit', 'The modules unpack to more data than allowed.');
      if (stored > 0 && size > 0 && size <= MAX_PART && at + 20 + stored <= b.length) {
        try {
          parts.push({ id, offset: at, tag, compressed: true, data: decodeLh5(b.subarray(at + 20, at + 20 + stored), size) });
        } catch (err) {
          warnings.push({ code: 'amibios8-part', severity: 'info', message: `Module ${hexSize(id)} at ${hexSize(at)} was left out: ${err instanceof Error ? err.message : String(err)}` });
        }
      }
    }
    if (last(b, at)) break;
    at = next(b, at, base);
  }
  return parts;
}

/** The main module holds many pieces: count, header size, then address and size of each. Bit 31 = the data is in the file. */
export function readSegments(main: Uint8Array): Segment[] {
  const count = u16(main, 0);
  let at = u16(main, 2);
  if (count <= 0 || count > MAX_SEGMENTS || at < 4 + count * 8 || at >= main.length) throw new FirmwareError('amibios8-main', 'The main module has an unknown layout.');
  const out: Segment[] = [];
  for (let i = 0; i < count; i++) {
    const address = u32(main, 4 + i * 8);
    const size = u32(main, 8 + i * 8);
    if (size < 0x80000000) continue;
    const length = size - 0x80000000;
    if (at + length > main.length) break;
    out.push({ address, data: main.subarray(at, at + length) });
    at += length;
  }
  return out;
}
