import { findAll, latin1, u16, u32 } from '../containers/bytes.ts';
import { UNUSED } from './setup.ts';

/**
 * What can be read from handler code without running it. Only fixed instruction patterns are recognised, and a
 * handler that does anything else keeps its item visible and its list unknown.
 */

/** The far call that reads a setting: `mov ax, token; call far`. By far the most frequent such pair. */
export function findReadSetting(b: Uint8Array): number {
  const seen = new Map<number, number>();
  for (let i = 0; i + 8 <= b.length; i++) {
    if (b[i] !== 0xb8 || b[i + 3] !== 0x9a) continue;
    const target = u32(b, i + 4);
    seen.set(target, (seen.get(target) ?? 0) + 1);
  }
  let best = -1;
  let count = 7;
  for (const [target, n] of seen) if (n > count) { best = target; count = n; }
  return best;
}

/** `equal`: hidden while the setting has the value; otherwise hidden while it has another one. */
export interface CodeRule { token: number; value: number; equal: boolean; /** Hidden for each of these instead. */ values?: number[] }

const HIDDEN_LIST = 0x04;
/** C000h for submenus and lines; lines that wait for a setting give 4000h. */
const HIDDEN_LINE = 0x4000;
const MAX_STEPS = 48;

/**
 * Follows straight code from `at` to its return and gives the constant in AX (lines, submenus) or AH (options).
 * Null as soon as anything but saved registers, constants and jumps comes up.
 */
function returned(b: Uint8Array, at: number, wide: boolean): number | null {
  let value: number | null = null;
  for (let n = 0; n < MAX_STEPS; n++) {
    const op = b[at];
    if (op === undefined) return null;
    if (op === 0xcb || op === 0xca) return value;
    if (op >= 0x58 && op <= 0x5f && op !== 0x58 || op === 0x07 || op === 0x1f || op === 0x90 || op === 0xf8) at++;
    else if (op === 0x66 && b[at + 1] === 0x61 || op === 0x66 && b[at + 1]! >= 0x59 && b[at + 1]! <= 0x5f) at += 2;
    else if (op === 0xb8) { value = wide ? u16(b, at + 1) : b[at + 2] ?? null; at += 3; }
    else if (op === 0xb4) { if (!wide) value = b[at + 1] ?? null; at += 2; }
    else if (op >= 0xbb && op <= 0xbf) at += 3;
    // mov dx, cs
    else if (op === 0x8c && b[at + 1] === 0xca) at += 2;
    else if ((op === 0x33 || op === 0x31) && b[at + 1] === 0xc0) { value = 0; at += 2; }
    else if (op === 0xeb) at += 2 + ((b[at + 1]! << 24) >> 24);
    else if (op === 0xe9) at = (at + 3 + u16(b, at + 1)) & 0xffff;
    else return null;
  }
  return null;
}

/**
 * True when every way through the code from `at` ends in "hidden". Both sides of a jump are followed; calls only
 * change AX. Null as soon as one way cannot be read.
 */
function endsHidden(b: Uint8Array, start: number, wide: boolean): boolean | null {
  const open: [at: number, value: number | null][] = [[start, null]];
  const seen = new Set<string>();
  let ends = 0;
  for (let n = 0; open.length > 0; n++) {
    if (n > 400) return null;
    let [at, value] = open.pop()!;
    if (seen.has(`${at}:${value}`)) continue;
    seen.add(`${at}:${value}`);
    const op = b[at];
    const near = (o: number): number => ((b[o]! << 24) >> 24);
    if (op === undefined) return null;
    if (op === 0xcb) {
      if (value === null || (value & (wide ? HIDDEN_LINE : HIDDEN_LIST << 8)) === 0) return value === null ? null : false;
      ends++;
      continue;
    }
    if (op >= 0x70 && op <= 0x7f) { open.push([at + 2 + near(at + 1), value]); at += 2; }
    else if (op === 0xeb) at += 2 + near(at + 1);
    else if (op === 0xe9) at = (at + 3 + u16(b, at + 1)) & 0xffff;
    else if (op >= 0x50 && op <= 0x5f && op !== 0x58 || op === 0x0e || op === 0x06 || op === 0x07 || op === 0x1e || op === 0x1f) at++;
    else if (op === 0xb8) { value = u16(b, at + 1); at += 3; }
    else if (op === 0xb4) { value = b[at + 1]! << 8; at += 2; }
    else if (op === 0x33 && b[at + 1] === 0xc0) { value = 0; at += 2; }
    // xor bx, bx; mov dx, cs
    else if (op === 0x33 && b[at + 1] === 0xdb || op === 0x8c && b[at + 1] === 0xca || op === 0x3c) at += 2;
    else if (op >= 0xbb && op <= 0xbf || op === 0x3d) at += 3;
    else if (op === 0x9a) { value = null; at += 5; }
    else if (op === 0xe8) { value = null; at += 3; }
    else return null;
    open.push([at, value]);
  }
  return ends > 0;
}

/**
 * The usual start of a handler: save registers, read one setting, compare it with a constant, jump. When exactly
 * one of the two ways ends in the constant for "hidden", that is the item's condition.
 */
export function hiddenRule(b: Uint8Array, entry: number, readSetting: number, wide: boolean, forks = 0): CodeRule | null {
  let at = entry;
  let token = -1;
  let first = false;
  const hidden = (v: number | null): boolean => v !== null && (v & (wide ? HIDDEN_LINE : HIDDEN_LIST)) !== 0;
  for (let n = 0; n < MAX_STEPS; n++) {
    const op = b[at];
    if (op === undefined) return null;
    if (op >= 0x50 && op <= 0x5f || op === 0x1e || op === 0x06 || op === 0x1f || op === 0x07) at++;
    else if (op === 0x66 && b[at + 1]! >= 0x50 && b[at + 1]! <= 0x61) at += 2;
    // push word [bp + n]
    else if (op === 0xff && b[at + 1] === 0x76) at += 3;
    // mov ax, [bp]; cmp ax, 0; je: the same question about function 0
    else if (op === 0x8b && b[at + 1] === 0x46 && b[at + 2] === 0 && token < 0) {
      at += 3;
      if (b[at] === 0x3d && u16(b, at + 1) === 0 || b[at] === 0x83 && b[at + 1] === 0xf8 && b[at + 2] === 0) at += 3;
      else return null;
      if (b[at] === 0x74) at += 2 + ((b[at + 1]! << 24) >> 24);
      else if (b[at] === 0x0f && b[at + 1] === 0x84) at = (at + 4 + u16(b, at + 2)) & 0xffff;
      else return null;
    }
    // A called part answers with the carry flag. Its answer is not known, so both ways have to agree.
    else if ((op === 0x72 || op === 0x73) && token < 0) {
      if (forks >= 3) return null;
      const one = hiddenRule(b, at + 2, readSetting, wide, forks + 1);
      const two = hiddenRule(b, at + 2 + ((b[at + 1]! << 24) >> 24), readSetting, wide, forks + 1);
      return one && two && one.token === two.token && one.value === two.value && one.equal === two.equal && one.values?.join() === two.values?.join() ? one : null;
    }
    else if (op === 0x8b && b[at + 1] === 0xec) at += 2;
    else if (op === 0x83 && b[at + 1] === 0xc5) at += 3;
    else if (op === 0xc5 && b[at + 1] === 0x76) at += 3;
    // `cmp word [bp], 0; je`: function 0 asks whether the line is shown.
    else if (op === 0x83 && b[at + 1] === 0x7e && b[at + 3] === 0 && b[at + 4] === 0x74) at += 6 + ((b[at + 5]! << 24) >> 24);
    else if (op === 0xe8) at += 3;
    else if (op === 0xeb) at += 2 + ((b[at + 1]! << 24) >> 24);
    else if (op === 0xe9) at = (at + 3 + u16(b, at + 1)) & 0xffff;
    else if (op === 0xb8 && b[at + 3] === 0x9a && u32(b, at + 4) === readSetting) { token = u16(b, at + 1); at += 8; }
    // Two settings: `mov bl, al`, the second one, `mov ah, bl`. The start-up code sets the first one, so only the second counts.
    else if (op === 0x8a && b[at + 1] === 0xd8 && token >= 0 && !first) { first = true; token = -1; at += 2; }
    else if (op === 0x8a && b[at + 1] === 0xe3 && first) at += 2;
    else if (op === 0x80 && b[at + 1] === 0xfc && first && b[at + 3] === 0x74 && hidden(returned(b, at + 5 + ((b[at + 4]! << 24) >> 24), wide))) at += 5;
    else if ((op === 0x3c || op === 0x3d || op === 0x83 && b[at + 1] === 0xf8 || op === 0x74 || op === 0x75) && token >= 0) {
      // The reading call sets the zero flag for the value 0.
      const value = op === 0x3c ? b[at + 1]! : op === 0x3d ? u16(b, at + 1) : op === 0x83 ? b[at + 2]! : 0;
      if (op === 0x3c && b[at + 2] === 0x74 && b[at + 4] === 0x3c && b[at + 6] === 0x74) {
        const values: number[] = [];
        for (let k = 0; k < 32 && b[at] === 0x3c && b[at + 2] === 0x74; k++, at += 4) if (endsHidden(b, at + 4 + ((b[at + 3]! << 24) >> 24), wide)) values.push(b[at + 1]!);
        return values.length > 0 ? { token, value: values[0]!, equal: true, values } : null;
      }
      at += op === 0x3c ? 2 : op === 0x3d || op === 0x83 ? 3 : 0;
      while (b[at]! >= 0x58 && b[at]! <= 0x5f || b[at] === 0x1f || b[at] === 0x07 || b[at] === 0x66 && b[at + 1] === 0x61) at += b[at] === 0x66 ? 2 : 1;
      // `mov ax, 0; je +; mov ax, C000h`: a move does not change the flags.
      let before: number | null = null;
      if (b[at] === 0xb8) { before = u16(b, at + 1); at += 3; }
      const jump = b[at];
      if (jump !== 0x74 && jump !== 0x75) return null;
      const far = at + 2 + ((b[at + 1]! << 24) >> 24);
      const end = (from: number): number | null => returned(b, from, wide) ?? before ?? (endsHidden(b, from, wide) ? (wide ? HIDDEN_LINE : HIDDEN_LIST) : null);
      const taken = end(far);
      const straight = end(at + 2);
      if (hidden(taken) === hidden(straight)) return null;
      return { token, value, equal: hidden(taken) === (jump === 0x74) };
    } else return null;
  }
  return null;
}

/** An option made in code: a string id, or a text of its own. */
export type CodeOption = number | string | null;

const MAX_OPTIONS = 256;
const HANDLER_BYTES = 0x140;

/** cp437 text up to a zero, printable only. */
function textAt(b: Uint8Array, at: number): string | null {
  let s = '';
  for (let i = at; i < at + 64; i++) {
    const c = b[i];
    if (c === undefined || (c !== 0 && (c < 0x20 || c > 0x7e))) return null;
    if (c === 0) return s;
    s += String.fromCharCode(c);
  }
  return null;
}

/** Count and string ids, as the lists in the question table. */
function idList(b: Uint8Array, at: number, isId: (id: number) => boolean): CodeOption[] | null {
  const n = b[at] ?? 0;
  if (n < 2 || n > 128 || at + 1 + n * 2 > b.length) return null;
  const out: CodeOption[] = [];
  for (let i = 0; i < n; i++) {
    const id = u16(b, at + 1 + i * 2);
    if (id !== UNUSED && !isId(id)) return null;
    out.push(id === UNUSED ? null : id);
  }
  return out.some((o) => o !== null) ? out : null;
}

/** Word count, then five bytes each: 1 = address of a text, else a string id. */
function mixedList(b: Uint8Array, at: number, isId: (id: number) => boolean): CodeOption[] | null {
  const n = u16(b, at);
  if (n < 2 || n > MAX_OPTIONS || at + 2 + n * 5 > b.length) return null;
  const out: CodeOption[] = [];
  for (let i = 0; i < n; i++) {
    const o = at + 2 + i * 5;
    const flag = b[o]!;
    const v = u32(b, o + 1);
    if (flag === 1) {
      const text = v < b.length ? textAt(b, v) : null;
      if (text === null) return null;
      out.push(text);
    } else if ((flag === 0 || flag === 2) && (v & 0xffff) === UNUSED) out.push(null);
    else if ((flag === 0 || flag === 2) && v > 0 && v < 0x10000 && isId(v)) out.push(v);
    else return null;
  }
  return out;
}

/** Word count, then the address of each text. */
function pointerList(b: Uint8Array, at: number): CodeOption[] | null {
  const n = u16(b, at);
  if (n < 2 || n > MAX_OPTIONS || at + 2 + n * 4 > b.length) return null;
  const out: CodeOption[] = [];
  for (let i = 0; i < n; i++) {
    const v = u32(b, at + 2 + i * 4);
    const text = v > 0 && v < b.length ? textAt(b, v) : null;
    if (text === null) return null;
    out.push(text);
  }
  return out;
}

/** A CBh that belongs to an address, a short jump or a move, as in `mov cs:[92CBh], al`, `jne -35h` and `mov cx, bx`. */
function inAddress(b: Uint8Array, at: number): boolean {
  const before = b[at - 1]!;
  if ((before === 0x74 || before === 0x75) && b[at - 2] !== 0xb4 && b[at - 2] !== 0xb0) return true;
  if (before === 0x8a || before === 0x8b) return true;
  return (before >= 0xa0 && before <= 0xa3) || ((before & 0xc7) === 0x06 && [0x8a, 0x88, 0x8b, 0x89, 0x80, 0xc6, 0xc7].includes(b[at - 2]!));
}

/** Last bytes of restored registers. Elsewhere C3h is an operand, as in `mov al, bl`. */
const AFTER_POP = new Set([0x07, 0x1f, 0x58, 0x59, 0x5a, 0x5b, 0x5c, 0x5d, 0x5e, 0x5f, 0x61, 0x9d, 0xa1, 0xa9]);

/** Direct code of a handler: up to its return, and the pieces it jumps to or, with `calls`, calls near by. */
function pieces(b: Uint8Array, entry: number, calls: boolean): [number, number][] {
  const out: [number, number][] = [];
  const open = [entry];
  const seen = new Set<number>();
  while (open.length > 0 && out.length < 12) {
    const from = open.shift()!;
    if (seen.has(from) || from >= b.length) continue;
    seen.add(from);
    let end = from;
    const limit = Math.min(b.length - 3, from + HANDLER_BYTES);
    while (end < limit && !(b[end] === 0xcb && !inAddress(b, end)) && !(from !== entry && calls && b[end] === 0xc3 && AFTER_POP.has(b[end - 1]!))) {
      if (b[end] === 0xe9) { open.push((end + 3 + u16(b, end + 1)) & 0xffff); end += 2; }
      else if (b[end] === 0xeb) open.push(end + 2 + ((b[end + 1]! << 24) >> 24));
      else if (b[end] === 0xe8) {
        // call, restored registers, return: the common part does everything
        let after = end + 3;
        while (b[after]! >= 0x58 && b[after]! <= 0x5f) after++;
        if (calls && from === entry && b[after] === 0xcb) open.push((end + 3 + u16(b, end + 1)) & 0xffff);
        end += 2;
      }
      end++;
    }
    out.push([from, end]);
  }
  return out;
}

/** Lists whose address the handler loads as a constant, in the order they appear. `calls`: a short handler leaves that to a common part. */
export const codeLists = (b: Uint8Array, entry: number, isId: (id: number) => boolean, calls: boolean): CodeOption[][] => listsIn(b, pieces(b, entry, calls), isId);

function listsIn(b: Uint8Array, code: [number, number][], isId: (id: number) => boolean): CodeOption[][] {
  const out: CodeOption[][] = [];
  const seen = new Set<number>();
  for (const [from, end] of code) {
    for (let i = from; i < end; i++) {
      const op = b[i]!;
      // mov cx|bx|bp|si|di, or mov eax with a 16-bit value
      const wide = op === 0xb8 && b[i - 1] === 0x66 && u16(b, i + 3) === 0;
      if (!wide && (op < 0xb9 || op > 0xbf || op === 0xba || op === 0xbc)) continue;
      const at = u16(b, i + 1);
      if (at < 0x100 || seen.has(at)) continue;
      seen.add(at);
      const list = mixedList(b, at, isId) ?? pointerList(b, at) ?? idList(b, at, isId);
      if (list) out.push(withMemorySpeeds(b, list, [from, end]));
    }
  }
  return out;
}

/**
 * ASUS builds the texts of memory speeds at start-up into blank ones: a record {table, texts, end, count} in the
 * handler's reach, whose table holds the speed at the standard base clock (800, 1066, ... with string 85h or so behind).
 */
function withMemorySpeeds(b: Uint8Array, list: CodeOption[], [from, end]: [number, number]): CodeOption[] {
  const blank = list.filter((o) => typeof o === 'string' && o.trim() === '').length;
  if (blank < 2) return list;
  for (let i = from; i < end; i++) {
    if (b[i] !== 0xbb) continue;
    const record = u16(b, i + 1);
    const table = u16(b, record);
    if (u16(b, record + 6) !== blank || table < 0) continue;
    const speeds = Array.from({ length: blank }, (_, k) => u16(b, table + k * 4));
    if (!speeds.every((v, k) => v >= 400 && v <= 4000 && (k === 0 || v > speeds[k - 1]!))) continue;
    let k = 0;
    return list.map((o) => (typeof o === 'string' && o.trim() === '' ? `DDR3-${speeds[k++]!}MHz` : o));
  }
  return list;
}

/** A list without its text addresses: null for a string id, else the address. */
function textPlaces(b: Uint8Array, at: number): (number | null)[] {
  return Array.from({ length: u16(b, at) }, (_, i) => (b[at + 2 + i * 5] === 1 ? u32(b, at + 3 + i * 5) : null));
}

/**
 * Memory speeds of boards with a front side bus. The handler has one list for each strap and fills their blank texts with
 * bus clock * a / b: `mov bx, records; cmp bx, end`, each record {pairs a b, texts of 13 bytes, results, count}, one for each strap (b).
 * Gives the list whose strap is `bus`, with the speeds at that clock.
 */
export function busSpeeds(b: Uint8Array, entry: number, isId: (id: number) => boolean, bus: number): CodeOption[] | null {
  const end = Math.min(b.length - 8, entry + HANDLER_BYTES);
  const speeds = new Map<number, { speed: number; strap: number }>();
  for (let i = entry; i < end && speeds.size === 0; i++) {
    if (b[i] !== 0xbb || b[i + 3] !== 0x81 || b[i + 4] !== 0xfb) continue;
    const from = u16(b, i + 1);
    const to = u16(b, i + 5);
    if (to <= from || to - from > 64 || (to - from) % 8 !== 0 || to > b.length) continue;
    for (let r = from; r < to; r += 8) {
      const [pairs, texts, count] = [u16(b, r), u16(b, r + 2), u16(b, r + 6)];
      if (count < 1 || count > 16) return null;
      for (let k = 0; k < count; k++) {
        const over = u16(b, pairs + k * 4);
        const strap = u16(b, pairs + k * 4 + 2);
        if (over < 400 || over > 4000 || strap < 100 || strap > 500) return null;
        speeds.set(texts + k * 13, { speed: Math.round(bus * over / strap), strap });
      }
    }
  }
  let best: { list: CodeOption[]; own: number } | null = null;
  for (let i = entry; i < end && speeds.size > 0; i++) {
    const at = b[i] === 0xbb ? u16(b, i + 1) : 0;
    const list = at >= 0x100 ? mixedList(b, at, isId) : null;
    if (!list) continue;
    const places = textPlaces(b, at);
    const own = places.filter((p) => p !== null && Math.abs((speeds.get(p)?.strap ?? 0) - bus) <= 1).length;
    if (own > (best?.own ?? 0)) best = { own, list: list.map((o, k) => { const s = speeds.get(places[k] ?? -1); return s ? `DDR3-${s.speed}MHz` : o; }) };
  }
  return best?.list ?? null;
}

/** The switch that hides an alarm field: at the end of the common part, `mov ax, token; call read; mov ah, 0; jne; mov ah, 4`. */
export function alarmRule(b: Uint8Array, entry: number, readSetting: number): CodeRule | null {
  if (b[entry] !== 0x68 || b[entry + 3] !== 0x68 || b[entry + 6] !== 0xe8) return null;
  const common = (entry + 9 + u16(b, entry + 7)) & 0xffff;
  for (let i = common; i < common + 0x90 && i + 14 <= b.length; i++) {
    if (b[i] === 0xb8 && b[i + 3] === 0x9a && u32(b, i + 4) === readSetting && b[i + 8] === 0xb4 && b[i + 9] === 0 && b[i + 10] === 0x75 && b[i + 11] === 2 && b[i + 12] === 0xb4 && b[i + 13] === HIDDEN_LIST) return { token: u16(b, i + 1), value: 0, equal: true };
  }
  return null;
}

/** An alarm field in a common part: `push token; push range; call`, then two digits, and for the day a word instead of 0. */
export function alarmList(b: Uint8Array, entry: number, token: number): string[] | null {
  if (b[entry] !== 0x68 || u16(b, entry + 1) !== token || b[entry + 3] !== 0x68 || b[entry + 6] !== 0xe8) return null;
  const common = (entry + 9 + u16(b, entry + 7)) & 0xffff;
  const [low, high] = [b[entry + 4]!, b[entry + 5]!];
  const words = dayList(b, common);
  if (!words || low !== 0 || high < 1 || high > 99) return null;
  let day = -1;
  for (let i = common; i < common + 0x80 && i + 3 < b.length; i++) if (b[i] === 0x3d && b[i + 3] === 0x75) { day = u16(b, i + 1); break; }
  return Array.from({ length: high + 1 }, (_, n) => (n === 0 && token === day ? words[0]! : String(n).padStart(2, '0')));
}

/** The day of a wake-up alarm: a word for 0, else the value in two digits (`aam; or ax, 3030h`). */
export function dayList(b: Uint8Array, entry: number): string[] | null {
  for (let i = entry; i < entry + 0x80 && i + 5 < b.length && !(b[i] === 0xcb && !inAddress(b, i)); i++) {
    if (b[i] !== 0xd4 || b[i + 1] !== 0x0a || b[i + 2] !== 0x0d || b[i + 3] !== 0x30 || b[i + 4] !== 0x30) continue;
    for (let k = i - 1; k > entry; k--) {
      const word = b[k] === 0xbe ? textAt(b, u16(b, k + 1)) : null;
      if (word) return [word, ...Array.from({ length: 31 }, (_, d) => String(d + 1).padStart(2, '0'))];
    }
  }
  return null;
}

/** `cs:` colour tables of the setup program: which theme, then widget, state mask and VGA attribute. */
export function readAttributes(ui: Uint8Array): { widget: number; state: number; attribute: number }[] {
  // movzx di, byte cs:[theme]; shl di, 1; add di, list; mov di, cs:[di]
  for (const at of findAll(ui, Uint8Array.of(0x2e, 0x0f, 0xb6, 0x3e), 64)) {
    if (ui[at + 6] !== 0xd1 || ui[at + 7] !== 0xe7 || ui[at + 8] !== 0x81 || ui[at + 9] !== 0xc7) continue;
    const theme = ui[u16(ui, at + 4)] ?? 0;
    let o = u16(ui, u16(ui, at + 10) + theme * 2);
    const out: { widget: number; state: number; attribute: number }[] = [];
    for (let n = 0; n < 32 && o >= 0 && ui[o]; n++, o += 4) {
      const list = u16(ui, o + 2);
      for (let k = 0; k < ui[o + 1]! && k < 8; k++) out.push({ widget: ui[o]!, state: ui[list + k * 2] ?? 0, attribute: ui[list + k * 2 + 1] ?? 0 });
    }
    if (out.length > 0) return out;
  }
  return [];
}

/**
 * Colour of a line made by code. The setup calls the handler with function 8; `mov cl, attribute; mov ax, 55AAh` is the
 * answer, and a handler that does not know the function leaves the line in the colour of its class.
 */
export function lineColour(b: Uint8Array, entry: number): number | null {
  for (let i = entry; i < entry + 0x40 && i + 6 < b.length && b[i] !== 0xcb; i++) {
    const long = b[i] === 0x3d && u16(b, i + 1) === 8;
    if (!long && !(b[i] === 0x83 && b[i + 1] === 0xf8 && b[i + 2] === 8)) continue;
    let at = i + 3;
    if (b[at] === 0x74) at += 2 + ((b[at + 1]! << 24) >> 24);
    else if (b[at] === 0x0f && b[at + 1] === 0x84) at = (at + 4 + u16(b, at + 2)) & 0xffff;
    else continue;
    if (b[at] === 0xb1 && b[at + 2] === 0xb8 && u16(b, at + 3) === 0x55aa) return b[at + 1]!;
  }
  return null;
}

/** Version numbers that stand as constants in the handler of their line: "01.0D", "2.24.5-13.4". */
export function versionText(b: Uint8Array, entry: number): string | null {
  if (b[entry] !== 0xb8 || b[entry + 3] !== 0xe9 && b[entry + 3] !== 0xeb) return null;
  let at = u16(b, entry + 1);
  let out = '';
  for (let n = 0; n < 12 && b[at] === 0xb8; n++) {
    const v = u16(b, at + 1);
    at += 3;
    // mov bx, ax; mov al, bh; shr al, 4: four digits with a dot in the middle
    if (n === 0 && b[at] === 0x8b && b[at + 1] === 0xd8 && b[at + 2] === 0x8a && b[at + 3] === 0xc7 && b[at + 4] === 0xc0) {
      const s = v.toString(16).toUpperCase().padStart(4, '0');
      return `${s.slice(0, 2)}.${s.slice(2)}`;
    }
    // call number; mov byte es:[edi], next; inc edi
    if (b[at] !== 0xe8 || b[at + 3] !== 0x67 || b[at + 4] !== 0x26 || b[at + 5] !== 0xc6 || b[at + 6] !== 0x07) return null;
    const next = b[at + 7]!;
    out += v.toString(16);
    if (next === 0) return out;
    if (next !== 0x2e && next !== 0x2d) return null;
    out += String.fromCharCode(next);
    at += 10;
  }
  return null;
}
