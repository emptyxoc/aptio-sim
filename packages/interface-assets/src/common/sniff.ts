import type { PictureFormat } from '@aptio/contracts';
import { ByteReader } from './reader.ts';

export interface PictureHeader {
  format: Extract<PictureFormat, 'png' | 'jpeg' | 'bmp' | 'gif' | 'tga'>;
  width: number;
  height: number;
  /** Exact length of the picture in bytes, found by walking its structure. */
  size: number;
}

/** Larger pictures than this are treated as not a picture. */
export const MAX_PICTURE_SIDE = 16384;

const PNG_SIG = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a];

const sideOk = (w: number, h: number): boolean =>
  w > 0 && h > 0 && w <= MAX_PICTURE_SIDE && h <= MAX_PICTURE_SIDE;

/** Walks the chunk list to IEND. Returns null when the list is broken or cut off. */
export function sniffPng(r: ByteReader, start: number): PictureHeader | null {
  if (!r.startsWith(start, PNG_SIG)) return null;
  let o = start + 8;
  let width = 0;
  let height = 0;
  for (let n = 0; n < 65536; n++) {
    if (!r.has(o, 12)) return null;
    const len = r.u32be(o);
    const type = r.u32be(o + 4);
    if (!r.has(o + 8, len + 4)) return null;
    if (n === 0) {
      if (type !== 0x49484452 || len !== 13) return null;
      width = r.u32be(o + 8);
      height = r.u32be(o + 12);
      if (!sideOk(width, height)) return null;
    }
    o += 12 + len;
    if (type === 0x49454e44) return { format: 'png', width, height, size: o - start };
  }
  return null;
}

/** Walks the markers to EOI, skipping entropy-coded data. */
export function sniffJpeg(r: ByteReader, start: number): PictureHeader | null {
  if (!r.startsWith(start, [0xff, 0xd8, 0xff])) return null;
  const d = r.data;
  let o = start + 2;
  let width = 0;
  let height = 0;
  let scans = 0;
  for (let n = 0; n < 65536; n++) {
    if (!r.has(o, 2) || d[o] !== 0xff) return null;
    while (o + 1 < d.length && d[o + 1] === 0xff) o++;
    if (!r.has(o, 2)) return null;
    const m = d[o + 1]!;
    o += 2;
    if (m === 0xd9) return width > 0 && scans > 0 ? { format: 'jpeg', width, height, size: o - start } : null;
    if (m === 0x01 || (m >= 0xd0 && m <= 0xd7)) continue;
    if (m === 0x00 || m === 0xd8) return null;
    if (!r.has(o, 2)) return null;
    const len = r.u16be(o);
    if (len < 2 || !r.has(o, len)) return null;
    if (m >= 0xc0 && m <= 0xcf && m !== 0xc4 && m !== 0xc8 && m !== 0xcc) {
      if (len < 8) return null;
      height = r.u16be(o + 3);
      width = r.u16be(o + 5);
      if (!sideOk(width, height)) return null;
    }
    o += len;
    if (m === 0xda) {
      scans++;
      for (;;) {
        o = d.indexOf(0xff, o);
        if (o < 0 || o + 1 >= d.length) return null;
        const x = d[o + 1]!;
        if (x === 0x00 || (x >= 0xd0 && x <= 0xd7)) { o += 2; continue; }
        if (x === 0xff) { o++; continue; }
        break;
      }
    }
  }
  return null;
}

export function sniffBmp(r: ByteReader, start: number): PictureHeader | null {
  if (!r.startsWith(start, [0x42, 0x4d]) || !r.has(start, 54)) return null;
  const fileSize = r.u32(start + 2);
  const dataOff = r.u32(start + 10);
  const dib = r.u32(start + 14);
  if (r.u32(start + 6) !== 0 || ![40, 52, 56, 64, 108, 124].includes(dib)) return null;
  const width = r.i32(start + 18);
  const height = Math.abs(r.i32(start + 22));
  const planes = r.u16(start + 26);
  const bpp = r.u16(start + 28);
  const comp = r.u32(start + 30);
  if (planes !== 1 || ![1, 4, 8, 16, 24, 32].includes(bpp) || comp > 6 || !sideOk(width, height)) return null;
  if (dataOff < 14 + dib) return null;
  let size: number;
  if (comp === 0 || comp === 3 || comp === 6) size = dataOff + ((width * bpp + 31) >>> 5) * 4 * height;
  else size = dataOff + r.u32(start + 34);
  // Some writers pad the file; accept their size when it covers the pixels and fits.
  if (fileSize >= size && fileSize <= size + 16 && r.has(start, fileSize)) size = fileSize;
  return r.has(start, size) ? { format: 'bmp', width, height, size } : null;
}

export function sniffGif(r: ByteReader, start: number): PictureHeader | null {
  if (!r.startsWith(start, [0x47, 0x49, 0x46, 0x38]) || !r.has(start, 13)) return null;
  const v = r.u8(start + 4);
  if ((v !== 0x37 && v !== 0x39) || r.u8(start + 5) !== 0x61) return null;
  const width = r.u16(start + 6);
  const height = r.u16(start + 8);
  if (!sideOk(width, height)) return null;
  const flags = r.u8(start + 10);
  let o = start + 13 + (flags & 0x80 ? 3 * (2 << (flags & 7)) : 0);
  let blocks = 0;
  const skipSubBlocks = (): boolean => {
    for (;;) {
      if (!r.has(o, 1) || ++blocks > 2_000_000) return false;
      const n = r.u8(o);
      o += 1 + n;
      if (n === 0) return true;
    }
  };
  for (let n = 0; n < 65536; n++) {
    if (!r.has(o, 1)) return null;
    const b = r.u8(o++);
    if (b === 0x3b) return { format: 'gif', width, height, size: o - start };
    if (b === 0x21) { o++; if (!skipSubBlocks()) return null; }
    else if (b === 0x2c) {
      if (!r.has(o, 10)) return null;
      const f = r.u8(o + 8);
      o += 9 + (f & 0x80 ? 3 * (2 << (f & 7)) : 0) + 1;
      if (!skipSubBlocks()) return null;
    } else return null;
  }
  return null;
}

/**
 * TGA has no signature at the start, so this is only for places where a container already says that
 * a picture follows. The scanner never calls it.
 */
export function sniffTga(r: ByteReader, start: number): PictureHeader | null {
  if (!r.has(start, 18)) return null;
  const idLen = r.u8(start);
  const mapType = r.u8(start + 1);
  const type = r.u8(start + 2);
  const mapLen = r.u16(start + 5);
  const mapBits = r.u8(start + 7);
  const width = r.u16(start + 12);
  const height = r.u16(start + 14);
  const bpp = r.u8(start + 16);
  if (mapType > 1 || ![1, 2, 3, 9, 10, 11].includes(type) || ![8, 15, 16, 24, 32].includes(bpp)) return null;
  if (((type & 7) === 1) !== (mapType === 1) || !sideOk(width, height)) return null;
  const px = (bpp + 7) >> 3;
  let o = start + 18 + idLen + (mapType ? mapLen * ((mapBits + 7) >> 3) : 0);
  const total = width * height;
  if (type < 8) o += total * px;
  else {
    let done = 0;
    while (done < total) {
      if (!r.has(o, 1)) return null;
      const c = r.u8(o);
      const n = (c & 0x7f) + 1;
      o += 1 + (c & 0x80 ? px : n * px);
      done += n;
    }
    if (done !== total) return null;
  }
  return r.has(start, o - start) ? { format: 'tga', width, height, size: o - start } : null;
}

/** Recognises PNG, JPEG, BMP and GIF by signature. Reads headers and structure, decodes nothing. */
export function sniffPicture(data: Uint8Array | ByteReader, start = 0): PictureHeader | null {
  const r = data instanceof ByteReader ? data : new ByteReader(data);
  if (!r.has(start, 4)) return null;
  switch (r.data[start]) {
    case 0x89: return sniffPng(r, start);
    case 0xff: return sniffJpeg(r, start);
    case 0x42: return sniffBmp(r, start);
    case 0x47: return sniffGif(r, start);
    default: return null;
  }
}
