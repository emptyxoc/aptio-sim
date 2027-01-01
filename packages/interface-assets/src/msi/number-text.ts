import type { FirmwareModule, GeometryRecord } from '@aptio/contracts';

/**
 * The tables behind MSI's numbers. AMITSE holds the offsets of the questions in "Setup"; file offsets and addresses are the same in the
 * modules seen, except on the newest boards, whose tables are found by the sections of the file.
 *
 * AMD boards, read from the B450 Tomahawk Max (6b714, 6c9e0, 6e148), B650 Tomahawk (82d80) and X870 Tomahawk (14d6f8, 14dd08):
 * - flags: { u64 offset, u32 flags, u32 step above the default, u32 step below it } (X870: one more u32). Bits 0-3 decimals, 4-7 digits,
 *   8 "the default is written as Auto", 12 round up and 13 round down to the steps, 15 "missing digits are whole ones", 16-22 one bit
 *   for the unit. Bits 9, 10, 11 and 14 are tested by the code but not set in any of the 12 images.
 * - limits: { u64 offset, u32 max, u32 min }
 * - lists: { u64 offset, u16 count, u32 values[320] }: the only values a question takes
 * - ranges (X870): { u64 offset, u32 start, u32 step above, u32 end, u32 step below }
 *
 * Intel boards, read from the PRO Z790-A (7ae98, 7ad78, 7adf8, 7d768, 7cc9c), Z87-G45, X99A and Z890 Tomahawk, which agree:
 * - volts: { u64 offset, u64 } with a voltage in the upper half of the second number's low dword. In millivolts, or in tenths of them
 *   when the form's maximum is 10000 or more.
 * - auto: { u32 store, u64 offset } (older: only the offset): whole numbers whose default is written as "Auto"
 * - clock: u16 offsets; numbers in hundredths. Code after the search names those with one whole digit (F0h) and those with "Auto" (F1h).
 * - fixed: { u64 offset, u64 kind }: questions that take the values of one list only. The code writes the lists to the stack, and what a
 *   kind means changed between generations; `FIXED` holds them as read from the code of each generation.
 * - limits: seven u64: offset, min, max, value below the minimum, threshold, step from the threshold on, step below it
 *
 * Boards of 2012 and 2013 have shorter tables, found by the code that searches them:
 * - FM2 (A85XA 2d174 and 2d565, A88X 31ac8): the AMD flags and limits as { u64 offset, u32 flags, u16 above, u16 below } and
 *   { u64 offset, u16 max, u16 min, u32 }. The rules are those of the later AMD boards.
 * - Z77 (Z77 MPower 3554c, 35dd4, 35590, 3582c): `low`: memory timings with their lowest value; 0 and 2999 are written as "Auto".
 *   `volts-q`: questions by number, in 1/10000 V, with the steps above and below the default. `auto-q`: a question whose default is "Auto".
 * - X399 (MS-7B09 A.7: 6861c, 68958, 68ab8): the same flags, limits as { u64 offset, u16 max, u16 min }, and `start`, the value that
 *   + and - begin from while the field shows "Auto": { u64 offset, u16 value }. For a 0 the code compares the offset and takes the base
 *   frequency (`ratio`), the processor's own voltage (`vid`) or 10000. `floor`: the ratio is not set below the lowest P-state (689f8).
 * Boards without any of these tables have no "Auto" in the code: the Z77A-G45, 970 and 990FX boards write every number as it is.
 */
export const MSI_NUMBER_TEXT = 'msi/number-text';
/** AM4 images of 32 MB hold two setups with their own tables. The page of the second one ends in "#1". */
const MAX_SETUPS = 4;

const AMITSE = 'B1DA0ADF-4F77-4070-A88E-BFFE1C60529A';
const MAX_RECORDS = 1024;
const MAX_TARGETS = 200_000;
const OFFSETS = 0x4000;

interface Row { offset: number; a: number; b: number; c: number }
type Emit = (offset: number, property: string, value: number, text: string, at: number) => void;

export function readNumberText(modules: FirmwareModule[]): GeometryRecord[] {
  const out: GeometryRecord[] = [];
  const setups = modules.filter((m) => m.guid === AMITSE).map((m) => m.sections.find((s) => s.kind === 'pe32')).filter((s) => s !== undefined);
  for (const [i, pe] of setups.slice(0, MAX_SETUPS).entries()) {
    const view = new DataView(pe.data.buffer, pe.data.byteOffset, pe.data.byteLength);
    const emit: Emit = (offset, property, value, text, at) => out.push(
      { page: i === 0 ? MSI_NUMBER_TEXT : `${MSI_NUMBER_TEXT}#${i}`, widget: String(offset), property, value, text, origin: { tag: 'extracted', moduleGuid: AMITSE, offset: at } });
    const before = out.length;
    if (!readAmd(pe.data, view, emit)) readIntel(pe.data, view, emit);
    if (out.length === before) { readShortAmd(pe.data, view, emit); readX399(pe.data, view, emit); readZ77(pe.data, view, emit); }
  }
  return out;
}

function run(view: DataView, at: number, stride: number, good: (r: Row) => boolean): Row[] {
  const rows: Row[] = [];
  for (let p = at; p + 20 <= view.byteLength && rows.length < MAX_RECORDS; p += stride) {
    const r = { offset: view.getUint32(p, true), a: view.getUint32(p + 8, true), b: view.getUint32(p + 12, true), c: view.getUint32(p + 16, true) };
    if (r.offset === 0 || r.offset >= OFFSETS || view.getUint32(p + 4, true) !== 0 || !good(r)) break;
    rows.push(r);
  }
  return rows;
}

// ---- AMD

function readAmd(data: Uint8Array, view: DataView, emit: Emit): boolean {
  let flags: { at: number; rows: Row[] } = { at: 0, rows: [] };
  for (let at = 0; at + 20 <= view.byteLength; at += 4) {
    const offset = view.getUint32(at, true);
    if (offset === 0 || offset >= OFFSETS || view.getUint32(at + 4, true) !== 0) continue;
    for (const stride of [20, 24]) {
      const rows = run(view, at, stride, isFlags);
      if (rows.length > flags.rows.length) flags = { at, rows };
    }
    if (flags.at === at) at += flags.rows.length * 20 - 4;
  }
  if (flags.rows.length < 20) return false;
  const known = new Set(flags.rows.map((r) => r.offset));
  let limits: Row[] = [];
  let limitsAt = 0;
  for (let at = 0; at + 20 <= view.byteLength; at += 4) {
    if (!known.has(view.getUint32(at, true)) || view.getUint32(at + 4, true) !== 0) continue;
    const rows = run(view, at, 16, (r) => r.a >= r.b && r.a > 0);
    if (rows.length <= limits.length || rows.filter((r) => known.has(r.offset)).length <= rows.length * 0.7) continue;
    limits = rows;
    limitsAt = at;
    at += rows.length * 16 - 4;
  }
  const of = new Map(limits.map((r) => [r.offset, r]));
  for (const r of flags.rows) { const l = of.get(r.offset); emit(r.offset, 'flags', r.a, `${l?.b ?? ''},${l?.a ?? ''},${r.b},${r.c}`, flags.at); }

  const listed = new Set<number>();
  const ranged = new Set<number>();
  for (const at of leaTargets(data, view)) {
    if (at === flags.at || at === limitsAt || at + 24 > view.byteLength || !known.has(view.getUint32(at, true)) || view.getUint32(at + 4, true) !== 0) continue;
    for (const [stride, first] of [[0x50a, 10], [0x510, 12]] as const) {
      for (let p = at; p + 24 <= view.byteLength; p += stride) {
        const offset = view.getUint32(p, true);
        const values = known.has(offset) && view.getUint32(p + 4, true) === 0 && !listed.has(offset) ? readList(view, p + 8, p + first) : null;
        if (!values) break;
        listed.add(offset);
        emit(offset, 'list', values.length, values.join(','), p);
      }
    }
    const rows = run(view, at, 24, (r) => known.has(r.offset) && r.a > 0 && r.a < 0xffff && r.b > 0 && r.b <= 1000 && r.c < r.a);
    if (rows.length >= 3) for (const [i, r] of rows.entries()) {
      if (!ranged.has(r.offset)) emit(r.offset, 'range', r.a, `${r.a},${r.b},${r.c},${view.getUint32(at + i * 24 + 20, true)}`, at + i * 24);
      ranged.add(r.offset);
    }
  }
  return true;
}

/** Rising numbers; FFFFh stands for a gap. */
function readList(view: DataView, at: number, first: number): number[] | null {
  const count = view.getUint16(at, true);
  if (count < 2 || count > 320 || first + count * 4 > view.byteLength) return null;
  const values = Array.from({ length: count }, (_, i) => view.getUint32(first + i * 4, true));
  let last = -1;
  for (const v of values) if (v !== 0xffff) { if (v <= last || v > 1_000_000) return null; last = v; }
  return values;
}

function isFlags(r: Row): boolean {
  const unit = r.a >>> 16;
  const digits = (r.a >>> 4) & 0xf;
  return r.a < 0x80_0000 && (unit & (unit - 1)) === 0 && digits >= 1 && digits <= 7 && (r.a & 0xf) <= 4 && r.b >= 1 && r.b <= 10_000 && r.c >= 1 && r.c <= 10_000;
}

// ---- boards of 2012 and 2013

/** Places where the bytes stand; null fits any byte. */
function findBytes(data: Uint8Array, pattern: (number | null)[]): number[] {
  const out: number[] = [];
  for (let at = 0; at + pattern.length <= data.length && out.length < 64; at++) if (pattern.every((b, i) => b === null || data[at + i] === b)) out.push(at);
  return out;
}

/** The last address that the code takes with `lea` in the bytes before a place. */
function tableBefore(data: Uint8Array, view: DataView, at: number): number | null {
  for (let p = at; p > Math.max(0, at - 70); p--) {
    if ((data[p] !== 0x48 && data[p] !== 0x4c) || data[p + 1] !== 0x8d || (data[p + 2]! & 0xc7) !== 5) continue;
    const target = p + 7 + view.getInt32(p + 3, true);
    return target > 0 && target < data.length ? target : null;
  }
  return null;
}

/** movzx r11d, ax; cmp r11, [rdi]; je; inc ebx; add rdi, 16; cmp ebx, count */
const SEARCH_16 = [0x44, 0x0f, 0xb7, 0xd8, 0x4c, 0x3b, 0x1f, 0x74, null, 0xff, 0xc3, 0x48, 0x83, 0xc7, 0x10, 0x83, 0xfb] as const;

function readShortAmd(data: Uint8Array, view: DataView, emit: Emit): void {
  const tables = new Map<number, { offset: number; a: number; b: number; c: number }[]>();
  for (const at of findBytes(data, [...SEARCH_16])) {
    const table = tableBefore(data, view, at);
    const count = data[at + SEARCH_16.length] ?? 0;
    if (table === null || tables.has(table) || table + count * 16 > data.length) continue;
    const rows = Array.from({ length: count }, (_, i) => table + i * 16).filter((p) => view.getUint32(p, true) !== 0 && view.getUint32(p, true) < OFFSETS && view.getUint32(p + 4, true) === 0);
    tables.set(table, rows.map((p) => ({ offset: view.getUint32(p, true), a: view.getUint32(p + 8, true), b: view.getUint16(p + 12, true), c: view.getUint16(p + 14, true) })));
  }
  const flags = [...tables].find(([, rows]) => rows.length >= 3 && rows.every((r) => isFlags(r)));
  if (!flags) return;
  const known = new Set(flags[1].map((r) => r.offset));
  const limits = new Map([...tables].filter(([at, rows]) => at !== flags[0] && rows.every((r) => known.has(r.offset) && r.b === 0 && r.c === 0 && (r.a & 0xffff) > r.a >>> 16)).flatMap(([, rows]) => rows.map((r) => [r.offset, r.a])));
  for (const r of flags[1]) {
    const l = limits.get(r.offset);
    emit(r.offset, 'flags', r.a, `${l === undefined ? '' : l >>> 16},${l === undefined ? '' : l & 0xffff},${r.b},${r.c}`, flags[0]);
  }
}

/** cmp rcx, [table]; je; inc counter; add table, size of a row; cmp counter, count */
const searchRows = (compare: number[], counter: number, add: number[], size: number, end: number): (number | null)[] => [...compare, 0x74, null, 0xff, counter, 0x48 | (add[0]! & 1), 0x83, add[1]!, size, 0x83, end];

function readX399(data: Uint8Array, view: DataView, emit: Emit): void {
  const table = (pattern: (number | null)[], size: number, good: (p: number) => boolean): { at: number; rows: number[] } | null => {
    for (const found of findBytes(data, pattern)) {
      const at = tableBefore(data, view, found);
      const count = data[found + pattern.length] ?? 0;
      if (at === null || at + count * size > data.length) continue;
      const rows = Array.from({ length: count }, (_, i) => at + i * size).filter((p) => view.getUint32(p, true) !== 0 && view.getUint32(p, true) < OFFSETS && view.getUint32(p + 4, true) === 0);
      if (rows.length >= 20 && rows.every(good)) return { at, rows };
    }
    return null;
  };
  const row = (p: number): Row => ({ offset: view.getUint32(p, true), a: view.getUint32(p + 8, true), b: view.getUint16(p + 12, true), c: view.getUint16(p + 14, true) });
  const flags = table(searchRows([0x48, 0x3b, 0x08], 0xc3, [0, 0xc0], 16, 0xfb), 16, (p) => isFlags(row(p)));
  if (!flags) return;
  const known = new Set(flags.rows.map((p) => view.getUint32(p, true)));
  const limits = table(searchRows([0x48, 0x3b, 0x0f], 0xc3, [0, 0xc7], 12, 0xfb), 12, (p) => known.has(view.getUint32(p, true)) && view.getUint16(p + 8, true) >= view.getUint16(p + 10, true));
  const ends = new Map(limits?.rows.map((p) => [view.getUint32(p, true), `${view.getUint16(p + 10, true)},${view.getUint16(p + 8, true)}`]));
  for (const p of flags.rows) { const r = row(p); emit(r.offset, 'flags', r.a, `${ends.get(r.offset) ?? ','},${r.b},${r.c}`, flags.at); }

  const starts = table(searchRows([0x49, 0x3b, 0x08], 0xc7, [1, 0xc0], 10, 0xff), 10, (p) => known.has(view.getUint32(p, true)));
  const seen = new Set<number>();
  // cmp qword [r8], offset
  const cases = starts ? findBytes(data, [0x49, 0x81, 0x38, null, null, 0, 0]) : [];
  for (const p of starts?.rows ?? []) {
    const offset = view.getUint32(p, true);
    if (seen.has(offset)) continue;
    seen.add(offset);
    const value = view.getUint16(p + 8, true);
    const code = value === 0 ? cases.find((c) => view.getUint32(c + 3, true) === offset) : undefined;
    const body = code === undefined ? [] : [...data.subarray(code + 7, code + 0x30)];
    const has = (bytes: number[], within: number): boolean => body.slice(0, within).some((_, i) => bytes.every((b, k) => body[i + k] === b));
    // movzx eax, word [rbp+2]; imul edx, ecx, 625; mov [rbx], ax with 10000 in eax
    if (value > 0) emit(offset, 'start', value, '', p);
    else if (has([0x0f, 0xb7, 0x45, 0x02], 8)) emit(offset, 'start', 0, 'ratio', p);
    else if (has([0xca, 0x71, 0x02], 0x20)) emit(offset, 'start', 0, 'vid', p);
    else if (code !== undefined) emit(offset, 'start', 10_000, '', p);
  }
  // mov ecx, offset; cmp ax, cx; jne; lea rax, [rbp-21h]; mov qword [rbp+5Fh], size of "MsiOcInfoFlag"
  for (const p of findBytes(data, [0xb9, null, null, 0, 0, 0x66, 0x3b, 0xc1, 0x75, null, 0x48, 0x8d, 0x45, 0xdf, 0x48, 0xc7, 0x45, 0x5f]).slice(0, 4)) {
    if (known.has(view.getUint32(p + 1, true))) emit(view.getUint32(p + 1, true), 'floor', 0, 'ratio', p);
  }
}

function readZ77(data: Uint8Array, view: DataView, emit: Emit): void {
  // movzx r11d, ax; movzx eax, bl; cmp r11, [rcx+rax*8]; je; inc bl; cmp bl, count
  const search = [0x44, 0x0f, 0xb7, 0xd8, 0x0f, 0xb6, 0xc3, 0x4c, 0x3b, 0x1c, 0xc1, 0x74, null, 0xfe, 0xc3, 0x80, 0xfb];
  const at = findBytes(data, search)[0];
  const table = at === undefined ? null : tableBefore(data, view, at);
  const count = at === undefined ? 0 : data[at + search.length]!;
  if (table === null || count < 10 || table + count * 8 > data.length) return;
  const lows = readLows(data, view, count);
  if (!lows) return;
  for (let i = 0; i < count; i++) {
    const offset = view.getUint32(table + i * 8, true);
    if (offset > 0 && offset < OFFSETS) emit(offset, 'low', lows[i]!, '', table);
  }
  // mov eax, number; mov [rsp+n], ax
  const store = [0x66, 0x89, 0x44, 0x24, null];
  // The first number stands before two other instructions.
  const list = [[], [null, null, 0x48, 0x8d, 0x79, 0x20]].flatMap((gap) => findBytes(data, [0xb8, null, null, 0, 0, ...gap, ...store]));
  for (const p of list.filter((p) => p > at! && p < at! + 0x140)) {
    const q = view.getUint32(p + 1, true);
    // The steps are chosen by comparisons (36aad to 36b24).
    emit(q, 'volts-q', q, q === 0x40e || q === 0x416 ? '1,1' : q >= 0x412 && q <= 0x415 ? '5,1' : '1,5', p);
  }
  // mov ecx, number; cmp ax, cx; jne; mov rax, [rsp+40h]
  for (const p of findBytes(data, [0xb9, null, null, 0, 0, 0x66, 0x3b, 0xc1, 0x75, null, 0x48, 0x8b, 0x44, 0x24, 0x40]).slice(0, 4)) emit(view.getUint32(p + 1, true), 'auto-q', view.getUint32(p + 1, true), '', p);
}

/** The lowest value of each timing: a `switch` over the place in the table, whose branches load a constant. */
function readLows(data: Uint8Array, view: DataView, count: number): number[] | null {
  // cdqe; movzx eax, byte [rdx+rax+a]; mov ecx, [rdx+rax*4+b]; add rcx, rdx; jmp rcx
  const at = findBytes(data, [0x48, 0x98, 0x0f, 0xb6, 0x84, 0x02, null, null, null, null, 0x8b, 0x8c, 0x82, null, null, null, null, 0x48, 0x03, 0xca, 0xff, 0xe1])[0];
  if (at === undefined) return null;
  const index = view.getUint32(at + 6, true);
  const branches = view.getUint32(at + 13, true);
  const out: number[] = [0];
  for (let i = 0; i < count - 1; i++) {
    const branch = branches + (data[index + i] ?? 0xff) * 4;
    if (branch + 4 > data.length) return null;
    const p = view.getUint32(branch, true);
    if (p + 5 > data.length) return null;
    // mov ebx, n; mov bx, r12w (3); mov bx, r13w (0)
    if (data[p] === 0xbb) out.push(view.getUint32(p + 1, true));
    else if (data[p] === 0x66 && data[p + 1] === 0x41 && data[p + 2] === 0x8b) out.push(data[p + 3] === 0xdc ? 3 : 0);
    else return null;
  }
  return out;
}

// ---- Intel

function readIntel(data: Uint8Array, view: DataView, emit: Emit): void {
  const targets = leaTargets(data, view);
  let volts: { at: number; rows: Row[] } = { at: 0, rows: [] };
  for (const at of targets) {
    if (at % 4 !== 0) continue;
    const rows = run(view, at, 16, (r) => r.b === 0 && (r.a & 0xffff) === 0 && r.a >>> 16 >= 10 && r.a >>> 16 <= 6000);
    if (rows.length > volts.rows.length) volts = { at, rows };
  }
  if (volts.rows.length < 5) return;
  for (const r of volts.rows) emit(r.offset, 'volts', r.a >>> 16, '', volts.at);

  const limits = readLimits(view);
  const limited = new Set(limits.rows.map((r) => r[0]!));
  const above = new Set(tooHigh(data, view).filter((o) => limited.has(o)));
  for (const r of limits.rows) emit(r[0]!, 'limits', above.has(r[0]!) ? 1 : 0, r.slice(1).join(','), limits.at);

  let autos: { at: number; hits: number; rows: { store: number; offset: number }[] } = { at: 0, hits: 0, rows: [] };
  for (const at of targets) for (const stride of [8, 12]) {
    const rows: { store: number; offset: number }[] = [];
    for (let p = at; p + stride <= view.byteLength && rows.length < MAX_RECORDS; p += stride) {
      const store = stride === 12 ? view.getUint32(p, true) : 0;
      const offset = view.getUint32(p + stride - 8, true);
      if (view.getUint32(p + stride - 4, true) !== 0 || offset === 0 || offset >= OFFSETS || store > 0xfff) break;
      rows.push({ store, offset });
    }
    const hits = rows.length < 10 ? 0 : new Set(rows.filter((r) => r.store === 0 && limited.has(r.offset)).map((r) => r.offset)).size;
    if (hits > autos.hits) autos = { at, hits, rows };
  }
  if (autos.hits >= 10) for (const r of autos.rows) emit(r.offset, 'auto', r.store, '', autos.at);
  for (const c of readClocks(data, view)) emit(c.offset, 'clock', c.kind, '', c.at);
  readFixed(data, view, emit);
}

const even = (from: number, to: number): number[] => Array.from({ length: (to - from) / 2 + 1 }, (_, i) => from + i * 2);
const upTo = (from: number, to: number): number[] => Array.from({ length: to - from + 1 }, (_, i) => from + i);
const NOMINAL = [0, 10, 34, 40, 48, 60, 80, 120, 240];
const PARK = [0, 10, 40, 48, 60, 80, 120, 240, 480];
const TCCD = [0, 48, 54, 60, 66, 72, 78, 84, 90, 96, 102, 108, 114, 120, 126, 132, 138];
const TRTP = [0, 12, 14, 15, 17, 18, 20, 21, 23, 24, 26, 27, 29, 30, 32, 33, 35];
const WR_DDR4 = [0, 10, 60, 80, 120, 240, 255];
/**
 * The lists of each generation by kind, and the list a kind has with DDR4 where that differs. Read at: Z87-G45 32b99, X99A 75d45,
 * B150M PRO-DH 99ebd, Z490 67830, PRO Z790-A 7d7ff, Z890 Tomahawk 13bdde. `kinds` are those the table of that generation uses.
 */
const FIXED: { kinds: number[]; lists: Record<number, number[]>; ddr4?: Record<number, number[]> }[] = [
  { kinds: [1, 2, 3, 8, 9, 11], lists: { 1: NOMINAL, 2: NOMINAL, 3: PARK, 8: TCCD, 9: TRTP, 11: upTo(0, 15).map((n) => n * 15) } },
  { kinds: [1, 2, 3, 4, 5, 6, 8, 9], lists: { 1: NOMINAL, 2: NOMINAL, 3: PARK, 4: [0, ...even(10, 40)], 5: [0, 9, 10, 11, 12, 14, 16, 18, 20], 6: [0, ...upTo(5, 20)], 8: TCCD, 9: TRTP }, ddr4: { 1: WR_DDR4 } },
  { kinds: [1, 2, 3, 4, 5, 6, 7], lists: { 1: WR_DDR4, 2: NOMINAL, 3: [0, ...even(10, 40)], 4: [0, 9, 10, 11, 12, 14, 16, 18, 20], 5: [0, ...upTo(5, 20)], 6: [...upTo(0, 7), 16], 7: [...upTo(0, 31), 128] } },
  { kinds: [1, 2, 7], lists: { 1: [0, 10, 80, 120, 240, 255], 2: NOMINAL, 7: upTo(0, 16).map((n) => n * 5) } },
  { kinds: [1, 2, 6], lists: { 1: [0, 10, 80, 120, 240, 255], 2: NOMINAL, 6: [0, 10, 12, 14, 16, 18, 20, 24, 28, 31] } },
];
const OLD_DDR3: Record<number, number[]> = { 1: [0, 10, 60, 120], 2: [0, 10, 20, 30, 40, 60, 120] };
const OLD_DDR4: Record<number, number[]> = { 1: [0, 10, 80, 120, 240, 255], 2: NOMINAL };

/** The table of the questions with fixed values. A table with other kinds than the ones known is left alone. */
function readFixed(data: Uint8Array, view: DataView, emit: Emit): void {
  let best: { at: number; rows: Row[] } = { at: 0, rows: [] };
  // The code takes the address with `lea`, or adds the place of the table to the base of the module.
  for (let at = 0; at + 128 <= view.byteLength; at += 8) {
    const rows = run(view, at, 16, (r) => r.b === 0 && r.a >= 1 && r.a <= 11);
    if (rows.length > best.rows.length && rows[0]!.a === 1 && rows[1]?.a === 1 && rows.some((r) => r.a === 2)) best = { at, rows };
    if (rows.length > 1) at += rows.length * 16 - 8;
  }
  if (best.rows.length < 8) return;
  const kinds = [...new Set(best.rows.map((r) => r.a))].sort((a, b) => a - b);
  // Boards with two kinds only: eight questions with DDR3, twelve and more with DDR4, which has a third setting for each slot.
  const set = kinds.join() === '1,2' ? { lists: best.rows.length === 8 ? OLD_DDR3 : OLD_DDR4, ddr4: undefined } : FIXED.find((f) => f.kinds.join() === kinds.join());
  if (!set) return;
  for (const r of best.rows) {
    const values = set.lists[r.a]!;
    emit(r.offset, 'fixed', values.length, values.join(','), best.at);
    const other = set.ddr4?.[r.a];
    if (other) emit(r.offset, 'fixed-ddr4', other.length, other.join(','), best.at);
  }
}

/** The longest run of limit records. */
function readLimits(view: DataView): { at: number; rows: number[][] } {
  let best: { at: number; rows: number[][] } = { at: 0, rows: [] };
  for (let at = 0; at + 56 <= view.byteLength; at += 8) {
    const rows: number[][] = [];
    for (let p = at; p + 56 <= view.byteLength && rows.length < MAX_RECORDS; p += 56) {
      const offset = view.getUint32(p, true);
      if (offset === 0 || offset >= OFFSETS) break;
      const r: number[] = [];
      for (let i = 0; i < 7 && view.getUint32(p + i * 8 + 4, true) === 0; i++) r.push(view.getUint32(p + i * 8, true));
      const [, min = 0, max = 0, below = 0, threshold = 0, up = 0, down = 0] = r;
      if (r.length < 7 || min > max || max === 0 || max > 0x1ffff || below > 0xffff || threshold > 0xffff || up < 1 || up > 1000 || down < 1 || down > 1000) break;
      rows.push(r);
    }
    if (rows.length > best.rows.length) best = { at, rows };
    if (rows.length > 3) at += rows.length * 56 - 8;
  }
  return best.rows.length >= 30 ? best : { at: 0, rows: [] };
}

/** `cmp rsi, imm32` in front of "take the highest value": questions where a too high number is not refused. */
function tooHigh(data: Uint8Array, view: DataView): number[] {
  const out: number[] = [];
  for (let i = 0; i + 40 <= data.length && out.length < 64; i++) {
    const found: number[] = [];
    let p = i;
    while (p + 20 <= data.length && found.length < 8 && data[p] === 0x48 && data[p + 1] === 0x81 && data[p + 2]! >= 0xf8 && (data[p + 7] === 0x74 || data[p + 7] === 0x75)) { found.push(view.getUint32(p + 3, true)); p += 9; }
    if (found.length === 0 || data[p] !== 0x48 || data[p + 1] !== 0x8b) continue;
    if ((data[p + 3] === 0xf0 && data[p + 4] === 0xeb && data[p + 5] === 7) || found.length > 2) out.push(...found);
    i = p - 1;
  }
  return out;
}

/** `lea reg, [list]` ... `cmp ax, [list + n * 2]` / `jcc` / `inc` / `cmp n, count` / `jb`. */
function readClocks(data: Uint8Array, view: DataView): { offset: number; kind: number; at: number }[] {
  const out = new Map<number, { offset: number; kind: number; at: number }>();
  for (let i = 0; i + 80 <= data.length; i++) {
    let op = i;
    if (data[i] === 0x66) {
      // cmp reg16, [base + index * 2]; je
      op = (data[i + 1]! & 0xf0) === 0x40 ? i + 2 : i + 1;
      if (data[op] !== 0x3b || (data[op + 1]! & 0xc7) !== 4 || (data[op + 2]! & 0xc0) !== 0x40 || (data[op + 3]! & 0xfe) !== 0x74) continue;
    } else {
      // movzx reg, word [base + index * 2]; then cmp reg16, reg16; je (MEG Z790 ACE MAX 6d9a5), or first
      // mov rcx, [object + n]; call (MEG Z490 ACE 62eb8)
      if (data[i] !== 0x0f || data[i + 1] !== 0xb7 || (data[i + 2]! & 0xc7) !== 4 || (data[i + 3]! & 0xc0) !== 0x40) continue;
      if (data[i + 4] === 0x66 && data[i + 6] === 0x3b && data[i + 8] === 0x74) op = i + 4;
      else if (data[i + 8] === 0xe8 && data[i + 13] === 0x66 && data[i + 14] === 0x3b && data[i + 16] === 0x74) op = i + 13;
      else continue;
    }
    // inc; cmp reg8, count; jb. With al the comparison is a byte shorter.
    let end = op + 5;
    let count = 0;
    for (; end < op + 13 && count === 0; end++) {
      if (data[end] === 0x80 && data[end + 1]! >= 0xf8 && (data[end + 3]! & 0xfe) === 0x72) count = data[end + 2]!;
      else if (data[end] === 0x3c && (data[end + 2]! & 0xfe) === 0x72) count = data[end + 1]!;
    }
    if (count === 0 || count > 64) continue;
    let at = 0;
    for (let p = i - 7; p >= Math.max(0, i - 55) && at === 0; p--) if (isLea(data, p)) at = target(data, view, p);
    if (at <= 0 || at + count * 2 > data.length) continue;
    const offsets = Array.from({ length: count }, (_, n) => view.getUint16(at + n * 2, true));
    if (offsets.some((o) => o >= OFFSETS)) continue;
    for (const offset of offsets) if (offset > 0) out.set(offset, { offset, kind: clockKind(data, view, end + 2, offset), at });
  }
  return [...out.values()];
}

/** The search is followed by `mov reg, offset / cmp cx, ax / je (or jne over) mov al, F0h or F1h`. */
function clockKind(data: Uint8Array, view: DataView, from: number, offset: number): number {
  for (let p = from; p + 20 <= data.length && p < from + 0x400; p++) {
    if ((data[p]! & 0xf8) !== 0xb8 || view.getUint32(p + 1, true) !== offset || data[p + 5] !== 0x66 || data[p + 6] !== 0x3b) continue;
    const j = p + 8;
    const to = data[j] === 0x75 ? j + 2 : data[j] === 0x74 ? j + 2 + view.getInt8(j + 1) : data[j] === 0x0f && data[j + 1] === 0x84 ? j + 6 + view.getInt32(j + 2, true) : -1;
    if (to > 0 && to + 2 <= data.length && data[to] === 0xb0 && (data[to + 1] === 0xf0 || data[to + 1] === 0xf1)) return data[to + 1]!;
  }
  return 1;
}

// ---- code

const isLea = (data: Uint8Array, i: number): boolean => (data[i] === 0x48 || data[i] === 0x4c) && data[i + 1] === 0x8d && (data[i + 2]! & 0xc7) === 5;

function target(data: Uint8Array, view: DataView, i: number): number { return places(view)(i + 7 + view.getInt32(i + 3, true), i); }

/** From `lea reg, [rip + n]` in the file to the place it means: sections may be loaded elsewhere than they stand in the file. */
let last: { view: DataView; map: (address: number, from: number) => number } | null = null;
function places(view: DataView): (address: number, from: number) => number {
  if (last?.view === view) return last.map;
  const shifts: { file: number; size: number; shift: number }[] = [];
  const pe = view.byteLength >= 0x100 && view.getUint16(0, true) === 0x5a4d ? view.getUint32(0x3c, true) : 0;
  if (pe > 0 && pe + 0x108 <= view.byteLength && view.getUint32(pe, true) === 0x4550) {
    const table = pe + 24 + view.getUint16(pe + 20, true);
    for (let i = 0; i < Math.min(32, view.getUint16(pe + 6, true)) && table + 40 * (i + 1) <= view.byteLength; i++) {
      const at = table + 40 * i;
      shifts.push({ file: view.getUint32(at + 20, true), size: view.getUint32(at + 16, true), shift: view.getUint32(at + 12, true) - view.getUint32(at + 20, true) });
    }
  }
  const moved = shifts.some((s) => s.shift !== 0);
  const map = (address: number, from: number): number => {
    if (!moved) return address;
    const code = shifts.find((s) => from >= s.file && from < s.file + s.size);
    const rva = address + (code?.shift ?? 0);
    const to = shifts.find((s) => rva >= s.file + s.shift && rva < s.file + s.shift + s.size);
    return to ? rva - to.shift : -1;
  };
  last = { view, map };
  return map;
}

/** Places that the code loads an address of. */
function leaTargets(data: Uint8Array, view: DataView): number[] {
  const out = new Set<number>();
  for (let i = 0; i + 7 <= data.length && out.size < MAX_TARGETS; i++) {
    if (!isLea(data, i)) continue;
    const at = target(data, view, i);
    if (at > 0 && at + 20 <= data.length) out.add(at);
  }
  return [...out];
}
