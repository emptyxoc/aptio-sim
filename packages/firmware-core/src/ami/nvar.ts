import type { FirmwareModule } from '@aptio/contracts';
import { asciiZ, guidAt, u16, u24, u32 } from '../forms/bytes.ts';

/** One variable of a default store ("StdDefaults" or "MfgDefaults"). */
export interface DefaultVariable {
  name: string;
  /** Null when the GUID table of the store does not hold the entry's index. */
  guid: string | null;
  data: Uint8Array;
  /** Offset of the data inside the section body. */
  offset: number;
}

export interface DefaultStore {
  name: 'StdDefaults' | 'MfgDefaults';
  moduleGuid: string;
  moduleId: string;
  offset: number;
  variables: DefaultVariable[];
}

/** NVRAM store file of the image. */
export const NVRAM_STORE_GUID = 'CEF5B9A3-476D-497F-9FDC-E98143E0422C';
/** File with a second copy of the default stores. */
export const NVRAM_DEFAULTS_GUID = '9221315B-30BB-46B5-813E-1B1BF4712BD3';

const SIGNATURE = 0x5241564e; // "NVAR"
const NO_NEXT = 0xffffff;
const ATTR_ASCII_NAME = 0x02;
const ATTR_GUID = 0x04;
const ATTR_DATA_ONLY = 0x08;
const ATTR_EXT_HEADER = 0x10;
const ATTR_VALID = 0x80;
const MAX_ENTRIES = 20_000;
const MAX_DEPTH = 3;
/** Aptio IV of 2011 puts file and section headers in front of the first entry. */
const MAX_LEAD_IN = 0x100;

interface Entry { offset: number; name: string; guid: string | null; dataAt: number; end: number }

/**
 * Default stores of the image. The live store comes first; the defaults file repeats it, and is the only
 * source when the live store is empty.
 */
export function findDefaultStores(modules: FirmwareModule[]): DefaultStore[] {
  const out: DefaultStore[] = [];
  const scan = (module: FirmwareModule): void => {
    for (const s of module.sections) {
      if (s.kind === 'pe32' || s.kind === 'te') continue;
      const start = firstEntry(s.data);
      if (start < 0) continue;
      for (const e of readEntries(s.data, start, s.data.length)) {
        if (e.name !== 'StdDefaults' && e.name !== 'MfgDefaults') continue;
        out.push({ name: e.name, moduleGuid: module.guid, moduleId: module.id, offset: e.offset, variables: readNested(s.data, e.dataAt, e.end, 1) });
      }
    }
  };
  for (const m of modules) if (m.guid === NVRAM_STORE_GUID) scan(m);
  for (const m of modules) if (m.guid === NVRAM_DEFAULTS_GUID) scan(m);
  if (out.length === 0) for (const m of modules) if (m.guid !== NVRAM_STORE_GUID && m.guid !== NVRAM_DEFAULTS_GUID) scan(m);
  return out;
}

function firstEntry(d: Uint8Array): number {
  for (let o = 0; o <= MAX_LEAD_IN && o + 10 <= d.length; o++) if (u32(d, o) === SIGNATURE) return o;
  return -1;
}

/**
 * Entry: "NVAR", size u16, next u24, attributes u8, then GUID index u8 (or the GUID), name, data.
 * The GUID table grows downwards from the end of the store that holds the entry: index 0 is the last 16 bytes.
 */
function readEntries(d: Uint8Array, start: number, end: number): Entry[] {
  const out: Entry[] = [];
  let o = start;
  for (let n = 0; n < MAX_ENTRIES && o + 10 <= end && u32(d, o) === SIGNATURE; n++) {
    const size = u16(d, o + 4);
    if (size < 10 || o + size > end) break;
    const attributes = d[o + 9]!;
    if ((attributes & ATTR_VALID) !== 0 && (attributes & ATTR_DATA_ONLY) === 0) {
      const e = readEntry(d, o, o + size, attributes, end);
      if (e) out.push(e);
    }
    o += size;
  }
  return out;
}

function readEntry(d: Uint8Array, o: number, entryEnd: number, attributes: number, storeEnd: number): Entry | null {
  let p = o + 10;
  let guid: string | null = null;
  if (attributes & ATTR_GUID) {
    if (p + 16 > entryEnd) return null;
    guid = guidAt(d, p);
    p += 16;
  } else {
    const at = storeEnd - 16 * (d[p]! + 1);
    if (at >= entryEnd) guid = guidAt(d, at);
    if (guid === 'FFFFFFFF-FFFF-FFFF-FFFF-FFFFFFFFFFFF') guid = null;
    p += 1;
  }
  let name = '';
  if (attributes & ATTR_ASCII_NAME) {
    name = asciiZ(d, p, entryEnd);
    p += name.length + 1;
  } else {
    while (p + 2 <= entryEnd) { const c = u16(d, p); p += 2; if (c === 0) break; name += String.fromCharCode(c); }
  }
  if (p > entryEnd) return null;
  let dataAt = p;
  let end = entryEnd;
  // An overwritten variable points to a data-only entry; `next` counts from the entry itself
  let at = o;
  for (let hops = 0; hops < 1000; hops++) {
    const next = u24(d, at + 6);
    if (next === NO_NEXT || next === 0) break;
    const to = at + next;
    if (to + 10 > storeEnd || u32(d, to) !== SIGNATURE) break;
    const size = u16(d, to + 4);
    const attr = d[to + 9]!;
    if (size < 10 || to + size > storeEnd || !(attr & ATTR_VALID) || !(attr & ATTR_DATA_ONLY)) break;
    dataAt = to + 10;
    end = to + size;
    at = to;
  }
  if (d[at + 9]! & ATTR_EXT_HEADER && end - dataAt >= 2) {
    const ext = u16(d, end - 2);
    if (ext >= 2 && ext <= end - dataAt) end -= ext;
  }
  return { offset: o, name, guid, dataAt, end };
}

function readNested(d: Uint8Array, start: number, end: number, depth: number): DefaultVariable[] {
  if (depth > MAX_DEPTH) return [];
  return readEntries(d, start, end).map((e) => ({ name: e.name, guid: e.guid, data: d.slice(e.dataAt, e.end), offset: e.dataAt }));
}
