import type { ByteReader } from '../common/index.ts';

export interface SfntFont {
  kind: 'truetype' | 'opentype';
  /** End of the last table, padded to 4 bytes when the data allows. */
  size: number;
  family?: string;
  style?: string;
  tables: string[];
  glyphs: number;
}

/** Cheap test for the first bytes: version 1.0, 'true' or 'OTTO', and a plausible table count. */
export function isScalerStart(d: Uint8Array, o: number): boolean {
  const a = d[o];
  const known = a === 0x00
    ? d[o + 1] === 0x01 && d[o + 2] === 0 && d[o + 3] === 0
    : a === 0x4f ? d[o + 1] === 0x54 && d[o + 2] === 0x54 && d[o + 3] === 0x4f
      : a === 0x74 && d[o + 1] === 0x72 && d[o + 2] === 0x75 && d[o + 3] === 0x65;
  return known && d[o + 4] === 0 && d[o + 5]! >= 6 && d[o + 5]! <= 64;
}

/**
 * Validates the table directory: tags are printable and different (ASRock's are not in order), tables lie inside the data, and the
 * tables needed to draw text exist. Checksums are not required, some vendors edit fonts without fixing them.
 */
export function readSfnt(r: ByteReader, start: number): SfntFont | null {
  if (!r.has(start, 12) || !isScalerStart(r.data, start)) return null;
  const count = r.u16be(start + 4);
  if (!r.has(start + 12, count * 16)) return null;
  const tables = new Map<string, { offset: number; length: number }>();
  let end = 12 + count * 16;
  for (let i = 0; i < count; i++) {
    const e = start + 12 + 16 * i;
    let tag = '';
    for (let k = 0; k < 4; k++) {
      const c = r.u8(e + k);
      if (c < 0x20 || c > 0x7e) return null;
      tag += String.fromCharCode(c);
    }
    if (tables.has(tag)) return null;
    const offset = r.u32be(e + 8);
    const length = r.u32be(e + 12);
    if (offset < 12 + count * 16 || !r.has(start + offset, length)) return null;
    tables.set(tag, { offset, length });
    end = Math.max(end, offset + length);
  }
  for (const need of ['cmap', 'head', 'hhea', 'hmtx', 'maxp']) if (!tables.has(need)) return null;
  const outlines = tables.has('glyf') && tables.has('loca');
  if (!outlines && !tables.has('CFF ') && !tables.has('CFF2') && !tables.has('EBDT') && !tables.has('CBDT')) return null;
  const head = start + tables.get('head')!.offset;
  if (tables.get('head')!.length < 54 || r.u32be(head + 12) !== 0x5f0f3cf5) return null;
  const maxp = tables.get('maxp')!;
  if (maxp.length < 6) return null;
  if (end % 4 !== 0 && r.has(start, end + 4 - (end % 4))) end += 4 - (end % 4);
  return {
    kind: outlines ? 'truetype' : 'opentype', size: end, tables: [...tables.keys()], glyphs: r.u16be(start + maxp.offset + 4),
    ...readNames(r, start, tables.get('name')),
  };
}

function readNames(r: ByteReader, start: number, t: { offset: number; length: number } | undefined): { family?: string; style?: string } {
  if (!t || t.length < 6) return {};
  const base = start + t.offset;
  const count = Math.min(r.u16be(base + 2), 1024);
  const strings = base + r.u16be(base + 4);
  const out: { family?: string; style?: string } = {};
  for (let i = 0; i < count; i++) {
    const e = base + 6 + 12 * i;
    if (!r.has(e, 12)) break;
    const platform = r.u16be(e);
    const nameId = r.u16be(e + 6);
    const len = Math.min(r.u16be(e + 8), 256);
    const at = strings + r.u16be(e + 10);
    if ((nameId !== 1 && nameId !== 2) || !r.has(at, len)) continue;
    let s = '';
    if (platform === 1) for (let k = 0; k < len; k++) s += String.fromCharCode(r.u8(at + k));
    else for (let k = 0; k + 1 < len; k += 2) s += String.fromCharCode(r.u16be(at + k));
    // Windows English wins over the Macintosh entry, which comes first.
    const english = platform === 3 && r.u16be(e + 4) === 0x409;
    if (nameId === 1 && (english || !out.family)) out.family = s;
    if (nameId === 2 && (english || !out.style)) out.style = s;
  }
  return out;
}
