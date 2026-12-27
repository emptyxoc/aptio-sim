import type { FirmwareModule } from '@aptio/contracts';
import { FirmwareError } from '@aptio/contracts';
import { describe, expect, it } from 'vitest';
import { readSkinAreas, readSkinFile, readSkinPalette } from '../../src/gigabyte/skin.ts';
import { module, u32 } from '../common/synthetic.ts';

const AMITSE = 'B1DA0ADF-4F77-4070-A88E-BFFE1C60529A';
const any = module('A', []) as FirmwareModule;
const tse = module(AMITSE, []) as FirmwareModule;

function bmp(width: number, height: number): number[] {
  const size = 54 + Math.ceil((width * 3) / 4) * 4 * height;
  const b = new Uint8Array(size);
  const v = new DataView(b.buffer);
  b.set([0x42, 0x4d]);
  v.setUint32(2, size, true);
  v.setUint32(10, 54, true);
  v.setUint32(14, 40, true);
  v.setInt32(18, width, true);
  v.setInt32(22, height, true);
  v.setUint16(26, 1, true);
  v.setUint16(28, 24, true);
  return [...b];
}
const record = (role: number, file: number[], size = file.length): number[] => [...u32(0x45535447), ...u32(role), ...u32(size), ...u32(0), ...new Array<number>(32).fill(0), ...file];

describe('picture skin of the 2012 to 2014 boards', () => {
  it('reads the pictures and uses the role as number', () => {
    const got = readSkinFile(any, 0, new Uint8Array([...record(2, bmp(24, 25)), ...record(10, bmp(24, 100))]));
    expect(got?.pack.type).toBe('gigabyte-skin');
    expect(got?.pictures.map((p) => [p.index, p.format, p.width, p.height])).toEqual([[2, 'bmp', 24, 25], [10, 'bmp', 24, 100]]);
  });

  it('ignores other files, and stops at an entry that is larger than the file', () => {
    expect(readSkinFile(any, 0, new Uint8Array(200))).toBeNull();
    expect(readSkinFile(any, 0, new Uint8Array([...record(2, bmp(24, 25)), ...record(3, bmp(8, 8), 0x7fffffff)]))?.pictures).toHaveLength(1);
  });

  it('refuses a file with too many entries', () => {
    const many = new Uint8Array(Array.from({ length: 300 }, () => record(1, [])).flat());
    expect(() => readSkinFile(any, 0, many)).toThrow(FirmwareError);
  });

  const row = (kind: number, w: number, h: number, y: number, x: number, fg: number): number[] => [...u32(kind), ...u32(1), w, h, y, x, fg, 0x70, 0, 0, 0, 0, 0, 0];
  const table = [...row(4, 128, 5, 1, 0, 7), ...row(0, 83, 21, 7, 1, 9), ...row(2, 41, 8, 7, 86, 9), ...row(3, 41, 11, 17, 86, 9), ...row(5, 128, 1, 29, 0, 7)];

  it('reads the page areas from the setup browser only', () => {
    const data = new Uint8Array([...new Array<number>(16).fill(0xcc), ...table]);
    const got = readSkinAreas(tse, data);
    const list = Object.fromEntries(got.filter((g) => g.widget === 'list').map((g) => [g.property, g.value]));
    expect(list).toEqual({ columns: 83, rows: 21, row: 7, column: 1, colour: 9 });
    expect(readSkinAreas(any, data)).toEqual([]);
    expect(readSkinAreas(tse, data.subarray(0, 90))).toEqual([]);
  });

  it('refuses areas outside the screen', () => {
    expect(readSkinAreas(tse, new Uint8Array(table.map((b, i) => (i === 28 ? 250 : b))))).toEqual([]);
  });

  it('needs the drawing protocol for the colours', () => {
    const colours = [[0, 0, 0], [255, 136, 0], [0, 152, 0], [152, 152, 0], [0, 0, 152], [152, 0, 152], [0, 64, 128], [152, 152, 152], [16, 16, 16], [255, 255, 16], [16, 255, 16], [255, 255, 224], [16, 16, 255], [240, 16, 255], [80, 255, 255], [255, 255, 255]].flatMap((c) => [...c, 0]);
    const guid = [0x9a, 0x44, 0xc9, 0xfb, 0x1c, 0x68, 0x17, 0x45, 0xab, 0x91, 0x09, 0x72, 0xac, 0xde, 0x77, 0xb4];
    const got = readSkinPalette(any, new Uint8Array([...guid, ...colours]));
    expect(got).toHaveLength(16);
    expect([got[1]!.argb, got[9]!.argb]).toEqual([0xff0088ff, 0xff10ffff]);
    expect(readSkinPalette(any, new Uint8Array(colours))).toEqual([]);
  });
});
