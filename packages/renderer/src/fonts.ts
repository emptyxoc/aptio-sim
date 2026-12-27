import type { FontRef } from '@aptio/contracts';
import type { Canvas, CanvasKit, Font, Image, Paint, Typeface } from 'canvaskit-wasm';
import type { Measure } from './text.ts';
import type { Picture } from './pictures.ts';
import { toSkia } from './colours.ts';

/** One font at one size. `draw` places the text's baseline at `y`, the pen starts at `x`. */
export interface TextFont extends Measure {
  readonly id: string;
  /** Pixels above and below the baseline, and the vendor's or the font's line height. */
  readonly ascent: number;
  readonly descent: number;
  readonly lineHeight: number;
  width(text: string): number;
  has(codePoint: number): boolean;
  draw(canvas: Canvas, text: string, x: number, y: number, argb: number): void;
  dispose(): void;
}

// ---------------------------------------------------------------------------------------------
// Font files

export interface OutlineFontOptions {
  /** Pixels per em. */
  size: number;
  /** Baseline and line height in pixels. Default: from the font file. */
  ascent?: number;
  lineHeight?: number;
  /** 'grey' (default) smooths edges, 'none' gives on/off pixels. */
  edging?: 'grey' | 'none';
  hinting?: 'none' | 'slight' | 'normal' | 'full';
  /** Place glyphs between pixels. Default false: firmware moves the pen in whole pixels. */
  subpixel?: boolean;
  /** Round each advance to whole pixels, or cut the fraction off. Default true, for the same reason. */
  wholeAdvances?: boolean | 'cut';
  /** Width of a space when the firmware does not take it from the font. */
  spaceAdvance?: number;
  letterSpacing?: number;
  embolden?: boolean;
  /** Used for characters this font lacks. There is never a system font. */
  fallback?: TextFont;
}

/** Fonts from firmware bytes. Keeps one Typeface per file and frees everything on `dispose`. */
export class FontLibrary {
  readonly #ck: CanvasKit;
  readonly #faces = new Map<string, Typeface>();
  readonly #fonts = new Map<string, TextFont>();

  constructor(canvasKit: unknown) { this.#ck = canvasKit as CanvasKit; }

  /** The same arguments give the same font object, so calling this in every frame is cheap. */
  outline(ref: Pick<FontRef, 'id' | 'bytes'>, options: OutlineFontOptions): TextFont | null {
    const key = `${ref.id}|${options.size}|${options.edging ?? ''}|${options.hinting ?? ''}|${options.subpixel ?? ''}|${options.wholeAdvances ?? ''}|${options.spaceAdvance ?? ''}|${options.letterSpacing ?? 0}|${options.embolden ?? ''}|${options.ascent ?? ''}|${options.lineHeight ?? ''}|${options.fallback?.id ?? ''}`;
    const known = this.#fonts.get(key);
    if (known) return known;
    let face = this.#faces.get(ref.id);
    if (!face) {
      const copy = ref.bytes.slice().buffer;
      const made = this.#ck.Typeface.MakeTypefaceFromData(copy);
      if (!made) return null;
      face = made;
      this.#faces.set(ref.id, face);
    }
    const font = new OutlineFont(this.#ck, face, key, options);
    this.#fonts.set(key, font);
    return font;
  }

  /** Registers a font made elsewhere, so that it is freed with the library. */
  add<T extends TextFont>(font: T): T {
    const old = this.#fonts.get(font.id);
    if (old && old !== font) old.dispose();
    this.#fonts.set(font.id, font);
    return font;
  }

  get(id: string): TextFont | undefined { return this.#fonts.get(id); }

  dispose(): void {
    for (const f of this.#fonts.values()) f.dispose();
    for (const f of this.#faces.values()) f.delete();
    this.#fonts.clear();
    this.#faces.clear();
  }
}

class OutlineFont implements TextFont {
  readonly id: string;
  readonly ascent: number;
  readonly descent: number;
  readonly lineHeight: number;
  readonly #font: Font;
  readonly #paint: Paint;
  readonly #fallback: TextFont | undefined;
  readonly #whole: boolean | 'cut';
  readonly #space: number | undefined;
  readonly #spacing: number;
  readonly #glyphs = new Map<number, { id: number; advance: number }>();

  constructor(ck: CanvasKit, face: Typeface, id: string, o: OutlineFontOptions) {
    this.id = id;
    this.#fallback = o.fallback;
    this.#whole = o.wholeAdvances ?? true;
    this.#space = o.spaceAdvance;
    this.#spacing = o.letterSpacing ?? 0;
    const font = new ck.Font(face, o.size);
    font.setEdging(o.edging === 'none' ? ck.FontEdging.Alias : ck.FontEdging.AntiAlias);
    const h = ck.FontHinting;
    font.setHinting({ none: h.None, slight: h.Slight, normal: h.Normal, full: h.Full }[o.hinting ?? 'none']);
    font.setSubpixel(o.subpixel ?? false);
    font.setEmbeddedBitmaps(false);
    font.setEmbolden(o.embolden ?? false);
    this.#font = font;
    this.#paint = new ck.Paint();
    this.#paint.setAntiAlias(o.edging !== 'none');
    const m = font.getMetrics();
    this.ascent = o.ascent ?? Math.ceil(-m.ascent);
    this.descent = Math.ceil(m.descent);
    this.lineHeight = o.lineHeight ?? Math.ceil(-m.ascent + m.descent + (m.leading || 0));
  }

  #glyph(code: number): { id: number; advance: number } {
    let g = this.#glyphs.get(code);
    if (!g) {
      const ids = this.#font.getGlyphIDs(String.fromCodePoint(code));
      const w = this.#font.getGlyphWidths(ids)[0] ?? 0;
      g = { id: ids[0] ?? 0, advance: (code === 0x20 && this.#space !== undefined ? this.#space : this.#whole === 'cut' ? Math.trunc(w) : this.#whole ? Math.round(w) : w) + this.#spacing };
      this.#glyphs.set(code, g);
    }
    return g;
  }

  has(code: number): boolean { return this.#glyph(code).id !== 0; }

  width(text: string): number {
    let w = 0;
    for (const ch of text) {
      const code = ch.codePointAt(0)!;
      const g = this.#glyph(code);
      w += g.id === 0 && this.#fallback ? this.#fallback.width(ch) : g.advance;
    }
    return w;
  }

  draw(canvas: Canvas, text: string, x: number, y: number, argb: number): void {
    const ids: number[] = [];
    const at: number[] = [];
    let pen = 0;
    for (const ch of text) {
      const g = this.#glyph(ch.codePointAt(0)!);
      if (g.id === 0 && this.#fallback && !(ch === ' ' && this.#space !== undefined)) {
        this.#fallback.draw(canvas, ch, x + pen, y, argb);
        pen += this.#fallback.width(ch);
        continue;
      }
      // With a width of its own the space is only a step: some fonts have a wrong glyph there.
      if (ch === ' ' && this.#space !== undefined) { pen += g.advance; continue; }
      ids.push(g.id);
      at.push(pen, 0);
      pen += g.advance;
    }
    if (ids.length === 0) return;
    this.#paint.setColor(toSkia(argb));
    canvas.drawGlyphs(ids, at, x, y, this.#font, this.#paint);
  }

  dispose(): void {
    this.#font.delete();
    this.#paint.delete();
  }
}

// ---------------------------------------------------------------------------------------------
// Bitmap fonts (UEFI packages, or glyphs written as data)

export interface BitmapGlyph {
  width: number;
  height: number;
  /** Pen movement; default `width`. */
  advance?: number;
  /** Left edge from the pen, and top edge from the baseline (up is positive). */
  left?: number;
  top?: number;
  /** One bit per pixel, most significant bit left, each row padded to a whole byte. */
  bits: Uint8Array;
  /** Instead of `bits`: one byte of coverage per pixel. */
  alpha?: Uint8Array;
}

export interface BitmapFontData {
  id: string;
  ascent: number;
  descent: number;
  lineHeight: number;
  glyphs: Map<number, BitmapGlyph>;
  /** Drawn for characters without a glyph. Default: the glyph of '?', else nothing. */
  missing?: BitmapGlyph;
  letterSpacing?: number;
  /** Extra copy one pixel to the right, as UEFI does for bold. */
  bold?: boolean;
}

const ATLAS_SIDE = 1024;
const MAX_GLYPH_SIDE = 256;

/** Draws letters copied pixel by pixel from an atlas: no smoothing of its own, exact positions. */
export class BitmapFont implements TextFont {
  readonly id: string;
  readonly ascent: number;
  readonly descent: number;
  readonly lineHeight: number;
  readonly data: BitmapFontData;
  readonly #ck: CanvasKit;
  readonly #paint: Paint;
  readonly #pages: { image: Image }[] = [];
  readonly #slots = new Map<BitmapGlyph, { page: number; x: number; y: number }>();
  /** The page being filled; it turns into an image when it is first drawn after a change. */
  #open: { alpha: Uint8Array; x: number; y: number; row: number; image: Image | null } | null = null;

  constructor(canvasKit: unknown, data: BitmapFontData) {
    this.#ck = canvasKit as CanvasKit;
    this.id = data.id;
    this.ascent = data.ascent;
    this.descent = data.descent;
    this.lineHeight = data.lineHeight;
    this.data = data;
    this.#paint = new this.#ck.Paint();
    this.#paint.setAntiAlias(false);
  }

  #glyph(code: number): BitmapGlyph | undefined {
    return this.data.glyphs.get(code) ?? this.data.missing ?? this.data.glyphs.get(0x3f);
  }

  has(code: number): boolean { return this.data.glyphs.has(code); }

  width(text: string): number {
    let w = 0;
    for (const ch of text) {
      const g = this.#glyph(ch.codePointAt(0)!);
      if (g) w += (g.advance ?? g.width) + (this.data.letterSpacing ?? 0);
    }
    return w;
  }

  draw(canvas: Canvas, text: string, x: number, y: number, argb: number): void {
    const runs = new Map<number, { src: number[]; at: number[] }>();
    let pen = x;
    for (const ch of text) {
      const g = this.#glyph(ch.codePointAt(0)!);
      if (!g) continue;
      const slot = this.#slot(g);
      if (slot) {
        let run = runs.get(slot.page);
        if (!run) runs.set(slot.page, run = { src: [], at: [] });
        const left = pen + (g.left ?? 0);
        const top = y - (g.top ?? this.ascent);
        run.src.push(slot.x, slot.y, slot.x + g.width, slot.y + g.height);
        run.at.push(1, 0, left, top);
        if (this.data.bold) {
          run.src.push(slot.x, slot.y, slot.x + g.width, slot.y + g.height);
          run.at.push(1, 0, left + 1, top);
        }
      }
      pen += (g.advance ?? g.width) + (this.data.letterSpacing ?? 0);
    }
    for (const [page, run] of runs) {
      const n = run.src.length / 4;
      const ck = this.#ck;
      canvas.drawAtlas(this.#image(page), run.src, run.at, this.#paint, ck.BlendMode.Modulate,
        new Uint32Array(n).fill(argb >>> 0), { filter: ck.FilterMode.Nearest, mipmap: ck.MipmapMode.None });
    }
  }

  #image(page: number): Image {
    const done = this.#pages[page];
    if (done) return done.image;
    const open = this.#open!;
    open.image ??= this.#make(open.alpha);
    return open.image;
  }

  #make(alpha: Uint8Array): Image {
    const rgba = new Uint8Array(alpha.length * 4);
    for (let i = 0; i < alpha.length; i++) if (alpha[i]) rgba.fill(alpha[i]!, i * 4, i * 4 + 4);
    const ck = this.#ck;
    const image = ck.MakeImage({
      width: ATLAS_SIDE, height: ATLAS_SIDE,
      colorType: ck.ColorType.RGBA_8888, alphaType: ck.AlphaType.Premul, colorSpace: ck.ColorSpace.SRGB,
    }, rgba, ATLAS_SIDE * 4);
    if (!image) throw new Error('CanvasKit could not create the glyph picture.');
    return image;
  }

  #slot(g: BitmapGlyph): { page: number; x: number; y: number } | null {
    const known = this.#slots.get(g);
    if (known) return known;
    if (g.width < 1 || g.height < 1 || g.width > MAX_GLYPH_SIDE || g.height > MAX_GLYPH_SIDE) return null;
    const stride = (g.width + 7) >> 3;
    if (g.alpha ? g.alpha.length < g.width * g.height : g.bits.length < stride * g.height) return null;
    let p = this.#open;
    if (p && p.x + g.width > ATLAS_SIDE) { p.y += p.row; p.x = 0; p.row = 0; }
    if (p && p.y + g.height > ATLAS_SIDE) {
      this.#pages.push({ image: p.image ?? this.#make(p.alpha) });
      p = null;
    }
    p ??= { alpha: new Uint8Array(ATLAS_SIDE * ATLAS_SIDE), x: 0, y: 0, row: 0, image: null };
    this.#open = p;
    for (let y = 0; y < g.height; y++) {
      for (let x = 0; x < g.width; x++) {
        const cover = g.alpha ? g.alpha[y * g.width + x]! : g.bits[y * stride + (x >> 3)]! & (0x80 >> (x & 7)) ? 255 : 0;
        if (cover) p.alpha[(p.y + y) * ATLAS_SIDE + p.x + x] = cover;
      }
    }
    p.image?.delete();
    p.image = null;
    const slot = { page: this.#pages.length, x: p.x, y: p.y };
    this.#slots.set(g, slot);
    p.x += g.width;
    p.row = Math.max(p.row, g.height);
    return slot;
  }

  dispose(): void {
    for (const p of this.#pages) p.image.delete();
    this.#pages.length = 0;
    this.#open?.image?.delete();
    this.#open = null;
    this.#slots.clear();
    this.#paint.delete();
  }
}

// ---------------------------------------------------------------------------------------------
// Glyph pictures: characters the vendor stores as images

export interface PictureGlyph {
  picture: Picture;
  /** Part of the picture; default all of it. */
  src?: { x: number; y: number; width: number; height: number };
  advance?: number;
  left?: number;
  top?: number;
}

export interface PictureFontData {
  id: string;
  ascent: number;
  descent: number;
  lineHeight: number;
  glyph(codePoint: number): PictureGlyph | null;
  /** 'as-is' copies the picture's own colours, 'tint' uses its alpha with the text colour. */
  colour: 'as-is' | 'tint';
  letterSpacing?: number;
}

export class PictureFont implements TextFont {
  readonly id: string;
  readonly ascent: number;
  readonly descent: number;
  readonly lineHeight: number;
  readonly #ck: CanvasKit;
  readonly #data: PictureFontData;
  readonly #paint: Paint;

  constructor(canvasKit: unknown, data: PictureFontData) {
    this.#ck = canvasKit as CanvasKit;
    this.#data = data;
    this.id = data.id;
    this.ascent = data.ascent;
    this.descent = data.descent;
    this.lineHeight = data.lineHeight;
    this.#paint = new this.#ck.Paint();
  }

  has(code: number): boolean { return this.#data.glyph(code) !== null; }

  width(text: string): number {
    let w = 0;
    for (const ch of text) {
      const g = this.#data.glyph(ch.codePointAt(0)!);
      if (g) w += (g.advance ?? g.src?.width ?? g.picture.width) + (this.#data.letterSpacing ?? 0);
    }
    return w;
  }

  draw(canvas: Canvas, text: string, x: number, y: number, argb: number): void {
    const ck = this.#ck;
    const tint = this.#data.colour === 'tint';
    const filter = tint ? ck.ColorFilter.MakeBlend(toSkia(argb), ck.BlendMode.SrcIn) : null;
    this.#paint.setColorFilter(filter);
    let pen = x;
    for (const ch of text) {
      const g = this.#data.glyph(ch.codePointAt(0)!);
      if (!g) continue;
      const s = g.src ?? { x: 0, y: 0, width: g.picture.width, height: g.picture.height };
      const left = pen + (g.left ?? 0);
      const top = y - (g.top ?? this.ascent);
      canvas.drawImageRectOptions(g.picture.image, ck.XYWHRect(s.x, s.y, s.width, s.height),
        ck.XYWHRect(left, top, s.width, s.height), ck.FilterMode.Nearest, ck.MipmapMode.None, this.#paint);
      pen += (g.advance ?? s.width) + (this.#data.letterSpacing ?? 0);
    }
    this.#paint.setColorFilter(null);
    filter?.delete();
  }

  dispose(): void { this.#paint.delete(); }
}
