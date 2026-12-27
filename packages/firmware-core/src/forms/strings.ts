import { asciiZ, u16, u24, u32, u8 } from './bytes.ts';

/** One HII string package: one language of one string table. */
export interface StringPackage {
  offset: number;
  length: number;
  language: string;
  /** String id of the language's own name. */
  languageNameId: number;
  strings: Record<number, string>;
  count: number;
  /** Font names declared by EXT2 font blocks. */
  fonts: { fontId: number; size: number; style: number; name: string }[];
  /** Text of the first problem; strings read before it are kept. */
  problem?: string;
}

const MAX_STRING_ID = 0xffff;

/**
 * Structural check of a UEFI 2.x string package header (type 0x04). HdrSize depends on the length of
 * the language code: 46 bytes plus the NUL-terminated code.
 */
export function isStringPackageHeader(d: Uint8Array, p: number, end: number): boolean {
  if (p + 48 > end || d[p + 3] !== 0x04) return false;
  const len = u24(d, p);
  const hdr = u32(d, p + 4);
  if (hdr < 48 || hdr > 46 + 128 || u32(d, p + 8) !== hdr || len <= hdr || p + len > end) return false;
  if (d[p + hdr - 1] !== 0) return false;
  for (let i = p + 46; i < p + hdr - 1; i++) {
    const c = d[i]!;
    const ok = (c >= 0x61 && c <= 0x7a) || (c >= 0x41 && c <= 0x5a) || (c >= 0x30 && c <= 0x39) || c === 0x2d || c === 0x5f || c === 0x3b;
    if (!ok) return false;
  }
  return true;
}

export function parseStringPackage(d: Uint8Array, p: number): StringPackage {
  const length = u24(d, p);
  const end = p + length;
  const out: StringPackage = {
    offset: p, length, language: asciiZ(d, p + 46, p + u32(d, p + 4)), languageNameId: u16(d, p + 44),
    strings: {}, count: 0, fonts: [],
  };
  let id = 1;
  let o = p + u32(d, p + 8);
  let terminated = false;

  const put = (text: string): void => {
    if (id <= MAX_STRING_ID) {
      out.strings[id] = text;
      out.count++;
    }
    id++;
  };
  /** Returns the offset after the terminator, or -1 when there is none. */
  const ucs2 = (at: number): number => {
    let e = at;
    while (e + 1 < end && (d[e]! | d[e + 1]!) !== 0) e += 2;
    if (e + 1 >= end) return -1;
    put(decodeUcs2(d, at, e));
    return e + 2;
  };
  const scsu = (at: number): number => {
    const r = decodeScsu(d, at, end);
    if (!r) return -1;
    put(r.text);
    return r.next;
  };

  while (o < end) {
    const type = d[o]!;
    if (type === 0x00) { terminated = true; o++; break; }
    if (id > MAX_STRING_ID) { out.problem = 'more than 65535 strings'; break; }
    let next = -1;
    switch (type) {
      case 0x10: next = scsu(o + 1); break;
      case 0x11: next = scsu(o + 2); break;
      case 0x14: next = ucs2(o + 1); break;
      case 0x15: next = ucs2(o + 2); break;
      case 0x12: case 0x13: case 0x16: case 0x17: {
        let at = o + 1 + (type & 1);
        if (at + 2 > end) break;
        let n = u16(d, at);
        at += 2;
        while (n-- > 0 && at >= 0) at = type < 0x14 ? scsu(at) : ucs2(at);
        next = at;
        break;
      }
      case 0x20: {
        if (o + 3 > end) break;
        put(out.strings[u16(d, o + 1)] ?? '');
        next = o + 3;
        break;
      }
      case 0x21: if (o + 3 <= end) { id += u16(d, o + 1); next = o + 3; } break;
      case 0x22: if (o + 2 <= end) { id += u8(d, o + 1); next = o + 2; } break;
      // Length of the EXT blocks covers the whole block including its header (UEFI 2.10, 33.3.6.2).
      case 0x30: { const l = u8(d, o + 2); if (l >= 3) next = o + l; break; }
      case 0x31: {
        const l = u16(d, o + 2);
        if (l < 4) break;
        next = o + l;
        if (u8(d, o + 1) === 0x40 && l >= 11 && next <= end) {
          let e = o + 11;
          while (e + 1 < next && (d[e]! | d[e + 1]!) !== 0) e += 2;
          out.fonts.push({ fontId: u8(d, o + 4), size: u16(d, o + 5), style: u32(d, o + 7), name: decodeUcs2(d, o + 11, e) });
        }
        break;
      }
      case 0x32: { const l = u32(d, o + 2); if (l >= 6) next = o + l; break; }
      default: break;
    }
    if (next < 0 || next > end) {
      out.problem = `bad string block 0x${type.toString(16).padStart(2, '0')} at 0x${o.toString(16)} (next id ${id})`;
      break;
    }
    o = next;
  }
  if (!terminated && !out.problem) out.problem = 'string blocks have no end mark';
  return out;
}

function decodeUcs2(d: Uint8Array, from: number, to: number): string {
  let s = '';
  for (let i = from; i + 1 < to; i += 2) s += String.fromCharCode(d[i]! | (d[i + 1]! << 8));
  return s;
}

const SCSU_STATIC = [0x0000, 0x0080, 0x0100, 0x0300, 0x2000, 0x2080, 0x2100, 0x3000];
const SCSU_INITIAL = [0x0080, 0x00c0, 0x0400, 0x0600, 0x0900, 0x3040, 0x30a0, 0xff00];
const SCSU_SPECIAL: Record<number, number> = {
  0xf9: 0x00c0, 0xfa: 0x0250, 0xfb: 0x0370, 0xfc: 0x0530, 0xfd: 0x3040, 0xfe: 0x30a0, 0xff: 0xff60,
};

function scsuWindow(b: number, fallback: number): number {
  if (b >= 0x01 && b <= 0x67) return b * 0x80;
  if (b >= 0x68 && b <= 0xa7) return b * 0x80 + 0xac00;
  return SCSU_SPECIAL[b] ?? fallback;
}

/** Standard Compression Scheme for Unicode (UTS #6). Null when the text has no terminator. */
export function decodeScsu(d: Uint8Array, from: number, end: number): { text: string; next: number } | null {
  const win = SCSU_INITIAL.slice();
  let active = 0;
  let unicode = false;
  let text = '';
  let i = from;
  const code = (c: number): void => { text += c > 0xffff ? String.fromCodePoint(Math.min(c, 0x10ffff)) : String.fromCharCode(c); };
  while (i < end) {
    const b = d[i]!;
    if (unicode) {
      if (b >= 0xe0 && b <= 0xe7) { active = b - 0xe0; unicode = false; i++; }
      else if (b >= 0xe8 && b <= 0xef) { active = b - 0xe8; win[active] = scsuWindow(u8(d, i + 1), win[active]!); unicode = false; i += 2; }
      else if (b === 0xf0) { code((u8(d, i + 1) << 8) | u8(d, i + 2)); i += 3; }
      else if (b === 0xf1) { const h = u8(d, i + 1); const l = u8(d, i + 2); active = h >> 5; win[active] = 0x10000 + (((h & 0x1f) << 8) | l) * 0x80; unicode = false; i += 3; }
      else {
        const c = (b << 8) | u8(d, i + 1);
        i += 2;
        if (c === 0) return { text, next: i };
        code(c);
      }
      continue;
    }
    if (b === 0x00) return { text, next: i + 1 };
    if (b >= 0x80) { code(win[active]! + b - 0x80); i++; }
    else if (b >= 0x20 || b === 0x09 || b === 0x0a || b === 0x0d) { code(b); i++; }
    else if (b <= 0x08) {
      const c = u8(d, i + 1);
      code(c >= 0x80 ? win[b - 1]! + c - 0x80 : SCSU_STATIC[b - 1]! + c);
      i += 2;
    } else if (b === 0x0b) { const h = u8(d, i + 1); const l = u8(d, i + 2); active = h >> 5; win[active] = 0x10000 + (((h & 0x1f) << 8) | l) * 0x80; i += 3; }
    else if (b === 0x0e) { code((u8(d, i + 1) << 8) | u8(d, i + 2)); i += 3; }
    else if (b === 0x0f) { unicode = true; i++; }
    else if (b >= 0x10 && b <= 0x17) { active = b - 0x10; i++; }
    else if (b >= 0x18) { active = b - 0x18; win[active] = scsuWindow(u8(d, i + 1), win[active]!); i += 2; }
    else { i++; }
  }
  return null;
}
