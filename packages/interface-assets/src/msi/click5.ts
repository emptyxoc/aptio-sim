import type { ColourRecord, FirmwareModule, GeometryRecord, InterfaceResources, PictureRef } from '@aptio/contracts';
import { ByteReader, guidAt, indexOfBytes, packIdFor } from '../common/index.ts';

/**
 * Click BIOS 5 (Z490, Z790, B450, B650) and Click BIOS 4 (Z87), which has fewer parts. AMITSE's data section holds the places of everything that can be
 * clicked, the numbers of all pictures and, in code, a list of named colours.
 */
const AMITSE = 'B1DA0ADF-4F77-4070-A88E-BFFE1C60529A';

/** Records of `readClick5`: property is `<number>:x|y|w|h|kind|p0..p3`. Pictures count from 1, in file order; 0 is none. */
export const CLICK5_MAIN = 'click5-main';
export const CLICK5_BAR = 'click5-bar';
/** Texts of the page header: `<number>:x|y|w|h|text`, the last one a string number of AMITSE. */
export const CLICK5_INFO = 'click5-info';
export const CLICK5_THEME = 'click5-theme';
export const CLICK5_ICONS = 'msi-boot-icons';

/** One clickable part: x, y, w, h (64 bits each), kind, four picture GUIDs, four zero bytes. */
const WIDGET = 0x68;
/** Picture number in the first row of the tiles' text table (0x11: X399); the picture of the page header stands before that row. */
const TILE_ROWS = [0x11, 0x12];
/** Boot device icons: "$MsI$" file with 23 cursors of 40x41. */
const ICONS = /^2F042591-B27A-45D6-A8F9-C7F0536CD\w{3}$/;
const COLOURS = ['CmTriBufDot', 'DotDotTitleCharFg', 'ScBarArrowPress', 'RowsColorSelect', 'BootDeviceTri'];

const isGuid = (d: Uint8Array, o: number): boolean => { const a = d[o + 7]! >> 4; return a >= 1 && a <= 5 && d[o + 8]! >> 6 === 2; };
const keyOf = (d: Uint8Array, o: number): string => { let s = ''; for (let i = 0; i < 16; i++) s += String.fromCharCode(d[o + i]!); return s; };

interface Section { from: number; to: number; va: number }
function sections(r: ByteReader): Section[] {
  const pe = r.u32(0x3c);
  if (r.u32(pe) !== 0x4550) return [];
  const count = Math.min(r.u16(pe + 6), 32);
  const at = pe + 24 + r.u16(pe + 20);
  return Array.from({ length: count }, (_, i) => {
    const o = at + i * 40;
    const from = r.u32(o + 20);
    return { va: r.u32(o + 12), from, to: Math.min(r.length, from + r.u32(o + 16)) };
  });
}

/** The longest table {number, GUID}, with 32-bit numbers (Z490) or 64-bit ones. The first rows are not in order. */
function pictureNumbers(r: ByteReader, s: Section): { numbers: Map<string, number>; at: number; end: number } | null {
  const d = r.data;
  let best = { at: 0, rows: 0, step: 20 };
  for (const step of [20, 24]) {
    const row = (o: number): boolean => o + step <= s.to && r.u32(o) > 0 && r.u32(o) < 1024 && (step === 20 || r.u32(o + 4) === 0) && isGuid(d, o + step - 16);
    for (let o = s.from; o + step <= s.to; o += 4) {
      if (r.u32(o) !== 1 || !row(o)) continue;
      let rows = 1;
      while (rows < 1024 && row(o + rows * step)) rows++;
      if (rows > best.rows) best = { at: o, rows, step };
    }
  }
  if (best.rows < 30) return null;
  const numbers = new Map<string, number>();
  for (let i = 0; i < best.rows; i++) {
    const key = keyOf(d, best.at + i * best.step + best.step - 16);
    if (!numbers.has(key)) numbers.set(key, r.u32(best.at + i * best.step));
  }
  return { numbers, at: best.at, end: best.at + best.rows * best.step };
}

/** Places and pictures of Click BIOS 5. Null when AMITSE has no such tables. */
export function readClick5(modules: FirmwareModule[]): { geometry: GeometryRecord[]; colours: ColourRecord[] } | null {
  for (const m of modules) {
    const pe = m.guid === AMITSE ? m.sections.find((x) => x.kind === 'pe32') : undefined;
    if (!pe) continue;
    const r = new ByteReader(pe.data);
    const parts = sections(r);
    for (const s of parts) {
      const index = pictureNumbers(r, s);
      if (!index) continue;
      const tables = widgetTables(r, s, index.numbers);
      const main = tables.find((t) => tileWidth(r, t) > 0);
      if (!main) continue;
      const old = tileWidth(r, main) === TILE4.width;
      // The buttons above the help text stand before the main table on newer boards (Z490), after it on older ones.
      const bar = tables.find((t) => t !== main && t.count < 30 && r.u32(t.at + 24) === 15);
      const geometry: GeometryRecord[] = [];
      const add = (widget: string, property: string, value: number, offset: number): void => {
        geometry.push({ widget, property, value, origin: { tag: 'extracted', moduleGuid: m.guid, offset } });
      };
      for (const [name, t] of [[CLICK5_MAIN, main], [CLICK5_BAR, bar]] as const) {
        for (let i = 0; t && i < t.count; i++) {
          const o = t.at + i * WIDGET;
          ['x', 'y', 'w', 'h', 'kind'].forEach((p, k) => add(name, `${i}:${p}`, r.u32(o + k * 8), o));
          for (let k = 0; k < 4; k++) add(name, `${i}:p${k}`, index.numbers.get(keyOf(r.data, o + 0x24 + k * 16)) ?? 0, o);
        }
      }
      const info = old ? infoTable(r, { ...s, from: main.at + main.count * WIDGET }, 5, 140) : infoTable(r, s, 8, 40);
      for (let i = 0; info && i < info.count; i++) {
        const o = info.at + i * INFO;
        ['x', 'y', 'w', 'h', 'text'].forEach((p, k) => add(CLICK5_INFO, `${i}:${p}`, r.u32(o + k * 8), o));
      }
      const header = headerPicture(r, s, index) ?? markedHeader(r, s, index.numbers) ?? (old ? { number: 1, at: main.at } : null);
      if (header) add(CLICK5_MAIN, 'header', header.number, header.at);
      return { geometry, colours: namedColours(r, parts, m.guid) };
    }
  }
  return null;
}

/** All tables of clickable parts in AMITSE, for tools: x, y, w, h, kind and the four picture numbers of each part. */
export function click5Tables(modules: FirmwareModule[]): { at: number; rows: number[][] }[] {
  const pe = modules.find((m) => m.guid === AMITSE)?.sections.find((x) => x.kind === 'pe32');
  if (!pe) return [];
  const r = new ByteReader(pe.data);
  for (const s of sections(r)) {
    const index = pictureNumbers(r, s);
    if (!index) continue;
    return widgetTables(r, s, index.numbers).map((t) => ({ at: t.at, rows: Array.from({ length: t.count }, (_, i) => {
      const o = t.at + i * WIDGET;
      return [...[0, 1, 2, 3, 4].map((k) => r.u32(o + k * 8)), ...[0, 1, 2, 3].map((k) => index.numbers.get(keyOf(r.data, o + 0x24 + k * 16)) ?? 0)];
    }) }));
  }
  return [];
}

const TILE4 = { width: 212, height: 178 };
const TILE5 = { width: 210, height: 170 };
/** The main table is the one with the six tiles; its length differs from board to board (25 to 49). */
function tileWidth(r: ByteReader, t: { at: number; count: number }): number {
  for (const size of [TILE4, TILE5]) {
    let n = 0;
    for (let i = 0; i < t.count; i++) if (r.u32(t.at + i * WIDGET + 16) === size.width && r.u32(t.at + i * WIDGET + 24) === size.height) n++;
    if (n >= 6) return size.width;
  }
  return 0;
}

/** Up to the 200 and 300 series there is one page header; its GUID stands before this one, or before that of the boot logo (MEG Z390 ACE). */
const AFTER_HEADER = new Set(['A44E52DE-0B79-4F23-9345-CC1ED9280F9B', '7BB28B99-61BB-11D5-9A5D-0090273FC14D']);
function markedHeader(r: ByteReader, s: Section, numbers: Map<string, number>): { number: number; at: number } | null {
  for (let o = s.from; o + 32 <= s.to; o += 4) {
    const next = r.u32(o + 16);
    if ((next !== 0xa44e52de && next !== 0x7bb28b99) || !AFTER_HEADER.has(guidAt(r, o + 16))) continue;
    const number = numbers.get(keyOf(r.data, o));
    if (number !== undefined && number <= 3) return { number, at: o };
  }
  return null;
}

/** Names the picture files of Click BIOS II by number: property is the GUID. */
export const CLICK2_FILES = 'click2-files';
const TILE2 = { width: 212, height: 161 };
const PAGE2 = 'AFD94715-625C-4EFE-A73E-36BCC2D8EA28';

/**
 * Click BIOS II (Z77): the same records, but every picture is a file of its own and there is no table of numbers. Numbers
 * are given here, in the order of the records; 1 is the page with the header.
 */
export function readClick2(modules: FirmwareModule[]): { geometry: GeometryRecord[]; colours: ColourRecord[] } | null {
  const files = new Set(modules.map((m) => m.guid));
  for (const m of modules) {
    const pe = m.guid === AMITSE ? m.sections.find((x) => x.kind === 'pe32') : undefined;
    if (!pe || !files.has(PAGE2)) continue;
    const r = new ByteReader(pe.data);
    const tile = (o: number): boolean => r.has(o, WIDGET) && r.u32(o + 16) === TILE2.width && r.u32(o + 24) === TILE2.height && files.has(guidAt(r, o + 0x24));
    let tiles = 0;
    for (let o = 0; o + 6 * WIDGET <= r.length && tiles === 0; o += 8) if ([0, 1, 2, 3, 4, 5].every((i) => tile(o + i * WIDGET))) tiles = o;
    if (tiles === 0) continue;
    const place = (o: number): boolean => {
      if (o < 0 || !r.has(o, WIDGET) || r.u32(o + 0x20) > 5) return false;
      for (let k = 0; k < 4; k++) if (r.u32(o + k * 8 + 4) !== 0) return false;
      const [x, y, w, h] = [0, 8, 16, 24].map((k) => r.u32(o + k)) as [number, number, number, number];
      return w > 0 && h > 0 && x + w <= 1024 && y + h <= 768;
    };
    let from = tiles;
    while (tiles - from < 64 * WIDGET && place(from - WIDGET)) from -= WIDGET;
    let to = tiles + 6 * WIDGET;
    while (to - tiles < 64 * WIDGET && place(to)) to += WIDGET;
    const geometry: GeometryRecord[] = [];
    const origin = (offset: number): GeometryRecord['origin'] => ({ tag: 'extracted', moduleGuid: m.guid, offset });
    const numbers = new Map<string, number>();
    const numberOf = (guid: string, o: number): number => {
      if (!files.has(guid)) return 0;
      if (!numbers.has(guid)) {
        numbers.set(guid, numbers.size + 1);
        geometry.push({ widget: CLICK2_FILES, property: guid, value: numbers.size, origin: origin(o) });
      }
      return numbers.get(guid)!;
    };
    geometry.push({ widget: CLICK5_MAIN, property: 'header', value: numberOf(PAGE2, tiles), origin: origin(tiles) });
    const table = (name: string, at: number, count: number): void => {
      for (let i = 0; i < count; i++) {
        const o = at + i * WIDGET;
        ['x', 'y', 'w', 'h', 'kind'].forEach((p, k) => geometry.push({ widget: name, property: `${i}:${p}`, value: r.u32(o + k * 8), origin: origin(o) }));
        for (let k = 0; k < 4; k++) geometry.push({ widget: name, property: `${i}:p${k}`, value: numberOf(guidAt(r, o + 0x24 + k * 16), o), origin: origin(o) });
      }
    };
    table(CLICK5_MAIN, from, (to - from) / WIDGET);
    const end = Math.min(r.length, to + 0x400);
    for (let o = to; o + 3 * WIDGET <= end; o += 8) {
      let count = 0;
      while (count < 8 && place(o + count * WIDGET) && r.u32(o + count * WIDGET + 24) === 15) count++;
      if (count < 3) continue;
      table(CLICK5_BAR, o, count);
      break;
    }
    const info = infoTable(r, { from: to, to: Math.min(r.length, to + 0x800), va: 0 }, 5, 140);
    for (let i = 0; info && i < info.count; i++) {
      const o = info.at + i * INFO;
      ['x', 'y', 'w', 'h', 'text'].forEach((p, k) => geometry.push({ widget: CLICK5_INFO, property: `${i}:${p}`, value: r.u32(o + k * 8), origin: origin(o) }));
    }
    return { geometry, colours: [] };
  }
  return null;
}

function widgetTables(r: ByteReader, s: Section, numbers: Map<string, number>): { at: number; count: number }[] {
  const d = r.data;
  const one = (o: number): boolean => {
    if (o + WIDGET > s.to || r.u32(o + 0x64) !== 0 || r.u32(o + 0x20) > 5) return false;
    for (let k = 0; k < 4; k++) if (r.u32(o + k * 8 + 4) !== 0) return false;
    const w = r.u32(o + 16);
    const h = r.u32(o + 24);
    if (r.u32(o) >= 1024 || r.u32(o + 8) >= 768 || w === 0 || w > 1024 || h === 0 || h > 768) return false;
    return numbers.has(keyOf(d, o + 0x24)) || d.subarray(o + 0x24, o + 0x64).every((b) => b === 0);
  };
  const out: { at: number; count: number }[] = [];
  for (let o = (s.from + 7) & ~7; o + WIDGET <= s.to; o += 8) {
    let count = 0;
    while (count < 256 && one(o + count * WIDGET)) count++;
    if (count < 3) continue;
    out.push({ at: o, count });
    o += count * WIDGET - 8;
  }
  return out;
}

/** x, y, w, h, string number, 64 bits each. A shorter table before it is for another header; the last line of this one is the date. */
const INFO = 0x28;
function infoTable(r: ByteReader, s: Section, least: number, highest: number): { at: number; count: number } | null {
  const one = (o: number): boolean => {
    if (o + INFO > s.to) return false;
    for (let k = 0; k < 5; k++) if (r.u32(o + k * 8 + 4) !== 0) return false;
    const [x, y, w, h, text] = [0, 8, 16, 24, 32].map((k) => r.u32(o + k)) as [number, number, number, number, number];
    return x > 0 && x < 1024 && y > 0 && y < 253 && w > 0 && w < 1024 && h >= 16 && h <= highest && text > 0 && text < 0x1000;
  };
  for (let o = (s.from + 7) & ~7; o + INFO <= s.to; o += 8) {
    let count = 0;
    while (count < 32 && one(o + count * INFO)) count++;
    if (count >= least) return { at: o, count };
    if (count > 0) o += count * INFO - 8;
  }
  return null;
}

/** The picture table lists three page headers. The one in use stands alone, before the text rows of the tiles. */
function headerPicture(r: ByteReader, s: Section, index: { numbers: Map<string, number>; at: number; end: number }): { number: number; at: number } | null {
  for (let o = s.from; o + 44 <= s.to; o += 8) {
    if (o >= index.at && o < index.end) continue;
    const number = isGuid(r.data, o) ? index.numbers.get(keyOf(r.data, o)) : undefined;
    if (number !== undefined && number <= 3 && TILE_ROWS.includes(r.u32(o + 24)) && index.numbers.get(keyOf(r.data, o + 28)) === r.u32(o + 24)) return { number, at: o };
  }
  return null;
}

/**
 * The colours stand in code: the address of the name goes into a list on the stack, the number eight bytes
 * after it. Only these few forms of `mov` are read; nothing is executed.
 */
function namedColours(r: ByteReader, parts: Section[], moduleGuid: string): ColourRecord[] {
  const d = r.data;
  const code = parts[0];
  const out: ColourRecord[] = [];
  if (!code) return out;
  for (const name of COLOURS) {
    const text = [...[...name].flatMap((c) => [c.charCodeAt(0), 0]), 0, 0];
    const found = indexOfBytes(d, text);
    const home = parts.find((p) => found >= p.from && found < p.to);
    if (found < 0 || !home) continue;
    const target = found - home.from + home.va;
    const slot = nameSlot(r, code, target);
    const rgb = slot && storedAt(d, slot.at, slot.base, slot.shift + 8);
    if (slot && rgb !== null && rgb !== undefined) out.push({ widget: CLICK5_THEME, property: name, argb: (0xff000000 | rgb) >>> 0, origin: { tag: 'extracted', moduleGuid, offset: slot.at } });
  }
  return out;
}

type Base = 'rbp' | 'rsp';
/** `[rbp+shift]` or `[rsp+shift]` after the operation byte. `reg` is the middle field of the ModRM byte. */
function operand(d: Uint8Array, at: number, reg: number): { base: Base; shift: number; next: number } | null {
  const b = d[at]!;
  const s8 = (o: number): number => (d[o]! << 24) >> 24;
  const s32 = (o: number): number => d[o]! | (d[o + 1]! << 8) | (d[o + 2]! << 16) | (d[o + 3]! << 24);
  if (((b >> 3) & 7) !== reg) return null;
  const mod = b >> 6;
  const rm = b & 7;
  if (mod === 1 && rm === 5) return { base: 'rbp', shift: s8(at + 1), next: at + 2 };
  if (mod === 2 && rm === 5) return { base: 'rbp', shift: s32(at + 1), next: at + 5 };
  if (rm !== 4 || d[at + 1] !== 0x24) return null;
  if (mod === 1) return { base: 'rsp', shift: s8(at + 2), next: at + 3 };
  return mod === 2 ? { base: 'rsp', shift: s32(at + 2), next: at + 6 } : null;
}

/** `lea reg, [rip+name]`, then the next store of that register. */
function nameSlot(r: ByteReader, code: Section, target: number): { at: number; base: Base; shift: number } | null {
  const d = r.data;
  for (let o = code.from; o + 7 <= code.to; o++) {
    if (d[o] !== 0x48 || d[o + 1] !== 0x8d || (d[o + 2]! & 0xc7) !== 5) continue;
    if (r.i32(o + 3) + (o + 7 - code.from + code.va) !== target) continue;
    const reg = (d[o + 2]! >> 3) & 7;
    for (let i = o + 7; i < Math.min(o + 200, code.to - 12); i++) {
      if ((d[i]! & 0xfb) === 0x48 && d[i + 1] === 0x8d && (d[i + 2]! & 0xc7) === 5 && ((d[i + 2]! >> 3) & 7) === reg) break;
      const to = d[i] === 0x48 && d[i + 1] === 0x89 ? operand(d, i + 2, reg) : null;
      if (to) return { at: o, base: to.base, shift: to.shift };
    }
  }
  return null;
}

function storedAt(d: Uint8Array, near: number, base: Base, shift: number): number | null {
  let low: number | null = null;
  let high: number | null = null;
  const is = (to: ReturnType<typeof operand>, s: number): boolean => to !== null && to.base === base && to.shift === s;
  for (let i = Math.max(0, near - 600); i < Math.min(near + 2400, d.length - 16); i++) {
    if (d[i] === 0x48 && d[i + 1] === 0xc7 || d[i] === 0xc7 && d[i - 1] !== 0x48 && d[i - 1] !== 0x66) {
      const to = operand(d, i + (d[i] === 0x48 ? 2 : 1), 0);
      if (is(to, shift)) return d[to!.next]! | (d[to!.next + 1]! << 8) | (d[to!.next + 2]! << 16);
    } else if (d[i] === 0x66 && d[i + 1] === 0xc7) {
      const to = operand(d, i + 2, 0);
      if (is(to, shift)) low ??= d[to!.next]! | (d[to!.next + 1]! << 8);
    } else if (d[i] === 0x66 && d[i + 1] === 0x81) {
      // `or word [..], 0FFFFh`
      const to = operand(d, i + 2, 1);
      if (is(to, shift) && d[to!.next] === 0xff && d[to!.next + 1] === 0xff) low ??= 0xffff;
    } else if (d[i] === 0xc6) {
      const to = operand(d, i + 1, 0);
      if (is(to, shift + 2)) high ??= d[to!.next]!;
    }
  }
  return low === null || high === null ? null : low | (high << 16);
}

/** Boot device icons as plain pixels. The mask, or a real alpha channel, makes the corners transparent. */
export function readBootIcons(modules: FirmwareModule[], out: InterfaceResources, split: (data: Uint8Array) => { entries: { index: number; offset: number; size: number }[] } | null): void {
  for (const m of modules) {
    if (!ICONS.test(m.guid)) continue;
    m.sections.forEach((s, si) => {
      const pack = s.kind === 'pe32' || s.kind === 'volume' ? null : split(s.data);
      if (!pack || out.packs.some((p) => p.type === CLICK5_ICONS)) return;
      const id = packIdFor(CLICK5_ICONS, m, si);
      const pictures: PictureRef[] = [];
      for (const e of pack.entries.slice(0, 256)) {
        const image = decodeIcon(new ByteReader(s.data.subarray(e.offset, e.offset + e.size)));
        if (image) pictures.push({ id: `${CLICK5_ICONS}:${e.index}`, packId: id, index: e.index, format: 'rgba', ...image, origin: { tag: 'extracted', moduleGuid: m.guid, offset: e.offset } });
      }
      if (!pictures.length) return;
      out.packs.push({ id, type: CLICK5_ICONS, count: pictures.length, origin: { tag: 'extracted', moduleGuid: m.guid, offset: 0 } });
      out.pictures.push(...pictures);
    });
  }
}

/** Click BIOS 4 keeps the icons as cursors in its interface driver, in this order (numbers of `readBootIcons`). */
const DRIVER = '70718A53-';
const DRIVER_ORDER = [1, 2, 3, 4, 5, 6, 23, 7, 8, 17, 18, 11, 12, 13, 14, 9, 10, 15, 16, 19, 20, 21, 22];
export function readDriverIcons(modules: FirmwareModule[], out: InterfaceResources): void {
  if (out.packs.some((p) => p.type === CLICK5_ICONS)) return;
  for (const m of modules) {
    const si = m.guid.startsWith(DRIVER) ? m.sections.findIndex((s) => s.kind === 'pe32') : -1;
    if (si < 0) continue;
    const d = m.sections[si]!.data;
    const found: { offset: number; image: { width: number; height: number; bytes: Uint8Array } }[] = [];
    // Cursor file with one picture of 40x41: type 2, count 1.
    for (let o = 0; o + 62 < d.length && found.length <= DRIVER_ORDER.length; o++) {
      if (d[o + 2] !== 2 || d[o + 4] !== 1 || d[o + 6] !== 40 || d[o + 7] !== 41 || d[o] || d[o + 1] || d[o + 3] || d[o + 5]) continue;
      const image = decodeIcon(new ByteReader(d.subarray(o)));
      if (image?.width === 40 && image.height === 41) found.push({ offset: o, image });
    }
    if (found.length !== DRIVER_ORDER.length) continue;
    const id = packIdFor(CLICK5_ICONS, m, si);
    out.packs.push({ id, type: CLICK5_ICONS, count: found.length, origin: { tag: 'extracted', moduleGuid: m.guid, offset: found[0]!.offset } });
    found.forEach((f, i) => {
      const index = DRIVER_ORDER[i]!;
      out.pictures.push({ id: `${CLICK5_ICONS}:${index}`, packId: id, index, format: 'rgba', ...f.image, origin: { tag: 'extracted', moduleGuid: m.guid, offset: f.offset } });
    });
    return;
  }
}

function decodeIcon(r: ByteReader): { width: number; height: number; bytes: Uint8Array } | null {
  if (r.length < 62) return null;
  const at = r.u32(0x12);
  if (!r.has(at, 40)) return null;
  const width = r.i32(at + 4);
  const height = r.i32(at + 8) >> 1;
  const step = r.u16(at + 14) >> 3;
  if (width < 1 || width > 256 || height < 1 || height > 256 || (step !== 3 && step !== 4)) return null;
  const pixels = at + r.u32(at);
  const line = (width * step + 3) & ~3;
  const maskLine = ((width + 31) >> 5) * 4;
  const mask = pixels + line * height;
  if (!r.has(pixels, (line + maskLine) * height)) return null;
  const bytes = new Uint8Array(width * height * 4);
  const alphas = new Set<number>();
  for (let y = 0; y < height; y++) for (let x = 0; x < width; x++) {
    const from = pixels + (height - 1 - y) * line + x * step;
    const to = (y * width + x) * 4;
    bytes[to] = r.u8(from + 2);
    bytes[to + 1] = r.u8(from + 1);
    bytes[to + 2] = r.u8(from);
    if (step === 4) alphas.add(r.u8(from + 3));
    const clear = (r.u8(mask + (height - 1 - y) * maskLine + (x >> 3)) >> (7 - (x & 7))) & 1;
    bytes[to + 3] = clear ? 0 : 255;
  }
  if (alphas.size > 1) for (let y = 0; y < height; y++) for (let x = 0; x < width; x++) bytes[(y * width + x) * 4 + 3] = r.u8(pixels + (height - 1 - y) * line + x * 4 + 3);
  return { width, height, bytes };
}
