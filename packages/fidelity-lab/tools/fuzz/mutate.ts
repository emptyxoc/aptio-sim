import { zipSync } from 'fflate';

export interface Rng {
  /** Whole number from 0 to n-1. */
  int(n: number): number;
  pick<T>(list: readonly T[]): T;
  chance(p: number): boolean;
}

/** Same seed, target and case number always give the same input, on every machine. */
export function rngFor(...parts: (string | number)[]): Rng {
  let h = 0x811c9dc5;
  for (const c of parts.join(':')) h = Math.imul(h ^ c.charCodeAt(0), 0x01000193) >>> 0;
  let s = h;
  const next = (): number => {
    s = (s + 0x6d2b79f5) >>> 0;
    let t = Math.imul(s ^ (s >>> 15), 1 | s);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
  const int = (n: number): number => Math.floor(next() * n);
  return { int, pick: (list) => list[int(list.length)]!, chance: (p) => next() < p };
}

/** Headers of formats the parsers look for. Spliced in anywhere. */
const MAGICS = [
  '_FVH', 'NVAR', '$FID', '$SGN$', '_AMIPFAT', 'AMIPFAT', 'PK\x03\x04', 'PK\x01\x02', 'PK\x05\x06', 'PK\x06\x06', 'MZ', 'PE\0\0',
  '\x89PNG\r\n\x1a\n', 'IHDR', 'IDAT', 'BM', 'GIF89a', '\xff\xd8\xff\xe0', '\xff\xc0', 'OTTO', 'true', '\x00\x01\x00\x00', 'glyf', 'cmap', 'HII',
  '\x5a\xa5\xf0\x0f', '$RES', 'RES', '\x29\x02', '\x0a\x82', '\x5f\x15', 'AMIBIOSC',
];

const latin1 = (s: string): Uint8Array => Uint8Array.from(s, (c) => c.charCodeAt(0));

function splice(bytes: Uint8Array, at: number, remove: number, insert: Uint8Array): Uint8Array {
  const out = new Uint8Array(bytes.length - remove + insert.length);
  out.set(bytes.subarray(0, at));
  out.set(insert, at);
  out.set(bytes.subarray(at + remove), at + insert.length);
  return out;
}

function store(bytes: Uint8Array, at: number, width: number, value: number, big: boolean): void {
  for (let i = 0; i < width; i++) {
    const place = big ? width - 1 - i : i;
    if (at + place < bytes.length) bytes[at + place] = Math.floor(value / 2 ** (8 * i)) & 255;
  }
}

function load(bytes: Uint8Array, at: number, width: number, big: boolean): number {
  let v = 0;
  for (let i = 0; i < width; i++) v = v * 256 + bytes[at + (big ? i : width - 1 - i)]!;
  return v;
}

/** Finds a field whose value could be a size, count or offset in this file and gives it a hostile value. */
function attackSize(bytes: Uint8Array, r: Rng): string {
  if (bytes.length < 8) return 'size: too short';
  const width = r.pick([1, 2, 3, 4, 4, 8]);
  const big = r.chance(0.15);
  let at = 0;
  for (let i = 0; i < 40; i++) {
    at = r.chance(0.5) ? r.int(Math.min(bytes.length - width, 0x400)) : r.int(bytes.length - width);
    if (width >= 2 && r.chance(0.7)) at -= at % 2;
    const v = load(bytes, at, width, big);
    if (v > 0 && v <= bytes.length * 2) break;
  }
  const old = load(bytes, at, width, big);
  const max = 2 ** (8 * width) - 1;
  const rest = bytes.length - at;
  const value = Math.max(0, Math.min(max, r.pick([
    0, 1, 2, 3, 4, old - 1, old + 1, old * 2, old * 0x100, bytes.length, bytes.length - 1, bytes.length + 1, rest, rest - 1, rest + 1, at,
    max, max - 1, Math.floor(max / 2), Math.floor(max / 2) + 1, 0x7fffffff, 0x80000000, 0xfffffff0, 0x10000000, 0xffff,
  ])));
  store(bytes, at, width, value, big);
  return `size: ${width}-byte field at 0x${at.toString(16)} from ${old} to ${value}`;
}

export function mutate(input: Uint8Array, others: readonly Uint8Array[], r: Rng, maxSize: number): { bytes: Uint8Array; steps: string[] } {
  let bytes: Uint8Array = input.slice();
  const steps: string[] = [];
  const count = 1 + r.int(r.chance(0.2) ? 12 : 4);
  for (let n = 0; n < count; n++) {
    const len = bytes.length;
    const near = (): number => (r.chance(0.4) ? r.int(Math.min(len, 0x200) + 1) : r.int(len + 1));
    switch (r.int(12)) {
      case 0: { const cut = near(); bytes = bytes.slice(0, cut); steps.push(`truncate to ${cut}`); break; }
      case 1: {
        const flips = 1 + r.int(32);
        for (let i = 0; i < flips && len; i++) bytes[Math.min(len - 1, near())]! ^= 1 << r.int(8);
        steps.push(`${flips} bit flips`); break;
      }
      case 2: case 3: case 4: case 5: steps.push(attackSize(bytes, r)); break;
      case 6: {
        const at = near(); const size = Math.min(len - at, 1 + r.int(64)); const v = r.pick([0, 0xff, 0x7f, 0x80, 0x29, 0x82, r.int(256)]);
        bytes.fill(v, at, at + size); steps.push(`fill ${size} at ${at} with ${v}`); break;
      }
      case 7: {
        const magic = latin1(r.pick(MAGICS)); const at = near();
        bytes = splice(bytes, at, r.chance(0.7) ? Math.min(magic.length, len - at) : 0, magic); steps.push(`magic at ${at}`); break;
      }
      case 8: {
        const other = r.pick(others); const from = r.int(other.length + 1); const size = Math.min(other.length - from, 1 + r.int(r.chance(0.3) ? 0x10000 : 0x200));
        const at = near();
        bytes = splice(bytes, at, r.chance(0.5) ? Math.min(size, len - at) : 0, other.subarray(from, from + size)); steps.push(`splice ${size} at ${at}`); break;
      }
      case 9: { const at = near(); const size = Math.min(len - at, 1 + r.int(0x100)); bytes = splice(bytes, at, size, new Uint8Array(0)); steps.push(`remove ${size} at ${at}`); break; }
      case 10: {
        const at = near(); const size = Math.min(len - at, 1 + r.int(0x400)); const times = 1 + r.int(r.chance(0.2) ? 400 : 6);
        const chunk = bytes.slice(at, at + size); const repeated = new Uint8Array(size * times);
        for (let i = 0; i < times; i++) repeated.set(chunk, i * size);
        bytes = splice(bytes, at, 0, repeated); steps.push(`repeat ${size} at ${at}, ${times} times`); break;
      }
      default: {
        // A field that points back into the data already read: loops and self-reference.
        if (len < 8) break;
        const at = r.int(len - 4); store(bytes, at, 4, r.int(at + 1), false); steps.push(`back reference at ${at}`);
      }
    }
    if (bytes.length > maxSize) bytes = bytes.slice(0, maxSize);
  }
  return { bytes, steps };
}

/** ZIP files inside ZIP files, bombs, and archives with thousands of entries. */
export function hostileZip(content: Uint8Array, r: Rng): { bytes: Uint8Array; steps: string[] } {
  switch (r.int(5)) {
    case 0: {
      const depth = 2 + r.int(40); let bytes: Uint8Array = content;
      for (let i = 0; i < depth; i++) bytes = zipSync({ [`level${i}.bin`]: bytes }, { level: 0 });
      return { bytes, steps: [`${depth} nested ZIP files`] };
    }
    case 1: { const size = (1 + r.int(48)) << 20; return { bytes: zipSync({ 'bomb.rom': new Uint8Array(size) }), steps: [`ZIP bomb, ${size} zero bytes`] }; }
    case 2: {
      const files: Record<string, Uint8Array> = {}; const n = 100 + r.int(3000);
      for (let i = 0; i < n; i++) files[`f${i}`] = new Uint8Array(4);
      return { bytes: zipSync(files, { level: 0 }), steps: [`ZIP with ${n} entries`] };
    }
    case 3: {
      let bytes: Uint8Array = zipSync({ 'a.rom': new Uint8Array(16 << 20), 'b.rom': new Uint8Array(16 << 20) });
      const depth = 1 + r.int(4);
      for (let i = 0; i < depth; i++) bytes = zipSync({ 'x.zip': bytes, 'y.zip': bytes }, { level: 0 });
      return { bytes, steps: [`branching ZIP bomb, depth ${depth}`] };
    }
    default: {
      const names = ['', '/', '..\\..\\x.rom', '__proto__', 'constructor', 'a\0b.rom', '\u202egpj.rom', 'x'.repeat(5000)];
      return { bytes: zipSync(Object.fromEntries(names.map((n) => [n, content]))), steps: ['ZIP with hostile names'] };
    }
  }
}
