import type { Rect } from '@aptio/contracts';
import type { Canvas, CanvasKit, Image } from 'canvaskit-wasm';

/** Smaller pictures cost less than looking them up. */
const MIN_AREA = 60_000;
/** Kept pixels: seven full screens of 1920 x 1080. */
const MAX_BYTES = 64 * 1024 * 1024;

const ids = new WeakMap<object, number>();
let nextId = 1;
function idOf(o: object): number {
  let id = ids.get(o);
  if (id === undefined) ids.set(o, id = nextId++);
  return id;
}

/**
 * Keeps the finished pixels of large pictures. Blending a full screen of transparency takes up to 50 ms, and most frames begin
 * with the same backdrop. A picture's result is only reused when it lies on nothing but the colour of `clear` and other large
 * pictures, and all of those are the same as before. So the pixels are those of a fresh drawing.
 */
export class Backdrop {
  readonly #ck: CanvasKit;
  readonly #kept = new Map<string, Image>();
  #bytes = 0;
  /** Results are kept from the second frame on that needs them. */
  #before = new Set<string>();
  #wanted = new Set<string>();
  /** What lies below: null until the frame was cleared. */
  #chain: string | null = null;
  #touched: Rect[] = [];

  constructor(ck: CanvasKit) { this.#ck = ck; }

  begin(): void {
    this.#before = this.#wanted;
    this.#wanted = new Set();
    this.#chain = null;
    this.#touched = [];
  }

  cleared(colour: number): void {
    this.#chain = String(colour);
    this.#touched = [];
  }

  /** Something else was drawn here. */
  touch(r: Rect): void { if (this.#chain !== null) this.#touched.push(r); }

  /** `how` tells everything about the drawing apart from the picture and its place. */
  picture(canvas: Canvas, picture: object, to: Rect, clip: Rect | null, how: string, draw: () => void): void {
    const whole = [to.x, to.y, to.width, to.height].every(Number.isInteger) && to.x >= 0 && to.y >= 0;
    if (this.#chain === null || !whole || to.width * to.height < MIN_AREA || (clip && !covers(clip, to)) || this.#touched.some((t) => meet(t, to))) {
      draw();
      this.touch(to);
      return;
    }
    const key = `${this.#chain}|${idOf(picture)},${to.x},${to.y},${to.width},${to.height},${how}`;
    this.#chain = key;
    this.#wanted.add(key);
    const kept = this.#kept.get(key);
    if (kept) {
      this.#kept.delete(key);
      this.#kept.set(key, kept);
      canvas.drawImage(kept, to.x, to.y, null);
      return;
    }
    draw();
    if (this.#before.has(key)) this.#keep(canvas, key, to);
  }

  dispose(): void {
    for (const image of this.#kept.values()) image.delete();
    this.#kept.clear();
    this.#bytes = 0;
  }

  #keep(canvas: Canvas, key: string, r: Rect): void {
    const ck = this.#ck;
    const size = r.width * r.height * 4;
    if (size > MAX_BYTES) return;
    const info = { width: r.width, height: r.height, colorType: ck.ColorType.RGBA_8888, alphaType: ck.AlphaType.Premul, colorSpace: ck.ColorSpace.SRGB };
    const pixels = canvas.readPixels(r.x, r.y, info);
    // Also false for a picture that reaches beyond the screen: nothing is read there.
    if (!(pixels instanceof Uint8Array) || !isOpaque(pixels, size)) return;
    const image = ck.MakeImage({ ...info, alphaType: ck.AlphaType.Opaque }, pixels, r.width * 4);
    if (!image) return;
    this.#kept.set(key, image);
    this.#bytes += size;
    for (const [old, i] of this.#kept) {
      if (this.#bytes <= MAX_BYTES) break;
      this.#bytes -= i.width() * i.height() * 4;
      i.delete();
      this.#kept.delete(old);
    }
  }
}

export function isOpaque(rgba: Uint8Array, length: number): boolean {
  if (rgba.length < length) return false;
  for (let i = 3; i < length; i += 4) if (rgba[i] !== 255) return false;
  return true;
}

const covers = (a: Rect, b: Rect): boolean => a.x <= b.x && a.y <= b.y && a.x + a.width >= b.x + b.width && a.y + a.height >= b.y + b.height;
const meet = (a: Rect, b: Rect): boolean => a.x < b.x + b.width && b.x < a.x + a.width && a.y < b.y + b.height && b.y < a.y + a.height;
