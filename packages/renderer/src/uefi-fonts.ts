import type { FontRef } from '@aptio/contracts';
import { FirmwareError } from '@aptio/contracts';
import type { BitmapFontData, BitmapGlyph } from './fonts.ts';

/** UEFI specification, HII chapter: EFI_HII_PACKAGE_SIMPLE_FONTS and EFI_HII_PACKAGE_FONTS. */
const PACKAGE_SIMPLE_FONTS = 0x07;
const PACKAGE_FONTS = 0x08;

const NARROW_WIDTH = 8;
const GLYPH_HEIGHT = 19;
/** Character (2), attributes (1), two columns of 19 rows, padding (3). */
const WIDE_SIZE = 44;
/** Rows above the baseline in the 8x19 cell: the feet of the capital letters end in row 14. */
const SIMPLE_ASCENT = 15;
const MAX_GLYPHS = 65_536;

export interface SimpleFont {
  narrow: Map<number, Uint8Array>;
  wide: Map<number, { left: Uint8Array; right: Uint8Array }>;
}

/** Reads a simple font package, with or without its 4-byte package header. */
export function parseSimpleFontPackage(bytes: Uint8Array): SimpleFont {
  const v = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const p0 = hasPackageHeader(v, PACKAGE_SIMPLE_FONTS) ? 4 : 0;
  if (v.byteLength < p0 + 4) throw new FirmwareError('font-truncated', 'The font package is too short.');
  const narrowCount = v.getUint16(p0, true);
  const wideCount = v.getUint16(p0 + 2, true);
  const end = p0 + 4 + narrowCount * 22 + wideCount * WIDE_SIZE;
  if (end > v.byteLength) throw new FirmwareError('font-truncated', 'The font package is shorter than its glyph count says.');
  const narrow = new Map<number, Uint8Array>();
  const wide = new Map<number, { left: Uint8Array; right: Uint8Array }>();
  let p = p0 + 4;
  for (let i = 0; i < narrowCount; i++, p += 22) {
    const code = v.getUint16(p, true);
    if (code !== 0 && !narrow.has(code)) narrow.set(code, bytes.subarray(p + 3, p + 22));
  }
  for (let i = 0; i < wideCount; i++, p += WIDE_SIZE) {
    const code = v.getUint16(p, true);
    if (code !== 0 && !wide.has(code)) {
      wide.set(code, { left: bytes.subarray(p + 3, p + 22), right: bytes.subarray(p + 22, p + 41) });
    }
  }
  return { narrow, wide };
}

export function simpleFontData(id: string, font: SimpleFont): BitmapFontData {
  const glyphs = new Map<number, BitmapGlyph>();
  for (const [code, bits] of font.narrow) {
    glyphs.set(code, { width: NARROW_WIDTH, height: GLYPH_HEIGHT, top: SIMPLE_ASCENT, bits });
  }
  for (const [code, { left, right }] of font.wide) {
    if (glyphs.has(code)) continue;
    const bits = new Uint8Array(GLYPH_HEIGHT * 2);
    for (let y = 0; y < GLYPH_HEIGHT; y++) {
      bits[y * 2] = left[y]!;
      bits[y * 2 + 1] = right[y]!;
    }
    glyphs.set(code, { width: NARROW_WIDTH * 2, height: GLYPH_HEIGHT, top: SIMPLE_ASCENT, bits });
  }
  return { id, ascent: SIMPLE_ASCENT, descent: GLYPH_HEIGHT - SIMPLE_ASCENT, lineHeight: GLYPH_HEIGHT, glyphs };
}

interface Cell { width: number; height: number; offsetX: number; offsetY: number; advance: number }

/** Reads a font package (glyph blocks with their own cells). Needs the package header offsets, so header optional too. */
export function parseFontPackage(id: string, bytes: Uint8Array): BitmapFontData & { family: string; style: number } {
  const v = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  // HdrSize and GlyphBlockOffset count from the package header.
  const shift = hasPackageHeader(v, PACKAGE_FONTS) ? 0 : -4;
  const need = (at: number, n: number): void => {
    if (at < 0 || at + n > v.byteLength) throw new FirmwareError('font-truncated', 'The font package ends inside a glyph block.');
  };
  need(4 + shift, 24);
  const hdrSize = v.getUint32(4 + shift, true);
  const blocks = v.getUint32(8 + shift, true) + shift;
  const readCell = (at: number): Cell => {
    need(at, 10);
    return {
      width: v.getUint16(at, true), height: v.getUint16(at + 2, true),
      offsetX: v.getInt16(at + 4, true), offsetY: v.getInt16(at + 6, true), advance: v.getInt16(at + 8, true),
    };
  };
  const base = readCell(12 + shift);
  let cell = base;
  const style = v.getUint32(22 + shift, true);
  let family = '';
  for (let at = 26 + shift; at + 1 < Math.min(hdrSize + shift, v.byteLength); at += 2) {
    const c = v.getUint16(at, true);
    if (c === 0) break;
    family += String.fromCharCode(c);
  }

  const glyphs = new Map<number, BitmapGlyph>();
  let code = 1;
  let p = blocks;
  const take = (c: Cell, at: number): number => {
    const n = ((c.width + 7) >> 3) * c.height;
    need(at, n);
    glyphs.set(code++, {
      width: c.width, height: c.height, advance: c.advance, left: c.offsetX, top: c.offsetY + c.height, bits: bytes.subarray(at, at + n),
    });
    return at + n;
  };
  for (let guard = 0; guard < MAX_GLYPHS * 2; guard++) {
    need(p, 1);
    const type = v.getUint8(p);
    if (type === 0x00 || code > 0xffff) break;
    if (type === 0x10) p = take(readCell(p + 1), p + 11);
    else if (type === 0x12) p = take(cell, p + 1);
    else if (type === 0x11 || type === 0x13) {
      const own = type === 0x11;
      const c = own ? readCell(p + 1) : cell;
      const countAt = p + (own ? 11 : 1);
      need(countAt, 2);
      const count = v.getUint16(countAt, true);
      p = countAt + 2;
      for (let i = 0; i < count && code <= 0xffff; i++) p = take(c, p);
    } else if (type === 0x20) {
      need(p, 3);
      const from = glyphs.get(v.getUint16(p + 1, true));
      if (from) glyphs.set(code, from);
      code++;
      p += 3;
    } else if (type === 0x21) { need(p, 3); code += v.getUint16(p + 1, true); p += 3; }
    else if (type === 0x22) { need(p, 2); code += v.getUint8(p + 1); p += 2; }
    else if (type === 0x23) { cell = readCell(p + 1); p += 11; }
    else if (type === 0x30) { need(p, 3); p += Math.max(3, v.getUint8(p + 2)); }
    else if (type === 0x31) { need(p, 4); p += Math.max(4, v.getUint16(p + 2, true)); }
    else if (type === 0x32) { need(p, 6); p += Math.max(6, v.getUint32(p + 2, true)); }
    else throw new FirmwareError('font-block', `Unknown glyph block type 0x${type.toString(16)}.`);
  }
  const ascent = base.height + base.offsetY;
  return { id, family, style, glyphs, ascent, descent: Math.max(0, -base.offsetY), lineHeight: base.height };
}

/** Bitmap data for a FontRef of kind 'uefi-simple' or 'uefi-font'; null for other kinds. */
export function uefiFontData(ref: FontRef): BitmapFontData | null {
  if (ref.kind === 'uefi-simple') return simpleFontData(ref.id, parseSimpleFontPackage(ref.bytes));
  if (ref.kind === 'uefi-font') return parseFontPackage(ref.id, ref.bytes);
  return null;
}

function hasPackageHeader(v: DataView, type: number): boolean {
  if (v.byteLength < 8 || v.getUint8(3) !== type) return false;
  const length = v.getUint32(0, true) & 0xffffff;
  return length >= 8 && length <= v.byteLength + 3;
}
