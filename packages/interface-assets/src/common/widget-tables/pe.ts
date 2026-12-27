import { ByteReader } from '../reader.ts';

export interface PeSection {
  name: string;
  /** File offsets. */
  start: number;
  end: number;
  virtualAddress: number;
  executable: boolean;
}

export interface PeInfo {
  imageBase: number;
  sections: PeSection[];
}

/** Section table of a PE32+ image, or null. Nothing is loaded or relocated. */
export function readPe(data: Uint8Array): PeInfo | null {
  const r = new ByteReader(data);
  if (!r.startsWith(0, [0x4d, 0x5a]) || !r.has(0x3c, 4)) return null;
  const e = r.u32(0x3c);
  if (!r.startsWith(e, [0x50, 0x45, 0, 0]) || !r.has(e, 24 + 32)) return null;
  const count = r.u16(e + 6);
  const optSize = r.u16(e + 20);
  if (r.u16(e + 24) !== 0x20b || count > 96) return null;
  const imageBase = r.u64(e + 24 + 24) ?? 0;
  const sections: PeSection[] = [];
  let o = e + 24 + optSize;
  for (let i = 0; i < count; i++, o += 40) {
    if (!r.has(o, 40)) return null;
    const start = Math.min(r.u32(o + 20), data.length);
    sections.push({
      name: r.ascii(o, 8), start, end: Math.min(start + r.u32(o + 16), data.length),
      virtualAddress: r.u32(o + 12), executable: (r.u32(o + 36) & 0x2000_0000) !== 0,
    });
  }
  return { imageBase, sections };
}

/** Virtual address (relative to the image base) of a file offset, or null. */
export function fileToRva(pe: PeInfo, offset: number): number | null {
  const s = pe.sections.find((x) => offset >= x.start && offset < x.end);
  return s ? offset - s.start + s.virtualAddress : null;
}

export function rvaToFile(pe: PeInfo, rva: number): number | null {
  const s = pe.sections.find((x) => rva >= x.virtualAddress && rva < x.virtualAddress + (x.end - x.start));
  return s ? rva - s.virtualAddress + s.start : null;
}
