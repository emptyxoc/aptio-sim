/** Bounds-checked helpers for untrusted bytes. Out-of-range reads return -1 or null, never throw. */

export function u16(b: Uint8Array, o: number): number {
  return o >= 0 && o + 2 <= b.length ? b[o]! | (b[o + 1]! << 8) : -1;
}

export function u32(b: Uint8Array, o: number): number {
  return o >= 0 && o + 4 <= b.length
    ? (b[o]! | (b[o + 1]! << 8) | (b[o + 2]! << 16) | (b[o + 3]! << 24)) >>> 0
    : -1;
}

const HEX: string[] = Array.from({ length: 256 }, (_, i) => i.toString(16).padStart(2, '0').toUpperCase());

export function guidAt(b: Uint8Array, o: number): string | null {
  if (o < 0 || o + 16 > b.length) return null;
  const h = (i: number): string => HEX[b[o + i]!]!;
  return `${h(3)}${h(2)}${h(1)}${h(0)}-${h(5)}${h(4)}-${h(7)}${h(6)}-${h(8)}${h(9)}-${h(10)}${h(11)}${h(12)}${h(13)}${h(14)}${h(15)}`;
}

export function guidBytes(guid: string): Uint8Array {
  const hex = guid.replace(/-/g, '');
  const raw = Array.from({ length: 16 }, (_, i) => parseInt(hex.slice(i * 2, i * 2 + 2), 16));
  const order = [3, 2, 1, 0, 5, 4, 7, 6, 8, 9, 10, 11, 12, 13, 14, 15];
  return Uint8Array.from(order, (i) => raw[i]!);
}

export function latin1(text: string): Uint8Array {
  return Uint8Array.from(text, (c) => c.charCodeAt(0) & 0xff);
}

export function indexOfBytes(hay: Uint8Array, needle: Uint8Array, from = 0, end = hay.length): number {
  const last = Math.min(end, hay.length) - needle.length;
  const first = needle[0];
  if (first === undefined) return -1;
  let i = Math.max(0, from);
  while (i <= last) {
    i = hay.indexOf(first, i);
    if (i < 0 || i > last) return -1;
    let k = 1;
    while (k < needle.length && hay[i + k] === needle[k]) k++;
    if (k === needle.length) return i;
    i++;
  }
  return -1;
}

export function indexOfText(hay: Uint8Array, text: string, from = 0, end = hay.length): number {
  return indexOfBytes(hay, latin1(text), from, end);
}

export function findAll(hay: Uint8Array, needle: Uint8Array, max: number): number[] {
  const out: number[] = [];
  let i = -1;
  while (out.length < max && (i = indexOfBytes(hay, needle, i + 1)) >= 0) out.push(i);
  return out;
}

/** Printable ASCII up to the first other byte. */
export function asciiAt(b: Uint8Array, o: number, max: number): string {
  let s = '';
  for (let i = o; i >= 0 && i < b.length && i < o + max; i++) {
    const c = b[i]!;
    if (c < 0x20 || c > 0x7e) break;
    s += String.fromCharCode(c);
  }
  return s;
}

export function isFilled(b: Uint8Array, value: number): boolean {
  for (let i = 0; i < b.length; i++) if (b[i] !== value) return false;
  return true;
}

/** Shannon entropy in bits per byte. */
export function entropy(b: Uint8Array): number {
  if (b.length === 0) return 0;
  const n = new Uint32Array(256);
  for (let i = 0; i < b.length; i++) n[b[i]!]!++;
  let e = 0;
  for (let i = 0; i < 256; i++) {
    const p = n[i]! / b.length;
    if (p > 0) e -= p * Math.log2(p);
  }
  return e;
}

/** Share of 64 KB blocks that look random, sampled evenly over the file. */
export function randomShare(b: Uint8Array): number {
  const size = 0x10000;
  const blocks = Math.floor(b.length / size);
  if (blocks === 0) return entropy(b) > 7.8 ? 1 : 0;
  const take = Math.min(blocks, 64);
  let random = 0;
  for (let k = 0; k < take; k++) {
    const o = Math.floor((k * blocks) / take) * size;
    if (entropy(b.subarray(o, o + size)) > 7.98) random++;
  }
  return random / take;
}

export function hexSize(n: number): string {
  return `${n.toString(16).toUpperCase()}h`;
}

export function mb(n: number): string {
  return n >= 0x100000 ? `${Math.round((n / 0x100000) * 10) / 10} MB` : `${Math.round(n / 1024)} KB`;
}
