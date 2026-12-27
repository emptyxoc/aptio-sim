import type { ByteReader } from '../common/index.ts';

/** UEFI 2.x, chapter "Human Interface Infrastructure": package types used here. */
export const HII_FONTS = 0x05;
export const HII_IMAGES = 0x06;
export const HII_SIMPLE_FONTS = 0x07;
const HII_END = 0xdf;

export interface HiiPackage { type: number; offset: number; length: number }
export interface HiiPackageList { guid: string; offset: number; length: number; packages: HiiPackage[] }

export function readGuid(r: ByteReader, o: number): string {
  const h = (n: number, w: number): string => n.toString(16).toUpperCase().padStart(w, '0');
  let tail = '';
  for (let i = 8; i < 16; i++) tail += h(r.u8(o + i), 2);
  return `${h(r.u32(o), 8)}-${h(r.u16(o + 4), 4)}-${h(r.u16(o + 6), 4)}-${tail.slice(0, 4)}-${tail.slice(4)}`;
}

/**
 * Package list at `o`: GUID, u32 total length, then packages (u24 length, u8 type) up to type 0xDF.
 * Strict on purpose, so that it can also be used while scanning.
 */
export function readPackageList(r: ByteReader, o: number): HiiPackageList | null {
  if (!r.has(o, 24)) return null;
  const length = r.u32(o + 16);
  if (length < 24 || !r.has(o, length)) return null;
  const end = o + length;
  const packages: HiiPackage[] = [];
  let p = o + 20;
  while (p + 4 <= end) {
    const head = r.u32(p);
    const len = head & 0xffffff;
    const type = head >>> 24;
    if (len < 4 || p + len > end || packages.length > 4096) return null;
    packages.push({ type, offset: p, length: len });
    if (type === HII_END) return { guid: readGuid(r, o), offset: o, length, packages };
    p += len;
  }
  return p === end ? { guid: readGuid(r, o), offset: o, length, packages } : null;
}
