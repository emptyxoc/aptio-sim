/**
 * Facts about one image, from the real unpacker. Only counting and searching: no guesses here.
 * Used by census.ts and golden.ts.
 */
import { createHash } from 'node:crypto';
import type { FirmwareModule } from '@aptio/contracts';

export const ESA_FULL = 'A2DF5376-C2ED-49C0-90FF-8B173B0FD066';
export const AMITSE = 'B1DA0ADF-4F77-4070-A88E-BFFE1C60529A';
export const SETUP = '899407D7-99FE-43D8-9A21-79EC328CAC21';
export const SETUP_DATA = 'FE612B72-203C-47B1-8560-A66D946EB371';

export const sha1 = (b: Uint8Array): string => createHash('sha1').update(b).digest('hex');

function count(b: Buffer, needle: Buffer): number {
  let n = 0;
  for (let i = b.indexOf(needle); i >= 0 && n < 100_000; i = b.indexOf(needle, i + 1)) n++;
  return n;
}

const PNG = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
const JPG = [0xe0, 0xe1, 0xdb].map((x) => Buffer.from([0xff, 0xd8, 0xff, x]));
const GIF = [Buffer.from('GIF87a'), Buffer.from('GIF89a')];

/** "BM", plausible total size, reserved zero, 40-byte info header. */
function countBmp(b: Buffer): number {
  let n = 0;
  for (let i = b.indexOf('BM'); i >= 0 && i + 30 < b.length; i = b.indexOf('BM', i + 1)) {
    const size = b.readUInt32LE(i + 2);
    if (b.readUInt32LE(i + 6) === 0 && b.readUInt32LE(i + 14) === 40 && size > 54 && size <= b.length - i + 16) n++;
  }
  return n;
}

/** sfnt header with a table directory that lies inside the data and contains a glyph table. */
function countFonts(b: Buffer): number {
  let n = 0;
  for (const tag of [Buffer.from([0, 1, 0, 0]), Buffer.from('OTTO')]) {
    for (let i = b.indexOf(tag); i >= 0 && i + 12 < b.length; i = b.indexOf(tag, i + 1)) {
      const tables = b.readUInt16BE(i + 4);
      if (tables < 6 || tables > 40 || i + 12 + tables * 16 > b.length) continue;
      const names = new Set<string>();
      for (let t = 0; t < tables; t++) names.add(b.toString('latin1', i + 12 + t * 16, i + 16 + t * 16));
      if (names.has('head') && names.has('cmap') && (names.has('glyf') || names.has('CFF '))) n++;
    }
  }
  return n;
}

const LIBS = ['Skia', 'SkCanvas', 'FreeType', 'libpng', 'lodepng', 'EsaFull', 'stb_image'];

export interface ModuleFacts {
  id: string;
  guid: string;
  name: string;
  type: string;
  volume: number;
  size: number;
  sha1: string;
  png: number;
  jpg: number;
  gif: number;
  bmp: number;
  font: number;
  libs: string[];
  /** HII form packages: package header type 2 followed by a form set opcode. */
  forms: number;
}

export function countForms(b: Buffer): number {
  let n = 0;
  // Package header: 24-bit length, type 2; then opcode 0x0E (form set), length with scope bit.
  for (let i = b.indexOf(0x0e, 4); i >= 4 && i + 24 < b.length; i = b.indexOf(0x0e, i + 1)) {
    if (b[i - 1] !== 2) continue;
    const len = b.readUIntLE(i - 4, 3);
    const op = b[i + 1]!;
    if ((op & 0x80) === 0 || (op & 0x7f) < 0x17) continue;
    if (len < 0x20 || i - 4 + len > b.length) continue;
    // An IFR package ends with the scope end of its form set.
    if (b[i - 4 + len - 2] === 0x29 && b[i - 4 + len - 1] === 2) n++;
  }
  return n;
}

export function moduleFacts(m: FirmwareModule): ModuleFacts {
  const f: ModuleFacts = {
    id: m.id, guid: m.guid, name: m.name ?? '', type: m.fileType, volume: m.volumeIndex, size: 0, sha1: '',
    png: 0, jpg: 0, gif: 0, bmp: 0, font: 0, libs: [], forms: 0,
  };
  const h = createHash('sha1');
  for (const s of m.sections) {
    if (s.kind === 'depex' || s.kind === 'ui' || s.kind === 'version') continue;
    const b = Buffer.from(s.data.buffer, s.data.byteOffset, s.data.byteLength);
    h.update(b);
    f.size += b.length;
    f.png += count(b, PNG);
    for (const j of JPG) f.jpg += count(b, j);
    for (const g of GIF) f.gif += count(b, g);
    f.bmp += countBmp(b);
    f.font += countFonts(b);
    f.forms += countForms(b);
    for (const l of LIBS) {
      if (!f.libs.includes(l) && (b.includes(l) || b.includes(Buffer.from(l, 'utf16le')))) f.libs.push(l);
    }
  }
  f.sha1 = h.digest('hex').slice(0, 12);
  return f;
}

/** Printable ASCII and UTF-16LE strings that match, without duplicates. */
export function grepStrings(data: Uint8Array, re: RegExp, max = 20): string[] {
  const b = Buffer.from(data.buffer, data.byteOffset, data.byteLength);
  const out = new Set<string>();
  const g = new RegExp(re.source, re.flags.includes('g') ? re.flags : `${re.flags}g`);
  for (const text of [b.toString('latin1'), b.toString('utf16le'), b.subarray(1).toString('utf16le')]) {
    for (const m of text.matchAll(g)) {
      out.add(m[0]);
      if (out.size >= max) return [...out];
    }
  }
  return [...out];
}

export interface ImageScan {
  id: string;
  size: number;
  sha256: string;
  containers: string[];
  modules: ModuleFacts[];
  volumes: number;
  tse: string[];
  fid: string[];
  resolutions: string[];
  fidHex: string[];
}

export function scanModules(id: string, modules: FirmwareModule[]): Omit<ImageScan, 'size' | 'sha256' | 'containers' | 'volumes'> {
  const facts = modules.map(moduleFacts);
  const tse = new Set<string>();
  const resolutions = new Set<string>();
  const fid: string[] = [];
  const fidHex: string[] = [];
  modules.forEach((m, i) => {
    const f = facts[i]!;
    for (const s of m.sections) {
      const b = Buffer.from(s.data.buffer, s.data.byteOffset, s.data.byteLength);
      for (let at = b.indexOf('$FID'); at >= 0 && fid.length < 8; at = b.indexOf('$FID', at + 1)) {
        // The structure size follows the signature; 'ALASKA' is AMI's default OEM ID inside it.
        if (at + 0x40 > b.length || !b.subarray(at, at + 0x78).includes('ALASKA')) continue;
        const part = b.subarray(at, at + 0x78);
        fid.push(part.toString('latin1').replace(/[^\x20-\x7e]/g, '.'));
        fidHex.push(part.toString('hex'));
      }
    }
    if (m.guid === AMITSE || m.guid === ESA_FULL || f.png + f.jpg > 20) {
      for (const s of m.sections) {
        if (m.guid === AMITSE || m.guid === ESA_FULL) for (const v of grepStrings(s.data, /[12]\.\d{2}\.\d{4}(?!\d)/)) tse.add(v);
        for (const v of grepStrings(s.data, /(?<!\d)(?:640|800|1024|1280|1366|1600|1920|2560|3840) ?[xX*] ?(?:480|600|720|768|800|900|1024|1050|1080|1200|1440|1600|2160)(?!\d)/)) resolutions.add(v.replace(/ /g, '').toLowerCase());
      }
    }
  });
  return { id, modules: facts, tse: [...tse], fid, fidHex, resolutions: [...resolutions] };
}
