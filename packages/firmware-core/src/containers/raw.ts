import type { ContainerInfo, RejectFamily, Warning } from '@aptio/contracts';
import { findAmibios8 } from '../amibios8/container.ts';
import { asciiAt, findAll, guidBytes, hexSize, indexOfBytes, indexOfText, isFilled, latin1, mb, randomShare, u16, u32 } from './bytes.ts';

/** What a file without any wrapper is. `score` ranks ZIP entries: 1 = certainly AMI Aptio. */
export type RawVerdict =
  | { status: 'ok'; score: number; bytes: Uint8Array; containers: ContainerInfo[]; warnings: Warning[] }
  | { status: 'reject'; family: RejectFamily; title: string; explanation: string };

const FLASH_SIGNATURE = 0x0ff0a55a;
/** AMI modules that are stored without compression in every Aptio image seen so far. */
const AMI_FILE_GUIDS = [
  '3FD1D3A2-99F7-420B-BC69-8BB1D492A332', // firmware ID ($FID)
  'CEF5B9A3-476D-497F-9FDC-E98143E0422C', // NVAR store file
  '9221315B-30BB-46B5-813E-1B1BF4712BD3', // NVAR defaults file
  '414D94AD-998D-47D2-BFCD-4E882241DE32', // capsule header copy
];

export interface FlashDescriptor {
  offset: number;
  /** Index as in the descriptor: 0 descriptor, 1 BIOS, 2 ME, 3 GbE, 4 platform data, 8 EC. */
  regions: { index: number; name: string; base: number; limit: number }[];
}

const REGION_NAMES = ['Descriptor', 'BIOS', 'ME', 'GbE', 'Platform data', 'DevExp1', 'BIOS 2', 'Region 7', 'EC'];

/** The signature stands at 10h; ICH8 to ICH10 images have it at 0. */
export function readFlashDescriptor(b: Uint8Array, at = 0): FlashDescriptor | null {
  let map = -1;
  if (u32(b, at + 0x10) === FLASH_SIGNATURE) map = at + 0x14;
  else if (u32(b, at) === FLASH_SIGNATURE) map = at + 4;
  if (map < 0) return null;
  const regionBase = at + ((b[map + 2] ?? 0) << 4);
  if (regionBase < at + 0x20 || regionBase > at + 0xff0) return null;
  // Room for 8 regions before the master section in descriptors up to Broadwell, 16 later. Of the 8, only 0 to 4 are used.
  const masterBase = at + ((b[map + 4] ?? 0) << 4);
  const count = masterBase - regionBase >= 0x40 ? 9 : 5;
  const regions: FlashDescriptor['regions'] = [];
  for (let i = 0; i < count; i++) {
    const v = u32(b, regionBase + i * 4);
    if (v < 0) break;
    const base = v & 0x7fff;
    const limit = (v >>> 16) & 0x7fff;
    if (base > limit || v === 0xffffffff || (limit === 0 && i > 0)) continue;
    regions.push({ index: i, name: REGION_NAMES[i] ?? `Region ${i}`, base: base * 0x1000, limit: (limit + 1) * 0x1000 });
  }
  return regions.some((r) => r.index === 0 && r.base === 0) ? { offset: at, regions } : null;
}

/** Volume headers with a valid 16-bit checksum. */
export function findVolumes(b: Uint8Array, max = 256): { offset: number; length: number }[] {
  const out: { offset: number; length: number }[] = [];
  const signature = latin1('_FVH');
  let i = 0x27;
  // Crafted files can hold a signature every few bytes, each asking for a 4 KB checksum.
  let budget = 0x400000;
  while (out.length < max && budget > 0 && (i = indexOfBytes(b, signature, i + 1)) >= 0) {
    const offset = i - 0x28;
    const length = u32(b, offset + 0x20);
    const header = u16(b, offset + 0x30);
    if (header < 0x48 || header > 0x1000 || (header & 1) || length < header || offset + header > b.length) continue;
    budget -= header;
    let sum = 0;
    for (let k = 0; k < header; k += 2) sum = (sum + u16(b, offset + k)) & 0xffff;
    if (sum === 0) out.push({ offset, length });
  }
  return out;
}

/**
 * `$FID` structure: version, u16 size, and the core version as digits at 20h and 23h. Sizes seen: 78h, and 79h with
 * version 4 (Gigabyte X870) or 5 (MSI X870). The four letters alone also occur in program code.
 */
export function isFirmwareId(b: Uint8Array, o: number): boolean {
  const version = b[o + 4] ?? 0;
  const size = u16(b, o + 5);
  return version >= 1 && version <= 9 && size >= 0x2c && size <= 0x100 && o + size <= b.length
    && /^\d{1,3}$/.test(asciiAt(b, o + 0x20, 3)) && /^\d{1,3}$/.test(asciiAt(b, o + 0x23, 3));
}

/** Offsets at which the AMD PSP looks for the embedded firmware structure. */
const EFS_OFFSETS = [0x20000, 0xfa0000, 0xf20000, 0xe20000, 0xc20000, 0x820000, 0x120000];
const PSP_COOKIES = ['$PSP', '$PL2', '2PSP', '$BHD', '$BL2', '2BHD'];

/** Embedded firmware structure whose directory pointers lead to a real directory. */
export function findAmdFirmware(b: Uint8Array): { offset: number; directories: string[] } | null {
  for (const offset of EFS_OFFSETS) {
    if (u32(b, offset) !== 0x55aa55aa) continue;
    const directories: string[] = [];
    for (let field = 0x10; field <= 0x28; field += 4) {
      const pointer = u32(b, offset + field);
      if (pointer <= 0 || pointer === 0xffffffff) continue;
      for (const place of [pointer, pointer & 0xffffff, pointer & 0x1ffffff]) {
        const cookie = asciiAt(b, place, 4);
        if (PSP_COOKIES.includes(cookie)) { directories.push(`${cookie} at ${hexSize(place)}`); break; }
      }
    }
    if (directories.length > 0) return { offset, directories };
  }
  return null;
}

function reject(family: RejectFamily, title: string, explanation: string): RawVerdict {
  return { status: 'reject', family, title, explanation };
}

const ONLY_AMI = 'This app reads AMI Aptio and AMIBIOS 8 only.';

/** Other firmware families, by markers that stay uncompressed in their images. */
function otherFamily(b: Uint8Array, volumes: number): RawVerdict | null {
  const has = (text: string): boolean => indexOfText(b, text) >= 0;
  const legacy = /^AMIBIOSC(\d\d)(\d\d)/;
  for (const at of findAll(b, latin1('AMIBIOSC'), 16)) {
    const m = legacy.exec(asciiAt(b, at, 12));
    if (!m) continue;
    const version = `${Number(m[1])}.${m[2]}`;
    const place = findAmibios8(b);
    if (!place) return amibios8(version);
    return { status: 'ok', score: 1, bytes: b, warnings: [], containers: [{ kind: 'amibios8', detail: `AMIBIOS ${version}: modules from ${hexSize(place.first)}`, payloadOffset: 0, payloadSize: b.length }] };
  }
  if (volumes === 0 && (has('AMIBIOSC') || has('AMIBOOT ROM'))) return amibios8('');
  if (has('$BVDT$') || has('InsydeH2O') || has('$_IFLASH_') || has('InsydeFlash')) {
    return reject('insyde', 'Insyde firmware', `The file holds an InsydeH2O BIOS. ${ONLY_AMI} Insyde BIOSes are mostly found in notebooks.`);
  }
  if (volumes === 0 && (has('Award Software') || has('AwardBIOS') || has('Award BootBlock'))) {
    return reject('award', 'Award BIOS', `The file holds an Award BIOS, which is older than UEFI. ${ONLY_AMI}`);
  }
  if (has('PhoenixBIOS') || has('Phoenix SecureCore') || has('Phoenix SCT') || (volumes === 0 && has('Phoenix Technologies'))
    || (has('_FLASH_MAP') && has('Phoenix'))) {
    return reject('phoenix', 'Phoenix firmware', `The file holds a Phoenix BIOS. ${ONLY_AMI}`);
  }
  if (has('LARCHIVE') && (has('COREBOOT') || has('coreboot'))) {
    return reject('apple-or-other-uefi', 'coreboot firmware', `The file holds coreboot firmware, not a vendor BIOS. ${ONLY_AMI}`);
  }
  return null;
}

function amibios8(version: string): RawVerdict {
  return reject('amibios8', `AMIBIOS ${version || '8'}`,
    `The file holds AMIBIOS ${version || '8'}, AMI's BIOS from before Aptio, but not in a form this app can read: the list of its modules was not found.`);
}

export function inspectRaw(input: Uint8Array): RawVerdict {
  let b = input;
  const containers: ContainerInfo[] = [];
  const warnings: Warning[] = [];

  const known = otherFile(b);
  if (known) return known;
  if (b.length < 0x10000) {
    return reject('not-firmware', 'Not a firmware file', `The file has only ${mb(b.length)}. A complete BIOS file has several megabytes.`);
  }
  if (isFilled(b, 0xff) || isFilled(b, 0)) {
    return reject('damaged', 'Empty file', 'Every byte of the file is the same. If this is a dump, the flash chip was not read.');
  }

  let descriptor = readFlashDescriptor(b);
  if (!descriptor && u16(b, 0) >= 0) {
    const shifted = findShiftedDescriptor(b);
    if (shifted > 0) {
      containers.push({ kind: 'unknown', detail: `Unknown header of ${hexSize(shifted)} bytes`, payloadOffset: shifted, payloadSize: b.length - shifted });
      warnings.push({ code: 'unknown-header', severity: 'info', message: `${hexSize(shifted)} bytes in front of the flash image were skipped.` });
      b = b.subarray(shifted);
      descriptor = readFlashDescriptor(b);
    }
  }
  const volumes = findVolumes(b);
  const amd = findAmdFirmware(b);
  const fid = findAll(b, latin1('$FID'), 16).some((o) => isFirmwareId(b, o));

  if (!fid) {
    const other = otherFamily(b, volumes.length);
    if (other) return other;
  }
  if (volumes.length === 0) {
    if (descriptor || amd) {
      return reject('damaged', 'No BIOS in this image',
        'The file starts like a flash image, but holds no UEFI firmware volume. The BIOS part is missing, damaged or encrypted.');
    }
    if (randomShare(b) > 0.95) {
      return reject('encrypted', 'Encrypted or random data',
        'The file has no readable structure at all. It is encrypted, packed in an unknown way, or not firmware. Try the plain BIOS file from the board\'s support page.');
    }
    return reject('not-firmware', 'Not a UEFI firmware file', 'The file holds no UEFI firmware volume, so there is no setup to show.');
  }

  if (descriptor) {
    const end = Math.max(...descriptor.regions.map((r) => r.limit));
    containers.push({
      kind: 'spi-descriptor',
      detail: `Intel flash image: ${descriptor.regions.map((r) => `${r.name} ${hexSize(r.base)}-${hexSize(r.limit - 1)}`).join(', ')}`,
      payloadOffset: 0,
      payloadSize: b.length,
    });
    if (end > b.length) {
      warnings.push({ code: 'image-cut', severity: 'warn', message: `The image is cut: its descriptor covers ${mb(end)}, the file has ${mb(b.length)}.` });
    } else if (b.length >= 2 * nextPowerOfTwo(end)) {
      warnings.push({ code: 'image-padded', severity: 'info', message: `The image needs ${mb(nextPowerOfTwo(end))}, the file has ${mb(b.length)}. The rest is padding or a second copy.` });
    }
  } else if (amd) {
    containers.push({
      kind: 'raw', detail: `AMD flash image: firmware table at ${hexSize(amd.offset)}, ${amd.directories.join(', ')}`,
      payloadOffset: 0, payloadSize: b.length,
    });
  } else {
    containers.push({ kind: 'raw', detail: 'UEFI image without a flash descriptor', payloadOffset: 0, payloadSize: b.length });
  }
  const cut = volumes.find((v) => v.offset + v.length > b.length);
  if (cut && !warnings.some((w) => w.code === 'image-cut')) {
    warnings.push({ code: 'image-cut', severity: 'warn', message: `The image is cut: the volume at ${hexSize(cut.offset)} continues past the end of the file.` });
  }

  const marks = Number(fid) * 4 + Number(indexOfText(b, '$SGN$') >= 0) * 2 + Number(indexOfText(b, 'American Megatrends') >= 0) * 2
    + AMI_FILE_GUIDS.filter((g) => indexOfBytes(b, guidBytes(g)) >= 0).length;
  if (marks === 0) {
    warnings.push({ code: 'no-ami-marks', severity: 'warn', message: 'No AMI marks were found before unpacking. The firmware may be from another vendor.' });
  }
  return { status: 'ok', score: marks >= 4 ? 1 : marks > 0 ? 0.8 : 0.5, bytes: b, containers, warnings };
}

function nextPowerOfTwo(n: number): number {
  let p = 0x10000;
  while (p < n) p *= 2;
  return p;
}

/** Vendor tools sometimes put a small header in front. Only small 100h-aligned shifts are tried. */
function findShiftedDescriptor(b: Uint8Array): number {
  for (let o = 0x100; o <= 0x10000; o += 0x100) {
    if (u32(b, o + 0x10) === FLASH_SIGNATURE && readFlashDescriptor(b, o)) return o;
  }
  return -1;
}

/** Common files that are not firmware, for a helpful sentence. */
function otherFile(b: Uint8Array): RawVerdict | null {
  const start = asciiAt(b, 0, 16);
  const lower = start.toLowerCase();
  const pe = u16(b, 0) === 0x5a4d ? u32(b, 0x3c) : -1;
  if (pe >= 0 && u32(b, pe) === 0x4550) {
    return reject('unsupported-container', 'Windows program',
      'This is a program (.exe), not a BIOS file. Only the flash programs of MSI that hold a plain BIOS file can be opened. Download the plain BIOS file from the support page, or unpack the program with 7-Zip and open the file inside.');
  }
  if (start.startsWith('Rar!')) return archive('RAR');
  if (u32(b, 0) === 0xafbc7a37) return archive('7-Zip');
  if (u16(b, 0) === 0x8b1f) return archive('GZIP');
  if (lower.startsWith('<!doctype') || lower.startsWith('<html') || lower.startsWith('<?xml')) {
    return reject('not-firmware', 'Web page', 'This is a web page, not a BIOS file. The download probably failed. Download the file again.');
  }
  if (start.startsWith('%PDF') || u32(b, 0) === 0x474e5089 || (u32(b, 0) & 0xffffff) === 0xffd8ff) {
    return reject('not-firmware', 'Not a firmware file', 'This is a document or a picture, not a BIOS file.');
  }
  return null;
}

function archive(name: string): RawVerdict {
  return reject('unsupported-container', `${name} archive`, `${name} archives cannot be opened here. Unpack the archive and open the BIOS file inside.`);
}
