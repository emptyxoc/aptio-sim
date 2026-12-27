import type { TextFont, loadCanvasKit } from '@aptio/renderer';

type CanvasKit = Awaited<ReturnType<typeof loadCanvasKit>>;
type Canvas = Parameters<TextFont['draw']>[0];
type Image = NonNullable<ReturnType<CanvasKit['MakeImage']>>;

const PAD = 3;
const MAX_SIDE = 512;

/**
 * A font whose edge pixels are made lighter or stronger: coverage to the power that `gamma` gives for the text colour. The
 * firmware's own font code covers edges less than Skia does, which shows as thinner strokes.
 * Every glyph is drawn once, reshaped and kept.
 */
export class ShapedFont implements TextFont {
  readonly id: string;
  readonly ascent: number;
  readonly descent: number;
  readonly lineHeight: number;
  readonly #ck: CanvasKit;
  readonly #base: TextFont;
  readonly #gamma: (argb: number) => number;
  readonly #glyphs = new Map<string, { image: Image; width: number; height: number } | null>();
  readonly #paint: InstanceType<CanvasKit['Paint']>;

  constructor(canvasKit: unknown, base: TextFont, gamma: (argb: number) => number) {
    this.#ck = canvasKit as CanvasKit;
    this.#base = base;
    this.id = `${base.id}|shaped`;
    this.ascent = base.ascent;
    this.descent = base.descent;
    this.lineHeight = base.lineHeight;
    this.#gamma = gamma;
    this.#paint = new this.#ck.Paint();
  }

  width(text: string): number { return this.#base.width(text); }
  has(codePoint: number): boolean { return this.#base.has(codePoint); }

  draw(canvas: Canvas, text: string, x: number, y: number, argb: number): void {
    const ck = this.#ck;
    let pen = x;
    const gamma = this.#gamma(argb);
    for (const ch of text) {
      const g = this.#glyph(ch, gamma);
      if (g) {
        canvas.drawAtlas(g.image, [0, 0, g.width, g.height], [1, 0, pen - PAD, y - this.ascent - PAD], this.#paint,
          ck.BlendMode.Modulate, new Uint32Array([argb >>> 0]), { filter: ck.FilterMode.Nearest, mipmap: ck.MipmapMode.None });
      }
      pen += this.#base.width(ch);
    }
  }

  #glyph(ch: string, gamma: number): { image: Image; width: number; height: number } | null {
    const key = `${gamma}|${ch}`;
    let g = this.#glyphs.get(key);
    if (g === undefined) this.#glyphs.set(key, g = this.#make(ch, gamma));
    return g;
  }

  #make(ch: string, gamma: number): { image: Image; width: number; height: number } | null {
    const ck = this.#ck;
    const width = Math.min(MAX_SIDE, Math.ceil(this.#base.width(ch)) + 2 * PAD);
    const height = Math.min(MAX_SIDE, this.ascent + this.descent + 2 * PAD);
    const surface = ch.trim() === '' ? null : ck.MakeSurface(width, height);
    if (!surface) return null;
    const canvas = surface.getCanvas();
    canvas.clear(ck.Color(0, 0, 0, 0));
    this.#base.draw(canvas, ch, PAD, PAD + this.ascent, 0xffffffff);
    const info = { width, height, colorType: ck.ColorType.RGBA_8888, alphaType: ck.AlphaType.Premul, colorSpace: ck.ColorSpace.SRGB };
    const pixels = canvas.readPixels(0, 0, info) as Uint8Array | null;
    surface.delete();
    if (!pixels) return null;
    const out = new Uint8Array(pixels.length);
    for (let i = 0; i < out.length; i += 4) out.fill(Math.round(255 * (pixels[i + 3]! / 255) ** gamma), i, i + 4);
    const image = ck.MakeImage(info, out, width * 4);
    return image ? { image, width, height } : null;
  }

  dispose(): void {
    for (const g of this.#glyphs.values()) g?.image.delete();
    this.#glyphs.clear();
    this.#paint.delete();
  }
}
