import type { FirmwareModule } from '@aptio/contracts';
import { describe, expect, it } from 'vitest';
import { OLD_PALETTE, OLD_TABLE, readOldColours } from '../../src/asus/old.ts';
import { readTseCode } from '../../src/common/tse-code.ts';

const module = (guid: string, data: Uint8Array): FirmwareModule => ({ guid, id: `${guid}#0`, sections: [{ kind: 'pe32', data }] }) as unknown as FirmwareModule;
const AGI = 'E79A7050-8109-40D1-B3C0-2A3C74C40204';
const AMITSE = 'B1DA0ADF-4F77-4070-A88E-BFFE1C60529A';

function bytes(size: number, at: number, words: number[]): Uint8Array {
  const d = new Uint8Array(size);
  const v = new DataView(d.buffer);
  words.forEach((w, i) => v.setUint32(at + i * 4, w, true));
  return d;
}

const PALETTE = [0, 0x98, 0x9800, 0x9898, 0x980000, 0x980098, 0x989800, 0x989898, 0x101010, 0x1010ff, 0x10ff10, 0x10ffff, 0xff1010, 0xff10f0, 0xffff10, 0xffffff];
const TABLE = [0, 1, 2, 3, 0x06090b, 0xa5b4b9, ...Array<number>(13).fill(7), 0x7c8b1b, 0x7c8b1b, 0xad8d0d, 0xad8d0d, 0xce4b19, 0xce4b19, 25, 26, 27, 28, 29, 30];

describe('colours of the first graphical ASUS setups', () => {
  it('finds the text colours and the colour table by their shape', () => {
    const got = readOldColours([module(AGI, bytes(400, 120, PALETTE)), module(AMITSE, bytes(600, 200, TABLE))]);
    expect(got.filter((c) => c.widget === OLD_PALETTE).map((c) => c.argb - 0xff000000)).toEqual(PALETTE);
    expect(got.filter((c) => c.widget === OLD_TABLE).map((c) => c.argb - 0xff000000)).toEqual(TABLE);
    expect(got.at(-1)!.origin).toEqual({ tag: 'extracted', moduleGuid: AMITSE, offset: 200 + 30 * 4 });
  });

  it('reads nothing from tables that are cut off', () => {
    expect(readOldColours([module(AGI, bytes(400, 120, PALETTE).subarray(0, 180)), module(AMITSE, bytes(600, 200, TABLE).subarray(0, 310))])).toEqual([]);
    expect(readOldColours([module(AMITSE, bytes(200, 0, TABLE.slice(10)))])).toEqual([]);
  });
});

describe('version numbers in AMITSE', () => {
  const code = [0x41, 0xb9, 2, 0, 0, 0, 0x48, 0x8b, 0xd3, 0xc7, 0x44, 0x24, 0x28, 0x08, 0x12, 0, 0, 0xc7, 0x44, 0x24, 0x20, 0x10, 0, 0, 0];
  const at = (from: number, part = code): Uint8Array => { const d = new Uint8Array(200); d.set(part, from); return d; };
  it('takes the three numbers from the call that formats them', () => {
    expect(readTseCode([module(AMITSE, at(50))]).map((g) => [g.widget, g.property, g.value])).toEqual([['tse', 'version', 0x02101208]]);
  });
  it('takes nothing without the first number, with other digits, or at the end of the file', () => {
    expect(readTseCode([module(AMITSE, at(50, code.slice(6)))])).toEqual([]);
    expect(readTseCode([module(AMITSE, at(50, code.map((b, i) => (i === 13 ? 0x0a : b))))])).toEqual([]);
    expect(readTseCode([module(AMITSE, at(50).subarray(0, 70))])).toEqual([]);
  });
});
