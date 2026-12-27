import { FirmwareError } from '@aptio/contracts';

const NC = 510;
const NT = 19;
const NP = 14;
const MAX_CODE = 16;

/** Canonical Huffman code: symbols sorted by code, with the first code and index of every length. */
interface Code { single: number; first: Int32Array; count: Int32Array; start: Int32Array; symbols: Uint16Array }

const fail = (why: string): never => { throw new FirmwareError('lh5', `Compressed data is damaged: ${why}.`); };

function makeCode(lengths: Uint8Array): Code {
  const count = new Int32Array(MAX_CODE + 1);
  for (const l of lengths) if (l > 0) { if (l > MAX_CODE) fail('code length'); count[l]!++; }
  const first = new Int32Array(MAX_CODE + 1);
  const start = new Int32Array(MAX_CODE + 1);
  let code = 0;
  let index = 0;
  for (let l = 1; l <= MAX_CODE; l++) {
    first[l] = code;
    start[l] = index;
    code += count[l]!;
    index += count[l]!;
    if (code > 1 << l) fail('code table');
    code <<= 1;
  }
  const symbols = new Uint16Array(index);
  const next = start.slice();
  lengths.forEach((l, s) => { if (l > 0) symbols[next[l]!++] = s; });
  return { single: -1, first, count, start, symbols };
}

const constant = (symbol: number): Code => ({ single: symbol, first: new Int32Array(0), count: new Int32Array(0), start: new Int32Array(0), symbols: new Uint16Array(0) });

/** LHA method -lh5-: 8 KB window, blocks of static Huffman codes. Used by AMIBIOS 8 for its modules. */
export function decodeLh5(src: Uint8Array, size: number): Uint8Array {
  const out = new Uint8Array(size);
  const end = src.length * 8;
  let pos = 0;
  let at = 0;
  const bit = (): number => {
    // The last code may run a few bits past the end; more than that is damage.
    if (pos >= end + 64) fail('it ends early');
    const b = ((src[pos >> 3] ?? 0) >> (7 - (pos & 7))) & 1;
    pos++;
    return b;
  };
  const bits = (n: number): number => { let v = 0; for (let i = 0; i < n; i++) v = (v << 1) | bit(); return v; };
  const symbol = (c: Code): number => {
    if (c.single >= 0) return c.single;
    let v = 0;
    for (let l = 1; l <= MAX_CODE; l++) {
      v = (v << 1) | bit();
      const k = v - c.first[l]!;
      if (k >= 0 && k < c.count[l]!) return c.symbols[c.start[l]! + k]!;
    }
    return fail('unknown code');
  };
  const readLengths = (max: number, width: number, gapAt: number): Code => {
    const n = bits(width);
    if (n === 0) return constant(bits(width));
    if (n > max) fail('table size');
    const lengths = new Uint8Array(max);
    let i = 0;
    while (i < n) {
      let l = bits(3);
      if (l === 7) while (bit()) if (++l > MAX_CODE) fail('code length');
      lengths[i++] = l;
      if (i === gapAt) i += bits(2);
    }
    return makeCode(lengths);
  };
  const readChars = (outer: Code): Code => {
    const n = bits(9);
    if (n === 0) return constant(bits(9));
    if (n > NC) fail('table size');
    const lengths = new Uint8Array(NC);
    let i = 0;
    while (i < n) {
      const s = symbol(outer);
      if (s === 0) i++;
      else if (s === 1) i += bits(4) + 3;
      else if (s === 2) i += bits(9) + 20;
      else lengths[i++] = s - 2;
    }
    return makeCode(lengths);
  };

  while (at < size) {
    const block = bits(16) || 0x10000;
    const chars = readChars(readLengths(NT, 5, 3));
    const places = readLengths(NP, 4, -1);
    for (let k = 0; k < block && at < size; k++) {
      const c = symbol(chars);
      if (c < 256) { out[at++] = c; continue; }
      const p = symbol(places);
      const distance = (p < 2 ? p : (1 << (p - 1)) + bits(p - 1)) + 1;
      if (distance > at) fail('a copy from before the start');
      for (let n = c - 253; n > 0 && at < size; n--, at++) out[at] = out[at - distance]!;
    }
  }
  return out;
}
