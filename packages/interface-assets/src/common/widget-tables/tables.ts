import { ByteReader, guidAt } from '../reader.ts';
import { propertyType } from './properties.ts';
import type { Numbering } from './properties.ts';
import { fileToRva } from './pe.ts';
import type { PeInfo } from './pe.ts';

export interface RawStyle {
  property: number;
  /** Offset of the 24-byte record. */
  offset: number;
}

/** All records of one style number inside a sheet. */
export interface RawStyleList {
  style: number;
  offset: number;
  records: RawStyle[];
}

/** Style lists that follow each other, closed by an all-zero record. */
export interface RawSheet {
  offset: number;
  end: number;
  /** File order. The firmware takes the first list with a matching number. */
  lists: RawStyleList[];
  /** Resolution the values are made for. Only set in images with sheets for two resolutions. */
  native?: NativeSize;
}

/** 'low' = 1024x768, 'tall' = 1600x1200, 'high' = 1920x1080. Values are scaled when the screen has another size. */
export type NativeSize = 'low' | 'tall' | 'high';

export interface RawNode {
  offset: number;
  handler: number;
  stringId: number;
  /** Text source as stored: 0x69 = string id, others see docs. */
  textKind: number;
  widgetClass: number;
  parent: number;
  widget: number;
  style: number;
}

export interface RawTable {
  offset: number;
  end: number;
  nodes: RawNode[];
}

export interface RawBinding {
  table: RawTable;
  sheet: RawSheet;
  /** 'code': the function that reads the table also loads this sheet. 'nearest': closest sheet that fits. */
  by: 'code' | 'nearest';
  /** Sheets close by that define styles which the main sheet lacks, closest first. */
  extra: RawSheet[];
  native?: NativeSize;
  /** Nodes whose style is in the main sheet. */
  covered: number;
  /** Nodes whose style was not found at all. */
  missing: number;
}

export interface RawLayout {
  numbering: Numbering;
  tables: RawTable[];
  sheets: RawSheet[];
  bindings: RawBinding[];
  truncated: boolean;
}

/** MSI X870 has 204 433. */
const MAX_RECORDS = 400_000;
const MAX_NODES = 20_000;
const MAX_ID = 0x0100_0000;

/** Class numbers seen so far: 0x3E9-0x3FD for controls, 0x7D1-0x7DB for containers. */
const isKnownClass = (c: number): boolean => (c >= 0x3e8 && c < 0x420) || (c >= 0x7d0 && c < 0x800);

export interface TableOptions {
  numbering: Numbering;
  /** Accepts a widget class number. A tight test keeps random data from looking like nodes. */
  isClass?: (widgetClass: number) => boolean;
  /**
   * MSI keeps every sheet 24 times: eight product series in three sizes. Only the 1920x1080 sheets of
   * this series are used then. Series 1 to 9; number 6 is chosen through pointers and not found.
   */
  series?: number;
}

/** Order in the function that chooses a sheet (0x16D1A8 in X870 Tomahawk 1.A94). */
const SERIES = [1, 2, 3, 4, 5, 7, 8, 9];

/**
 * Each choosing function loads its 24 sheets one after the other: per series first 1920x1080, then
 * 1280 and 1024. So the place in the row of references tells series and size.
 */
function sheetsOfSeries(r: ByteReader, pe: PeInfo, sheets: RawSheet[], series: number): RawSheet[] {
  const at = SERIES.indexOf(series);
  if (at < 0) return [];
  const byRva = new Map<number, RawSheet>();
  for (const s of sheets) {
    const rva = fileToRva(pe, s.offset);
    if (rva !== null) byRva.set(rva, s);
  }
  const refs = findReferences(r, pe, byRva).map((x) => byRva.get(x.target)!);
  const key = (s: RawSheet): number => s.lists[0]!.style;
  const out: RawSheet[] = [];
  for (let i = 0; i < refs.length;) {
    let n = 1;
    while (i + n < refs.length && key(refs[i + n]!) === key(refs[i]!)) n++;
    const step = SERIES.length * 3;
    if (n % step === 0) for (let k = i; k < i + n; k += step) out.push(refs[k + at * 3]!);
    // Sheets without a series exist once per size.
    else if (n === 3) out.push(refs[i]!);
    i += n;
  }
  const unique = [...new Set(out)];
  for (const s of unique) s.native = 'high';
  return unique;
}

/**
 * True when the unused part of the 16-byte value is zero, as in every record seen. Properties the
 * firmware skips may hold anything: 0x145 stores a GUID in all ASUS images.
 */
function valueFits(r: ByteReader, o: number, type: string, inList: boolean): boolean {
  if (type === 'guid' || (type === 'ignored' && inList)) return true;
  if (r.u32(o + 8) !== 0 || r.u32(o + 12) !== 0) return false;
  if (type === 'ptr') return true;
  return type === 'ignored' || r.u32(o + 4) === 0;
}

function findSheets(r: ByteReader, start: number, end: number, numbering: Numbering): { sheets: RawSheet[]; truncated: boolean } {
  const sheets: RawSheet[] = [];
  let budget = MAX_RECORDS;
  let o = (start + 7) & ~7;
  const isRecord = (at: number, inList: boolean): boolean => {
    const style = r.u32(at);
    if (style === 0 || style >= MAX_ID) return false;
    const p = r.u32(at + 4);
    const t = propertyType(p, numbering);
    return t !== null && valueFits(r, at + 8, t, inList);
  };
  while (o + 24 <= end) {
    if (!isRecord(o, false)) { o += 8; continue; }
    const lists: RawStyleList[] = [];
    let cur: RawStyleList | null = null;
    let q = o;
    let closed = false;
    while (q + 24 <= end && budget > 0) {
      const style = r.u32(q);
      const p = r.u32(q + 4);
      if (p === 0) {
        if (r.u32(q + 8) !== 0 || r.u32(q + 12) !== 0 || r.u32(q + 16) !== 0 || r.u32(q + 20) !== 0) break;
        if (style === 0) { closed = cur === null; break; }
        if (cur && cur.style !== style) break;
        // A list without properties is legal: only its closing record exists.
        lists.push(cur ?? { style, offset: q, records: [] });
        cur = null;
        q += 24;
        continue;
      }
      if (!isRecord(q, cur?.style === style)) break;
      if (cur && cur.style !== style) break;
      if (!cur) cur = { style, offset: q, records: [] };
      cur.records.push({ property: p, offset: q });
      budget--;
      q += 24;
    }
    if (closed && lists.length > 0) {
      sheets.push({ offset: o, end: q + 24, lists });
      o = q + 24;
    } else if (lists.length > 0) {
      // Not closed by a zero record: keep what is complete, continue behind it.
      const last = lists[lists.length - 1]!;
      const e = last.offset + 24 * (last.records.length + 1);
      if (lists.length > 1 || last.records.length > 2) sheets.push({ offset: o, end: e, lists });
      o = e;
    } else o += 8;
    if (budget <= 0) return { sheets, truncated: true };
  }
  return { sheets, truncated: false };
}

function findTables(r: ByteReader, start: number, end: number, pe: PeInfo, styles: ReadonlySet<number>, isClass: (c: number) => boolean): { tables: RawTable[]; truncated: boolean } {
  const tables: RawTable[] = [];
  let budget = MAX_NODES;
  const limit = pe.imageBase + r.length;
  const read = (o: number): RawNode | null => {
    const hi = r.u32(o + 4);
    if (hi > 0x1ff) return null;
    const handler = hi * 0x1_0000_0000 + r.u32(o);
    if (handler !== 0 && (handler < pe.imageBase || handler >= limit)) return null;
    const widgetClass = r.u32(o + 0x10);
    if (!isClass(widgetClass)) return null;
    const stringId = r.u32(o + 8);
    const textKind = r.u32(o + 0xc);
    const parent = r.u32(o + 0x14);
    const widget = r.u32(o + 0x18);
    const style = r.u32(o + 0x1c);
    if (stringId > 0xffff || textKind > 0x3e8 || parent >= MAX_ID || style >= MAX_ID || widget === 0 || widget >= MAX_ID) return null;
    return { offset: o, handler, stringId, textKind, widgetClass, parent, widget, style };
  };
  let o = (start + 7) & ~7;
  while (o + 32 <= end) {
    const first = read(o);
    if (!first || !styles.has(first.style)) { o += 8; continue; }
    const nodes: RawNode[] = [];
    let q = o;
    while (q + 32 <= end && budget > 0) {
      const n = read(q);
      if (!n) break;
      nodes.push(n);
      budget--;
      q += 32;
    }
    tables.push({ offset: o, end: q, nodes });
    o = q;
    if (budget <= 0) return { tables, truncated: true };
  }
  return { tables, truncated: false };
}

/**
 * Places in the code that load an address inside `spans` (LEA reg, [rip+disp32]). Only the
 * instruction bytes are matched; nothing is executed. Compilers often load the address of a field
 * of the first record, so the whole first record counts.
 */
function findReferences(r: ByteReader, pe: PeInfo, spans: ReadonlyMap<number, unknown>): { site: number; target: number }[] {
  const out: { site: number; target: number }[] = [];
  const d = r.data;
  for (const s of pe.sections) {
    if (!s.executable) continue;
    const delta = s.virtualAddress - s.start;
    for (let i = s.start; i + 7 <= s.end; i++) {
      if (d[i + 1] !== 0x8d || (d[i]! & 0xf8) !== 0x48 || (d[i + 2]! & 0xc7) !== 5) continue;
      const rva = i + delta + 7 + r.i32(i + 3);
      if (spans.has(rva)) out.push({ site: i, target: rva });
    }
  }
  return out;
}

/** Largest distance in code between loading a table and loading its sheet. */
const MAX_CODE_DISTANCE = 0x1000;
/** Styles missing in the main sheet are searched in sheets at most this far away. */
const MAX_FILL_DISTANCE = 0x8000;

/** Sheets for several resolutions list the same styles in the same order with other values. */
function classifySheets(r: ByteReader, sheets: RawSheet[]): void {
  const extent = new Map<RawSheet, { size: number; sum: number }>();
  const twins = new Map<string, RawSheet[]>();
  for (const s of sheets) {
    let size = 0;
    let sum = 0;
    for (const l of s.lists) {
      for (const x of l.records) {
        if (x.property < 0x12d || (x.property > 0x130 && x.property !== 0x136)) continue;
        const v = Math.max(0, r.i32(x.offset + 8));
        sum += v;
        // Only widths count: some lists for 1024x768 are taller than the screen.
        if (x.property === 0x12f) size = Math.max(size, v);
      }
    }
    extent.set(s, { size, sum });
    const k = s.lists.map((l) => l.style).join();
    const list = twins.get(k);
    if (list) list.push(s); else twins.set(k, [s]);
  }
  if (![...extent.values()].some((e) => e.size === 1920)) return;
  // B850-I Neo: every sheet three times. Full-screen widths name the size; the order of the sums settles the rest.
  const three = [...twins.values()].some((l) => [1024, 1600, 1920].every((w) => l.some((s) => extent.get(s)!.size === w)));
  if (three) {
    const sizes: NativeSize[] = ['low', 'tall', 'high'];
    for (const list of twins.values()) {
      const sorted = [...list].sort((a, b) => extent.get(a)!.sum - extent.get(b)!.sum);
      sorted.forEach((s, i) => {
        const { size } = extent.get(s)!;
        if (size === 1920) s.native = 'high';
        else if (size === 1600) s.native = 'tall';
        else if (size === 1024) s.native = 'low';
        else if (list.length % 3 === 0 && extent.get(sorted[0]!)!.sum !== extent.get(sorted[sorted.length - 1]!)!.sum) s.native = sizes[Math.floor((i * 3) / list.length)]!;
      });
    }
    return;
  }
  for (const list of twins.values()) {
    const sums = list.map((s) => extent.get(s)!.sum);
    const lowest = Math.min(...sums);
    const highest = Math.max(...sums);
    for (const s of list) {
      const e = extent.get(s)!;
      if (e.size > 1024) s.native = 'high';
      else if (highest === 0) continue;
      else if (highest <= lowest * 1.2) s.native = 'low';
      else s.native = e.sum > (lowest + highest) / 2 ? 'high' : 'low';
    }
  }
}

function bind(r: ByteReader, pe: PeInfo, tables: RawTable[], sheets: RawSheet[], one = false): RawBinding[] {
  const tableAt = new Map<number, RawTable>();
  const sheetAt = new Map<number, RawSheet>();
  const spans = new Map<number, true>();
  const cover = <T extends { offset: number }>(items: T[], size: number, into: Map<number, T>): void => {
    for (const t of items) {
      const rva = fileToRva(pe, t.offset);
      if (rva === null) continue;
      for (let k = 0; k < size; k += 4) { into.set(rva + k, t); spans.set(rva + k, true); }
    }
  };
  cover(tables, 32, tableAt);
  cover(sheets, 24, sheetAt);
  const refs = findReferences(r, pe, spans);
  const defined = new Map(sheets.map((s) => [s, new Set(s.lists.map((l) => l.style))]));
  const sizes: (NativeSize | undefined)[] = one ? ['high'] : sheets.some((s) => s.native === 'high') ? (sheets.some((s) => s.native === 'tall') ? ['high', 'tall', 'low'] : ['high', 'low']) : [undefined];
  const coverage = (t: RawTable, s: RawSheet): number => {
    const have = defined.get(s)!;
    return t.nodes.reduce((n, x) => n + (have.has(x.style) ? 1 : 0), 0);
  };
  const out: RawBinding[] = [];
  for (const table of tables) {
    const root = table.nodes[0]!.style;
    // Sheets that the code loads after this table and before it loads the next table.
    const near = new Set<RawSheet>();
    refs.forEach((ref, i) => {
      if (tableAt.get(ref.target) !== table) return;
      for (let k = i + 1; k < refs.length && refs[k]!.site - ref.site < MAX_CODE_DISTANCE; k++) {
        const other = tableAt.get(refs[k]!.target);
        if (other === table) continue;
        if (other) break;
        const sheet = sheetAt.get(refs[k]!.target)!;
        if (coverage(table, sheet) > 0) near.add(sheet);
      }
    });
    for (const native of sizes) {
      const fits = (s: RawSheet): boolean => native === undefined || s.native === undefined || s.native === native;
      let main = [...near].filter((s) => fits(s) && defined.get(s)!.has(root) && coverage(table, s) * 2 >= table.nodes.length);
      let by: RawBinding['by'] = 'code';
      if (main.length === 0) {
        by = 'nearest';
        let best: RawSheet | null = null;
        let bestCover = 0;
        for (const sheet of sheets) {
          const n = coverage(table, sheet);
          if (n === 0 || !fits(sheet) || !defined.get(sheet)!.has(root)) continue;
          if (!best || n > bestCover || (n === bestCover
            && Math.abs(sheet.offset - table.end) < Math.abs(best.offset - table.end))) { best = sheet; bestCover = n; }
        }
        if (best) main = [best];
      }
      for (const sheet of main) {
        const missing = new Set(table.nodes.map((n) => n.style));
        for (const style of defined.get(sheet)!) missing.delete(style);
        const extra: RawSheet[] = [];
        const byDistance = (x: RawSheet, y: RawSheet): number => Math.abs(x.offset - sheet.offset) - Math.abs(y.offset - sheet.offset);
        const others = sheets.filter((s) => s !== sheet && fits(s) && (one || Math.abs(s.offset - sheet.offset) <= MAX_FILL_DISTANCE)).sort(byDistance);
        for (const s of others) {
          if (missing.size === 0) break;
          const before = missing.size;
          for (const style of defined.get(s)!) missing.delete(style);
          if (missing.size !== before) extra.push(s);
        }
        out.push({
          table, sheet, extra, by, ...(native ? { native } : {}), covered: coverage(table, sheet),
          missing: table.nodes.reduce((n, x) => n + (missing.has(x.style) ? 1 : 0), 0),
        });
      }
    }
  }
  return out;
}

/** Reads all widget tables and style sheets of one interface module. */
export function parseWidgetTables(data: Uint8Array, pe: PeInfo, options: TableOptions): RawLayout {
  const { numbering, isClass = isKnownClass } = options;
  const r = new ByteReader(data);
  const sheets: RawSheet[] = [];
  const tables: RawTable[] = [];
  let truncated = false;
  let areas = pe.sections.filter((s) => !s.executable);
  const scanSheets = (): void => {
    for (const s of areas) {
      const f = findSheets(r, s.start, s.end, numbering);
      sheets.push(...f.sheets);
      truncated ||= f.truncated;
    }
  };
  scanSheets();
  if (sheets.length < 4) {
    // The linker merged the data into .text (Maximus VIII Impact 3801).
    sheets.length = 0;
    areas = pe.sections;
    scanSheets();
  }
  classifySheets(r, sheets);
  const styles = new Set(sheets.flatMap((s) => s.lists.map((l) => l.style)));
  for (const s of areas) {
    const f = findTables(r, s.start, s.end, pe, styles, isClass);
    tables.push(...f.tables);
    truncated ||= f.truncated;
  }
  if (options.series !== undefined) {
    const own = sheetsOfSeries(r, pe, sheets, options.series);
    return { numbering, tables, sheets: own, bindings: bind(r, pe, tables, own, true), truncated };
  }
  return { numbering, tables, sheets, bindings: bind(r, pe, tables, sheets), truncated };
}

/** Value of one record. Colours and numbers as number, GUIDs and pointers as text. */
export function styleValue(r: ByteReader, offset: number, property: number, numbering: Numbering): number | string {
  const v = offset + 8;
  switch (propertyType(property, numbering)) {
    case 'x': case 'y': return r.i32(v);
    case 'i16': return r.i16(v);
    case 'u16': return r.u16(v);
    case 'u8': return r.u8(v);
    case 'guid': return guidAt(r, v);
    case 'ptr': return `0x${(r.u64(v) ?? 0).toString(16)}`;
    case 'ignored': return r.u32(v + 8) !== 0 || r.u32(v + 12) !== 0 ? guidAt(r, v) : r.u32(v);
    default: return r.u32(v);
  }
}
