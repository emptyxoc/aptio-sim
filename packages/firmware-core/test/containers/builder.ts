/** Small synthetic firmware files. No vendor data. */
import { deflateSync } from 'fflate';
import { guidBytes, latin1 } from '../../src/containers/bytes.ts';
import { crc32 } from '../../src/containers/zip.ts';

export function put16(b: Uint8Array, o: number, v: number): void { b[o] = v & 255; b[o + 1] = (v >> 8) & 255; }
export function put32(b: Uint8Array, o: number, v: number): void { put16(b, o, v & 0xffff); put16(b, o + 2, v >>> 16); }
export function putText(b: Uint8Array, o: number, text: string): void { b.set(latin1(text), o); }
export function join(...parts: Uint8Array[]): Uint8Array {
  const out = new Uint8Array(parts.reduce((n, p) => n + p.length, 0));
  let o = 0;
  for (const p of parts) { out.set(p, o); o += p.length; }
  return out;
}

/** Repeatable random numbers, so a failure can be reproduced. */
export function random(seed: number): () => number {
  let s = seed >>> 0;
  return () => {
    s = (s + 0x6d2b79f5) >>> 0;
    let t = Math.imul(s ^ (s >>> 15), 1 | s);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 0x100000000;
  };
}

export function noise(size: number, seed = 1): Uint8Array {
  const next = random(seed);
  return Uint8Array.from({ length: size }, () => Math.floor(next() * 256));
}

export function firmwareId(core = ['05', '41'], project = ['04', '14'], tag = 'TEST0001'): Uint8Array {
  const b = new Uint8Array(0x78);
  putText(b, 0, '$FID');
  b[4] = 4;
  put16(b, 5, 0x78);
  putText(b, 7, tag);
  putText(b, 0x20, core[0]!); putText(b, 0x23, core[1]!);
  putText(b, 0x26, project[0]!); putText(b, 0x29, project[1]!);
  put16(b, 0x2c, 2026);
  b.set([12, 7, 10, 20, 30], 0x2e);
  return b;
}

/** One FFSv2 volume with a valid header and `$FID` in its free space. */
export function volume(size = 0x20000, withId = true): Uint8Array {
  const b = new Uint8Array(size).fill(0xff);
  b.fill(0, 0, 0x48);
  b.set(guidBytes('8C8CE578-8A3D-4F1C-9935-896185C32DD3'), 0x10);
  put32(b, 0x20, size);
  putText(b, 0x28, '_FVH');
  put32(b, 0x2c, 0x0004feff);
  put16(b, 0x30, 0x48);
  b[0x37] = 2;
  put32(b, 0x38, size / 0x1000);
  put32(b, 0x3c, 0x1000);
  let sum = 0;
  for (let i = 0; i < 0x48; i += 2) sum += b[i]! | (b[i + 1]! << 8);
  put16(b, 0x32, -sum & 0xffff);
  if (withId) b.set(firmwareId(), 0x1000);
  return b;
}

/** Intel flash image: descriptor with 9 region slots, network settings, then one volume as BIOS region. */
export function intelFlash(size = 0x100000): Uint8Array {
  const b = new Uint8Array(size).fill(0xff);
  put32(b, 0x10, 0x0ff0a55a);
  b[0x16] = 0x04; // regions at 40h
  b[0x18] = 0x08; // masters at 80h
  const region = (i: number, base: number, limit: number): void => put32(b, 0x40 + i * 4, (base >> 12) | (((limit - 1) >> 12) << 16));
  region(0, 0, 0x1000);
  region(1, 0x80000, size);
  region(2, 0x3000, 0x80000);
  region(3, 0x1000, 0x3000);
  for (let i = 4; i < 9; i++) put32(b, 0x40 + i * 4, 0x00007fff);
  b.set(volume(0x40000), 0x80000);
  return b;
}

export function aptioCapsule(payload: Uint8Array, offset = 0x800): Uint8Array {
  const head = new Uint8Array(offset);
  head.set(guidBytes('4A3CA68B-7723-48FB-803D-578CC1FEC44D'));
  put32(head, 0x10, 0x1c);
  put32(head, 0x18, offset + payload.length);
  put16(head, 0x1c, offset);
  return join(head, payload);
}

export interface ZipInput { path: string; data: Uint8Array; store?: boolean; flags?: number; crc?: number; size?: number; method?: number }

export function zip(entries: ZipInput[]): Uint8Array {
  const parts: Uint8Array[] = [];
  const directory: Uint8Array[] = [];
  let offset = 0;
  for (const e of entries) {
    const packed = e.store ? e.data : deflateSync(e.data);
    const name = latin1(e.path);
    const fields = new Uint8Array(26);
    put16(fields, 0, 20);
    put16(fields, 2, e.flags ?? 0);
    put16(fields, 4, e.method ?? (e.store ? 0 : 8));
    put32(fields, 10, e.crc ?? crc32(e.data));
    put32(fields, 14, packed.length);
    put32(fields, 18, e.size ?? e.data.length);
    put16(fields, 22, name.length);
    const local = join(Uint8Array.of(0x50, 0x4b, 3, 4), fields, name, packed);
    const central = new Uint8Array(46);
    central.set([0x50, 0x4b, 1, 2, 20, 0]);
    central.set(fields, 6);
    put32(central, 42, offset);
    directory.push(join(central, name));
    parts.push(local);
    offset += local.length;
  }
  const list = join(...directory);
  const end = new Uint8Array(22);
  end.set([0x50, 0x4b, 5, 6]);
  put16(end, 8, entries.length);
  put16(end, 10, entries.length);
  put32(end, 12, list.length);
  put32(end, 16, offset);
  return join(...parts, list, end);
}

export interface PfatInput { name: string; blocks: { data: Uint8Array; script?: number; signature?: '2k' | '3k' }[] }

/** Follows the public format description; there is no real file of this kind in the corpus. */
export function pfat(files: PfatInput[], outOfBand: Uint8Array = new Uint8Array(0)): Uint8Array {
  const text = ['AMI_BIOS_GUARD_FLASH_CONFIGURATIONS', ...files.map((f, i) => `${i === 0 ? 1 : 0} /B ${f.blocks.length};${f.name}`)].join('\r\n') + '\r\n';
  const head = new Uint8Array(0x11 + text.length);
  put32(head, 0, head.length);
  putText(head, 8, '_AMIPFAT');
  putText(head, 0x11, text);
  const parts: Uint8Array[] = [head];
  for (const f of files) for (const block of f.blocks) {
    const h = new Uint8Array(0x30);
    put16(h, 0, 2);
    putText(h, 4, 'TESTPLATFORM');
    put32(h, 0x14, block.signature ? 1 : 0);
    put32(h, 0x1c, block.script ?? 0x20);
    put32(h, 0x20, block.data.length);
    parts.push(h, new Uint8Array(block.script ?? 0x20).fill(0x5a), block.data);
    if (block.signature) {
      const s = new Uint8Array(block.signature === '2k' ? 524 : 780).fill(0x77);
      put32(s, 0, block.signature === '2k' ? 1 : 2);
      parts.push(s);
    }
  }
  return join(...parts, outOfBand);
}
