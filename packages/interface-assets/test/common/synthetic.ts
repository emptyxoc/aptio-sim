/** Builders for artificial test data. No byte here comes from a firmware image. */
import type { FirmwareModule, SectionKind } from '@aptio/contracts';

export const bytes = (...n: number[]): number[] => n;
export const u16 = (n: number): number[] => [n & 255, (n >>> 8) & 255];
export const u32 = (n: number): number[] => [n & 255, (n >>> 8) & 255, (n >>> 16) & 255, (n >>> 24) & 255];
export const u32be = (n: number): number[] => u32(n).reverse();
export const zeros = (n: number): number[] => new Array<number>(n).fill(0);

/** Structurally complete PNG with dummy pixel data and checksums. */
export function png(width: number, height: number, dataSize = 5): Uint8Array {
  const chunk = (type: string, body: number[]): number[] => [...u32be(body.length), ...[...type].map((c) => c.charCodeAt(0)), ...body, 1, 2, 3, 4];
  return Uint8Array.from([
    0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a,
    ...chunk('IHDR', [...u32be(width), ...u32be(height), 8, 6, 0, 0, 0]),
    ...chunk('IDAT', new Array<number>(dataSize).fill(7)),
    ...chunk('IEND', []),
  ]);
}

/** Structurally complete JPEG: APP0, SOF0, SOS, stuffed data with a restart marker, EOI. */
export function jpeg(width: number, height: number): Uint8Array {
  return Uint8Array.from([
    0xff, 0xd8, 0xff, 0xe0, 0, 4, 1, 2,
    0xff, 0xc0, 0, 11, 8, height >> 8, height & 255, width >> 8, width & 255, 1, 1, 0x11, 0,
    0xff, 0xda, 0, 8, 1, 1, 0, 0, 63, 0,
    0x12, 0xff, 0x00, 0x34, 0xff, 0xd0, 0x56, 0xff, 0xd9,
  ]);
}

export function bmp(width: number, height: number): Uint8Array {
  const pixels = ((width * 24 + 31) >>> 5) * 4 * height;
  return Uint8Array.from([
    0x42, 0x4d, ...u32(54 + pixels), ...zeros(4), ...u32(54), ...u32(40), ...u32(width), ...u32(height),
    ...u16(1), ...u16(24), ...zeros(24), ...new Array<number>(pixels).fill(9),
  ]);
}

export function gif(width: number, height: number): Uint8Array {
  return Uint8Array.from([
    0x47, 0x49, 0x46, 0x38, 0x39, 0x61, ...u16(width), ...u16(height), 0, 0, 0,
    0x21, 0xf9, 4, 0, 0, 0, 0, 0,
    0x2c, ...zeros(4), ...u16(width), ...u16(height), 0, 2, 2, 0x4c, 1, 0, 0x3b,
  ]);
}

export function module(guid: string, sections: { kind: SectionKind; data: Uint8Array }[], n = 0): FirmwareModule {
  return { id: `${guid}#${n}`, guid, fileType: 'freeform', volumeIndex: 0, imageOffset: null, sections };
}

/** Win32 resource file. */
export function resFile(entries: { type: number | string; name: number | string; data: Uint8Array }[]): Uint8Array {
  const id = (v: number | string): number[] => (typeof v === 'number' ? [0xff, 0xff, ...u16(v)] : [...[...v].flatMap((c) => u16(c.charCodeAt(0))), 0, 0]);
  const pad = (a: number[]): number[] => { while (a.length & 3) a.push(0); return a; };
  const out: number[] = [...u32(0), ...u32(32), 0xff, 0xff, 0, 0, 0xff, 0xff, 0, 0, ...zeros(16)];
  for (const e of entries) {
    const names = pad([...id(e.type), ...id(e.name)]);
    out.push(...u32(e.data.length), ...u32(8 + names.length + 16), ...names, ...u32(0), ...u16(0x30), ...u16(0x409), ...zeros(8), ...e.data);
    pad(out);
  }
  return Uint8Array.from(out);
}

export interface TestNode { handler?: number; string?: number; cls: number; parent: number; widget: number; style: number }
export const node = (n: TestNode): number[] => [
  ...u32(n.handler ?? 0), ...u32(0), ...u32(n.string ?? 0), ...u32(n.string ? 0x69 : 0), ...u32(n.cls), ...u32(n.parent), ...u32(n.widget), ...u32(n.style),
];
export const record = (style: number, property: number, value: number[] | number): number[] => {
  const v = typeof value === 'number' ? u32(value) : value;
  return [...u32(style), ...u32(property), ...v, ...zeros(16 - v.length)];
};
/** A style list with its closing record. */
export const list = (style: number, props: [number, number[] | number][]): number[] => [
  ...props.flatMap(([p, v]) => record(style, p, v)), ...record(style, 0, 0),
];
export const SHEET_END = zeros(24);

/**
 * PE32+ file with one code and one data section, addresses equal to file offsets as in AMITSE.
 * `code` receives the data offsets and may return LEA instructions to them.
 */
export function pe(data: number[][], code: (at: number[], codeStart: number) => number[] = () => []): Uint8Array {
  const codeStart = 0x200;
  const codeSize = 0x200;
  const dataStart = codeStart + codeSize;
  const at: number[] = [];
  const body: number[] = [];
  for (const part of data) {
    while (body.length & 15) body.push(0xcc);
    at.push(dataStart + body.length);
    body.push(...part);
  }
  while (body.length & 15) body.push(0xcc);
  const section = (name: string, start: number, size: number, flags: number): number[] => [
    ...[...name.padEnd(8, '\0')].map((c) => c.charCodeAt(0)), ...u32(size), ...u32(start), ...u32(size), ...u32(start), ...zeros(12), ...u32(flags),
  ];
  const head = [
    0x4d, 0x5a, ...zeros(0x3a), ...u32(0x40), 0x50, 0x45, 0, 0, ...u16(0x8664), ...u16(2), ...zeros(12), ...u16(0xf0), ...u16(0x22),
    ...u16(0x20b), ...zeros(0xee), ...section('.text', codeStart, codeSize, 0x60000020), ...section('.data', dataStart, body.length, 0xc0000040),
  ];
  const text = code(at, codeStart);
  return Uint8Array.from([...head, ...zeros(codeStart - head.length), ...text, ...new Array<number>(codeSize - text.length).fill(0xcc), ...body]);
}

/** LEA rcx, [rip+disp32] placed at `site`. */
export const lea = (site: number, target: number): number[] => [0x48, 0x8d, 0x0d, ...u32(target - site - 7)];
