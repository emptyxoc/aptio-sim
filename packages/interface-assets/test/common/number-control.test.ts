import type { FirmwareModule } from '@aptio/contracts';
import { describe, expect, it } from 'vitest';
import { readAsrockNumbers } from '../../src/asrock/number-items.ts';
import { readNumberControl } from '../../src/common/number-control.ts';

const AMITSE = 'B1DA0ADF-4F77-4070-A88E-BFFE1C60529A';
const pad = (code: number[], before = 64): Uint8Array => Uint8Array.from([...Array<number>(before).fill(0xcc), ...code, ...Array<number>(128).fill(0xcc)]);
const rules = (code: number[]): Record<string, number> => {
  const module = { guid: AMITSE, sections: [{ kind: 'pe32', data: pad(code) }] } as unknown as FirmwareModule;
  return Object.fromEntries(readNumberControl([module]).map((g) => [g.property, g.value]));
};
/** Fields of a control: minimum A0h, maximum A8h, step B8h. */
const at = (n: number): number[] => [n, 0, 0, 0];
const plus = [0x83, 0xfb, 0x0a, 0x75, 0x20];

describe('number control of AMITSE', () => {
  it('tells setups that stop at the limits from those that go round', () => {
    // cmp rax, [rsi+A8h]; je
    expect(rules([...plus, 0x48, 0x3b, 0x86, ...at(0xa8), 0x74, 0x10])).toEqual({ ends: 0, grid: 0, outside: 0 });
    // mov rcx, [rsi+A8h]; cmp rax, rcx; je
    expect(rules([...plus, 0x48, 0x8b, 0x8e, ...at(0xa8), 0x48, 0x3b, 0xc1, 0x74, 0x10])).toMatchObject({ ends: 0 });
    // cmp rax, [rsi+A8h]; jne; mov rax, [rsi+A0h]
    expect(rules([...plus, 0x48, 0x3b, 0x86, ...at(0xa8), 0x75, 0x09, 0x48, 0x8b, 0x86, ...at(0xa0)])).toMatchObject({ ends: 1 });
  });

  it('finds how Enter treats a number between two steps', () => {
    const divide = [0x33, 0xd2, 0x48, 0x8b, 0xc1, 0x48, 0xf7, 0xf1, 0x48, 0x85, 0xd2, 0x74, 0x08];
    expect(rules([0x48, 0x8b, 0x8e, ...at(0xb8), ...divide])).toMatchObject({ grid: 1 });
    expect(rules([0x48, 0x8b, 0x8e, ...at(0xb8), 0x48, 0x2b, 0x86, ...at(0xa0), ...divide])).toMatchObject({ grid: 2 });
  });

  it('finds setups that correct a number outside the limits', () => {
    // mov rax, [rdi+E0h]; cmp rsi, rax; cmova rsi, rax
    expect(rules([0x48, 0x8b, 0x87, ...at(0xe0), 0x48, 0x3b, 0xf0, 0x48, 0x0f, 0x47, 0xf0])).toMatchObject({ outside: 1 });
    // The same with two jumps and the number of the message.
    expect(rules([0x48, 0x8b, 0x83, ...at(0xb8), 0x48, 0x3b, 0xe8, 0x7c, 0x0c, 0x48, 0x8b, 0x83, ...at(0xc0), 0x48, 0x3b, 0xe8, 0x7e, 0x35, 0x48, 0x8b, 0x0d, ...at(0), 0xba, 0x88, 0, 0, 0])).toMatchObject({ outside: 1 });
  });

  it('marks what was not found, and returns nothing without the setup browser', () => {
    const module = { guid: AMITSE, sections: [{ kind: 'pe32', data: new Uint8Array(10) }] } as unknown as FirmwareModule;
    expect(readNumberControl([module]).map((g) => g.origin.tag)).toEqual(['inferred', 'inferred', 'inferred']);
    expect(readNumberControl([])).toEqual([]);
  });
});

describe('lists of numbers in older ASRock setups', () => {
  /** `lea rax, [rip+d]; mov r8d, FFFFh; mov ax, [rax+rdx*2]`, then the list. */
  const walk = (list: number[]): Uint8Array => pad([0x48, 0x8d, 0x05, ...at(10), 0x41, 0xb8, 0xff, 0xff, 0, 0, 0x66, 0x8b, 0x04, 0x50, ...list]);

  it('reads the ids up to the end mark', () => {
    expect(readAsrockNumbers(walk([0x1e, 4, 0x1f, 4, 0xff, 0xff]), AMITSE).map((g) => [g.widget, g.property])).toEqual([['1054', 'auto'], ['1055', 'auto']]);
  });

  it('drops a list that does not look like one and survives addresses outside the file', () => {
    expect(readAsrockNumbers(walk([0x1e, 4, 0, 0, 0xff, 0xff]), AMITSE)).toEqual([]);
    const far = walk([0x1e, 4, 0xff, 0xff]);
    far.set([0, 0, 0, 0x7f], 64 + 3);
    expect(readAsrockNumbers(far, AMITSE)).toEqual([]);
    expect(readAsrockNumbers(new Uint8Array(8), AMITSE)).toEqual([]);
  });
});
