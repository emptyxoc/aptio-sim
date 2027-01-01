import type { FirmwareModule, GeometryRecord } from '@aptio/contracts';

/** Page of the records with the limits of memory timings. Widget: `<store offset>:<width>`. Text: "lowest,highest,step,divisor". */
export const TIMING_LIMITS_PAGE = 'gigabyte/timing-limits';

const LIST_END = 0xffff_fffa;
const MIN_ROWS = 20;
const MAX_ROWS = 512;
const MAX_TABLES = 16;
/** Item flags: "Auto" exists, and the number is stored with 7FFFh added. */
const HAS_AUTO = 1;
const SIGNED = 0x2000;
const MAX_RUNS = 64;
/** Longer stretches of stores are read once, without trying other starts. */
const LONG_CODE = 0x6000;
const MAX_CODE = 0x10_0000;
/** Share of a table's rows that must have limits. Fewer means the code fills something else. */
const ENOUGH = 0.6;

interface Row { place: number; store: number; width: number }
interface Table { rows: Row[]; stride: number; size: number }
interface Limits { min: number; max: number; step: number; divisor: number; at: number }
/** 16-bit cells of one block, by place. */
type Block = Map<number, { value: number | null; at: number }>;
/** `shift`: where the register points, counted from the first record. */
interface Filled { block: Block; shift: number; other?: Filled }

/**
 * Lowest and highest value of each memory timing on Gigabyte boards.
 *
 * The memory module fills one record for each timing and channel by code without loops: `push 6; pop edx; ...; mov word [eax+A0h], dx`
 * (Z390 AORUS XTREME F10, A8499E65 at 23f02). Records of all channels lie side by side, so the distance from one timing to the next is the
 * record size times the channels.
 * - From 2014 on (X99, Z170 to Z890): 10h bytes, {u16 lowest, u16 highest, u16 step, u16 divisor, u32 current, u32 flags of the next}.
 * - Before (Z68 to Z97, X79): 18h bytes, the same with 32-bit numbers (Z97X-Gaming 5 F7, 3B42EF57 at 5a79).
 * GenericComponentPei hands the block on to GenericComponentDxe (8835D63E; before: 199FD111), which has the table {u32 place in the
 * block, u32 store offset, u16 width, u16 prompt} and turns a value outside the limits into "Auto" (Z390 1a9cb).
 * A second table, first place 4, has items of the same module that exist once: PLL voltages, retry counts (always 18h bytes, 32-bit).
 * Boards for the 10th and 11th generation have one memory module for each.
 */
export function readTimingLimits(modules: FirmwareModule[]): GeometryRecord[] {
  let tables: Table[] = [];
  let extra: Table | undefined;
  for (const m of modules) for (const s of m.sections) {
    if (s.kind !== 'pe32' || tables.length > 0) continue;
    const all = itemTables(s.data);
    tables = timingTables(all);
    extra = all.find((t) => t.stride === 0x18 && t.size === 4);
  }
  if (tables.length === 0) return [];
  const first = tables[0]!;
  const sets: { guid: string; share: number; filled: Filled; same: string; extra: Filled | null }[] = [];
  for (const m of modules) for (const s of m.sections) {
    if (s.kind !== 'te' && s.kind !== 'pe32') continue;
    const filled = storedBlock(s.data, first);
    // The drivers with the tables hold spare limits, for when the memory module left none.
    if (!filled || timingTables(itemTables(s.data)).length > 0) continue;
    const same = JSON.stringify(first.rows.map((r) => { const l = limitsAt(filled, r.place, first.size); return l && [l.min, l.max, l.step, l.divisor]; }));
    if (!sets.some((x) => x.same === same)) sets.push({ guid: m.guid, share: share10th(s.data), filled, same, extra: extra ? storedBlock(s.data, { ...extra, size: 0x18 }) : null });
  }
  if (sets.length > 2 || (sets.length === 2 && sets[0]!.share === sets[1]!.share)) return [];
  const most = Math.max(...sets.map((s) => s.share));
  const out: GeometryRecord[] = [];
  const add = (guid: string, property: string, row: Row, l: Limits | null): void => {
    if (l) out.push({
      page: TIMING_LIMITS_PAGE, widget: `${row.store}:${row.width}`, property, value: l.max, text: `${l.min},${l.max},${l.step},${l.divisor}`,
      origin: { tag: 'extracted', moduleGuid: guid, offset: l.at },
    });
  };
  for (const { guid, share, filled, extra: more } of sets) {
    const property = sets.length === 1 ? 'limits' : share === most ? 'limits-10' : 'limits-11';
    for (const [channel, t] of tables.entries()) for (const r of t.rows) add(guid, property, r, limitsAt(filled, r.place - channel * t.size, t.size));
    if (more) for (const r of extra!.rows) add(guid, property, r, limitsAt(more, r.place, 0x18));
  }
  // AM3+ boards ask for the processor first: one set for the Phenom II (family 10h), the full one for the FX.
  const other = first.size === 0x18 && sets.length === 1 ? sets[0]!.filled.other : undefined;
  if (other) for (const [channel, t] of tables.entries()) for (const r of t.rows) add(sets[0]!.guid, 'limits-family10', r, limitsAt(other, r.place - channel * t.size, t.size));
  return out;
}

const u16 = (d: Uint8Array, o: number): number => d[o]! | (d[o + 1]! << 8);
const u32 = (d: Uint8Array, o: number): number => (d[o]! | (d[o + 1]! << 8) | (d[o + 2]! << 16) | (d[o + 3]! << 24)) >>> 0;

/** All tables of items. `size` is the place of the first row. */
function itemTables(d: Uint8Array): Table[] {
  const found: Table[] = [];
  for (let end = 0; end + 4 <= d.length && found.length < MAX_TABLES; end += 4) {
    if (d[end] !== 0xfa || u32(d, end) !== LIST_END) continue;
    const rows: Row[] = [];
    for (let e = end - 12; e >= 0 && rows.length < MAX_ROWS; e -= 12) {
      const row = { place: u32(d, e), store: u32(d, e + 4), width: u16(d, e + 8) };
      if (row.place > 0x4000 || row.store === 0 || row.store > 0x7fff || ![1, 2, 4].includes(row.width)) break;
      rows.push(row);
    }
    if (rows.length < MIN_ROWS) continue;
    const places = [...new Set(rows.map((r) => r.place))].sort((a, b) => a - b);
    const gaps = new Map<number, number>();
    for (let i = 1; i < places.length; i++) { const g = places[i]! - places[i - 1]!; gaps.set(g, (gaps.get(g) ?? 0) + 1); }
    const stride = [...gaps].sort((a, b) => b[1] - a[1])[0]?.[0] ?? 0;
    found.push({ rows, stride, size: places[0]! });
  }
  return found;
}

/** The tables of all channels, in order. They are told from other tables by this order: 0, one record, two records, ... */
function timingTables(found: Table[]): Table[] {
  for (const stride of new Set(found.map((t) => t.stride))) for (const size of [0x10, 0x18]) {
    const channels: Table[] = [];
    for (let c = 0; c * size < stride; c++) {
      const t = found.find((x) => x.stride === stride && x.size === c * size);
      if (!t) break;
      channels.push({ ...t, size });
    }
    if (channels.length > 1 && channels.length * size === stride) return channels;
  }
  return [];
}

function limitsAt({ block, shift }: Filled, at: number, size: number): Limits | null {
  const place = at - shift;
  const cell = (o: number): number | null => block.get(place + o)?.value ?? null;
  const wide = (o: number): number | null => { const [lo, hi] = [cell(o), cell(o + 2)]; return lo === null || hi === null ? null : lo + hi * 0x10000; };
  const [min, max, step, divisor] = size === 0x10 ? [cell(0), cell(2), cell(4), cell(6)] : [wide(0), wide(4), wide(8), wide(12)];
  const flags = wide(-4);
  if (min == null || max == null || step == null || divisor == null ) return null;
  // AM3+ boards write the flags through another register.
  if (flags === null ? size === 0x10 : (flags & SIGNED) !== 0 || (flags & HAS_AUTO) === 0) return null;
  if (min >= max || max > 0xffff || step === 0 || divisor === 0) return null;
  return { min, max, step, divisor, at: block.get(place)!.at };
}

/** How much a memory module is for the 10th generation, by the processor ids in it: A0650 is the 10th, A0670 the 11th. Both modules name both. */
function share10th(d: Uint8Array): number {
  let [tenth, eleventh] = [0, 0];
  for (let i = d.indexOf(0x0a, 2); i >= 0; i = d.indexOf(0x0a, i + 1)) {
    if (d[i + 1] !== 0 || d[i - 2] !== (d[i - 2]! & 0xf0)) continue;
    if (d[i - 1] === 0x06 && d[i - 2] === 0x50) tenth++;
    if (d[i - 1] === 0x06 && d[i - 2] === 0x70) eleventh++;
  }
  return tenth / (tenth + eleventh || 1);
}

/** The block that has limits at most places of the table, if code of this module fills one. */
function storedBlock(d: Uint8Array, table: Table): Filled | null {
  const pe = d[0] === 0x4d ? u32(d, 0x3c) + 4 : 2;
  const wide = pe + 2 <= d.length && u16(d, pe) === 0x8664;
  const places = [...new Set(table.rows.map((r) => r.place))];
  const isStore = (at: number): boolean => {
    let i = at;
    if (d[i] === 0x66) i++;
    if (wide && (d[i]! & 0xf0) === 0x40) i++;
    return (d[i] === 0x89 || d[i] === 0xc7) && d[i + 1]! >= 0x40 && d[i + 1]! < 0xc0 && (d[i + 1]! & 7) !== 4;
  };
  let best: Filled | null = null;
  let most = ENOUGH * places.length;
  let runs = 0;
  for (let i = 0x100; i < d.length - 8 && runs < MAX_RUNS; i++) {
    if (!isStore(i)) continue;
    const first = i;
    let [last, count] = [i, 1];
    for (let k = i + 3; k < Math.min(d.length - 8, last + 120); k++) if (isStore(k)) { last = k; count++; k += 2; }
    i = last;
    if (count < 3 * most || last - first > MAX_CODE) continue;
    runs++;
    // The constants are set at the start of the function, which cannot be told for sure: the start that explains most wins.
    let starts = 0;
    for (let b = 0; b < 3000 && first - b > 0 && starts < (last - first > LONG_CODE ? 1 : 40); b++) {
      if (b > 0 && !([0xc3, 0xcc, 0xc9].includes(d[first - b - 1]!) && (wide ? WIDE_START : START).includes(d[first - b]!))) continue;
      starts++;
      let better = false;
      let second: Filled | undefined;
      for (const block of readStores(d, first - b, last + 12, wide)) {
        if (block.size >= 40) for (const shift of SHIFTS) {
          const hits = places.filter((p) => limitsAt({ block, shift }, p, table.size)).length;
          if (hits > most) { second = better && best ? best : second; most = hits; best = { block, shift }; better = true; } else if (hits >= 10 && !second) second = { block, shift };
        }
      }
      if (better && second && second.block !== best!.block) best = { ...best!, other: second };
    }
  }
  return best;
}

const SHIFTS = [0, 2, 4, 6, 8, 12, -2, -4, -6, -8, -12];
const START = [0x55, 0x53, 0x56, 0x57, 0x83, 0x51, 0x81, 0x8b];
const WIDE_START = [0x40, 0x41, 0x44, 0x45, 0x48, 0x4c, 0x53, 0x55, 0x56, 0x57];

interface Operand { length: number; reg: number; mod: number; base: number; indexed: boolean; disp: number }

function operand(d: Uint8Array, at: number, rex: number): Operand {
  const b = d[at]!;
  const mod = b >> 6;
  let base = b & 7;
  let [length, disp, indexed] = [1, 0, false];
  if (mod !== 3 && base === 4) {
    const sib = d[at + 1]!;
    indexed = (((sib >> 3) & 7) | ((rex & 2) << 2)) !== 4;
    base = sib & 7;
    length++;
  }
  if (mod === 1) { disp = (d[at + length]! << 24) >> 24; length += 1; }
  if (mod === 2 || (mod === 0 && base === 5)) { disp = u32(d, at + length) | 0; length += 4; }
  if (mod === 0 && base === 5) indexed = true;
  return { length, reg: ((b >> 3) & 7) | ((rex & 4) << 1), mod, base: base | ((rex & 1) << 3), indexed, disp };
}

/**
 * Follows constants through 32-bit or 64-bit code in address order. No instruction runs: registers hold a constant or "unknown", and
 * anything that is not one of the few forms this code uses makes its target unknown.
 */
function readStores(d: Uint8Array, start: number, end: number, wide: boolean): Iterable<Block> {
  const reg: (number | null)[] = Array.from({ length: 16 }, () => null);
  const stack: (number | null)[] = [];
  /** Writes through one register, as long as that register keeps its value. */
  const epoch = Array.from({ length: 16 }, () => 0);
  const blocks = new Map<string, Block>();
  const set = (r: number, v: number | null): void => { reg[r] = v; epoch[r]!++; };
  const clobber = (): void => { for (const r of wide ? [0, 1, 2, 8, 9, 10, 11] : [0, 1, 2]) set(r, null); };
  const forget = (): void => { for (let r = 0; r < 16; r++) set(r, null); stack.length = 0; };
  const put = (o: Operand, size: number, value: number | null, at: number): void => {
    if (o.indexed) return;
    const key = `${o.base}:${epoch[o.base]}`;
    const block: Block = blocks.get(key) ?? new Map();
    blocks.set(key, block);
    for (let i = 0; i < size; i += 2) {
      // The only branch is around RttNom and RttWr: DDR3 first, then DDR4, whose limits are those of the boards that only take DDR4.
      const half = value === null ? null : i === 0 ? value & 0xffff : i === 2 ? value >>> 16 : 0;
      block.set(o.disp + i, { value: half, at });
    }
  };
  for (let at = start; at < end && at + 12 < d.length;) {
    const begin = at;
    if (d[at] === 0x64 || d[at] === 0xf2 || d[at] === 0xf3) at++;
    const narrow = d[at] === 0x66;
    if (narrow) at++;
    const rex = wide && (d[at]! & 0xf0) === 0x40 ? d[at++]! : 0;
    const op = d[at++]!;
    const size = narrow ? 2 : 4;
    const low = (r: number): number => r | ((rex & 1) << 3);
    const imm = (o: number): number => (narrow ? u16(d, o) : u32(d, o));
    if (op >= 0x40 && op < 0x50) { const r = op & 7; set(r, reg[r] === null ? null : (reg[r]! + (op < 0x48 ? 1 : -1)) >>> 0); continue; }
    if (op >= 0x50 && op < 0x58) { stack.push(reg[low(op & 7)]!); continue; }
    if (op >= 0x58 && op < 0x60) { set(low(op & 7), stack.pop() ?? null); continue; }
    if (op === 0x6a) { stack.push(((d[at]! << 24) >> 24) >>> 0); at += 1; continue; }
    if (op === 0x68) { stack.push(imm(at)); at += size; continue; }
    if (op >= 0xb8 && op < 0xc0) { set(low(op & 7), imm(at)); at += size + ((rex & 8) >> 1); continue; }
    if (op >= 0xb0 && op < 0xb8) { set(op & 3, null); at += 1; continue; }
    if (op >= 0x70 && op < 0x80 || op === 0xeb) { at += 1; continue; }
    if (op === 0x63 && wide) { const o = operand(d, at, rex); at += o.length; set(o.reg, null); continue; }
    if (op === 0xe8 || op === 0xe9) { at += 4; if (op === 0xe8) clobber(); continue; }
    if (op === 0xc3) { forget(); continue; }
    if (op === 0x90 || op === 0xc9 || op === 0x99) { if (op === 0x99) set(2, null); continue; }
    if (op === 0xa5 || op === 0xab) { set(6, null); set(7, null); continue; }
    if (op === 0x0f) {
      const second = d[at++]!;
      if (second >= 0x80 && second < 0x90) { at += 4; continue; }
      const o = operand(d, at, rex);
      at += o.length;
      if (second < 0x90 || second >= 0xa0) set(o.reg, null); else if (o.mod === 3) set(o.base & 3, null);
      continue;
    }
    if (op < 0x40 && (op & 7) >= 4) { if ((op & 7) > 5) { forget(); continue; } at += (op & 7) === 4 ? 1 : size; if (op < 0x38) set(0, null); continue; }
    const o = operand(d, at, rex);
    at += o.length;
    if (op === 0x89) { if (o.mod === 3) set(o.base, reg[o.reg]!); else put(o, rex & 8 ? 8 : size, reg[o.reg]!, begin); continue; }
    if (op === 0x8b) { set(o.reg, o.mod === 3 ? reg[o.base]! : null); continue; }
    if (op === 0xc7) { if (o.mod === 3) set(o.base, imm(at)); else put(o, size, imm(at), begin); at += size; continue; }
    if (op === 0x8d) { const b = o.indexed ? null : reg[o.base]!; set(o.reg, b === null ? null : (b + o.disp) >>> 0); continue; }
    if ((op === 0x33 || op === 0x31 || op === 0x2b || op === 0x29) && o.mod === 3 && o.base === o.reg) { set(o.reg, 0); continue; }
    if (op < 0x40) { if (op < 0x38) { if ((op & 2) !== 0) set(o.reg, null); else if (o.mod === 3) set(o.base, null); } continue; }
    if (op === 0x83 && o.mod === 3 && o.base === 4 && (o.reg === 0 || o.reg === 5)) {
      const words = d[at]! >> (wide ? 3 : 2);
      if (o.reg === 0) stack.length = Math.max(0, stack.length - words); else for (let i = 0; i < words; i++) stack.push(null);
      at += 1;
      continue;
    }
    if ((op === 0x83 || op === 0x81) && o.mod === 3 && (o.reg === 0 || o.reg === 5)) {
      const by = op === 0x81 ? imm(at) : (d[at]! << 24) >> 24;
      const have = reg[o.base]!;
      at += op === 0x81 ? size : 1;
      set(o.base, have === null ? null : (o.reg === 0 ? have + by : have - by) >>> 0);
      continue;
    }
    if (op === 0x69 || op === 0x6b) { at += op === 0x69 ? size : 1; set(o.reg, null); continue; }
    if (op === 0xff && o.reg === 2) { clobber(); continue; }
    if (op === 0xff && o.reg === 6) { stack.push(null); continue; }
    if (op === 0x80 || op === 0x83 || op === 0xc0 || op === 0xc1 || op === 0xc6) { at += 1; if (o.mod === 3 && !(op < 0x84 && o.reg === 7)) set(o.base, null); continue; }
    if (op === 0x81) { at += size; if (o.mod === 3 && o.reg !== 7) set(o.base, null); continue; }
    if (op === 0xf6 && o.reg < 2) { at += 1; continue; }
    if (op === 0xf7 && o.reg < 2) { at += size; continue; }
    if (op === 0x84 || op === 0x85 || op === 0x88) continue;
    if (op === 0x8a || (op >= 0xd0 && op < 0xd4) || op === 0xf6 || op === 0xf7 || op === 0xfe || op === 0xff) { if (o.mod === 3 || op === 0x8a) set(op === 0x8a ? o.reg & 3 : o.base, null); continue; }
    forget();
    at = begin + 1;
  }
  return blocks.values();
}
