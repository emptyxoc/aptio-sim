import { indexOfBytes } from '../common/index.ts';
import type { ByteReader } from '../common/index.ts';
import { rvaToOffset } from './pe.ts';
import type { PeImage } from './pe.ts';
import { readSwitchTable } from './switch-map.ts';

/**
 * Theme record of the 800-series "UC BIOS 2.0" interface. Observed in ThemeAorusBR2025 and
 * ThemeGrayscale of the Z890 AORUS TACHYON ICE F2, record version 0x22, offsets from the name:
 *   +0x00 UTF-16 name, 32 characters     +0x40 u32 record version    +0x44 "THME"
 *   +0x60 u32 number of pictures         +0x80 notify                +0x88 colour(i)
 *   +0x90 picture for resource id        +0x98 widget styles         +0xA0 metric(id, default)
 *   +0xA8 window rectangle(i), i < 10    +0xC0 ten rectangles, 4 x i32 (x, y, width, height)
 * The rectangles are given for a 1920 x 1080 screen. The colour table is only reachable through the
 * colour function: `cmp ecx, count; jae` followed by `lea rcx, [rip + table]`.
 */
export interface ThemeRecord {
  offset: number;
  name: string;
  version: number;
  pictureCount: number;
  rectangles: { index: number; offset: number; x: number; y: number; width: number; height: number }[];
  colours: { index: number; offset: number; argb: number }[];
  /** Vendor resource id to EFI image id. Setup code refers to pictures by resource id. */
  resourceToImage: Map<number, number>;
  /** Metric id to value: 1920 x 1080 pixels, or a flag. A metric without an entry uses the caller's default. */
  metrics: Map<number, number>;
  /** Metric 18: colours of every other row of the list, the second one for the row an odd number of rows above the end. */
  stripes: [number, number] | null;
}

const RECTANGLES = 10;
const SIGNATURE = [0x54, 0x48, 0x4d, 0x45];

export function findThemeRecord(r: ByteReader, pe: PeImage): ThemeRecord | null {
  let tries = 0;
  for (let at = indexOfBytes(r.data, SIGNATURE); at >= 0 && tries < 4096; at = indexOfBytes(r.data, SIGNATURE, at + 1), tries++) {
    const base = at - 0x44;
    if (base < 0 || !r.has(base, 0xc0 + RECTANGLES * 16)) continue;
    const theme = readThemeRecord(r, pe, base);
    if (theme) return theme;
  }
  return null;
}

function readThemeRecord(r: ByteReader, pe: PeImage, base: number): ThemeRecord | null {
  let name = '';
  for (let i = 0; i < 32; i++) {
    const c = r.u16(base + 2 * i);
    if (c === 0) break;
    if (c < 0x20 || c >= 0xd800) return null;
    name += String.fromCharCode(c);
  }
  const version = r.u32(base + 0x40);
  const pictureCount = r.u32(base + 0x60);
  if (name === '' || version > 0xffff || pictureCount > 65535) return null;
  const code = (field: number): number | null => {
    const rva = r.u64(base + field);
    return rva ? rvaToOffset(pe, rva) : null;
  };
  const colourFn = code(0x88);
  const imageFn = code(0x90);
  const metricFn = code(0xa0);
  if (colourFn === null || imageFn === null) return null;

  const rectangles: ThemeRecord['rectangles'] = [];
  for (let i = 0; i < RECTANGLES; i++) {
    const offset = base + 0xc0 + 16 * i;
    const x = r.i32(offset);
    const y = r.i32(offset + 4);
    const width = r.i32(offset + 8);
    const height = r.i32(offset + 12);
    // A rectangle far outside the design size means the record differs from the one observed.
    // One real rectangle ends at line 1081, so the check needs some room.
    if (x < 0 || y < 0 || width <= 0 || height <= 0 || x + width > 1936 || y + height > 1096) { rectangles.length = 0; break; }
    rectangles.push({ index: i, offset, x, y, width, height });
  }
  const text = pe.sections.find((s) => colourFn >= s.offset && colourFn < s.offset + s.size);
  const limit = text ? text.offset + text.size : r.length;
  const wide = new Map<number, [number, number]>();
  const metrics = metricFn === null ? new Map<number, number>() : readSwitchTable(r, metricFn, Math.min(limit, metricFn + 0x1000), 40_000, wide);
  return {
    offset: base, name, version, pictureCount, rectangles,
    colours: readColourTable(r, pe, colourFn),
    resourceToImage: readSwitchTable(r, imageFn, Math.min(limit, imageFn + 0x4000)),
    metrics,
    stripes: wide.get(18) ?? null,
  };
}

function readColourTable(r: ByteReader, pe: PeImage, fn: number): ThemeRecord['colours'] {
  let count = 0;
  let table: number | null = null;
  for (let o = fn; o < fn + 48 && r.has(o, 7); o++) {
    if (count === 0 && r.startsWith(o, [0x83, 0xf9])) count = r.u8(o + 2);
    else if (count === 0 && r.startsWith(o, [0x81, 0xf9])) count = r.u32(o + 2);
    else if (r.startsWith(o, [0x48, 0x8d, 0x0d])) {
      const section = pe.sections.find((s) => o >= s.offset && o < s.offset + s.size);
      if (section) table = rvaToOffset(pe, section.rva + (o - section.offset) + 7 + r.i32(o + 3));
      break;
    }
  }
  if (table === null || count === 0 || count > 4096 || !r.has(table, count * 4)) return [];
  const out: ThemeRecord['colours'] = [];
  for (let i = 0; i < count; i++) out.push({ index: i, offset: table + 4 * i, argb: r.u32(table + 4 * i) });
  return out;
}
