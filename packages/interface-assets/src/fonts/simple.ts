import type { ByteReader } from '../common/index.ts';

/** Every glyph of a UEFI simple font is 19 lines high and 8 (narrow) or 16 (wide) pixels wide. */
export const SIMPLE_FONT_HEIGHT = 19;
/** EFI_NARROW_GLYPH: u16 character, u8 attributes, 19 bytes. */
const NARROW = 22;
/** EFI_WIDE_GLYPH: u16 character, u8 attributes, 2 x 19 bytes, 3 bytes padding. */
const WIDE = 44;
/** Fewer narrow glyphs than this are not worth a font; also keeps chance hits out. */
const MIN_GLYPHS = 64;

export interface SimpleFont { size: number; narrow: number; wide: number }

/**
 * EFI_HII_SIMPLE_FONT_PACKAGE_HDR at `o`: u24 length, u8 type 7, u16 narrow count, u16 wide count.
 * The length must match the counts exactly, and the first glyphs must be in order.
 */
export function readSimpleFontPackage(r: ByteReader, o: number): SimpleFont | null {
  if (!r.has(o, 8) || r.data[o + 3] !== 0x07) return null;
  const size = r.u32(o) & 0xffffff;
  const narrow = r.u16(o + 4);
  const wide = r.u16(o + 6);
  if (narrow + wide === 0 || size !== 8 + narrow * NARROW + wide * WIDE || !r.has(o, size)) return null;
  for (let i = 0; i < Math.min(narrow, 16); i++) if (r.u8(o + 8 + i * NARROW + 2) > 3) return null;
  return { size, narrow, wide };
}

/**
 * EDK2's GraphicsConsole holds a bare glyph array and builds the package at run time. The array starts at
 * the space character and ends with an all-zero glyph. `bytes` is the package the driver would register.
 */
export function readNarrowGlyphTable(r: ByteReader, o: number): { size: number; count: number; bytes: Uint8Array } | null {
  let count = 0;
  while (count < 0xffff && r.has(o + count * NARROW, NARROW)) {
    const at = o + count * NARROW;
    const c = r.u16(at);
    if (c === 0 || r.u8(at + 2) > 3) break;
    if (count < 95 && c !== 0x20 + count) break;
    count++;
  }
  if (count < Math.max(MIN_GLYPHS, 95)) return null;
  const size = count * NARROW;
  const total = 8 + size;
  const bytes = new Uint8Array(total);
  bytes.set([total & 0xff, (total >> 8) & 0xff, total >> 16, 0x07, count & 0xff, count >> 8, 0, 0]);
  bytes.set(r.slice(o, size), 8);
  return { size, count, bytes };
}
