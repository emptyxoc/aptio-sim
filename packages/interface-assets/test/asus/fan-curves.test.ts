import type { FirmwareModule } from '@aptio/contracts';
import { describe, expect, it } from 'vitest';
import { ASUS_FAN_CURVES, readAsusFanCurves } from '../../src/asus/fan-curves.ts';

const module = (data: Uint8Array): FirmwareModule => ({ guid: '899407D7-99FE-43D8-9A21-79EC328CAC21', sections: [{ kind: 'pe32', data }] }) as unknown as FirmwareModule;
const PWM = [20, 65, 70, 100, 125, 20, 70, 100, 100, 100];
const DC = [25, 30, 70, 100, 125, 60, 60, 100, 100, 100];

describe('ASUS fan curves', () => {
  it('reads runs of lines and leaves out the critical temperature', () => {
    const d = new Uint8Array(0x80);
    d.set([...PWM, ...DC], 0x10);
    d.set([...PWM, ...PWM], 0x40);
    expect(readAsusFanCurves([module(d)]).map((g) => [g.page, g.widget, g.value, g.origin.offset, g.text])).toEqual([
      [ASUS_FAN_CURVES, '0', 4, 0x10, '20,20 65,70 70,100 100,100;25,60 30,60 70,100 100,100'],
      [ASUS_FAN_CURVES, '1', 4, 0x40, '20,20 65,70 70,100 100,100;20,20 65,70 70,100 100,100'],
    ]);
  });

  it('wants two lines in order and survives a cut file', () => {
    const d = new Uint8Array(0x80);
    d.set(PWM, 0x10);
    d.set([70, 65, 20, 100, 125, 20, 70, 100, 100, 100, ...DC], 0x40);
    expect(readAsusFanCurves([module(d)])).toEqual([]);
    expect(readAsusFanCurves([module(Uint8Array.from(PWM.slice(0, 7)))])).toEqual([]);
  });
});
