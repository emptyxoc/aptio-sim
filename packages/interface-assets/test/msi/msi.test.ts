import type { FirmwareModule } from '@aptio/contracts';
import { describe, expect, it } from 'vitest';
import { CLICK5_BAR, CLICK5_INFO, CLICK5_MAIN, readClick5 } from '../../src/msi/click5.ts';
import { GSE_COLOURS, GSE_LAYOUT, readGse } from '../../src/msi/gse.ts';

const AMITSE = 'B1DA0ADF-4F77-4070-A88E-BFFE1C60529A';
const module = (guid: string, data: Uint8Array, kind = 'pe32'): FirmwareModule => ({ guid, id: `${guid}#0`, sections: [{ kind, data }] }) as unknown as FirmwareModule;

/** A PE file of one section that covers everything from 0x200, with little helpers to write tables. */
function image(size: number) {
  const data = new Uint8Array(size);
  const v = new DataView(data.buffer);
  v.setUint32(0x3c, 0x80, true);
  v.setUint32(0x80, 0x4550, true);
  v.setUint16(0x86, 1, true);
  [0x200, 0x200].forEach((at, i) => v.setUint32(0x98 + 12 + i * 8, at, true));
  v.setUint32(0x98 + 16, size - 0x200, true);
  const guid = (o: number, n: number): void => { v.setUint32(o, 0x1000 + n, true); v.setUint16(o + 6, 0x4000, true); data[o + 8] = 0x80; };
  const part = (o: number, x: number, y: number, w: number, h: number, pictures: number[], kind = 0): void => {
    [x, y, w, h, kind].forEach((n, i) => v.setUint32(o + i * 8, n, true));
    pictures.forEach((n, i) => guid(o + 0x24 + i * 16, n));
  };
  return { data, v, guid, part, words: (o: number, list: number[]) => list.forEach((n, i) => v.setUint32(o + i * 4, n, true)) };
}
const nameOf = (n: number): string => `${(0x1000 + n).toString(16).toUpperCase().padStart(8, '0')}-0000-4000-8000-000000000000`;

describe('Click BIOS 4', () => {
  const make = (rows = 33): Uint8Array => {
    const m = image(0x2000);
    for (let i = 0; i < rows; i++) { m.v.setUint32(0x300 + i * 20, i + 1, true); m.guid(0x304 + i * 20, i + 1); }
    for (let i = 0; i < 25; i++) m.part(0x800 + i * 0x68, 10 + i, 20, 212, 178, [5, 6, 0x500, 0x500].map((n) => (n > 40 ? 1 : n)));
    const after = 0x800 + 25 * 0x68;
    for (let i = 0; i < 3; i++) m.part(after + 0x40 + i * 0x68, 600 + i, 239, 30, 15, [7, 8, 7, 8]);
    for (let i = 0; i < 5; i++) [578, 54 + i * 19, 440, 19, 162 + i].forEach((n, k) => m.v.setUint32(after + 0x200 + i * 0x28 + k * 8, n, true));
    return m.data;
  };

  it('is read from its three tables', () => {
    const got = readClick5([module(AMITSE, make())])!;
    const value = (widget: string, property: string): number | undefined => got.geometry.find((g) => g.widget === widget && g.property === property)?.value;
    expect([value(CLICK5_MAIN, '24:x'), value(CLICK5_MAIN, '0:p1'), value(CLICK5_MAIN, 'header')]).toEqual([34, 6, 1]);
    expect([value(CLICK5_BAR, '0:x'), value(CLICK5_BAR, '2:p0')]).toEqual([600, 7]);
    expect([value(CLICK5_INFO, '0:text'), value(CLICK5_INFO, '4:y')]).toEqual([162, 130]);
  });

  it('needs the whole number table, and survives a cut file', () => {
    expect(readClick5([module(AMITSE, make(20))])).toBeNull();
    expect(readClick5([module(AMITSE, make().subarray(0, 0x900))])).toBeNull();
  });
});

describe('Click BIOS with icon tabs', () => {
  /** The back button is known by its picture, 2F96427C-... */
  const BACK = 0x2f96427c - 0x1000;
  const make = (): Uint8Array => {
    const m = image(0x1000);
    m.part(0x400, 647, 168, 74, 29, [BACK, 21]);
    m.guid(0x478, 30);
    for (let i = 0; i < 8; i++) m.part(0x4b0 + i * 0x68, 47 + i * 100, 52, 114, 88, [1, 2, 1, 3]);
    [4, 5, 3, 2, 0].forEach((n, i) => { m.words(0xa00 + i * 24, [n, 1]); [82, 1 + i, 11 + i, 8].forEach((x, k) => m.v.setUint16(0xa08 + i * 24 + k * 2, x, true)); });
    m.words(0xb00, [128, 40, 1024, 768]);
    m.words(0xc00, [0, 0x2097ff, 2, 3, 4, 5, 6, 7, 0xa9a9a9, 0xadd8e6, 0x90ee90, 0xe0ffff, 12, 13, 14, 0xffffff]);
    return m.data;
  };
  const jpeg = new Uint8Array([0xff, 0xd8, 0xff, 0xc0, 0, 17, 8, 3, 0, 4, 0, 3, 0, 0, 0, 0, 0, 0, 0, 0, 0]);
  const files = [1, 2, 3, BACK, 21].map((n) => module(nameOf(n), new Uint8Array(4), 'raw')).concat(module(nameOf(30), jpeg, 'raw'));

  it('is read with places, picture files, windows and colours', () => {
    const got = readGse([module(AMITSE, make()), ...files])!;
    const value = (property: string): number | undefined => got.geometry.find((g) => g.widget === GSE_LAYOUT && g.property === property)?.value;
    expect([value('7:x'), value('8:x'), value(`0:p3:${nameOf(3)}`), value('back:x'), value(`background:${nameOf(30)}`)]).toEqual([747, undefined, 1, 647, 1]);
    expect([value('window0:h'), value('window0:top'), value('grid:rows')]).toEqual([5, 15, 40]);
    const colours = got.colours.filter((c) => c.widget === GSE_COLOURS);
    expect([colours.length, colours[1]!.argb, colours[15]!.argb]).toEqual([16, 0xff2097ff, 0xffffffff]);
  });

  it('is not read without its picture files, or from a cut file', () => {
    expect(readGse([module(AMITSE, make())])).toBeNull();
    expect(readGse([module(AMITSE, make().subarray(0, 0x700)), ...files])).toBeNull();
    expect(readGse([module(AMITSE, new Uint8Array(3)), ...files])).toBeNull();
  });
});
