import type { FontRef } from '@aptio/contracts';
import type { BitmapGlyph } from '@aptio/renderer';
import { BitmapFont } from '@aptio/renderer';

/**
 * The font file of Gigabyte's older setups: "FONT", u16 height, u16, u16, u16 first, u16 last, u16 count, then from
 * +0x20 one record per letter: u16 character, u16 advance, height x height bytes of coverage.
 */
export interface SheetFont { height: number; bytes: Uint8Array; at: Map<number, number> }

export function readSheetFont(ref: FontRef): SheetFont | null {
  const { bytes } = ref;
  if (bytes.length < 0x20) return null;
  const v = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const height = v.getUint16(4, true);
  const count = v.getUint16(14, true);
  const step = 4 + height * height;
  if (height < 1 || height > 128 || 0x20 + count * step > bytes.length) return null;
  const at = new Map<number, number>();
  for (let i = 0; i < count; i++) {
    const o = 0x20 + i * step;
    const code = v.getUint16(o, true);
    if (!at.has(code)) at.set(code, o + 2);
  }
  return { height, bytes, at };
}

export interface OldFont {
  font: BitmapFont;
  baseline: number;
  line: number;
  measure(text: string): number;
}

/**
 * Letters in any size, made the way the setup makes them: four times enlarged, smoothed, picked out again and
 * sharpened. The size the file was drawn in is used as it is. On 4:3 screens everything is a quarter narrower
 * (`narrow`). A space is as wide as "!". A character without a letter draws nothing.
 */
export function makeOldFont(canvasKit: unknown, id: string, source: SheetFont, size: number, narrow: boolean): OldFont {
  const font = new BitmapFont(canvasKit, {
    id: `${id}@${size}`, ascent: size, descent: 0, lineHeight: size, glyphs: new Letters(source, size, narrow),
    missing: { width: 0, height: 0, advance: 0, bits: new Uint8Array(0) },
  });
  return { font, baseline: size, line: size, measure: (text) => Math.max(0, ...text.split('\n').map((l) => font.width(l))) };
}

class Letters extends Map<number, BitmapGlyph> {
  readonly #source: SheetFont;
  readonly #size: number;
  readonly #narrow: boolean;

  constructor(source: SheetFont, size: number, narrow: boolean) {
    super();
    this.#source = source;
    this.#size = size;
    this.#narrow = narrow;
  }

  override has(code: number): boolean { return code === 0x20 || this.#source.at.has(code); }

  override get(code: number): BitmapGlyph | undefined {
    const known = super.get(code);
    if (known) return known;
    if (code === 0x20) return { width: 0, height: 0, advance: this.#advance(0x21), bits: new Uint8Array(0) };
    const at = this.#source.at.get(code);
    if (at === undefined) return undefined;
    const advance = this.#advance(code);
    const glyph: BitmapGlyph = { width: Math.min(advance, this.#size), height: this.#size, advance, bits: new Uint8Array(0) };
    glyph.alpha = this.#draw(at + 2, glyph.width);
    this.set(code, glyph);
    return glyph;
  }

  #advance(code: number): number {
    const at = this.#source.at.get(code);
    if (at === undefined) return 0;
    const stored = this.#source.bytes[at]! | (this.#source.bytes[at + 1]! << 8);
    const own = Math.trunc((stored * this.#size) / this.#source.height);
    return this.#narrow ? ((own + 1) * 3) >> 2 : own;
  }

  #draw(at: number, width: number): Uint8Array {
    const { height: h, bytes } = this.#source;
    const size = this.#size;
    const out = new Uint8Array(width * size);
    if (size === h && !this.#narrow) {
      for (let y = 0; y < size; y++) out.set(bytes.subarray(at + y * h, at + y * h + width), y * width);
      return out;
    }
    const side = 4 * h;
    const large = new Uint8Array(side * side);
    for (let y = 0; y < side; y++) for (let x = 0; x < side; x++) large[y * side + x] = bytes[at + (y >> 2) * h + (x >> 2)]!;
    const smooth = new Uint8Array(side * side);
    for (let y = 0; y < side; y++) for (let x = 0; x < side; x++) smooth[y * side + x] = mean(large, side, x, y);
    const columns = this.#narrow ? ((size + 1) * 3) >> 2 : size;
    for (let y = 0; y < size; y++) {
      const sy = Math.trunc((y * side) / size);
      for (let x = 0; x < width && x < columns; x++) {
        const v = mean(smooth, side, Math.trunc((x * side) / columns), sy);
        out[y * width + x] = Math.min(255, v < 0x70 ? Math.trunc((v * 128) / 0x70) : 128 + Math.trunc(((v - 0x70) * 128) / 0x70));
      }
    }
    return out;
  }
}

function mean(a: Uint8Array, side: number, x: number, y: number): number {
  let sum = 0;
  let n = 0;
  for (let j = Math.max(0, y - 1); j <= y + 1 && j < side; j++) {
    for (let i = Math.max(0, x - 1); i <= x + 1 && i < side; i++) { sum += a[j * side + i]!; n++; }
  }
  return Math.trunc(sum / n);
}
