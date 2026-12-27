/** Little-endian reads. Callers check ranges first; out-of-range bytes read as 0, never throw. */

export function u8(d: Uint8Array, o: number): number {
  return d[o] ?? 0;
}

export function u16(d: Uint8Array, o: number): number {
  return (d[o] ?? 0) | ((d[o + 1] ?? 0) << 8);
}

export function u24(d: Uint8Array, o: number): number {
  return (d[o] ?? 0) | ((d[o + 1] ?? 0) << 8) | ((d[o + 2] ?? 0) << 16);
}

export function u32(d: Uint8Array, o: number): number {
  return ((d[o] ?? 0) | ((d[o + 1] ?? 0) << 8) | ((d[o + 2] ?? 0) << 16) | ((d[o + 3] ?? 0) << 24)) >>> 0;
}

/** Contract rule for 64-bit values: a plain number when exact, else a decimal string. */
export function u64(d: Uint8Array, o: number): number | string {
  return bigToValue((BigInt(u32(d, o + 4)) << 32n) | BigInt(u32(d, o)));
}

export function i64(d: Uint8Array, o: number): number | string {
  return bigToValue(BigInt.asIntN(64, (BigInt(u32(d, o + 4)) << 32n) | BigInt(u32(d, o))));
}

function bigToValue(v: bigint): number | string {
  const n = Number(v);
  return Number.isSafeInteger(n) ? n : v.toString();
}

const HEX: string[] = Array.from({ length: 256 }, (_, i) => i.toString(16).toUpperCase().padStart(2, '0'));

export function hex(d: Uint8Array, start: number, end: number): string {
  let s = '';
  for (let i = start; i < end && i < d.length; i++) s += HEX[d[i]!]!;
  return s;
}

export function guidAt(d: Uint8Array, o: number): string {
  const h = (i: number): string => HEX[d[o + i] ?? 0]!;
  return `${h(3)}${h(2)}${h(1)}${h(0)}-${h(5)}${h(4)}-${h(7)}${h(6)}-${h(8)}${h(9)}-${h(10)}${h(11)}${h(12)}${h(13)}${h(14)}${h(15)}`;
}

/** NUL-terminated 8-bit text inside [o, end). */
export function asciiZ(d: Uint8Array, o: number, end: number): string {
  let s = '';
  for (let i = o; i < end && i < d.length; i++) {
    const c = d[i]!;
    if (c === 0) break;
    s += String.fromCharCode(c);
  }
  return s;
}
