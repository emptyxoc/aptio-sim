import type { FirmwareModel } from '@aptio/contracts';
import { describe, expect, it } from 'vitest';
import { createAsusFields } from '../src/asus-fields.ts';

const origin = { tag: 'extracted' as const };
const text = (questionId: number, offset: number): unknown => ({ key: `q${questionId}`, kind: 'string', questionId, storage: { varStoreId: 'v', offset } });

function of(zeroIsAuto: number, fields: [string, number, string][]): ReturnType<typeof createAsusFields> {
  const page = 'asus/number-fields';
  return createAsusFields({
    resources: { geometry: [...fields.map(([widget, value, t]) => ({ page, widget, property: 'field', value, text: t, origin })), { page, widget: 'typing', property: 'zeroIsAuto', value: zeroIsAuto, origin }] },
    varStores: [{ id: 'v', size: 500 }],
    formSets: [{ forms: [{ items: [text(1, 10), text(2, 20), text(3, 30)] }] }],
  } as unknown as FirmwareModel);
}
const BCLK = '2,3000,800,1,1,10,800,1,4294967295,4294967295,4294967295,4294967295';
// Lowest 1.2, highest 1.92 volts, yellow from the 31st step.
const DRAM = '2,192000,120000,500,1,100000,1,1,30,60,90,120';
const Z890 = '2,8000,800,100,6,100,1,1,4294967295,4294967295,4294967295,4294967295';

describe('ASUS text fields', () => {
  const fields = of(1, [['1:10:500', 8, BCLK], ['97:20:500', 18, DRAM]]);

  it('finds a field by question id, or by its place', () => {
    expect([fields('q1')?.place, fields('q2')?.place, fields('q3')]).toEqual([8, 18, null]);
  });

  it('writes the text from the position', () => {
    const [clock, dram] = [fields('q1')!, fields('q2')!];
    expect([clock.text(0), clock.text(800), clock.text(1005)]).toEqual(['Auto', '80.0', '100.5']);
    expect([dram.text(1), dram.text(91)]).toEqual(['1.20000', '1.65000']);
  });

  it('reads typed texts', () => {
    const dram = fields('q2')!;
    const typed = (t: string, old = 7): string => dram.text(dram.accept(t, old));
    expect([typed('1.65'), typed('1.6501'), typed('9'), typed('1'), typed('a'), typed('0')]).toEqual(['1.65000', '1.65500', '1.92000', '1.20000', 'Auto', 'Auto']);
    expect([typed(''), typed('1.6x'), typed('1.2.3')]).toEqual(Array(3).fill(dram.text(7)));
    const newer = of(0, [['2:20:500', 18, DRAM]])('q2')!;
    expect(newer.text(newer.accept('0', 7))).toBe('1.20000');
  });

  it('steps from Auto to the highest value and stops at both ends', () => {
    const clock = fields('q1')!;
    expect([clock.next(0, 1), clock.next(800, 1), clock.next(800, -1), clock.next(0, -1), clock.next(3000, 1)]).toEqual([800, 801, 0, 0, 3000]);
  });

  it('colours high values', () => {
    const dram = fields('q2')!;
    expect([dram.colour(0), dram.colour(30), dram.colour(31), dram.colour(61), dram.colour(91), dram.colour(121)]).toEqual(['', '', '\x1b[;44;m', '\x1b[;43;m', '\x1b[;35;m', '\x1b[;42;m']);
  });

  it('steps through values around 0', () => {
    const page = 'asus/number-fields';
    const skew = createAsusFields({
      resources: { geometry: [{ page, widget: '1:10:500', property: 'signed', value: 8, text: '2,63,-63', origin }] }, varStores: [], formSets: [{ forms: [{ items: [text(1, 10)] }] }],
    } as unknown as FirmwareModel)('q1')!;
    expect([0, 1, 63, 65535, 65473].map((n) => skew.text(n))).toEqual(['Auto', '+1', '+63', '-1', '-63']);
    expect([skew.next(0, -1), skew.next(65535, 1), skew.next(63, 1), skew.next(65473, -1)]).toEqual([65535, 0, 63, 65473]);
    expect([skew.accept('5', 7), skew.accept('Auto', 7)]).toEqual([7, 0]);
  });

  it('counts steps that are no whole numbers', () => {
    const ratio = of(0, [['1:10:500', 8, Z890]])('q1')!;
    expect([1, 2, 3, 7].map((n) => ratio.text(n))).toEqual(['8.00', '8.16', '8.33', '9.00']);
    expect(ratio.text(ratio.accept('8.2', 0))).toBe('8.33');
  });
});
