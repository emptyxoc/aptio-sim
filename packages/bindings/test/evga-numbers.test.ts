import { describe, expect, it } from 'vitest';
import { codedEntry, limitsFromHelp } from '../src/evga-numbers.ts';

const origin = { tag: 'extracted' } as const;

describe('numbers of EVGA boards', () => {
  it('reads the limits from the help text', () => {
    expect(limitsFromHelp('... Normal : 0.800 ~ 1.550 V Extreme : 0.800 ~ 1.650 V Default : 1.050 V', 1000)).toEqual({ min: 800, max: 1650 });
    expect(limitsFromHelp('Normal : -500 ~ +300 mV Extreme : -500 ~ +500 mV Default : 0 mV', 1)).toEqual({ min: -500, max: 500 });
    expect(limitsFromHelp('CAS Latency, Valid values range 5 ~ 31.', 1)).toEqual({ min: 5, max: 31 });
    expect(limitsFromHelp('System BCLK, range from 50MHz to 600MHz. Memory', 100)).toEqual({ min: 5000, max: 60000 });
    expect(limitsFromHelp('TxVrefCode. Range 127 ~ -128', 1)).toEqual({ min: -128, max: 127 });
    expect(limitsFromHelp('SCompDq, 1 - 200', 1)).toEqual({ min: 1, max: 200 });
    expect(limitsFromHelp('Change PEG/DMI Clock.', 100)).toBeNull();
  });

  it('writes and takes a voltage', () => {
    const e = codedEntry(0xff03, 999, 1, { min: 1000, max: 2300 }, origin);
    expect([e.format(999), e.format(1500)]).toEqual(['Auto', '1.500']);
    expect([e.parse('1.35'), e.parse('5'), e.parse('a')]).toEqual([1350, 2300, 999]);
    expect([e.next(999, 1), e.next(1000, -1), e.next(2300, 1)]).toEqual([1000, 999, 2300]);
  });

  it('writes a clock, a signed number and a fan speed', () => {
    const clock = codedEntry(0xff01, 5000, 10, { min: 5000, max: 60000 }, origin);
    expect([clock.format(10000), clock.parse('102.5')]).toEqual(['100.00', 10250]);
    const offset = codedEntry(0xff05, 0, 1, { min: -500, max: 500 }, origin);
    expect([offset.format(0), offset.format(0x8000 | 50), offset.parse('-20'), offset.next(0, -1)]).toEqual(['+0', '-50', 0x8000 | 20, 0x8001]);
    const fan = codedEntry(0xff02, 0, 5, { min: 0, max: 101 }, origin);
    expect([0, 30, 100, 101].map((v) => fan.format(v))).toEqual(['OFF', '30%', 'MAX', 'SMART']);
  });
});
