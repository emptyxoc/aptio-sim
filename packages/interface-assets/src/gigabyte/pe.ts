import type { ByteReader } from '../common/index.ts';

export interface PeSection { name: string; rva: number; virtualSize: number; offset: number; size: number }

export interface PeImage {
  is64: boolean;
  /** Pointers in the file are relative to this address. 0 in most modules, 0x180000000 in Gigabyte's of 2012 and 2014. */
  imageBase: number;
  entryRva: number;
  sections: PeSection[];
  directories: { rva: number; size: number }[];
}

/** Section table and data directories of a PE32(+) file, or null when it is not one. */
export function readPe(r: ByteReader): PeImage | null {
  if (!r.startsWith(0, [0x4d, 0x5a]) || !r.has(0, 0x40)) return null;
  const pe = r.u32(0x3c);
  if (!r.startsWith(pe, [0x50, 0x45, 0, 0]) || !r.has(pe, 24 + 96)) return null;
  const count = r.u16(pe + 6);
  const optSize = r.u16(pe + 20);
  const opt = pe + 24;
  const magic = r.u16(opt);
  if ((magic !== 0x10b && magic !== 0x20b) || count > 96) return null;
  const is64 = magic === 0x20b;
  const dirBase = opt + (is64 ? 112 : 96);
  if (!r.has(dirBase - 4, 4)) return null;
  const directories: { rva: number; size: number }[] = [];
  const dirCount = Math.min(r.u32(dirBase - 4), 16);
  for (let i = 0; i < dirCount; i++) {
    const o = dirBase + 8 * i;
    if (!r.has(o, 8)) return null;
    directories.push({ rva: r.u32(o), size: r.u32(o + 4) });
  }
  const sections: PeSection[] = [];
  for (let i = 0; i < count; i++) {
    const o = opt + optSize + 40 * i;
    if (!r.has(o, 40)) return null;
    const offset = r.u32(o + 20);
    // Some sections claim more raw data than the file holds; only the part that exists counts.
    const size = Math.max(0, Math.min(r.u32(o + 16), r.length - offset));
    sections.push({ name: r.ascii(o, 8), rva: r.u32(o + 12), virtualSize: r.u32(o + 8), offset, size });
  }
  const imageBase = is64 ? r.u32(opt + 24) + r.u32(opt + 28) * 2 ** 32 : r.u32(opt + 28);
  return { is64, imageBase, entryRva: r.u32(opt + 16), sections, directories };
}

/** File offset of an RVA, or null when no raw data backs it. */
export function rvaToOffset(pe: PeImage, rva: number): number | null {
  for (const s of pe.sections) {
    if (rva >= s.rva && rva - s.rva < s.size) return s.offset + rva - s.rva;
  }
  return null;
}

export interface PeResource { type: string | number; name: string | number; language: number; offset: number; size: number }

/** Leaves of the resource directory. HII package lists are stored there under the type "HII". */
export function listResources(r: ByteReader, pe: PeImage, max = 4096): PeResource[] {
  const dir = pe.directories[2];
  if (!dir || dir.size === 0) return [];
  const base = rvaToOffset(pe, dir.rva);
  if (base === null) return [];
  const out: PeResource[] = [];
  let visits = 0;
  const idOf = (v: number): string | number => {
    if (!(v & 0x8000_0000)) return v;
    const o = base + (v & 0x7fff_ffff);
    if (!r.has(o, 2)) return v;
    const len = Math.min(r.u16(o), 256);
    if (!r.has(o + 2, len * 2)) return v;
    let s = '';
    for (let i = 0; i < len; i++) s += String.fromCharCode(r.u16(o + 2 + 2 * i));
    return s;
  };
  const walk = (rel: number, path: (string | number)[]): void => {
    const o = base + rel;
    if (!r.has(o, 16)) return;
    const n = r.u16(o + 12) + r.u16(o + 14);
    for (let i = 0; i < n && out.length < max && visits < 65536; i++) {
      visits++;
      const e = o + 16 + 8 * i;
      if (!r.has(e, 8)) return;
      const id = idOf(r.u32(e));
      const to = r.u32(e + 4);
      // Three levels: type, name, language. Deeper or cyclic trees are cut here.
      if (to & 0x8000_0000) { if (path.length < 2) walk(to & 0x7fff_ffff, [...path, id]); continue; }
      const leaf = base + to;
      if (path.length !== 2 || !r.has(leaf, 16)) continue;
      const offset = rvaToOffset(pe, r.u32(leaf));
      const size = r.u32(leaf + 4);
      if (offset !== null && r.has(offset, size)) {
        out.push({ type: path[0]!, name: path[1]!, language: typeof id === 'number' ? id : 0, offset, size });
      }
    }
  };
  walk(0, []);
  return out;
}
