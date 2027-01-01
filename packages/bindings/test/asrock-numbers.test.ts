import type { FirmwareModel, GeometryRecord, Question } from '@aptio/contracts';
import { describe, expect, it } from 'vitest';
import { createAsrockEntries } from '../src/asrock-numbers.ts';
import { readNumberRules } from '../src/number-rules.ts';

const origin = { tag: 'extracted' as const };
const question = (questionId: number, standard: number, range: Question['range']): Question => ({
  key: `q${questionId}`, kind: 'numeric', questionId, promptId: questionId, helpId: 0, flags: {}, defaults: { standard }, radix: 'dec', range, origin,
} as unknown as Question);

function model(geometry: Partial<GeometryRecord>[]): FirmwareModel {
  const items = [
    question(1, 0, { min: 0, max: 255, step: 1 }), question(2, 9000, { min: 9000, max: 14600, step: 50 }),
    question(3, 0, { min: 0, max: 2000, step: 5 }), question(4, 0, { min: 0, max: 9, step: 1 }),
  ];
  return {
    interface: { vendor: 'asrock' }, resources: { geometry: geometry.map((g) => ({ origin, ...g })) },
    formSets: [{ id: 's', stringTableId: 't', forms: [{ formId: 1, items }] }],
    stringTables: [{ id: 't', languages: { 'en-US': { 1: '\x1b{a1#CPU Ratio', 2: '\x1b{a1#\x1b{f4#PLL Voltage', 3: 'Old Voltage', 4: 'Plain' } } }],
  } as unknown as FirmwareModel;
}

describe('ASRock numbers', () => {
  it('writes the default as "Auto" and reads typed texts', () => {
    const of = createAsrockEntries(model([]), null);
    const ratio = of('q1')!;
    expect([ratio.format(0), ratio.format(45), ratio.parse('48'), ratio.parse('A'), ratio.parse('')]).toEqual(['Auto', '45', 48, 0, 0]);
    const pll = of('q2')!;
    // The default is the lowest voltage here, not 0.
    expect([pll.format(9000), pll.format(10500)]).toEqual(['Auto', '1.0500']);
    expect([pll.parse('1.05'), pll.parse('1'), pll.parse('1.23456'), pll.parse('auto')]).toEqual([10500, 10000, 12345, 9000]);
    expect([pll.next(14600, 1), pll.next(14580, 1), pll.next(9000, -1), pll.next(9000, 1)]).toEqual([14600, 14580, 9000, 9050]);
    expect([of('q3'), of('q4')]).toEqual([null, null]);
  });

  it('takes both marks from the lists of older images', () => {
    const page = 'asrock/number-items';
    const old = createAsrockEntries(model([{ page, widget: '3', property: 'auto', value: 1 }, { page, widget: '3', property: 'decimals', value: 3 }]), null)('q3')!;
    expect([old.format(0), old.format(1350), old.parse('1.5'), old.ranged]).toEqual(['Auto', '1.350', 1500, true]);
  });

  it('turns the records of the number control into rules', () => {
    const page = 'setup/number-control';
    const control = (ends: number, grid: number, outside: number) => readNumberRules(model([
      { page, widget: 'number', property: 'ends', value: ends }, { page, widget: 'number', property: 'grid', value: grid }, { page, widget: 'number', property: 'outside', value: outside },
    ]));
    expect(control(1, 0, 0)).toEqual({ wraps: true, grid: 'keep', outside: 'refuse' });
    expect(control(0, 2, 1)).toEqual({ wraps: false, grid: 'from-minimum', outside: 'nearest' });
    expect(readNumberRules(model([]))).toBeNull();
  });
});
