import { ByteReader } from '../common/reader.ts';

/**
 * ASUS keeps its interface pictures in ordinary Win32 resource files (.RES, the output of the
 * resource compiler), one per freeform FFS file. Seen in every local image from P8Z68-V (2011) to
 * Z890 Apex (2026). Layout: RESOURCEHEADER of the Windows SDK, entries aligned to 4 bytes, the first
 * entry empty.
 */
export interface ResEntry {
  /** 0-based position in the file, the empty first entry not counted. */
  position: number;
  /** Ordinal resource type (10 = RCDATA) or its name ('BMP'). */
  type: number | string;
  /** Ordinal resource name, which the interface code uses as picture number, or a string. */
  name: number | string;
  language: number;
  /** Offset of the entry header. */
  headerOffset: number;
  dataOffset: number;
  dataSize: number;
}

export interface ResFile {
  entries: ResEntry[];
  /** False when the walk stopped before the end of the section. Zero padding behind the last entry is allowed. */
  complete: boolean;
}

const NULL_ENTRY = [
  0, 0, 0, 0, 0x20, 0, 0, 0, 0xff, 0xff, 0, 0, 0xff, 0xff, 0, 0,
  0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0,
];
const MAX_ENTRIES = 65536;
const MAX_NAME = 256;

export function isResFile(data: Uint8Array): boolean {
  return data.length > 64 && new ByteReader(data).startsWith(0, NULL_ENTRY);
}

/** Ordinal (0xFFFF, number) or zero-terminated UTF-16 string. Returns the value and the next offset. */
function readId(r: ByteReader, o: number, end: number): { value: number | string; next: number } | null {
  if (o + 4 > end) return null;
  if (r.u16(o) === 0xffff) return { value: r.u16(o + 2), next: o + 4 };
  let s = '';
  for (let i = 0; i < MAX_NAME; i++) {
    if (o + 2 > end) return null;
    const c = r.u16(o);
    o += 2;
    if (c === 0) return { value: s, next: o };
    s += String.fromCharCode(c);
  }
  return null;
}

/** Reads the entry list. Stops quietly at the first entry that does not fit; `complete` tells. */
export function parseResFile(data: Uint8Array): ResFile | null {
  if (!isResFile(data)) return null;
  const r = new ByteReader(data);
  const entries: ResEntry[] = [];
  let o = 32;
  while (entries.length < MAX_ENTRIES) {
    if (!r.has(o, 32)) return { entries, complete: data.subarray(o).every((b) => b === 0) };
    const dataSize = r.u32(o);
    const headerSize = r.u32(o + 4);
    // Type and name take at least 4 bytes each, the fixed fields 8 + 16.
    if (headerSize < 32 || headerSize > 8 + 16 + 4 * MAX_NAME + 8 || !r.has(o, headerSize)) return { entries, complete: false };
    const end = o + headerSize - 16;
    const type = readId(r, o + 8, end);
    const name = type && readId(r, type.next, end);
    if (!type || !name) return { entries, complete: false };
    const fixed = (name.next + 3) & ~3;
    if (fixed + 16 !== o + headerSize) return { entries, complete: false };
    const dataOffset = o + headerSize;
    if (!r.has(dataOffset, dataSize)) return { entries, complete: false };
    entries.push({
      position: entries.length, type: type.value, name: name.value,
      language: r.u16(fixed + 6), headerOffset: o, dataOffset, dataSize,
    });
    o = (dataOffset + dataSize + 3) & ~3;
  }
  return { entries, complete: false };
}
