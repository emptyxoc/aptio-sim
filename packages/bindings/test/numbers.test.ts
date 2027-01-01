import { describe, expect, it } from 'vitest';
import type { Origin } from '@aptio/contracts';
import { limitedEntry, steppedEntry } from '../src/numbers.ts';

const origin: Origin = { tag: 'inferred', rule: 'test' };
// CPU Vcore, DVID and a load line, as they stand in the X870 AORUS TACHYON ICE F10.
const vcore = steppedEntry({ steps: '80000,500,151', flags: 0x40e, unit: 'V', names: '' }, origin)!;
const dvid = steppedEntry({ steps: '2147453647,500,60;2147483647,0,1;2147484147,500,60', flags: 0x44e, unit: 'V', names: '' }, origin)!;
const load = steppedEntry({ steps: '0,1,3', flags: 0x2002, unit: '', names: '0=Standard|1=Low|2=High' }, origin)!;

describe('numbers of the overclocking service', () => {
  it('shows voltages and refuses what the board refuses', () => {
    expect(vcore.format(0)).toBe('Auto');
    expect(vcore.format(1)).toBe('Normal');
    expect(vcore.format(65535)).toBe('Auto');
    const typed = (t: string): string => vcore.format(vcore.parse(t)!);
    expect(typed('1.25')).toBe('1.250V');
    expect(typed('1.251')).toBe('1.255V');
    expect(typed('0.2')).toBe('0.800V');
    expect(typed('5')).toBe('Auto');
    expect(typed('n')).toBe('Normal');
    expect(vcore.parse('')).toBeNull();
    expect(vcore.valid(65535)).toBe(false);
  });

  it('steps through the list and around its ends', () => {
    const v = vcore.parse('1.25')!;
    expect(vcore.format(vcore.next(v, 1))).toBe('1.255V');
    expect(vcore.format(vcore.next(v, -1))).toBe('1.245V');
    expect(vcore.format(vcore.next(0, -1))).toBe('1.550V');
  });

  it('writes offsets with a sign', () => {
    expect(dvid.format(dvid.parse('-0.05')!)).toBe('-0.050V');
    expect(dvid.format(dvid.parse('0.05')!)).toBe('+0.050V');
  });

  it('offers a list when every value has a name', () => {
    expect(load.options?.map((o) => o.text)).toEqual(['Auto', 'Standard', 'Low', 'High']);
    expect(load.format(load.parse('h')!)).toBe('High');
  });

  it('puts numbers outside the limits back to Auto', () => {
    const tRP = limitedEntry(8, 63, origin);
    expect(tRP.parse('36')).toBe(36);
    expect(tRP.parse('65535')).toBe(0);
    expect(tRP.format(0)).toBe('Auto');
    expect(tRP.next(0, 1)).toBe(8);
    expect(tRP.next(0, -1)).toBe(0);
    expect(tRP.next(8, -1)).toBe(0);
    expect(tRP.next(63, 1)).toBe(0);
    // CPU Clock Ratio of an AM5 board.
    const ratio = limitedEntry(800, 6375, origin, 100, '', 25);
    expect(ratio.format(ratio.parse('50.3')!)).toBe('50.50');
    expect(ratio.format(ratio.next(5000, 1))).toBe('50.25');
    expect(ratio.parse('64')).toBe(0);
    const clock = limitedEntry(4_000_000, 65_000_000, origin, 100_000, 'MHz');
    expect(clock.format(clock.parse('102.5')!)).toBe('102.50MHz');
    expect(clock.format(clock.next(10_000_000, 1))).toBe('100.01MHz');
  });
});
