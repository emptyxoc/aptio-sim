import type { PictureFormat } from '@aptio/contracts';
import { sniffPicture } from '../common/index.ts';
import type { ByteReader } from '../common/index.ts';

export interface HiiImage {
  /** EFI image id, counted from 1. */
  id: number;
  format: PictureFormat;
  width: number;
  height: number;
  /** Offset of the picture bytes in the section. */
  offset: number;
  bytes: Uint8Array;
  duplicateOf?: number;
}

export interface HiiImagePackage { images: HiiImage[]; blocks: number; complete: boolean; reason?: string }

/** Pixels that one package may expand to; uncompressed blocks only. */
const MAX_PIXELS = 64 * 1024 * 1024;

const BITS = [1, 1, 4, 4, 8, 8, 24, 24] as const;

/** Expands an uncompressed EFI image (1, 4, 8 or 24 bits) to RGBA. */
function toRgba(
  r: ByteReader, o: number, w: number, h: number, bits: 1 | 4 | 8 | 24, transparent: boolean, palette: number | null,
): Uint8Array | null {
  const stride = bits === 24 ? w * 3 : Math.ceil((w * bits) / 8);
  if (w === 0 || h === 0 || w > 16384 || h > 16384 || !r.has(o, stride * h)) return null;
  if (bits !== 24 && (palette === null || !r.has(palette, 3 * 2 ** bits))) return null;
  const out = new Uint8Array(w * h * 4);
  const d = r.data;
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      let src: number;
      let index = 0;
      if (bits === 24) src = o + y * stride + x * 3;
      else {
        const byte = d[o + y * stride + ((x * bits) >> 3)]!;
        index = bits === 8 ? byte : bits === 4 ? (x & 1 ? byte & 15 : byte >> 4) : (byte >> (7 - (x & 7))) & 1;
        src = palette! + index * 3;
      }
      const t = (y * w + x) * 4;
      // EFI_HII_RGB_PIXEL is stored blue, green, red.
      out[t] = d[src + 2]!;
      out[t + 1] = d[src + 1]!;
      out[t + 2] = d[src]!;
      const clear = bits === 24 ? (d[src]! | d[src + 1]! | d[src + 2]!) === 0 : index === 0;
      out[t + 3] = transparent && clear ? 0 : 255;
    }
  }
  return out;
}

/** EFI_HII_IMAGE_PACKAGE_HDR: u24 length, u8 type, u32 image info offset, u32 palette info offset. */
export function readImagePackage(r: ByteReader, start: number, length: number, maxImages = 65535): HiiImagePackage {
  const images: HiiImage[] = [];
  const byId = new Map<number, HiiImage>();
  let blocks = 0;
  let pixels = 0;
  const stop = (reason: string): HiiImagePackage => ({ images, blocks, complete: false, reason });
  const add = (i: HiiImage): void => { images.push(i); byId.set(i.id, i); };
  const end = start + length;
  if (length < 12 || !r.has(start, length)) return stop('image package header is cut off');
  const info = r.u32(start + 4);
  const pal = r.u32(start + 8);
  if (info === 0) return { images, blocks, complete: true };
  /** Offset of the first colour of palette `n` (1-based). Palettes: u16 count, then u16 size + colours. */
  const palette = (n: number): number | null => {
    if (pal === 0 || n === 0) return null;
    let p = start + pal + 2;
    for (let i = 1; i < n; i++) {
      if (!r.has(p, 2)) return null;
      p += 2 + r.u16(p);
    }
    return p + 2 < end ? p + 2 : null;
  };
  let o = start + info;
  let id = 1;
  while (o < end && images.length < maxImages) {
    const type = r.u8(o);
    blocks++;
    const need = (n: number): boolean => o + n <= end;
    if (type === 0x00) return { images, blocks, complete: true };
    if (type === 0x18 || type === 0x19) {
      if (!need(5)) return stop('picture block is cut off');
      const size = r.u32(o + 1);
      if (!need(5 + size)) return stop('picture block is longer than its package');
      const bytes = r.slice(o + 5, size);
      const h = sniffPicture(bytes);
      if (h) add({ id, format: h.format, width: h.width, height: h.height, offset: o + 5, bytes });
      id++;
      o += 5 + size;
    } else if (type >= 0x10 && type <= 0x17) {
      const bits = BITS[type - 0x10]!;
      const body = bits === 24 ? 1 : 2;
      if (!need(body + 4)) return stop('picture block is cut off');
      const w = r.u16(o + body);
      const h = r.u16(o + body + 2);
      const size = (bits === 24 ? w * 3 : Math.ceil((w * bits) / 8)) * h;
      if (!need(body + 4 + size)) return stop('picture block is longer than its package');
      pixels += w * h;
      if (pixels > MAX_PIXELS) return stop('too many pixels');
      const rgba = toRgba(r, o + body + 4, w, h, bits, (type & 1) === 1, bits === 24 ? null : palette(r.u8(o + 1)));
      if (rgba) add({ id, format: 'rgba', width: w, height: h, offset: o + body + 4, bytes: rgba });
      id++;
      o += body + 4 + size;
    } else if (type === 0x20) {
      if (!need(3)) return stop('duplicate block is cut off');
      const from = r.u16(o + 1);
      const src = byId.get(from);
      if (src) add({ ...src, id, duplicateOf: from });
      id++;
      o += 3;
    } else if (type === 0x21) {
      if (!need(3)) return stop('skip block is cut off');
      id += r.u16(o + 1);
      o += 3;
    } else if (type === 0x22) {
      if (!need(2)) return stop('skip block is cut off');
      id += r.u8(o + 1);
      o += 2;
    } else if (type === 0x30 || type === 0x31 || type === 0x32) {
      const head = type === 0x30 ? 3 : type === 0x31 ? 4 : 6;
      if (!need(head)) return stop('extension block is cut off');
      const size = type === 0x30 ? r.u8(o + 2) : type === 0x31 ? r.u16(o + 2) : r.u32(o + 2);
      if (size < head) return stop('extension block has an impossible length');
      o += size;
    } else return stop(`unknown image block type 0x${type.toString(16)}`);
  }
  return stop('image package has no end block');
}
