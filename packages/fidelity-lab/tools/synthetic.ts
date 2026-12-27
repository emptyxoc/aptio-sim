/**
 * Firmware made from the public specifications (UEFI HII, PI volume and file format, PE32+), without a
 * vendor byte in it. For CI, where no real image exists, and as fuzz seeds.
 *   node packages\fidelity-lab\tools\synthetic.ts <output file>
 */
import { writeFileSync } from 'node:fs';
import { zipSync } from 'fflate';

export const SETUP_GUID = '899407D7-99FE-43D8-9A21-79EC328CAC21';
export const FORMSET_GUID = 'A04A27F4-DF00-4D42-B552-39511302113D';
export const VARSTORE_GUID = 'EC87D643-EBA4-4BB5-A1E5-3F3E36B20DA9';
const FFS2_GUID = '8C8CE578-8A3D-4F1C-9935-896185C32DD3';
const NVAR_FILE_GUID = 'CEF5B9A3-476D-497F-9FDC-E98143E0422C';
const FID_FILE_GUID = '3FD1D3A2-99F7-420B-BC69-8BB1D492A332';

export function concat(...parts: (Uint8Array | number[])[]): Uint8Array {
  const out = new Uint8Array(parts.reduce((n, p) => n + p.length, 0));
  let at = 0;
  for (const p of parts) { out.set(p, at); at += p.length; }
  return out;
}

export const le16 = (n: number): number[] => [n & 255, (n >> 8) & 255];
export const le24 = (n: number): number[] => [n & 255, (n >> 8) & 255, (n >> 16) & 255];
export const le32 = (n: number): number[] => [n & 255, (n >>> 8) & 255, (n >>> 16) & 255, (n >>> 24) & 255];
const ascii = (s: string): number[] => [...s].map((c) => c.charCodeAt(0));
const utf16z = (s: string): number[] => [...s, '\0'].flatMap((c) => le16(c.charCodeAt(0)));
const pad = (b: Uint8Array, align: number, fill = 0): Uint8Array =>
  b.length % align === 0 ? b : concat(b, new Uint8Array(align - (b.length % align)).fill(fill));

export function guid(text: string): number[] {
  const h = text.replace(/-/g, '');
  const b = Array.from({ length: 16 }, (_, i) => parseInt(h.slice(i * 2, i * 2 + 2), 16));
  return [b[3]!, b[2]!, b[1]!, b[0]!, b[5]!, b[4]!, b[7]!, b[6]!, ...b.slice(8)];
}

/** String package with UTF-16 blocks. String IDs start at 1; the language name is string 1. */
export function stringPackage(language: string, languageName: string, texts: string[]): Uint8Array {
  const headerSize = 0x2e + language.length + 1;
  const blocks = [languageName, ...texts].map((t) => concat([0x14], utf16z(t)));
  const total = headerSize + blocks.reduce((n, b) => n + b.length, 0) + 1;
  return concat(le24(total), [0x04], le32(headerSize), le32(headerSize), new Uint8Array(32), le16(1), ascii(language), [0], ...blocks, [0]);
}

const op = (code: number, body: (Uint8Array | number[])[], scope = false): Uint8Array => {
  const size = 2 + body.reduce((n, b) => n + b.length, 0);
  return concat([code, size | (scope ? 0x80 : 0)], ...body);
};
const END = op(0x29, []);
/** prompt, help, question id, store, offset, flags */
const question = (prompt: number, help: number, id: number, offset: number, flags = 0): number[] =>
  [...le16(prompt), ...le16(help), ...le16(id), ...le16(1), ...le16(offset), flags];

export const SYNTHETIC_STRINGS = [
  'Synthetic Setup', 'Main', 'Advanced', 'System Date', 'Set the date.', 'System Time', 'Set the time.', // 2..8
  'BIOS Information', 'BIOS Version', 'SYNTHETIC-1', 'Fast Boot', 'Skips some tests at start.', // 9..13
  'Boot Mode', 'Selects the boot mode.', 'Automatic', 'Manual', 'Delay', 'Seconds to wait.', // 14..19
  'Boot Order', 'Sets the order.', 'Drive A', 'Drive B', 'Administrator Password', 'Sets a password.', // 20..25
  'Only in manual mode', 'Asset Name', 'Free text.', 'Value is not allowed.', 'CPU Settings', // 26..30
];

/** One form set with every common question type, nested conditions and a second form. */
export function formPackage(): Uint8Array {
  const option = (text: number, flags: number, value: number): Uint8Array => op(0x09, [le16(text), [flags, 0x00, value]]);
  const body = concat(
    op(0x0e, [guid(FORMSET_GUID), le16(2), le16(2), [0x01], guid('93039971-8545-4B04-B45E-32EB8326040E')], true),
    op(0x24, [guid(VARSTORE_GUID), le16(1), le16(0x40), ascii('Setup\0')]),
    op(0x5c, [le16(2), le16(0)]),
    op(0x5c, [le16(2), le16(1)]),
    op(0x01, [le16(1), le16(3)], true),
    op(0x02, [le16(9), le16(1), [0]]),
    op(0x03, [le16(10), le16(1), le16(11)]),
    op(0x1a, [question(5, 6, 1, 0xffff), [0x30]]),
    op(0x1b, [question(7, 8, 2, 0xffff), [0x30]]),
    op(0x0f, [question(30, 1, 3, 0xffff), le16(2)]),
    END,
    op(0x01, [le16(2), le16(4)], true),
    op(0x06, [question(12, 13, 0x10, 0), [0x01]], true), END,
    op(0x05, [question(14, 15, 0x11, 1), [0x10, 0, 1, 0]], true), option(16, 0x30, 0), option(17, 0, 1), END,
    op(0x0a, [], true),
    op(0x12, [le16(0x11), le16(0)]),
    op(0x07, [question(18, 19, 0x12, 2), [0x10, 0, 60, 1]], true), op(0x5b, [le16(0), [0x00, 5]]),
    op(0x10, [le16(29)], true), op(0x12, [le16(0x12), le16(13)]), END,
    END,
    END,
    op(0x19, [], true),
    op(0x14, [le16(0x11), le16(2), le16(0), le16(3)], true), op(0x17, []), END,
    op(0x23, [question(20, 21, 0x13, 4), [4, 0]], true), option(22, 0, 1), option(23, 0, 2), END,
    END,
    op(0x1c, [question(27, 28, 0x14, 8), [0, 16, 0]]),
    op(0x08, [question(24, 25, 0x15, 0x28), le16(3), le16(10)], true), END,
    END,
    END,
  );
  return concat(le24(body.length + 4), [0x02], body);
}

export function packageList(...packages: Uint8Array[]): Uint8Array {
  const body = concat(...packages, le24(4), [0xdf]);
  return concat(guid(FORMSET_GUID), le32(body.length + 20), body);
}

/** PE32+ EFI driver with the package list as resource "HII", as the UEFI specification describes. */
export function peWithHii(list: Uint8Array): Uint8Array {
  const text = pad(new Uint8Array([0x31, 0xc0, 0xc3]), 0x200);
  const directory = (named: number, ids: number, entries: number[]): number[] => [...new Array<number>(12).fill(0), ...le16(named), ...le16(ids), ...entries];
  const high = 0x80000000;
  const rsrcRva = 0x2000;
  const dataAt = 0x70;
  const rsrc = pad(concat(
    directory(1, 0, [...le32(high + 0x58), ...le32(high + 0x18)]),
    directory(0, 1, [...le32(1), ...le32(high + 0x30)]),
    directory(0, 1, [...le32(0), ...le32(0x48)]),
    le32(rsrcRva + dataAt), le32(list.length), le32(0), le32(0),
    le16(3), ascii('H\0I\0I\0'), new Uint8Array(dataAt - 0x58 - 8), list,
  ), 0x200);
  const section = (name: string, size: number, rva: number, raw: number, flags: number): number[] =>
    [...ascii(name.padEnd(8, '\0')), ...le32(size), ...le32(rva), ...le32(size), ...le32(raw), ...new Array<number>(12).fill(0), ...le32(flags)];
  const optional = concat(
    le16(0x20b), [14, 0], le32(text.length), le32(rsrc.length), le32(0), le32(0x1000), le32(0x1000),
    le32(0), le32(0), le32(0x1000), le32(0x200), le16(0), le16(0), le16(0), le16(0), le16(0), le16(0), le32(0),
    le32(rsrcRva + Math.ceil(rsrc.length / 0x1000) * 0x1000), le32(0x200), le32(0), le16(11), le16(0),
    new Uint8Array(32), le32(0), le32(16), new Uint8Array(16), le32(rsrcRva), le32(rsrc.length), new Uint8Array(13 * 8),
  );
  const header = concat(
    ascii('MZ'), new Uint8Array(0x3a), le32(0x40), ascii('PE\0\0'),
    le16(0x8664), le16(2), le32(0), le32(0), le32(0), le16(optional.length), le16(0x2022), optional,
    section('.text', text.length, 0x1000, 0x200, 0x60000020), section('.rsrc', rsrc.length, rsrcRva, 0x200 + text.length, 0x40000040),
  );
  return concat(pad(header, 0x200), text, rsrc);
}

const section = (type: number, body: Uint8Array | number[]): Uint8Array => concat(le24(body.length + 4), [type], body);

export function ffsFile(fileGuid: string, type: number, sections: Uint8Array[], raw?: Uint8Array): Uint8Array {
  const body = raw ?? concat(...sections.map((s, i) => (i === sections.length - 1 ? s : pad(s, 4))));
  const header = concat(guid(fileGuid), [0, 0], [type, 0x00], le24(body.length + 24), [0xf8]);
  const sum = header.reduce((n, b, i) => (i === 17 || i === 23 ? n : (n + b) & 255), 0);
  header[16] = (256 - sum) & 255;
  header[17] = 0xaa;
  return concat(header, body);
}

export function volume(files: Uint8Array[], size: number): Uint8Array {
  const header = concat(
    new Uint8Array(16), guid(FFS2_GUID), le32(size), le32(0), ascii('_FVH'), le32(0x0004feff), le16(0x48), le16(0), le16(0), [0, 2],
    le32(size / 0x1000), le32(0x1000), le32(0), le32(0),
  );
  let sum = 0;
  for (let i = 0; i < header.length; i += 2) sum = (sum + header[i]! + (header[i + 1]! << 8)) & 0xffff;
  header.set(le16((0x10000 - sum) & 0xffff), 0x32);
  const body = concat(header, ...files.map((f) => pad(f, 8, 0xff)));
  if (body.length > size) throw new Error(`Synthetic volume needs ${body.length} bytes, ${size} given.`);
  const out = new Uint8Array(size).fill(0xff);
  out.set(body);
  return out;
}

/** AMI NVAR store: `StdDefaults` holding a nested store with the variable `Setup`, and `Setup` itself. */
export function nvarStore(values: Uint8Array): Uint8Array {
  const entry = (name: string, data: Uint8Array): Uint8Array =>
    concat(ascii('NVAR'), le16(10 + 1 + name.length + 1 + data.length), [0xff, 0xff, 0xff], [0x83], [0], ascii(name), [0], data);
  return concat(entry('StdDefaults', entry('Setup', values)), entry('Setup', values), new Uint8Array(0x200).fill(0xff));
}

export function setupModule(): Uint8Array {
  const strings = [
    stringPackage('en-US', 'English', SYNTHETIC_STRINGS),
    stringPackage('de-DE', 'Deutsch', SYNTHETIC_STRINGS.map((s) => (s === 'Advanced' ? 'Erweitert' : s))),
  ];
  return peWithHii(packageList(formPackage(), ...strings));
}

/** 512 KB flash image: NVRAM volume, main volume with the setup driver inside a nested volume, firmware ID. */
export function syntheticImage(): Uint8Array {
  const values = new Uint8Array(0x40);
  values.set([1, 0, 5, 0, 1, 2]);
  const setup = ffsFile(SETUP_GUID, 0x07, [section(0x10, setupModule()), section(0x15, utf16z('Setup')), section(0x14, [...le16(1), ...utf16z('1.0')])]);
  const inner = volume([setup], 0x10000);
  const nested = ffsFile('9E21FD93-9C72-4C15-8C4B-E77F1DB2D792', 0x0b, [section(0x01, concat(le32(inner.length + 4), [0], section(0x17, inner)))]);
  // Version 1 layout: tag, core version, project, build time. All texts say that it is synthetic.
  const fid = concat(ascii('$FID'), [1], le16(0x40), ascii('SYNTH001'), new Uint8Array(0x40 - 15));
  const nvram = volume([ffsFile(NVAR_FILE_GUID, 0x01, [], nvarStore(values))], 0x10000);
  const main = volume([ffsFile(FID_FILE_GUID, 0x02, [section(0x19, fid)]), nested], 0x40000);
  const image = new Uint8Array(0x80000).fill(0xff);
  image.set(nvram, 0);
  image.set(main, 0x40000);
  return image;
}

export function syntheticZip(): Uint8Array {
  return zipSync({ 'readme.txt': new Uint8Array(ascii('Synthetic test file. No vendor data.')), 'SYNTH.F1': syntheticImage() });
}

if (import.meta.main) {
  const target = process.argv[2];
  if (!target) { console.error('Give an output file.'); process.exitCode = 2; } else {
    writeFileSync(target, target.toLowerCase().endsWith('.zip') ? syntheticZip() : syntheticImage());
    console.log(`Written: ${target}`);
  }
}
