import type { HardwareState } from '@aptio/contracts';
import { describe, expect, it } from 'vitest';
import { fillPlaceholders } from '../src/placeholders.ts';
import { intel, makeModel, rowNamed } from './model.ts';

describe('lines of ASRock’s Main page with a value of their own (X300M-STX)', () => {
  const row = (prompt: string, text = '') => ({ kind: 'text' as const, prompt, text });
  const model = (vendor: 'asrock' | 'asus') => makeModel([
    { id: 1, title: 'Main', items: [row('UEFI Version'), row('Microcode Update'), row('DDR4_A1', 'None'), row('DDR4_A2', 'None'), row('Memory', 'Single-Channel Memory Mode'), row('Anything')] },
    { id: 2, title: 'Other', items: [row('UEFI Version ')] },
  ], { vendor });
  const base = intel().get();
  const slot = { ...base.memory.slots[0]!, label: 'A1', channel: 'A', populated: true, capacityMB: 8192 };
  const state = (second: boolean): HardwareState => ({ ...base, memory: { ...base.memory, generation: 'DDR4', speedMTs: 3200, slots: [slot, { ...slot, label: 'A2', populated: second }] } });
  const value = (prompt: string, text: string, second = false, vendor: 'asrock' | 'asus' = 'asrock'): string | undefined => {
    const m = model(vendor);
    return fillPlaceholders({ prompt, valueText: text, help: '', value: 0 }, rowNamed(m, prompt), m, state(second))?.valueText;
  };

  it('writes the version, the microcode and the modules beside their labels', () => {
    expect(value('UEFI Version', '')).toBe(`${base.board.model} ${base.board.biosVersion}`);
    expect(value('Microcode Update', '')).toMatch(/^[0-9A-F]+\/[0-9A-F]+$/);
    expect(value('DDR4_A1', 'None')).toBe('8192 MB (DDR4-3200)');
  });
  it('leaves an empty slot, an unknown line and other manufacturers alone', () => {
    expect([value('DDR4_A2', 'None'), value('Anything', ''), value('UEFI Version', '', false, 'asus')]).toEqual([undefined, undefined, undefined]);
  });
  it('calls an even number of modules dual channel', () => {
    expect([false, true].map((two) => value('Memory', 'Single-Channel Memory Mode', two))).toEqual(['Single-Channel Memory Mode', 'Dual-Channel Memory Mode']);
  });
});
