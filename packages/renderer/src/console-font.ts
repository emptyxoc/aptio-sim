import type { BitmapFontData, BitmapGlyph } from './fonts.ts';
import { EDK2_NARROW_GLYPHS } from './data/edk2-narrow-font.ts';

export const CONSOLE_FONT_ID = 'edk2-narrow-8x19';

let cached: BitmapFontData | null = null;

/** The standard 8x19 UEFI console font, for images that bring no readable font of their own. */
export function consoleFontData(): BitmapFontData {
  if (cached) return cached;
  const glyphs = new Map<number, BitmapGlyph>();
  for (const line of EDK2_NARROW_GLYPHS.trim().split('\n')) {
    const bits = new Uint8Array(19);
    for (let i = 0; i < 19; i++) bits[i] = Number.parseInt(line.slice(4 + i * 2, 6 + i * 2), 16);
    glyphs.set(Number.parseInt(line.slice(0, 4), 16), { width: 8, height: 19, top: 15, bits });
  }
  cached = { id: CONSOLE_FONT_ID, ascent: 15, descent: 4, lineHeight: 19, glyphs };
  return cached;
}
