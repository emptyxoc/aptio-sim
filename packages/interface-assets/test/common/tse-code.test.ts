import type { FirmwareModule } from '@aptio/contracts';
import { expect, it } from 'vitest';
import { readTseCode } from '../../src/common/tse-code.ts';

const AMITSE = 'B1DA0ADF-4F77-4070-A88E-BFFE1C60529A';
const read = (...parts: number[][]): Record<string, number> => {
  const data = Uint8Array.from([...new Array<number>(32).fill(0xcc), ...parts.flat(), ...new Array<number>(32).fill(0xcc)]);
  return Object.fromEntries(readTseCode([{ guid: AMITSE, id: 'a#0', sections: [{ kind: 'pe32', data }] } as unknown as FirmwareModule]).map((g) => [String(g.property), g.value]));
};
const MAJOR = [0x41, 0xb9, 2, 0, 0, 0];

it('reads the version from both forms of the call', () => {
  expect(read(MAJOR, [0xc7, 0x44, 0x24, 0x28, 0x08, 0x12, 0, 0, 0xc7, 0x44, 0x24, 0x20, 0x10, 0, 0, 0])).toEqual({ version: 0x02101208 });
  expect(read(MAJOR, [0x48, 0xc7, 0x44, 0x24, 0x28, 0x46, 0x12, 0, 0, 0x48, 0xc7, 0x44, 0x24, 0x20, 0x17, 0, 0, 0])).toEqual({ version: 0x02171246 });
});

it('takes the year from the text the call refers to', () => {
  const call = [0x48, 0xc7, 0x44, 0x24, 0x28, 0x84, 0x12, 0, 0, 0x48, 0xc7, 0x44, 0x24, 0x20, 0x22, 0, 0, 0];
  // mov ecx, [rip + distance]: over MAJOR and the call to the text behind them.
  const load = [0x8b, 0x0d, MAJOR.length + call.length, 0, 0, 0];
  expect(read(load, MAJOR, call, [0x32, 0x30, 0x32, 0x36, 0])).toEqual({ version: 0x02221284, year: 2026 });
});

it('reads the function of the Z97 boards, and nothing from numbers that disagree', () => {
  expect(read([0x48, 0xc7, 0x01, 2, 0, 0, 0, 0x48, 0xc7, 0x02, 0x16, 0, 0, 0, 0x49, 0xc7, 0x00, 0x40, 0x12, 0, 0, 0xc3])).toEqual({ version: 0x02161240 });
  const call = (build: number): number[] => [...MAJOR, 0xc7, 0x44, 0x24, 0x28, build, 0x12, 0, 0, 0xc7, 0x44, 0x24, 0x20, 0x10, 0, 0, 0];
  expect(read(call(0x08), call(0x09))).toEqual({});
});
