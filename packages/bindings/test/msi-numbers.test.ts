import type { FirmwareModel, NumberEntry } from '@aptio/contracts';
import { describe, expect, it } from 'vitest';
import { createMsiEntries } from '../src/msi-numbers.ts';
import type { MsiMachine } from '../src/msi-numbers.ts';

interface Field { prompt: string; offset: number; min?: number; max: number; step?: number; standard?: number; store?: string; records?: [property: string, value: number, text: string][] }

function entries(fields: Field[], ask?: () => MsiMachine): (prompt: string) => NumberEntry | null {
  const model = {
    varStores: [{ id: 'other', name: 'Setup' }, { id: 's', name: 'Setup' }, { id: 'cpu', name: 'CpuSetup' }],
    stringTables: [{ id: 't', languages: { 'en-US': Object.fromEntries(fields.map((f, i) => [i + 1, f.prompt])) } }],
    formSets: [{ id: 'f', stringTableId: 't', forms: [{ formId: 1, items: fields.map((f, i) => ({
      kind: 'numeric', key: f.prompt, questionId: f.offset, promptId: i + 1, radix: 'dec', storage: { varStoreId: f.store ?? 's', offset: f.offset, width: 2 }, range: { min: f.min ?? 0, max: f.max, step: f.step ?? 1 }, defaults: { standard: f.standard ?? 0 },
    })) }] }],
    resources: { geometry: fields.flatMap((f) => (f.records ?? []).map(([property, value, text]) => ({ page: 'msi/number-text', widget: String(f.offset), property, value, text, origin: { tag: 'extracted' } }))) },
  } as unknown as FirmwareModel;
  return createMsiEntries(model, ask);
}

const keys = (e: NumberEntry, typed: string): string => [...typed].reduce((text, key) => e.type!(text, key) ?? text, '');

// Records as they stand in the PRO Z790-A, the Z87-G45 and the Z270 and X299 boards. The expected results follow the code.
describe('numbers of Intel boards from MSI', () => {
  const volts: [string, number, string] = ['volts', 1481, ''];
  const intel = entries([
    { prompt: 'CPU Core Voltage', offset: 10, max: 2155, records: [volts, ['limits', 0, '600,2155,0,1,5,5']] },
    { prompt: 'DRAM Voltage', offset: 11, max: 2800, records: [volts, ['limits', 0, '800,2800,0,1000,10,20']] },
    { prompt: 'Addition CPU Voltage', offset: 12, max: 21_000, records: [volts] },
    { prompt: 'CPU Base Clock (MHz)', offset: 14, min: 7000, max: 65_535, standard: 10_000, records: [['clock', 1, '']] },
    { prompt: 'CPU Fan1 level 1 Fan Speed (V)', offset: 15, max: 1200, step: 12, standard: 156, records: [['clock', 0xf0, '']] },
    { prompt: 'tCL', offset: 16, max: 100, records: [['auto', 0, ''], ['limits', 0, '4,31,0,0,1,1']] },
    { prompt: 'CPU Ratio', offset: 17, max: 120, records: [['auto', 0, ''], ['limits', 1, '8,80,0,0,1,1']] },
    { prompt: 'Power Limit 1', offset: 10, store: 'cpu', max: 4095, records: [['auto', 64, '']] },
    { prompt: 'Rtt Wr', offset: 19, max: 255, records: [['auto', 0, ''], ['fixed', 6, '0,10,80,120,240,255']] },
    { prompt: 'Fan Count', offset: 18, min: 1, max: 9 },
  ]);
  const core = intel('CPU Core Voltage')!;

  it('writes volts with three or four decimals and no unit, and "Auto" only for the default', () => {
    expect([core.format(0), core.format(1350), core.format(1005)]).toEqual(['Auto', '1.350', '1.005']);
    expect(intel('Addition CPU Voltage')!.format(13_005)).toBe('1.3005');
  });
  it('rounds typed volts down, and takes too low ones as Auto', () => {
    expect([core.parse('1.35'), core.parse('1.354'), core.parse('0.3'), core.parse('Auto')]).toEqual([1350, 1350, 0, 0]);
    expect([intel('DRAM Voltage')!.parse('1.359'), intel('DRAM Voltage')!.parse('0.99')]).toEqual([1350, 980]);
  });
  it('keeps the old value when a voltage is too high', () => {
    expect([core.parse('2.5'), core.parse('9')]).toEqual([null, null]);
  });
  it('steps without a turn from one end to the other', () => {
    expect([core.next(0, 1), core.next(600, -1), core.next(600, 1), core.next(2155, 1), core.next(0, -1)]).toEqual([600, 0, 605, 2155, 0]);
    expect([intel('DRAM Voltage')!.next(980, 1), intel('DRAM Voltage')!.next(1350, -1)]).toEqual([1000, 1340]);
  });
  it('puts clocks at the nearest limit', () => {
    const clock = intel('CPU Base Clock (MHz)')!;
    expect([clock.format(10_000), clock.parse('102.5'), clock.parse('100'), clock.parse('99.5'), clock.parse('10.')]).toEqual(['100.00', 10_250, 10_000, 9950, 7000]);
    expect([clock.next(10_000, 1), clock.next(7000, -1)]).toEqual([10_001, 7000]);
  });
  it('writes the fan voltages of Z270 and X299 in hundredths', () => {
    const fan = intel('CPU Fan1 level 1 Fan Speed (V)')!;
    expect([fan.format(156), fan.format(1200), fan.next(156, 1), fan.parse('9'), keys(fan, '125')]).toEqual(['1.56', '12.00', 168, 900, '1.25']);
  });
  it('shows "Auto" for whole numbers of the list, also in CpuSetup', () => {
    const tcl = intel('tCL')!;
    expect([tcl.format(0), tcl.format(16), tcl.parse('3'), tcl.parse('32'), tcl.next(0, 1), tcl.next(4, -1), tcl.next(31, 1)]).toEqual(['Auto', '16', 0, null, 4, 0, 31]);
    expect(intel('CPU Ratio')!.parse('99')).toBe(80);
    expect(intel('Power Limit 1')!.format(0)).toBe('Auto');
  });
  it('takes only the fixed values of termination settings', () => {
    const rtt = intel('Rtt Wr')!;
    expect([rtt.parse('34'), rtt.parse('80'), rtt.next(0, 1), rtt.next(80, 1), rtt.next(80, -1), rtt.next(10, -1), rtt.next(255, 1)]).toEqual([80, 80, 10, 120, 10, 0, 255]);
  });
  it('leaves other numbers alone when they are out of range', () => {
    const plain = intel('Fan Count')!;
    expect([plain.plain, plain.parse('5'), plain.parse('0'), plain.parse('12'), plain.next(9, 1), plain.next(1, -1), plain.next(1, 1)]).toEqual([true, 5, null, null, 9, 1, 2]);
  });
  it('types the point by itself', () => {
    expect([keys(core, '1350'), keys(core, '1.35'), keys(core, '13507'), keys(core, 'auto')]).toEqual(['1.350', '1.35', '1.350', 'Auto']);
    expect([keys(intel('CPU Base Clock (MHz)')!, '100.25'), keys(intel('CPU Base Clock (MHz)')!, '99.5')]).toEqual(['100.25', '99.5']);
  });
});

// Records as they stand in the B450 Tomahawk Max and the X870 Tomahawk.
describe('numbers of AMD boards from MSI', () => {
  const amd = entries([
    { prompt: 'CPU Core Voltage', offset: 10, max: 15_500, records: [['flags', 0x12154, '9000,15500,125,125']] },
    { prompt: 'DRAM Voltage', offset: 11, max: 2500, records: [['flags', 0x12143, '800,2000,10,10']] },
    { prompt: 'tCL', offset: 12, max: 33, records: [['flags', 0x100120, '8,33,1,1']] },
    { prompt: 'tCWL', offset: 13, max: 20, records: [['flags', 0x102120, '9,20,1,1'], ['list', 9, '0,9,10,11,12,14,16,18,20']] },
    { prompt: 'Max CPU Boost Clock Override(+)', offset: 14, max: 200, records: [['flags', 0x42030, '0,200,25,25']] },
    { prompt: 'CPU Ratio', offset: 16, max: 8000, records: [['flags', 0x9142, '800,8000,25,25']] },
    { prompt: 'DRAM VDDQ Voltage', offset: 17, max: 2500, records: [['flags', 0x12143, '800,2500,5,5'], ['range', 1440, '1440,10,0,0']] },
  ]);
  const core = amd('CPU Core Voltage')!;

  it('follows the flags', () => {
    expect([core.format(0), core.format(13_125), amd('tCL')!.format(16), amd('Max CPU Boost Clock Override(+)')!.format(0)]).toEqual(['Auto', '1.3125 V', '16 T', '0 MHz']);
  });
  it('puts typed numbers at the limits of the table, then on the steps', () => {
    expect([core.parse('0.5'), core.parse('1.3'), core.parse('1.60'), core.parse('Auto')]).toEqual([9000, 13_000, 15_500, 0]);
    expect(amd('DRAM Voltage')!.parse('1.357')).toBe(1350);
    expect(amd('tCL')!.parse('99')).toBe(33);
  });
  it('stops at the ends, with Auto below the lowest value', () => {
    expect([core.next(0, 1), core.next(9000, 1), core.next(9000, -1), core.next(0, -1), core.next(15_500, 1)]).toEqual([9000, 9125, 0, 0, 15_500]);
    expect([amd('Max CPU Boost Clock Override(+)')!.next(0, 1), amd('Max CPU Boost Clock Override(+)')!.next(0, -1)]).toEqual([25, 0]);
  });
  it('takes only the values of a list', () => {
    const tcwl = amd('tCWL')!;
    expect([tcwl.parse('13'), tcwl.next(12, 1), tcwl.next(14, -1), tcwl.next(20, 1)]).toEqual([14, 14, 12, 20]);
  });
  it('fills the missing digits of a ratio with zeros', () => {
    const ratio = amd('CPU Ratio')!;
    expect([ratio.parse('36'), ratio.parse('36.5'), ratio.parse('5')]).toEqual([3600, 3650, 5000]);
  });
  it('uses larger steps in the upper range of memory voltages', () => {
    const vddq = amd('DRAM VDDQ Voltage')!;
    expect([vddq.next(1435, 1), vddq.next(1440, 1), vddq.next(1450, -1), vddq.next(1440, -1), vddq.parse('1.447')]).toEqual([1440, 1450, 1440, 1435, 1440]);
  });
  it('types the point by itself', () => {
    expect([keys(amd('DRAM Voltage')!, '1350'), keys(core, '.9'), keys(amd('CPU Ratio')!, '365'), keys(core, 'a'), keys(amd('tCL')!, '123')]).toEqual(['1.350', '0.9', '36.5', 'Auto', '12']);
  });
});

// Tables of the Z77 MPower.
describe('numbers of Z77 boards from MSI', () => {
  const z77 = entries([
    { prompt: 'tRCD', offset: 101, max: 15, records: [['low', 3, '']] },
    { prompt: 'tREFI', offset: 102, min: 2999, max: 60_000, standard: 2999, records: [['low', 2999, '']] },
    { prompt: 'DRAM Voltage', offset: 0x40e, min: 11_080, max: 24_655, step: 75, standard: 14_980, records: [['volts-q', 0x40e, '1,1']] },
    { prompt: 'CPU I/O Voltage', offset: 0x40d, min: 9500, max: 15_500, step: 200, standard: 10_500, records: [['volts-q', 0x40d, '1,5']] },
    { prompt: 'Adjust CPU Ratio', offset: 0x468, min: 15, max: 99, standard: 15, records: [['auto-q', 0x468, '']] },
    { prompt: '1-Core Ratio Limit', offset: 70, max: 255 },
  ]);
  const at = (prompt: string): NumberEntry => z77(prompt)!;

  it('writes "Auto" for 0 and 2999 of memory timings only', () => {
    expect([at('tRCD').format(0), at('tRCD').format(9), at('tREFI').format(2999), at('1-Core Ratio Limit').format(0)]).toEqual(['Auto', '9', 'Auto', '0']);
    expect(['2', '3', '9', '16', 'Auto'].map((t) => at('tRCD').parse(t))).toEqual([0, 0, 9, null, 0]);
    expect([at('tRCD').next(0, 1), at('tRCD').next(4, -1), at('tRCD').next(15, 1), at('tRCD').next(0, -1)]).toEqual([4, 0, 15, 0]);
  });

  it('writes voltages with four decimals and rounds them down to the steps', () => {
    expect([at('DRAM Voltage').format(14_980), at('DRAM Voltage').format(15_055)]).toEqual(['Auto', '1.5055']);
    expect([at('DRAM Voltage').parse('1.65'), at('DRAM Voltage').parse('3'), at('DRAM Voltage').parse('1')]).toEqual([16_480, null, null]);
    expect([at('CPU I/O Voltage').next(10_500, 1), at('CPU I/O Voltage').next(10_500, -1)]).toEqual([10_700, 9500]);
  });

  it('shows the default of the CPU ratio as "Auto"', () => {
    expect([at('Adjust CPU Ratio').format(15), at('Adjust CPU Ratio').next(15, 1), at('Adjust CPU Ratio').parse('45'), at('Adjust CPU Ratio').parse('100')]).toEqual(['Auto', 16, 45, null]);
  });
});

describe('numbers of X399 from MSI', () => {
  const at = entries([
    { prompt: 'CPU Ratio', offset: 371, max: 8000, records: [['flags', 0x9142, '800,6375,25,25'], ['start', 0, 'ratio'], ['floor', 0, 'ratio']] },
    { prompt: 'CPU Core Voltage', offset: 373, max: 15_500, records: [['flags', 0x12154, '9000,15500,125,125'], ['start', 0, 'vid']] },
    { prompt: 'DRAM CH_A/B Voltage', offset: 410, max: 2500, records: [['flags', 0x12143, '800,2000,10,10'], ['start', 1200, '']] },
  ], () => ({ ddr4: true, baseMHz: 3400, lowestMHz: 2200, vcore: 1.25 }));
  it('steps from the value of the machine while the field shows "Auto"', () => {
    expect(['CPU Ratio', 'CPU Core Voltage', 'DRAM CH_A/B Voltage'].map((p) => [at(p)!.format(0), at(p)!.next(0, 1), at(p)!.next(0, -1)]))
      .toEqual([['Auto', 3425, 3375], ['Auto', 12_625, 12_375], ['Auto', 1210, 1190]]);
  });
  it('does not set the ratio below the lowest P-state', () => {
    expect([at('CPU Ratio')!.parse('10'), at('CPU Ratio')!.parse('90')]).toEqual([2200, 6375]);
  });
});
