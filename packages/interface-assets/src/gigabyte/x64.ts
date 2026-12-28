import type { ByteReader } from '../common/index.ts';
import { rvaToOffset } from './pe.ts';
import type { PeImage } from './pe.ts';

/**
 * Constant tracking over one compiled x86-64 function, for reading layout constants out of code.
 * Static reading only: no firmware instruction runs, no call is entered (except when a caller asks to
 * step into a helper of the same file), no memory or hardware state is modelled. Registers and stack
 * slots hold a number, a symbol, or "unknown", and everything not understood becomes "unknown".
 */

export type Value = number | null | Sym;
export type Sym =
  | { k: 'arg'; n: number }
  | { k: 'sp'; off: number }
  /** Address inside the file. */
  | { k: 'addr'; rva: number }
  /** Value of a global variable. */
  | { k: 'global'; rva: number }
  | { k: 'member'; of: Value; disp: number }
  /** An unknown number times a constant. */
  | { k: 'mul'; by: number }
  | { k: 'ret'; call: CallEvent };

export interface CallEvent {
  at: number;
  /** RVA of a direct call. */
  target: number | null;
  /** Call through a function table: which global holds the table, and the offset in it. */
  table: { global: number; disp: number } | null;
  args: [Value, Value, Value, Value];
  /** Fifth and later arguments, and what a pointer into the stack points to. */
  stack: (index: number) => Value;
  word: (pointer: Value, byteOffset: number) => Value;
}
export interface StoreEvent { at: number; base: Value; disp: number; value: Value }
/** `cond` is the x86 condition number of the first instruction that uses the result: 3 is >=, 4 is ==. */
export interface CompareEvent { at: number; of: Value; to: number; cond: number | null }
export interface Trace { start: number; calls: CallEvent[]; stores: StoreEvent[]; compares: CompareEvent[] }

export interface TraceOptions {
  /** Known argument values (rcx, rdx, r8, r9). Compares on them then decide the branches. */
  args?: [Value, Value, Value, Value];
  /** Read in address order and ignore jumps. */
  linear?: boolean;
  /** Result of a call when the caller knows the function. */
  result?: (c: CallEvent, write: (pointer: Value, value: number) => void) => Value | undefined;
  /** Function to continue in, when a call should be entered. */
  enter?: (c: CallEvent) => { start: number; end: number } | null;
  budget: { left: number };
}

interface Insn {
  len: number; op: number; opsize: number; w: boolean;
  reg: number; mod: number; rm: number; base: number; index: number; scale: number; disp: number; rip: boolean;
  imm: number; big: boolean; rep: boolean;
}

const NO_MODRM = (op: number): boolean =>
  op < 0x100
    ? ((op & 0xc7) === 0x04 || (op & 0xc7) === 0x05 || (op & 0xc7) === 0x06 || (op & 0xc7) === 0x07) && op < 0x40
      || (op >= 0x50 && op <= 0x5f) || op === 0x68 || op === 0x6a || (op >= 0x6c && op <= 0x7f)
      || (op >= 0x90 && op <= 0xbf) || op === 0xc2 || op === 0xc3 || (op >= 0xc8 && op <= 0xcf) || (op >= 0xd4 && op <= 0xd7)
      || (op >= 0xe0 && op <= 0xf5) || (op >= 0xf8 && op <= 0xfd)
    : (op >= 0x180 && op <= 0x18f) || (op >= 0x105 && op <= 0x10b) || (op >= 0x130 && op <= 0x137) || (op >= 0x1c8 && op <= 0x1cf)
      || op === 0x177 || op === 0x1a0 || op === 0x1a1 || op === 0x1a2 || op === 0x1a8 || op === 0x1a9 || op === 0x1aa;

/** Length and operands of one instruction, or null when it does not fit in the data. */
export function decode(r: ByteReader, at: number): Insn | null {
  let o = at;
  let rex = 0;
  let opsize = 4;
  let rep = false;
  const end = Math.min(r.length, at + 15);
  for (; o < end; o++) {
    const b = r.u8(o);
    if (b === 0x66) opsize = 2;
    else if (b === 0xf2 || b === 0xf3) rep = true;
    else if (b !== 0x2e && b !== 0x36 && b !== 0x3e && b !== 0x26 && b !== 0x64 && b !== 0x65 && b !== 0xf0) break;
  }
  if (o < end && (r.u8(o) & 0xf0) === 0x40) rex = r.u8(o++);
  if (o >= end) return null;
  let op = r.u8(o++);
  if (op === 0x0f) {
    if (o >= end) return null;
    op = 0x100 | r.u8(o++);
    if (op === 0x138 || op === 0x13a) {
      if (o >= end) return null;
      o++;
    }
  }
  const w = (rex & 8) !== 0;
  if (w) opsize = 8;
  const out: Insn = { len: 0, op, opsize, w, reg: -1, mod: -1, rm: -1, base: -1, index: -1, scale: 1, disp: 0, rip: false, imm: 0, big: false, rep };
  let group = -1;
  if (!NO_MODRM(op)) {
    if (o >= end) return null;
    const m = r.u8(o++);
    group = (m >> 3) & 7;
    out.mod = m >> 6;
    out.reg = group | ((rex & 4) << 1);
    const low = m & 7;
    let dispSize = out.mod === 1 ? 1 : out.mod === 2 ? 4 : 0;
    if (out.mod === 3) out.rm = low | ((rex & 1) << 3);
    else if (low === 4) {
      if (o >= end) return null;
      const s = r.u8(o++);
      const index = ((s >> 3) & 7) | ((rex & 2) << 2);
      out.index = index === 4 ? -1 : index;
      out.scale = 1 << (s >> 6);
      if ((s & 7) === 5 && out.mod === 0) dispSize = 4;
      else out.base = (s & 7) | ((rex & 1) << 3);
    } else if (low === 5 && out.mod === 0) { out.rip = true; dispSize = 4; }
    else out.base = low | ((rex & 1) << 3);
    if (!r.has(o, dispSize)) return null;
    if (dispSize === 1) out.disp = (r.u8(o) << 24) >> 24;
    else if (dispSize === 4) out.disp = r.i32(o);
    o += dispSize;
  }
  const word = opsize === 2 ? 2 : 4;
  let size = 0;
  if (op < 0x40 && (op & 7) === 4) size = 1;
  else if (op < 0x40 && (op & 7) === 5) size = word;
  else if (op === 0x68 || op === 0x69 || op === 0x81 || op === 0xc7 || op === 0xa9) size = word;
  else if (op === 0x6a || op === 0x6b || op === 0x80 || op === 0x83 || op === 0xc0 || op === 0xc1 || op === 0xc6 || op === 0xa8
    || (op >= 0x70 && op <= 0x7f) || (op >= 0xb0 && op <= 0xb7) || op === 0xeb || (op >= 0xe0 && op <= 0xe7) || op === 0xcd) size = 1;
  else if (op >= 0xb8 && op <= 0xbf) size = w ? 8 : word;
  else if (op === 0xe8 || op === 0xe9 || (op >= 0x180 && op <= 0x18f)) size = 4;
  else if (op === 0xc2) size = 2;
  else if (op >= 0xa0 && op <= 0xa3) size = 8;
  else if (op === 0xf6 && group < 2) size = 1;
  else if (op === 0xf7 && group < 2) size = word;
  else if (op === 0x13a || op === 0x170 || op === 0x171 || op === 0x172 || op === 0x173 || op === 0x1a4 || op === 0x1ac
    || op === 0x1ba || op === 0x1c2 || op === 0x1c4 || op === 0x1c5 || op === 0x1c6) size = 1;
  if (!r.has(o, size)) return null;
  if (size === 1) out.imm = (r.u8(o) << 24) >> 24;
  else if (size === 2) out.imm = r.i16(o);
  else if (size === 4) out.imm = r.i32(o);
  else if (size === 8) { out.imm = r.i32(o); out.big = r.i32(o + 4) !== 0; }
  out.len = o + size - at;
  return out.len > 15 ? null : out;
}

const VOLATILE = [0, 1, 2, 8, 9, 10, 11];
const MAX_STEPS = 20_000;

/**
 * Functions of the code section in address order. The exception table is cleared in these files, so the
 * starts come from direct calls, from code addresses in data and in LEA instructions, and from the 0xCC
 * padding. A start is aligned to 4 and follows padding, a return or a jump. The end is the next start.
 */
export function listFunctions(r: ByteReader, pe: PeImage, max = 16384): { start: number; end: number }[] {
  const text = pe.sections.find((s) => pe.entryRva >= s.rva && pe.entryRva - s.rva < s.size);
  if (!text) return [];
  const d = r.data;
  const lo = text.offset;
  const hi = Math.min(text.offset + text.size, lo + 0x400000, r.length);
  const closed = (o: number): boolean => d[o - 1] === 0xc3 || (o - 5 >= lo && d[o - 5] === 0xe9) || (o - 2 >= lo && d[o - 2] === 0xeb);
  const fits = (o: number): boolean => o >= lo && o < hi && (o - lo) % 4 === 0 && (o === lo || d[o - 1] === 0xcc || closed(o)) && d[o] !== 0xcc;
  const starts = new Set<number>();
  for (let o = lo; o < hi; o++) {
    const b = d[o]!;
    if (b === 0xe8 && o + 5 <= hi) {
      const to = o + 5 + r.i32(o + 1);
      if (fits(to)) starts.add(to);
    } else if (b === 0x8d && o + 6 <= hi && (d[o + 1]! & 0xc7) === 5) {
      const to = o + 6 + r.i32(o + 2);
      if (fits(to)) starts.add(to);
    } else if (b === 0xcc && closed(o)) {
      let to = o;
      while (to < hi && d[to] === 0xcc) to++;
      if (fits(to)) starts.add(to);
    }
  }
  for (const s of pe.sections) {
    if (s === text) continue;
    const last = Math.min(s.offset + s.size, s.offset + 0x80000, r.length);
    for (let o = s.offset; o + 8 <= last; o += 8) {
      const v = r.u64(o);
      if (v !== null && v >= text.rva && v - text.rva < hi - lo && fits(lo + v - text.rva)) starts.add(lo + v - text.rva);
    }
  }
  const sorted = [...starts].sort((p, q) => p - q).slice(0, max);
  return sorted.map((o, i) => ({ start: o - lo + text.rva, end: (sorted[i + 1] ?? hi) - lo + text.rva }));
}

export function traceFunction(r: ByteReader, pe: PeImage, fn: { start: number; end: number }, options: TraceOptions): Trace {
  const trace: Trace = { start: fn.start, calls: [], stores: [], compares: [] };
  let regs: Value[] = new Array<Value>(16).fill(null);
  const init: Value[] = options.args ?? [{ k: 'arg', n: 0 }, { k: 'arg', n: 1 }, { k: 'arg', n: 2 }, { k: 'arg', n: 3 }];
  regs[1] = init[0]!; regs[2] = init[1]!; regs[8] = init[2]!; regs[9] = init[3]!;
  regs[4] = { k: 'sp', off: 0 };
  let xmm: (Value[] | null)[] = new Array<Value[] | null>(16).fill(null);
  /** Stack contents in 16-bit pieces. A symbol fills its first piece; the others are unknown. */
  let mem = new Map<number, Value>();
  let flags: { a: Value; b: Value; reg: number } | null = null;
  let compared: CompareEvent | null = null;

  const write = (off: number, size: number, v: Value): void => {
    for (let i = 0; i < size; i += 2) {
      mem.set(off + i, typeof v === 'number' ? (i < 4 ? (v >>> (8 * i)) & 0xffff : v < 0 ? 0xffff : 0) : i === 0 ? v : null);
    }
  };
  const read = (off: number, size: number): Value => {
    const first = mem.get(off) ?? null;
    if (size === 2 || typeof first !== 'number') return first;
    const second = mem.get(off + 2) ?? null;
    return typeof second === 'number' ? first | (second << 16) : null;
  };
  const address = (i: Insn, next: number): Value => {
    if (i.rip) return { k: 'addr', rva: next + i.disp };
    if (i.base < 0) return null;
    const base = regs[i.base]!;
    if (i.index >= 0) {
      const index = regs[i.index]!;
      if (typeof base === 'number' && typeof index === 'number') return (base + index * i.scale + i.disp) | 0;
      if (i.base === i.index && i.disp === 0) return { k: 'mul', by: 1 + i.scale };
      return null;
    }
    if (typeof base === 'number') return (base + i.disp) | 0;
    if (base?.k === 'sp') return { k: 'sp', off: base.off + i.disp };
    if (base?.k === 'addr') return { k: 'addr', rva: base.rva + i.disp };
    return i.disp === 0 ? base : null;
  };
  const load = (i: Insn, next: number, size: number): Value => {
    if (i.mod === 3) return size < 2 ? null : regs[i.rm]!;
    const to = address(i, next);
    if (to !== null && typeof to !== 'number') {
      if (to.k === 'sp') return size < 2 ? null : read(to.off, size);
      if (to.k === 'addr') return { k: 'global', rva: to.rva };
    }
    if (i.base >= 0 && i.index < 0) return { k: 'member', of: regs[i.base]!, disp: i.disp };
    return null;
  };
  const store = (i: Insn, at: number, next: number, size: number, v: Value): void => {
    const to = address(i, next);
    if (to !== null && typeof to !== 'number' && to.k === 'sp') { if (size > 1) write(to.off, size, v); return; }
    if (to !== null && typeof to !== 'number' && to.k === 'addr') trace.stores.push({ at, base: { k: 'addr', rva: to.rva }, disp: 0, value: v });
    else if (i.base >= 0 && i.index < 0) trace.stores.push({ at, base: regs[i.base]!, disp: i.disp, value: v });
  };
  const word = (p: Value, byteOffset: number): Value =>
    p !== null && typeof p !== 'number' && p.k === 'sp' ? read(p.off + byteOffset, 2) : null;

  const makeCall = (at: number, target: number | null, table: CallEvent['table']): CallEvent => {
    const sp = regs[4]!;
    const base = sp !== null && typeof sp !== 'number' && sp.k === 'sp' ? sp.off : null;
    const kept = new Map(mem);
    const slot = (off: number, size: number): Value => {
      const a = kept.get(off) ?? null;
      if (size === 2 || typeof a !== 'number') return a;
      const b = kept.get(off + 2) ?? null;
      // Callers fill 16-bit arguments with a 16-bit store, which leaves the upper half unknown.
      return typeof b === 'number' ? a | (b << 16) : a;
    };
    return {
      at, target, table, args: [regs[1]!, regs[2]!, regs[8]!, regs[9]!],
      stack: (n) => (base === null ? null : slot(base + 0x20 + 8 * n, 4)),
      word: (p, o) => (p !== null && typeof p !== 'number' && p.k === 'sp' ? slot(p.off + o, 2) : null),
    };
  };

  let pc = fn.start;
  let range = fn;
  let depth = 0;
  const seen = new Set<number>();
  /** Branches not taken, each with the state at the branch. Every address is read once. */
  const open: { to: number; regs: Value[]; xmm: (Value[] | null)[]; mem: Map<number, Value> }[] = [];
  const resume = (): boolean => {
    for (let p = open.pop(); p; p = open.pop()) {
      if (seen.has(p.to)) continue;
      ({ regs, xmm, mem } = p);
      pc = p.to;
      flags = null;
      return true;
    }
    return false;
  };
  for (let step = 0; step < MAX_STEPS; step++) {
    if (--options.budget.left < 0) break;
    const off = pc < range.end && !seen.has(pc) ? rvaToOffset(pe, pc) : null;
    const i = off === null ? null : decode(r, off);
    if (off === null || !i) {
      if (resume()) continue;
      break;
    }
    seen.add(pc);
    const at = pc;
    const next = pc + i.len;
    pc = next;
    const { op } = i;
    const size = i.opsize;
    const set = (reg: number, v: Value): void => { regs[reg] = v; };
    if (compared && ((op >= 0x70 && op <= 0x7f) || (op >= 0x180 && op <= 0x19f))) {
      compared.cond ??= op & 15;
      compared = null;
    }
    const jump = (to: number): void => { pc = to >= range.start && to < range.end ? to : range.end; };

    if (op === 0x8b) set(i.reg, load(i, next, size));
    else if (op === 0x89) {
      if (i.mod === 3) set(i.rm, regs[i.reg]!);
      else store(i, at, next, size, regs[i.reg]!);
    } else if (op === 0xc7) {
      if (i.mod === 3) set(i.rm, i.imm);
      else store(i, at, next, size, i.imm);
    } else if (op >= 0xb8 && op <= 0xbf) {
      // The register number of these opcodes sits in the opcode itself; REX.B is re-read here.
      const prefix = r.u8(off + (r.u8(off) === 0x66 ? 1 : 0));
      set((op & 7) | ((prefix & 0xf0) === 0x40 && (prefix & 1) ? 8 : 0), i.big ? null : i.imm);
    } else if (op === 0x8d) set(i.reg, address(i, next));
    else if (op === 0x63) set(i.reg, load(i, next, 4));
    else if (op === 0x1b7) {
      const v = load(i, next, 2);
      set(i.reg, typeof v === 'number' ? v & 0xffff : v);
    } else if ((op === 0x33 || op === 0x31 || op === 0x2b || op === 0x29) && i.mod === 3 && i.reg === i.rm) {
      set(i.rm, 0);
      flags = { a: 0, b: 0, reg: -1 };
    } else if (op === 0x03 || op === 0x2b || op === 0x01 || op === 0x29) {
      const into = op === 0x03 || op === 0x2b;
      const a = into ? regs[i.reg]! : load(i, next, size);
      const b = into ? load(i, next, size) : regs[i.reg]!;
      const minus = op === 0x2b || op === 0x29;
      const v = typeof a === 'number' && typeof b === 'number' ? (minus ? a - b : a + b) | 0 : null;
      if (minus) flags = { a, b, reg: -1 }; else flags = null;
      if (into) set(i.reg, v);
      else if (i.mod === 3) set(i.rm, v);
      else store(i, at, next, size, v);
    } else if (op === 0x83 || op === 0x81 || (op < 0x40 && (op & 7) === 5)) {
      // 05, 2D, 3D and so on are the short forms for EAX.
      if (op < 0x40) Object.assign(i, { reg: op >> 3, mod: 3, rm: 0 });
      const kind = i.reg & 7;
      const a = load(i, next, size);
      if (kind === 7) {
        compared = { at, of: a, to: i.imm, cond: null };
        trace.compares.push(compared);
        flags = { a, b: i.imm, reg: i.mod === 3 ? i.rm : -1 };
      } else {
        let v: Value = null;
        // `and x, 0` and `or x, -1` are how size-optimised code writes a constant.
        if ((kind === 4 && i.imm === 0) || (kind === 1 && i.imm === -1)) v = i.imm;
        else if (typeof a === 'number') v = kind === 0 ? (a + i.imm) | 0 : kind === 5 ? (a - i.imm) | 0 : kind === 4 ? a & i.imm : kind === 1 ? a | i.imm : null;
        else if (a !== null && a.k === 'sp' && (kind === 0 || kind === 5)) v = { k: 'sp', off: a.off + (kind === 0 ? i.imm : -i.imm) };
        flags = kind === 5 ? { a, b: i.imm, reg: -1 } : null;
        if (i.mod === 3) set(i.rm, v);
        else store(i, at, next, size, v);
      }
    } else if (op === 0x3b || op === 0x39) {
      const m = load(i, next, size);
      flags = op === 0x3b ? { a: regs[i.reg]!, b: m, reg: i.reg } : { a: m, b: regs[i.reg]!, reg: i.mod === 3 ? i.rm : -1 };
      const constant = regs[i.reg]!;
      if (op === 0x39 && i.mod !== 3 && typeof constant === 'number') trace.compares.push(compared = { at, of: m, to: constant, cond: null });
    } else if (op === 0x85) {
      flags = i.mod === 3 && i.reg === i.rm ? { a: regs[i.reg]!, b: 0, reg: i.reg } : null;
    } else if (op === 0x38 || op === 0x3a || op === 0x80 || op === 0x84 || op === 0xa8 || op === 0x3c || op === 0xf6) {
      flags = null;
      if (op === 0x80 && i.mod === 3 && (i.reg & 7) !== 7) set(i.rm, null);
    } else if (op === 0xc1) {
      const a = i.mod === 3 ? regs[i.rm]! : null;
      const n = i.imm & 31;
      const kind = i.reg & 7;
      let v: Value = null;
      if (typeof a === 'number') v = kind === 4 ? a << n : kind === 5 ? (a >>> n) | 0 : kind === 7 ? a >> n : null;
      else if (kind === 4) v = { k: 'mul', by: (a !== null && a.k === 'mul' ? a.by : 1) * 2 ** n };
      if (i.mod === 3) set(i.rm, v);
      flags = null;
    } else if (op >= 0x50 && op <= 0x5f) {
      const sp: Value = regs[4]!;
      const delta = op < 0x58 ? -8 : 8;
      const known = sp !== null && typeof sp !== 'number' && sp.k === 'sp';
      if (op < 0x58) { if (known) write(sp.off - 8, 8, null); }
      else set((op & 7) | (r.u8(off) === 0x41 ? 8 : 0), null);
      if (known) regs[4] = { k: 'sp', off: sp.off + delta };
    } else if (op === 0x110 || op === 0x128 || op === 0x16f) {
      let v: Value[] | null = null;
      const from = i.mod === 3 ? null : address(i, next);
      if (from !== null && typeof from !== 'number') {
        const at16 = from.k === 'addr' ? rvaToOffset(pe, from.rva) : null;
        if (from.k === 'sp') v = Array.from({ length: 8 }, (_, n) => mem.get(from.off + 2 * n) ?? null);
        else if (at16 !== null && r.has(at16, 16)) v = Array.from({ length: 8 }, (_, n) => r.u16(at16 + 2 * n));
      } else if (i.mod === 3) v = xmm[i.rm] ?? null;
      xmm[i.reg] = v;
    } else if (op === 0x111 || op === 0x129 || op === 0x17f) {
      const to = i.mod === 3 ? null : address(i, next);
      if (i.mod === 3) xmm[i.rm] = xmm[i.reg] ?? null;
      else if (to !== null && typeof to !== 'number' && to.k === 'sp') for (let n = 0; n < 8; n++) mem.set(to.off + 2 * n, xmm[i.reg]?.[n] ?? null);
    } else if (op === 0xeb || op === 0xe9) {
      const to = next + i.imm;
      // A jump out of the function is a call in tail position.
      if (op === 0xe9 && (to < range.start || to >= range.end)) trace.calls.push(makeCall(at, to, null));
      if (!options.linear) jump(to);
      flags = null;
    } else if ((op >= 0x70 && op <= 0x7f) || (op >= 0x180 && op <= 0x18f)) {
      const cond = op & 15;
      const f: { a: Value; b: Value; reg: number } | null = flags;
      if (options.args && f && typeof f.a === 'number' && typeof f.b === 'number') {
        if (taken(cond, f.a, f.b)) jump(next + i.imm);
      } else if (!options.linear && !options.args && open.length < 512) {
        const to = next + i.imm;
        if (to >= range.start && to < range.end && !seen.has(to)) open.push({ to, regs: [...regs], xmm: [...xmm], mem: new Map(mem) });
      }
      if (cond === 5 && f && f.reg >= 0 && typeof f.b === 'number' && typeof f.a !== 'number') {
        // Behind a "not equal" jump that is not taken, the register holds the compared number.
        regs[f.reg] = f.b;
      }
    } else if (op === 0xe8 || (op === 0xff && (i.reg & 7) === 2)) {
      let target: number | null = null;
      let table: CallEvent['table'] = null;
      if (op === 0xe8) target = next + i.imm;
      else {
        const v = load(i, next, 8);
        if (v !== null && typeof v !== 'number' && v.k === 'member' && v.of !== null && typeof v.of !== 'number' && v.of.k === 'global') {
          table = { global: v.of.rva, disp: v.disp };
        }
      }
      const c = makeCall(at, target, table);
      trace.calls.push(c);
      const into = options.enter?.(c) ?? null;
      if (into !== null && depth < 3 && !seen.has(into.start)) {
        depth++;
        range = into;
        pc = into.start;
        const sp: Value = regs[4]!;
        if (sp !== null && typeof sp !== 'number' && sp.k === 'sp') regs[4] = { k: 'sp', off: sp.off - 8 };
        continue;
      }
      const known = options.result?.(c, (p, v) => { if (p !== null && typeof p !== 'number' && p.k === 'sp') write(p.off, 4, v); });
      if (known === undefined) for (const a of c.args) if (a !== null && typeof a !== 'number' && a.k === 'sp') write(a.off, 32, null);
      for (const v of VOLATILE) regs[v] = null;
      regs[0] = known === undefined ? { k: 'ret', call: c } : known;
      flags = null;
    } else if (op === 0xc3 || op === 0xcc || op === 0xc2 || (op === 0xff && (i.reg & 7) === 4)) {
      // Nothing behind the return of an entered function is of interest.
      if (depth > 0) break;
      if (options.args) break;
      if (!options.linear) pc = range.end;
    } else if (op === 0xff && ((i.reg & 7) < 2)) {
      if (i.mod === 3) { const a = regs[i.rm]!; set(i.rm, typeof a === 'number' ? (a + ((i.reg & 7) === 0 ? 1 : -1)) | 0 : null); }
      flags = null;
    } else if (op === 0x99) set(2, null);
    else if (op === 0xf7) { if (i.mod === 3 && (i.reg & 7) < 4 && (i.reg & 7) > 1) set(i.rm, null); else if ((i.reg & 7) > 3) { set(0, null); set(2, null); } flags = null; }
    else if (op === 0x88 || op === 0xc6 || (op >= 0x90 && op <= 0x98) || (op >= 0x110 && op <= 0x11f)) { /* no register changes that matter */ }
    else if (op >= 0xb0 && op <= 0xb7) set(op & 7, null);
    else if (op === 0xaa || op === 0xab || op === 0xa4 || op === 0xa5) { set(1, null); set(7, null); set(6, null); }
    else {
      if (i.reg >= 0) set(i.reg, null);
      if (i.mod === 3) set(i.rm, null);
      if (op < 0x40 && (op & 7) === 4) set(0, null);
      flags = null;
    }
  }
  return trace;
}

function taken(cond: number, a: number, b: number): boolean {
  const ua = a >>> 0;
  const ub = b >>> 0;
  switch (cond) {
    case 2: return ua < ub;
    case 3: return ua >= ub;
    case 4: return a === b;
    case 5: return a !== b;
    case 6: return ua <= ub;
    case 7: return ua > ub;
    case 8: return a - b < 0;
    case 9: return a - b >= 0;
    case 12: return a < b;
    case 13: return a >= b;
    case 14: return a <= b;
    case 15: return a > b;
    default: return false;
  }
}
