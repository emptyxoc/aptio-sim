import { describe, expect, it } from 'vitest';
import { codedEntry } from '../src/evga-numbers.ts';

const origin = { tag: 'extracted' } as const;

describe('numbers of EVGA boards', () => {
  it('writes and takes a voltage', () => {
    const e = codedEntry(0xff03, 999, 1, origin);
    expect([e.format(999), e.format(1500)]).toEqual(['Auto', '1.500']);
    // The help texts tell a range, but the board takes any number up to the code.
    expect([e.parse('1.35'), e.parse('1.3579'), e.parse('5'), e.parse('0.5'), e.parse('70'), e.parse('Auto')]).toEqual([1350, 1357, 5000, 999, 0xff03, 999]);
    expect([e.next(999, 1), e.next(1000, -1), e.next(999, -1), e.next(0xff03, 1)]).toEqual([1000, 999, 999, 0xff03]);
  });

  it('writes a clock, a signed number and a fan speed', () => {
    const clock = codedEntry(0xff01, 5000, 10, origin);
    expect([clock.format(10000), clock.parse('102.5')]).toEqual(['100.00', 10250]);
    const offset = codedEntry(0xff05, 0, 1, origin);
    expect([offset.format(0), offset.format(0x8000 | 50), offset.parse('-20'), offset.next(0, -1)]).toEqual(['+0', '-50', 0x8000 | 20, 0x8001]);
    expect([offset.next(0x8001, 1), offset.format(0x8000), offset.next(0x8000, 1)]).toEqual([0x8000, '-0', 1]);
    const fan = codedEntry(0xff02, 0, 5, origin);
    expect([0, 30, 100, 101].map((v) => fan.format(v))).toEqual(['OFF', '30%', 'MAX', 'SMART']);
    expect([fan.parse('45'), fan.parse('M'), fan.next(100, 1)]).toEqual([45, 100, 105]);
  });
});
