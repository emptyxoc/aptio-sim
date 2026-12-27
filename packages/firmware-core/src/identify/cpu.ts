import type { FirmwareImage } from '@aptio/contracts';
import { asciiAt, findAll, latin1, u16, u32 } from '../containers/bytes.ts';

export interface MicrocodeUpdate { vendor: 'intel' | 'amd'; cpuId: number; revision: number; date: string; offset: number }

const MAX_UPDATES = 256;
const MAX_UPDATE_SIZE = 0x400000;

function bcd(v: number): number {
  const hi = v >> 4, lo = v & 15;
  return hi > 9 || lo > 9 ? -1 : hi * 10 + lo;
}

function hex2(v: number): string {
  return v.toString(16).padStart(2, '0');
}

/**
 * Intel updates in the raw image, where every board seen so far stores them uncompressed.
 * Header: 1, revision, BCD date MMDDYYYY, CPUID, checksum, loader 1, platforms, data size, total size.
 */
export function findIntelMicrocode(b: Uint8Array): MicrocodeUpdate[] {
  const out: MicrocodeUpdate[] = [];
  let o = 0;
  // Bytes to add up for checksums: far above any real image, and an end to crafted ones.
  const budget = { left: 0x8000000 };
  while (o + 48 <= b.length && out.length < MAX_UPDATES && budget.left > 0) {
    const total = b[o] === 1 && b[o + 1] === 0 && b[o + 2] === 0 && b[o + 3] === 0 ? intelUpdateSize(b, o, budget) : 0;
    if (total === 0) { o += 16; continue; }
    const year = bcd(b[o + 9]!) * 100 + bcd(b[o + 8]!);
    out.push({
      vendor: 'intel', cpuId: u32(b, o + 12), revision: u32(b, o + 4),
      date: `${year}-${hex2(b[o + 11]!)}-${hex2(b[o + 10]!)}`, offset: o,
    });
    o += total;
  }
  return out;
}

function intelUpdateSize(b: Uint8Array, o: number, budget: { left: number }): number {
  const day = bcd(b[o + 10]!), month = bcd(b[o + 11]!), year = bcd(b[o + 9]!) * 100 + bcd(b[o + 8]!);
  if (u32(b, o + 20) !== 1 || month < 1 || month > 12 || day < 1 || day > 31 || year < 1995 || year > 2049) return 0;
  const data = u32(b, o + 28);
  const total = u32(b, o + 32);
  if (total < 0x400 || total > MAX_UPDATE_SIZE || (total & 0x3ff) !== 0 || data < 0x100 || data + 48 > total || o + total > b.length) return 0;
  budget.left -= data;
  let sum = 0;
  for (let i = o; i < o + data + 48; i += 4) sum = (sum + u32(b, i)) >>> 0;
  return sum === 0 ? total : 0;
}

/**
 * AMD updates. The header has no signature, so every field has to hold a value updates have.
 * In AM4 and AM5 images they are entries of the PSP directories: uncompressed, at 10h boundaries.
 */
export function findAmdMicrocode(b: Uint8Array): MicrocodeUpdate[] {
  const out: MicrocodeUpdate[] = [];
  for (let o = 0; o + 64 <= b.length && out.length < MAX_UPDATES; o += 16) {
    if (b[o + 1] !== 0x20 || b[o + 9] !== 0x80) continue;
    const year = bcd(b[o]!), day = bcd(b[o + 2]!), month = bcd(b[o + 3]!);
    if (year < 1 || year > 49 || day < 1 || day > 31 || month < 1 || month > 12) continue;
    const vendors = [u16(b, o + 16), u16(b, o + 20)];
    if (vendors.some((v) => v !== 0 && v !== 0x1022)) continue;
    const signature = u16(b, o + 24);
    const family = signature >> 12;
    if (signature === 0 || b[o + 8]! > 0x1f || b[o + 28]! > 1 || (b[o + 29]! > 0x0f && b[o + 29] !== 0xaa)) continue;
    // Short form: extended family, extended model, model and stepping. A612h stands for CPUID 00A60F12h.
    const cpuId = ((family << 20) | (((signature >> 8) & 15) << 16) | 0xf00 | (signature & 0xff)) >>> 0;
    const revision = u32(b, o + 4);
    // From family 17h on, the revision repeats the processor: 0A601209h belongs to CPUID 00A60F12h.
    if (family >= 8 && (((revision >>> 24) & 15) !== (family & 15) || ((revision >>> 20) & 15) !== ((signature >> 8) & 15))) continue;
    out.push({ vendor: 'amd', cpuId, revision, date: `20${hex2(b[o]!)}-${hex2(b[o + 3]!)}-${hex2(b[o + 2]!)}`, offset: o });
  }
  return out;
}

/** CPUID without the stepping. A CPUID that is not listed is shown as a number, never guessed. */
const INTEL_FAMILIES: Record<string, string> = {
  '6F': 'Conroe / Kentsfield (Core 2)', '1066': 'Conroe-L', '1067': 'Wolfdale / Yorkfield (Core 2)', '106A': 'Bloomfield (Nehalem)', '106E': 'Lynnfield (Nehalem)', '2065': 'Clarkdale (Westmere)', '206C': 'Gulftown (Westmere)',
  '206A': 'Sandy Bridge', '306A': 'Ivy Bridge', '206D': 'Sandy Bridge-E', '306E': 'Ivy Bridge-E', '306F': 'Haswell-E',
  '406F': 'Broadwell-E', '5066': 'Broadwell-DE (Xeon D)', '306C': 'Haswell', '4066': 'Haswell (Iris Pro)', '4067': 'Broadwell', '506E': 'Skylake', '906E': 'Kaby Lake / Coffee Lake',
  '5065': 'Skylake-X / Cascade Lake-X', 'A065': 'Comet Lake', 'A067': 'Rocket Lake', '9067': 'Alder Lake', 'B067': 'Raptor Lake',
  'B06F': 'Raptor Lake', 'C066': 'Arrow Lake', 'C065': 'Arrow Lake-H', 'A06A': 'Meteor Lake', '906A': 'Alder Lake-P', 'B06A': 'Raptor Lake-P', 'B06E': 'Alder Lake-N',
};
const AMD_FAMILIES: Record<string, string> = {
  '100F2': 'Agena (K10)', '100F4': 'Deneb (K10)', '100F5': 'Propus / Rana (K10)', '100F6': 'Regor (K10)', '100FA': 'Thuban (K10)', '600F1': 'Zambezi (Bulldozer)', '600F2': 'Vishera (Piledriver)',
  '800F1': 'Summit Ridge (Zen)', '800F8': 'Pinnacle Ridge (Zen+)', '810F1': 'Raven Ridge (Zen)', '810F8': 'Picasso (Zen+)', '820F0': 'Dali (Zen)',
  '860F0': 'Renoir (Zen 2)', '860F8': 'Lucienne (Zen 2)', '870F0': 'Matisse (Zen 2)', '870F1': 'Matisse (Zen 2)', 'A20F1': 'Vermeer (Zen 3)', 'A20F0': 'Vermeer (Zen 3)',
  'A50F0': 'Cezanne (Zen 3)', 'A60F1': 'Raphael (Zen 4)', 'A60F0': 'Raphael (Zen 4)', 'A70F4': 'Phoenix (Zen 4)', 'A70F5': 'Phoenix (Zen 4)', 'A70F8': 'Phoenix 2 (Zen 4)',
  'B40F4': 'Granite Ridge (Zen 5)', 'B40F0': 'Granite Ridge (Zen 5)', 'B20F4': 'Strix Point (Zen 5)', 'B60F0': 'Krackan Point (Zen 5)', 'B70F0': 'Strix Halo (Zen 5)',
};

export function cpuFamily(u: MicrocodeUpdate): string {
  const id = u.cpuId.toString(16).toUpperCase();
  const name = (u.vendor === 'intel' ? INTEL_FAMILIES : AMD_FAMILIES)[id.slice(0, -1)];
  return name ?? `CPUID ${id.padStart(8, '0')}h`;
}

/** Package name of AMD's AGESA, for example "ComboAm5PI 1.3.0.1f Patch A". */
export function readAgesa(image: Pick<FirmwareImage, 'modules'> & Partial<Pick<FirmwareImage, 'bytes'>>): { text: string; moduleGuid?: string; offset: number } | null {
  const mark = latin1('AGESA!V');
  const read = (b: Uint8Array): { text: string; offset: number } | null => {
    for (const o of findAll(b, mark, 4)) {
      const text = asciiAt(b, o + 9, 64).trim();
      if (/\d+\.\d+/.test(text)) return { text, offset: o };
    }
    return null;
  };
  const isVersion = (guid: string): boolean => guid.startsWith('29D40F30-') || guid.startsWith('70456853-');
  for (const m of [...image.modules.filter((x) => isVersion(x.guid)), ...image.modules.filter((x) => !isVersion(x.guid))]) {
    for (const s of m.sections) {
      const hit = read(s.data);
      if (hit) return { ...hit, moduleGuid: m.guid };
    }
  }
  return image.bytes ? read(image.bytes) : null;
}
