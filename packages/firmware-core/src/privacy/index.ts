import type { AnalysisResult, FirmwareImage } from '@aptio/contracts';
import { guidAt, isFilled, latin1, indexOfBytes, u16, u32 } from '../containers/bytes.ts';
import { readFlashDescriptor } from '../containers/raw.ts';
import { isPlaceholder, readSmbios, smbiosText } from '../identify/structures.ts';

export type PrivateItem = AnalysisResult['privateData'][number];

/**
 * Finds values that identify one machine. They come from dumps of used boards; files from a vendor hold
 * placeholders, which are left out. Values go into the result only: never log them, not even in tests.
 */
export function findPrivateData(image: FirmwareImage): PrivateItem[] {
  const out: PrivateItem[] = [];
  const add = (kind: PrivateItem['kind'], label: string, value: string): void => {
    if (out.length < 200 && !out.some((x) => x.kind === kind && x.value === value)) out.push({ kind, label, value });
  };
  for (const key of findWindowsKeys(image.bytes)) add('windows-key', 'Windows product key', key);
  for (const mac of findGbeMacs(image.bytes)) add('mac', 'Network address (GbE region)', mac);
  for (const m of image.modules) {
    // The file with AMI's DMI store and the vendors' board data
    if (!m.guid.startsWith('FD44820B-')) continue;
    for (const s of m.sections) for (const x of readDmiStore(s.data)) add(x.kind, x.label, x.value);
  }
  for (const x of readDmiStoreInRaw(image.bytes)) add(x.kind, x.label, x.value);

  const table = readSmbios(image)?.value ?? [];
  const system = table.find((s) => s.type === 1);
  const board = table.find((s) => s.type === 2);
  const chassis = table.find((s) => s.type === 3);
  const serials: [string, string | null][] = [
    ['System serial number', smbiosText(system, 7)], ['Board serial number', smbiosText(board, 7)], ['Case serial number', smbiosText(chassis, 7)],
  ];
  for (const [label, value] of serials) if (value && isSerial(value)) add('serial', label, value);
  const assets: [string, string | null][] = [['Board asset tag', smbiosText(board, 8)], ['Case asset tag', smbiosText(chassis, 8)]];
  for (const [label, value] of assets) if (value && isSerial(value)) add('asset', label, value);
  const uuid = system && system.fields.length >= 0x18 ? uuidText(system.fields, 8) : null;
  if (uuid) add('uuid', 'System UUID', uuid);
  return out;
}

/** Vendor defaults such as "Default string" and "0123456789..." (Gigabyte server boards) are no serial numbers. */
function isSerial(text: string): boolean {
  return text.length >= 6 && /\d/.test(text) && !isPlaceholder(text) && !/^(.)\1+$/.test(text) && !/^0?1234567/.test(text);
}

function uuidText(b: Uint8Array, o: number): string | null {
  const raw = b.subarray(o, o + 16);
  if (raw.length < 16 || new Set(raw).size < 6) return null;
  // Placeholder of many vendors: 03000200-0400-0500-0006-000700080009
  const text = guidAt(b, o);
  return text === null || text === '03000200-0400-0500-0006-000700080009' ? null : text;
}

const KEY_CHARS = /^[BCDFGHJKMNPQRTVWXY2-9]{5}(?:-[BCDFGHJKMNPQRTVWXY2-9]{5}){4}$/;

/** Five groups of five from Microsoft's key alphabet, as in an MSDM table, `$FID` or an OA3 variable. */
export function findWindowsKeys(b: Uint8Array): string[] {
  const out = new Set<string>();
  for (let i = b.indexOf(0x2d); i >= 0 && out.size < 8; i = b.indexOf(0x2d, i + 1)) {
    if (i < 5 || i + 24 > b.length || b[i + 6] !== 0x2d || b[i + 12] !== 0x2d || b[i + 18] !== 0x2d) continue;
    const text = String.fromCharCode(...b.subarray(i - 5, i + 24));
    if (KEY_CHARS.test(text)) out.add(text);
  }
  return [...out];
}

/** The GbE region holds two copies of the Intel network settings, 1000h apart; each starts with the address. */
export function findGbeMacs(b: Uint8Array): string[] {
  const region = readFlashDescriptor(b)?.regions.find((r) => r.index === 3);
  if (!region) return [];
  const out = new Set<string>();
  for (const o of [region.base, region.base + 0x1000]) {
    const mac = b.subarray(o, o + 6);
    // The settings are valid when their first 40h words add up to BABAh.
    let sum = 0;
    for (let i = 0; i < 0x80; i += 2) sum = (sum + Math.max(0, u16(b, o + i))) & 0xffff;
    if (mac.length < 6 || sum !== 0xbaba || isDefaultMac(mac)) continue;
    out.add([...mac].map((v) => v.toString(16).toUpperCase().padStart(2, '0')).join(':'));
  }
  return [...out];
}

function isDefaultMac(mac: Uint8Array): boolean {
  // 88:88:88:88:87:88 is Intel's sample address, which vendor files keep. Others repeat one byte.
  return new Set(mac).size <= 2 || (mac[0]! & 1) === 1;
}

const DMI_SIGNATURE = latin1('BSA_');
const DMI_FIELDS: Record<string, [PrivateItem['kind'], string]> = {
  '1:7': ['serial', 'System serial number'], '1:8': ['uuid', 'System UUID'],
  '2:7': ['serial', 'Board serial number'], '2:8': ['asset', 'Board asset tag'],
  '3:7': ['serial', 'Case serial number'], '3:8': ['asset', 'Case asset tag'],
};

function readDmiStoreInRaw(b: Uint8Array): PrivateItem[] {
  const out: PrivateItem[] = [];
  let i = -1;
  for (let n = 0; n < 16 && (i = indexOfBytes(b, DMI_SIGNATURE, i + 1)) >= 0; n++) {
    out.push(...readDmiStore(b.subarray(i, Math.min(b.length, i + 0x10000))));
  }
  return out;
}

/**
 * AMI DMI store: `BSA_`, u32 size, then records that replace SMBIOS fields of this machine. Newest layout: type,
 * field offset, reserved, flags, header size 9, u16 data size, u16 handle, data. Older layouts have 4, 6 or 7 bytes.
 */
export function readDmiStore(b: Uint8Array): PrivateItem[] {
  const start = indexOfBytes(b, DMI_SIGNATURE);
  if (start < 0) return [];
  const size = u32(b, start + 4);
  if (size <= 0 || size > 0x10000 || start + 8 + size > b.length) return [];
  const body = b.subarray(start + 8, start + 8 + size);
  const layouts = [
    { header: 9, field: 1, length: 5, ok: (o: number): boolean => body[o + 4] === 9 },
    { header: 4, field: 1, length: 2, ok: (): boolean => true },
    { header: 6, field: 3, length: 4, ok: (): boolean => true },
    { header: 7, field: 3, length: 4, ok: (): boolean => true },
  ];
  for (const layout of layouts) {
    const out: PrivateItem[] = [];
    let o = 0;
    let valid = true;
    while (o < body.length && body[o] !== 0xff) {
      const length = u16(body, o + layout.length);
      const data = body.subarray(o + layout.header, o + layout.header + length);
      if (length <= 0 || data.length !== length || !layout.ok(o)) { valid = false; break; }
      const field = DMI_FIELDS[`${body[o]}:${body[o + layout.field]}`];
      if (field) {
        const value = field[0] === 'uuid' ? uuidText(data, 0) : String.fromCharCode(...data.subarray(0, 256)).replace(/\0+$/, '').trim();
        if (value && (field[0] === 'uuid' || isSerial(value))) out.push({ kind: field[0], label: field[1], value });
      }
      o += layout.header + length;
    }
    if (valid && isFilled(body.subarray(o), 0xff)) return out;
  }
  return [];
}
