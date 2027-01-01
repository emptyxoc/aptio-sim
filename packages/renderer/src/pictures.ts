import type { InterfaceResources, PictureRef } from '@aptio/contracts';
import type { CanvasKit, Image } from 'canvaskit-wasm';
import { isOpaque } from './backdrop.ts';

/** A decoded picture, ready to draw. Owned by the cache: never call `delete` on `image`. */
export interface Picture {
  id: string;
  width: number;
  height: number;
  image: Image;
  ref: PictureRef;
}

export interface PictureCacheOptions {
  /** Decoded bytes kept. The least recently used pictures go first. Default 192 MB. */
  maxBytes?: number;
  /** Largest side and area accepted, checked in the file header before anything is decoded. */
  maxSide?: number;
  maxPixels?: number;
  /**
   * Bitmaps with transparency (ASUS 2011 to 2014): the fourth byte of 32-bit ones, and magenta (FF00FF) in all.
   * Other programs leave rubbish in the fourth byte.
   */
  bmpAlpha?: boolean;
  /** Colour of bitmaps that is not drawn, 0xRRGGBB. */
  bmpKey?: number;
  /** The same for PNG pictures. */
  pngKey?: number;
  /** Picture id → id of a mask, repeated over it: what is black in the mask is not drawn. */
  masks?: ReadonlyMap<string, string>;
  /** Decoder for `format: 'vendor'`: returns straight (not premultiplied) RGBA, or null. */
  decodeVendor?: (ref: PictureRef) => { width: number; height: number; rgba: Uint8Array } | null;
}

const MB = 1024 * 1024;

/**
 * Decodes each picture once and keeps it, within a memory limit. Colours are taken as the raw
 * numbers in the file: colour profiles and gamma chunks are ignored, as firmware decoders do.
 */
export class PictureCache {
  readonly #ck: CanvasKit;
  readonly #byId = new Map<string, PictureRef>();
  readonly #live = new Map<string, { picture: Picture; bytes: number }>();
  readonly #failed = new Map<string, string>();
  readonly #opts: Required<Omit<PictureCacheOptions, 'decodeVendor' | 'bmpAlpha' | 'bmpKey' | 'pngKey' | 'masks'>> & Pick<PictureCacheOptions, 'decodeVendor' | 'bmpAlpha' | 'bmpKey' | 'pngKey' | 'masks'>;
  #bytes = 0;

  constructor(canvasKit: unknown, source: Pick<InterfaceResources, 'pictures'> | PictureRef[], options: PictureCacheOptions = {}) {
    this.#ck = canvasKit as CanvasKit;
    for (const p of Array.isArray(source) ? source : source.pictures) this.#byId.set(p.id, p);
    this.#opts = { maxBytes: 192 * MB, maxSide: 8192, maxPixels: 32 * MB, ...options };
  }

  has(id: string): boolean { return this.#byId.has(id); }
  ref(id: string): PictureRef | undefined { return this.#byId.get(id); }
  /** Why a picture could not be decoded, for the overlay and the report. */
  failures(): ReadonlyMap<string, string> { return this.#failed; }
  bytesUsed(): number { return this.#bytes; }

  /** Null when the picture is missing or cannot be decoded: draw nothing, or a visible gap. */
  get(id: string): Picture | null {
    const hit = this.#live.get(id);
    if (hit) {
      this.#live.delete(id);
      this.#live.set(id, hit);
      return hit.picture;
    }
    if (this.#failed.has(id)) return null;
    const ref = this.#byId.get(id);
    if (!ref) return null;
    try {
      const { width, height, rgba } = this.#decode(ref);
      const mask = this.#byId.get(this.#opts.masks?.get(id) ?? '');
      if (mask) applyMask(rgba, width, height, this.#decode(mask));
      const image = this.#image(rgba, width, height);
      if (!image) throw new Error('CanvasKit refused the pixels.');
      const bytes = width * height * 4;
      const picture: Picture = { id, width, height, image, ref };
      this.#live.set(id, { picture, bytes });
      this.#bytes += bytes;
      this.#trim(id);
      return picture;
    } catch (error) {
      this.#failed.set(id, error instanceof Error ? error.message : String(error));
      return null;
    }
  }

  /** Raw pixels of a picture (straight RGBA), decoded anew with every call. Null when it cannot be decoded. */
  pixels(id: string): { width: number; height: number; rgba: Uint8Array } | null {
    const ref = this.#byId.get(id);
    if (!ref) return null;
    // The decoder may hand out its own memory, which the next picture overwrites.
    try { const d = this.#decode(ref); return { ...d, rgba: d.rgba.slice() }; } catch { return null; }
  }

  /** A picture made once from another one by changing its pixels, kept and dropped like the others. */
  derive(key: string, id: string, change: (rgba: Uint8Array, width: number, height: number) => void): Picture | null {
    const hit = this.#live.get(key);
    if (hit) {
      this.#live.delete(key);
      this.#live.set(key, hit);
      return hit.picture;
    }
    const ref = this.#byId.get(id);
    const source = ref ? this.pixels(id) : null;
    if (!ref || !source) return null;
    const { width, height } = source;
    const { rgba } = source;
    change(rgba, width, height);
    const image = this.#image(rgba, width, height);
    if (!image) return null;
    const picture: Picture = { id: key, width, height, image, ref };
    this.#live.set(key, { picture, bytes: rgba.length });
    this.#bytes += rgba.length;
    this.#trim(key);
    return picture;
  }

  dispose(): void {
    for (const { picture } of this.#live.values()) picture.image.delete();
    this.#live.clear();
    this.#bytes = 0;
  }

  /** Pictures without transparency are marked so: they are copied instead of blended, about 50 times faster, with the same pixels. */
  #image(rgba: Uint8Array, width: number, height: number): Image | null {
    const ck = this.#ck;
    const alphaType = isOpaque(rgba, width * height * 4) ? ck.AlphaType.Opaque : ck.AlphaType.Unpremul;
    return ck.MakeImage({ width, height, colorType: ck.ColorType.RGBA_8888, alphaType, colorSpace: ck.ColorSpace.SRGB }, rgba, width * 4);
  }

  #trim(keep: string): void {
    for (const [id, entry] of this.#live) {
      if (this.#bytes <= this.#opts.maxBytes) return;
      if (id === keep) continue;
      entry.picture.image.delete();
      this.#live.delete(id);
      this.#bytes -= entry.bytes;
    }
  }

  #check(width: number, height: number): void {
    const { maxSide, maxPixels } = this.#opts;
    if (!(width > 0 && height > 0) || width > maxSide || height > maxSide || width * height > maxPixels) {
      throw new Error(`Picture size ${width} x ${height} is outside the limits.`);
    }
  }

  #decode(ref: PictureRef): { width: number; height: number; rgba: Uint8Array } {
    if (ref.format === 'rgba') {
      this.#check(ref.width, ref.height);
      const need = ref.width * ref.height * 4;
      if (ref.bytes.length < need) throw new Error('Picture data is too short.');
      return { width: ref.width, height: ref.height, rgba: ref.bytes.subarray(0, need) };
    }
    if (ref.format === 'vendor') {
      const out = this.#opts.decodeVendor?.(ref);
      if (!out) throw new Error('No decoder for this vendor format.');
      this.#check(out.width, out.height);
      if (out.rgba.length < out.width * out.height * 4) throw new Error('Decoded picture is too short.');
      return out;
    }
    if (ref.format === 'tga') return decodeTga(ref.bytes, (w, h) => this.#check(w, h));
    const head = readImageSize(ref.bytes);
    if (!head) throw new Error(`Not a readable ${ref.format} picture.`);
    this.#check(head.width, head.height);
    if (this.#opts.bmpAlpha && head.format === 'bmp') {
      const rgba = decodeBmp32(ref.bytes, head.width, head.height);
      if (rgba) return { width: head.width, height: head.height, rgba };
    }
    const image = this.#ck.MakeImageFromEncoded(ref.bytes);
    if (!image) throw new Error(`The ${ref.format} picture is damaged.`);
    try {
      const width = image.width();
      const height = image.height();
      this.#check(width, height);
      const rgba = image.readPixels(0, 0, {
        width, height,
        colorType: this.#ck.ColorType.RGBA_8888, alphaType: this.#ck.AlphaType.Unpremul, colorSpace: image.getColorSpace(),
      });
      if (!(rgba instanceof Uint8Array)) throw new Error('The picture could not be decoded.');
      if (this.#opts.bmpAlpha && head.format === 'bmp') clearColour(rgba, 0xff00ff);
      if (this.#opts.bmpKey !== undefined && head.format === 'bmp') clearColour(rgba, this.#opts.bmpKey);
      if (this.#opts.pngKey !== undefined && head.format === 'png') clearColour(rgba, this.#opts.pngKey);
      return { width, height, rgba };
    } finally {
      image.delete();
    }
  }
}

/** Uncompressed 32-bit bitmap with its fourth byte as transparency. Null for any other bitmap, and when that byte is 0 everywhere. */
function decodeBmp32(b: Uint8Array, width: number, height: number): Uint8Array | null {
  const v = new DataView(b.buffer, b.byteOffset, b.byteLength);
  if (b.length < 54 || v.getUint16(28, true) !== 32 || v.getUint32(30, true) !== 0) return null;
  const start = v.getUint32(10, true);
  if (start + width * height * 4 > b.length) return null;
  const upwards = v.getInt32(22, true) > 0;
  const out = new Uint8Array(width * height * 4);
  let any = 0;
  for (let y = 0; y < height; y++) {
    let from = start + (upwards ? height - 1 - y : y) * width * 4;
    for (let to = y * width * 4, end = to + width * 4; to < end; to += 4, from += 4) {
      out[to] = b[from + 2]!;
      out[to + 1] = b[from + 1]!;
      out[to + 2] = b[from]!;
      any |= out[to + 3] = b[from + 3]!;
    }
  }
  if (!any) return null;
  clearColour(out, 0xff00ff);
  return out;
}

function applyMask(rgba: Uint8Array, width: number, height: number, mask: { width: number; height: number; rgba: Uint8Array }): void {
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const m = ((y % mask.height) * mask.width + (x % mask.width)) * 4;
      if (!mask.rgba[m] && !mask.rgba[m + 1] && !mask.rgba[m + 2]) rgba[(y * width + x) * 4 + 3] = 0;
    }
  }
}

function clearColour(rgba: Uint8Array, key: number): void {
  const [r, g, b] = [(key >> 16) & 0xff, (key >> 8) & 0xff, key & 0xff];
  for (let i = 0; i < rgba.length; i += 4) if (rgba[i] === r && rgba[i + 1] === g && rgba[i + 2] === b) rgba[i + 3] = 0;
}

/** Width and height from the file header, without decoding. */
export function readImageSize(b: Uint8Array): { format: 'png' | 'jpeg' | 'gif' | 'bmp'; width: number; height: number } | null {
  if (b.length < 26) return null;
  const v = new DataView(b.buffer, b.byteOffset, b.byteLength);
  if (v.getUint32(0) === 0x89504e47) return { format: 'png', width: v.getUint32(16), height: v.getUint32(20) };
  if (v.getUint32(0) === 0x47494638) return { format: 'gif', width: v.getUint16(6, true), height: v.getUint16(8, true) };
  if (v.getUint16(0) === 0x424d) return { format: 'bmp', width: v.getInt32(18, true), height: Math.abs(v.getInt32(22, true)) };
  if (v.getUint16(0) !== 0xffd8) return null;
  let p = 2;
  while (p + 9 < b.length) {
    if (b[p] !== 0xff) { p++; continue; }
    const m = b[p + 1]!;
    if (m === 0xff) { p++; continue; }
    if (m >= 0xc0 && m <= 0xcf && m !== 0xc4 && m !== 0xc8 && m !== 0xcc) {
      return { format: 'jpeg', height: v.getUint16(p + 5), width: v.getUint16(p + 7) };
    }
    p += m === 0x01 || (m >= 0xd0 && m <= 0xd8) ? 2 : 2 + Math.max(2, v.getUint16(p + 2));
  }
  return null;
}

/** TGA types 2, 3, 10, 11 (true colour and grey, plain and run-length). */
function decodeTga(b: Uint8Array, check: (w: number, h: number) => void): { width: number; height: number; rgba: Uint8Array } {
  if (b.length < 18) throw new Error('TGA header is too short.');
  const type = b[2]!;
  const width = b[12]! | (b[13]! << 8);
  const height = b[14]! | (b[15]! << 8);
  const bpp = b[16]!;
  const topDown = (b[17]! & 0x20) !== 0;
  check(width, height);
  const step = bpp >> 3;
  const grey = type === 3 || type === 11;
  if (![2, 3, 10, 11].includes(type) || !(grey ? step === 1 : step === 3 || step === 4)) throw new Error('Unsupported TGA type.');
  let p = 18 + b[0]! + (b[1] ? ((b[5]! | (b[6]! << 8)) * b[7]!) >> 3 : 0);
  const rgba = new Uint8Array(width * height * 4);
  const total = width * height;
  const put = (i: number, at: number): void => {
    if (at + step > b.length) throw new Error('TGA data is too short.');
    const x = i % width;
    const y = (i / width) | 0;
    const o = ((topDown ? y : height - 1 - y) * width + x) * 4;
    rgba[o] = b[grey ? at : at + 2]!;
    rgba[o + 1] = b[grey ? at : at + 1]!;
    rgba[o + 2] = b[at]!;
    rgba[o + 3] = step === 4 ? b[at + 3]! : 255;
  };
  if (type < 8) {
    for (let i = 0; i < total; i++, p += step) put(i, p);
  } else {
    for (let i = 0; i < total;) {
      if (p >= b.length) throw new Error('TGA data is too short.');
      const h = b[p++]!;
      const n = Math.min((h & 0x7f) + 1, total - i);
      if (h & 0x80) {
        for (let k = 0; k < n; k++) put(i++, p);
        p += step;
      } else {
        for (let k = 0; k < n; k++, p += step) put(i++, p);
      }
    }
  }
  return { width, height, rgba };
}
