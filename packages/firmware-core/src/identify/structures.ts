import type { FirmwareImage, FirmwareModule } from '@aptio/contracts';
import { asciiAt, findAll, indexOfText, latin1, u16, u32 } from '../containers/bytes.ts';
import { isFirmwareId } from '../containers/raw.ts';

/** A structure and the module it was read from. `offset` is relative to the section body. */
export interface Found<T> { value: T; moduleGuid?: string; offset: number }

type ImageModules = Pick<FirmwareImage, 'modules'>;

export interface FirmwareId {
  tag: string;
  core: string;
  project: string;
  /** `YYYY-MM-DD hh:mm:ss`, or null when the fields hold no date. */
  built: string | null;
  structureVersion: number;
  size: number;
}

const FID_FILE = '3FD1D3A2-99F7-420B-BC69-8BB1D492A332';
/** Holds a second copy, 24h bytes into a raw section, in all images from 2015 on that were checked. */
const FID_FILE_PEI = '709E6472-1BCD-43BD-8B6B-CD2D6D08B967';

/**
 * `$FID`, version, u16 size, 9 characters tag, GUID, then 3-byte digit fields: core major and minor,
 * project major and minor. Version 3 with 70 bytes has 19 bytes of vendor version before the build time.
 */
export function readFirmwareId(image: ImageModules & Partial<Pick<FirmwareImage, 'bytes'>>): Found<FirmwareId> | null {
  const signature = latin1('$FID');
  const order = (m: FirmwareModule): number => (m.guid === FID_FILE ? 0 : m.guid === FID_FILE_PEI || m.guid.startsWith('709E6472') ? 1 : 2);
  const modules = [...image.modules].sort((a, b) => order(a) - order(b));
  for (const m of modules) {
    for (const s of m.sections) {
      // In code the same bytes are an immediate operand, so only data sections count.
      if (s.kind === 'pe32' || s.kind === 'te') continue;
      for (const o of findAll(s.data, signature, 8)) {
        const value = parseFirmwareId(s.data, o);
        if (value) return { value, moduleGuid: m.guid, offset: o };
      }
    }
  }
  for (const o of image.bytes ? findAll(image.bytes, signature, 64) : []) {
    const value = parseFirmwareId(image.bytes!, o);
    if (value) return { value, offset: o };
  }
  return null;
}

function parseFirmwareId(b: Uint8Array, o: number): FirmwareId | null {
  if (!isFirmwareId(b, o)) return null;
  const structureVersion = b[o + 4]!;
  const size = u16(b, o + 5);
  const digits = (at: number): string => asciiAt(b, o + at, 3);
  const major = digits(0x20);
  const minor = digits(0x23);
  if (!/^\d{1,3}$/.test(major) || !/^\d{1,3}$/.test(minor)) return null;
  const projectMajor = digits(0x26);
  const projectMinor = digits(0x29);
  const time = o + 0x2c + (structureVersion === 3 && size === 70 ? 19 : 0);
  return {
    tag: asciiAt(b, o + 7, 9),
    core: `${Number(major)}.${minor}`,
    project: [projectMajor, projectMinor].filter((p) => p !== '').join('.'),
    built: structureVersion >= 2 ? dateTime(b, time) : null,
    structureVersion,
    size,
  };
}

function dateTime(b: Uint8Array, o: number): string | null {
  const year = u16(b, o);
  const [month = 0, day = 0, hour = 99, minute = 99, second = 99] = b.subarray(o + 2, o + 7);
  if (year < 2000 || year > 2099 || month < 1 || month > 12 || day < 1 || day > 31 || hour > 23 || minute > 59 || second > 59) return null;
  const two = (n: number): string => String(n).padStart(2, '0');
  return `${year}-${two(month)}-${two(day)} ${two(hour)}:${two(minute)}:${two(second)}`;
}

/** `$SGN$`, version 2, then two zero-terminated messages: AMI's and the vendor's. */
export function readSignOn(image: ImageModules): Found<{ ami: string; vendor: string }> | null {
  for (const m of image.modules) {
    for (const s of m.sections) {
      if (s.kind === 'pe32' || s.kind === 'te') continue;
      const o = indexOfText(s.data, '$SGN$');
      if (o < 0 || s.data[o + 5] !== 2) continue;
      const ami = asciiAt(s.data, o + 8, 256);
      const vendor = asciiAt(s.data, o + 8 + ami.length + 1, 256);
      return { value: { ami: ami.trim(), vendor: vendor.startsWith('$LGO$') ? '' : vendor.trim() }, moduleGuid: m.guid, offset: o };
    }
  }
  return null;
}

export interface SmbiosStructure { type: number; offset: number; fields: Uint8Array; strings: string[] }

const SMBIOS_FILE = 'DAF4BF89-CE71-4917-B522-C89D32FBC59F';

/** The default SMBIOS table: structures from the start of the section up to type 127. */
export function readSmbios(image: ImageModules): Found<SmbiosStructure[]> | null {
  for (const m of image.modules) {
    if (m.guid !== SMBIOS_FILE) continue;
    for (const s of m.sections) {
      const list = parseSmbios(s.data);
      if (list.some((x) => x.type === 0) || list.some((x) => x.type === 2)) return { value: list, moduleGuid: m.guid, offset: 0 };
    }
  }
  return null;
}

export function parseSmbios(b: Uint8Array): SmbiosStructure[] {
  const out: SmbiosStructure[] = [];
  let o = 0;
  while (out.length < 1024) {
    const type = b[o];
    const length = b[o + 1];
    if (type === undefined || length === undefined || length < 4 || o + length > b.length) break;
    let p = o + length;
    const strings: string[] = [];
    if (b[p] === 0) p++;
    else {
      while (p < b.length && b[p] !== 0) {
        let end = p;
        while (end < b.length && b[end] !== 0) end++;
        strings.push(String.fromCharCode(...b.subarray(p, Math.min(end, p + 256))));
        p = end + 1;
      }
    }
    out.push({ type, offset: o, fields: b.subarray(o, o + length), strings });
    if (type === 127) break;
    o = p + 1;
  }
  return out;
}

/** Text of a string field, or null for "none" and for the vendors' placeholders. */
export function smbiosText(s: SmbiosStructure | undefined, field: number): string | null {
  const n = s?.fields[field];
  const text = n ? s!.strings[n - 1]?.trim() : undefined;
  return text && !isPlaceholder(text) ? text : null;
}

/** The texts of the system, board and chassis tables, "To be filled by O.E.M." included: a setup shows that as well. */
export function boardTexts(table: readonly SmbiosStructure[]): Record<string, string> {
  const out: Record<string, string> = {};
  const fields: [number, string, [number, string][]][] = [
    [1, 'system', [[4, 'manufacturer'], [5, 'product'], [6, 'version'], [7, 'serial'], [0x19, 'sku'], [0x1a, 'family']]],
    [2, 'board', [[4, 'manufacturer'], [5, 'product'], [6, 'version'], [7, 'serial']]],
    [3, 'chassis', [[4, 'manufacturer'], [6, 'version'], [7, 'serial'], [8, 'asset']]],
  ];
  for (const [type, name, list] of fields) {
    const s = table.find((x) => x.type === type);
    for (const [field, key] of list) {
      const n = s?.fields[field];
      const text = n ? s!.strings[n - 1]?.trim() : undefined;
      if (text) out[`${name}.${key}`] = text;
    }
  }
  return out;
}

export function isPlaceholder(text: string): boolean {
  return /^(to be filled|default string|system (manufacturer|product name|version|serial number)|not (specified|applicable|available)|chassis (manufacture|version|serial number)|(none|n\/a|x+|0+|\W+|oem|o\.e\.m\.?|unknown|invalid|empty|mb-1234567890|asset-1234567890|sku|rev .*x)$)/i.test(text.trim());
}

const ASROCK_MARK = '$CN1368$';

/**
 * ASRock's board block, in every image seen from P67 to X870E: mark, two bytes, 32-byte name, then a letter, version major and
 * minor as plain numbers, a closing letter, u16 year, month, day. The driver that writes the SMBIOS data prints them with
 * "%c%d.%02d%c" and drops a closing "0" (B75M-DGS, X300M-STX), so "P2.10" or "P4.20G". The SMBIOS data in the file is only
 * what the driver starts from, and often names an older version. AM5 and newer Intel boards hold blanks for both letters.
 * It usually stands next to `$FID`; B360M-HDV and Q1900M have it in another small file.
 */
export function readAsrockBlock(image: ImageModules): Found<{ board: string; version: string; date: string }> | null {
  for (const nextToFid of [true, false]) {
    for (const m of image.modules) {
      if ((m.guid === FID_FILE) !== nextToFid) continue;
      for (const { data: b } of m.sections) {
        if (!nextToFid && b.length > 0x10000) continue;
        const o = indexOfText(b, ASROCK_MARK);
        if (o < 0 || o + 0x32 > b.length) continue;
        const letter = (at: number, none: number[]): string | null => (
          none.includes(b[at]!) ? '' : b[at]! >= 0x41 && b[at]! <= 0x5a ? String.fromCharCode(b[at]!) : null);
        const first = letter(o + 0x2a, [0x20]), last = letter(o + 0x2d, [0, 0x20, 0x30]);
        const year = u16(b, o + 0x2e), month = b[o + 0x30]!, day = b[o + 0x31]!, minor = b[o + 0x2c]!;
        if (first === null || last === null || year < 2010 || year > 2099 || month < 1 || month > 12 || day < 1 || day > 31 || minor > 99) continue;
        const two = (n: number): string => String(n).padStart(2, '0');
        return {
          value: { board: asciiAt(b, o + 10, 32).trim(), version: `${first}${b[o + 0x2b]}.${two(minor)}${last}`, date: `${year}-${two(month)}-${two(day)}` },
          moduleGuid: m.guid, offset: o,
        };
      }
    }
  }
  return null;
}

/** ASUS keeps `$BOOTEFI$` with size, board, vendor, date and tag, uncompressed. */
export function readAsusBlock(b: Uint8Array): Found<{ board: string; vendor: string; date: string }> | null {
  let i = -1;
  while ((i = indexOfText(b, '$BOOTEFI$', i + 1)) >= 0) {
    const parts: string[] = [];
    let p = i + 9;
    const end = Math.min(b.length, i + 0x100);
    while (p < end && parts.length < 5) {
      const text = asciiAt(b, p, 64);
      if (text.length >= 3) parts.push(text);
      p += Math.max(1, text.length);
    }
    const date = parts.findIndex((t) => /^\d\d\/\d\d\/\d{4}$/.test(t));
    if (date >= 2) return { value: { board: parts[date - 2]!, vendor: parts[date - 1]!, date: parts[date]! }, offset: i };
  }
  return null;
}

/** Revision field of the UEFI system table template in the DXE core: signature, revision, size 78h, checksum. */
export function readUefiRevision(image: ImageModules): Found<string> | null {
  for (const m of image.modules) {
    if (m.fileType !== 'dxe_core') continue;
    for (const s of m.sections) {
      let i = -1;
      while ((i = indexOfText(s.data, 'IBI SYST', i + 1)) >= 0) {
        const revision = u32(s.data, i + 8);
        if (u32(s.data, i + 12) !== 0x78 || revision < 0x10000 || revision > 0x30000) continue;
        const minor = revision & 0xffff;
        return { value: `${revision >>> 16}.${Math.floor(minor / 10)}${minor % 10 ? `.${minor % 10}` : ''}`, moduleGuid: m.guid, offset: i };
      }
    }
  }
  return null;
}

/**
 * Version of Intel's Management Engine. Its manifests start with the vendor number 8086h at 10h, "$MN2" at 1Ch and four
 * 16-bit numbers at 24h. The first one belongs to the engine itself, later ones also to the chipset's other parts.
 */
export function readMeVersion(bytes: Uint8Array): { text: string; offset: number } | null {
  const v = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  for (let at = indexOfText(bytes, '$MN2'), tries = 0; at >= 0 && tries < 64; at = indexOfText(bytes, '$MN2', at + 4), tries++) {
    const start = at - 0x1c;
    if (start < 0 || at + 16 > bytes.length || v.getUint32(start + 0x10, true) !== 0x8086) continue;
    const parts = [8, 10, 12, 14].map((o) => v.getUint16(at + o, true));
    if (parts[0]! > 0 && parts[0]! < 30 && parts[1]! < 100 && parts[2]! < 1000) return { text: parts.join('.'), offset: start };
  }
  return null;
}
