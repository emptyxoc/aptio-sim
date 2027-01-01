import type { FirmwareModule } from '@aptio/contracts';
import { describe, expect, it } from 'vitest';
import { ASUS_FIELDS, readAsusFields } from '../../src/asus/number-fields.ts';

const SETUP = '899407D7-99FE-43D8-9A21-79EC328CAC21';
const module = (data: Uint8Array, guid = SETUP): FirmwareModule => ({ guid, sections: [{ kind: 'pe32', data }] }) as unknown as FirmwareModule;

function record(d: DataView, at: number, kind: number, params: number[]): void {
  for (const [o, v] of [[0, 0x2a], [0x18, 0x40000], [0x20, 0x100], [0x28, 0xf0], [0x30, 0x500], [0x38, kind]] as const) d.setUint32(at + o, v, true);
  params.forEach((v, i) => { d.setUint32(at + 0x3c + i * 4, v, true); });
}

describe('ASUS number fields', () => {
  it('reads both forms of the records', () => {
    const d = new Uint8Array(0x200);
    record(new DataView(d.buffer), 0x40, 2, [3000, 800, 1, 10, 800, 1, 5, 6, 7, 8]);
    record(new DataView(d.buffer), 0xa8, 0x1402, [8000, 800, 100, 6, 100, 1, 1, 5, 6, 7, 8]);
    const out = readAsusFields([module(d)]);
    expect(out.map((g) => [g.page, g.widget, g.value, g.text])).toEqual([
      [ASUS_FIELDS, '42:256:1280', 0xf0, '2,3000,800,1,1,10,800,1,5,6,7,8'],
      [ASUS_FIELDS, '42:256:1280', 0xf0, '2,8000,800,100,6,100,1,1,5,6,7,8'],
      [ASUS_FIELDS, 'typing', 0, undefined],
    ]);
  });

  it('reads the table of values around 0', () => {
    const d = new Uint8Array(0x200);
    record(new DataView(d.buffer), 0x40, 2, [63, -63 >>> 0, 1]);
    expect(readAsusFields([module(d)])[0]).toMatchObject({ property: 'signed', value: 0xf0, text: '2,63,-63' });
  });

  it('knows the boards where 0 means Auto', () => {
    const d = new Uint8Array(0x200);
    record(new DataView(d.buffer), 0x40, 1, [63, 16, 1, 1, 16, 1, 5, 6, 7, 8]);
    d.set([0x8d, 0x4c, 0x48, 0xd0], 0x120);
    d.set([0x85, 0xc9, 0x75, 6, 0x49, 0x83, 0x21, 0, 0xeb], 0x150);
    expect(readAsusFields([module(d)]).at(-1)).toMatchObject({ property: 'zeroIsAuto', value: 1 });
  });

  it('ignores other drivers and broken records', () => {
    const d = new Uint8Array(0x200);
    record(new DataView(d.buffer), 0x40, 2, [800, 3000, 1, 10, 800, 1, 5, 6, 7, 8]);
    expect(readAsusFields([module(d), module(d, 'B1DA0ADF-4F77-4070-A88E-BFFE1C60529A'), module(new Uint8Array(3))])).toEqual([]);
  });
});
