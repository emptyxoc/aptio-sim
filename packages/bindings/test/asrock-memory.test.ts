import type { FirmwareModel, HardwareState } from '@aptio/contracts';
import { createHardwareStore, PRESETS, presetById } from '@aptio/hardware-sim';
import { describe, expect, it } from 'vitest';
import { asrockMemory } from '../src/asrock-memory.ts';

const SHORT = [' #1', ' #2'];
const ROW = '%4d %01d.%02d %3d %4d %3d %4d %3d  %3d/%3d/%3d %4d%4d %4d %6d';
const DETAILS = ['Manufacture      %s', 'Module Type      %s', 'Module Size      %s', 'Bandwidth        %s', 'Week/Year        %x/%x', 'Serial Number    %02X%02X%02X%02X',
  'Part Number      %a', 'Rank             %d', 'DRAM Manufacture %s', 'DRAM Stepping    %02x', 'SPD Ext.         %02x'];
const marks = (n: number): string[] => Array<string>(n).fill('%s');

/** One page whose rows are all strings that say "%s", in the order of the string table. */
function page(words: string[], hide: Record<number, number> = {}): FirmwareModel {
  const strings = Object.fromEntries(['Memory Slot Selection', ...words].map((w, i) => [i + 1, w]));
  const visibility = (id: number): object => ({ suppressIf: hide[id] ? [[{ op: 'eqIdVal', questionId: hide[id], value: 0 }]] : [], grayOutIf: [], disableIf: [] });
  const items = [
    { kind: 'oneOf', key: 'slot', questionId: 1, promptId: 1, visibility: visibility(0) },
    ...words.flatMap((w, i) => (w === '%s' ? [{ kind: 'text', key: `r${i + 2}`, promptId: i + 2, textId: 0, visibility: visibility(i + 2) }] : [])),
    ...Object.values(hide).map((q) => ({ kind: 'numeric', key: `q${q}`, questionId: q, promptId: 0, visibility: visibility(0), storage: { varStoreId: 'v', offset: q, width: 1 } })),
  ];
  return { interface: { vendor: 'asrock' }, formSets: [{ id: 's', stringTableId: 't', forms: [{ formId: 1, items }] }], stringTables: [{ id: 't', languages: { 'en-US': strings } }] } as unknown as FirmwareModel;
}
const lines = (model: FirmwareModel, state: HardwareState, slot = 0): string[] => [...asrockMemory(model).lines.values()].map((l) => l(state, slot)?.text ?? '');

function machine(generation: 'DDR4' | 'DDR5', over: Partial<HardwareState['memory']>): HardwareState {
  const base = createHardwareStore({ presets: PRESETS, presetId: presetById('generic-z390')?.id ?? PRESETS[0]!.id }).get();
  const slot = { label: 'A1', channel: 'A', populated: true, capacityMB: 16384, manufacturer: 'G.Skill', part: 'F4-TEST', ranks: 2 as const };
  return { ...base, memory: { ...base.memory, generation, slots: [slot, { ...slot, label: 'A2', populated: false }], ...over } } as HardwareState;
}
const profile = (kind: 'JEDEC' | 'XMP' | 'EXPO', speedMTs: number, cl: number, voltage: number) => ({ id: `${kind}${speedMTs}`, kind, label: kind, speedMTs, timings: { cl, rcd: cl, rp: cl, ras: cl * 2 }, voltage });
const four = machine('DDR4', { profiles: [profile('JEDEC', 2667, 19, 1.2), profile('XMP', 3600, 16, 1.35)] });

describe('ASRock memory pages', () => {
  it('fills the rows of boards up to the 500 series', () => {
    const words = [...DETAILS, ...marks(11), 'JEDEC Freq Volt', ` #1   ${ROW}`, ` #2   ${ROW}`, ` #3   ${ROW}`, 'XMP', ` #1   ${ROW}`, ` #2   ${ROW}`, ...SHORT, ...marks(5), 'Onboard LAN'];
    const model = page(words);
    const all = lines(model, four);
    expect(all).toHaveLength(16);
    expect(all.slice(0, 4)).toEqual(['Manufacture      G.Skill', 'Module Type      DDR4', 'Module Size      16 GB', 'Bandwidth        PC4-21333 (1333 MHz)']);
    // A speed that ends in 7 is lowered by one.
    expect(all[11]).toMatch(/^ #1 {3}2666 1\.20 {2}19 {3}19 {2}19 {3}38 {2}57/);
    expect(all[12]).toMatch(/^ #2 {6}- -\. -/);
    expect(all[14]).toMatch(/^ #1 {3}3600 1\.35 {2}16/);
    expect(all[15]).toBe(' #2');
    // An empty slot is not filled.
    expect(asrockMemory(model).lines.get('r13')?.(four, 1)).toBeNull();
    // What the simulated module does not hold is marked.
    expect(asrockMemory(model).lines.get('r18')?.(four, 0)).toEqual({ text: 'Serial Number     - - - -', known: false });
  });

  it('takes the template next to the row on boards since the 600 series, for the memory in use', () => {
    const five = '%4d %01d.%02d %01d.%02d %01d.%02d %3d %4d %3d %4d %4d %3d %5d/%4d/%4d';
    const words = ['%s', 'JEDEC Freq Volt', 'JEDEC Freq VDD', '%s', ` #1   ${ROW}`, ` #1   ${five}`, ' #1', 'XMP', '%s', ` #1   ${ROW}`, ` #1   ${five}`, ' #1', '%s', ` #2   ${ROW}`, ` #2   ${five}`, ' #2', '%s', ` #3   ${ROW}`, ` #3   ${five}`, ' #3', 'end'];
    const model = page(words, { 10: 20, 14: 21 });
    expect(lines(model, four)[0]).toBe('JEDEC Freq Volt');
    const all = lines(model, machine('DDR5', { profiles: [profile('JEDEC', 4800, 40, 1.1), profile('XMP', 6000, 30, 1.35)] }));
    expect(all[0]).toBe('JEDEC Freq VDD');
    expect(all[2]).toMatch(/^ #1 {3}6000 1\.35 1\.35 1\.80 {2}30/);
    expect(all[3]).toBe(' #2');
    // The bytes that hide the rows of a missing profile.
    expect(asrockMemory(model).present).toEqual([{ varStoreId: 'v', offset: 20, kind: 'XMP', nth: 1 }, { varStoreId: 'v', offset: 21, kind: 'XMP', nth: 2 }]);
  });

  it('fills the profiles of AM5 boards', () => {
    const row = '%4d  %3d %4d %3d %4d %3d %3d   %3d   %3d    %3d';
    const names = ['JEDEC  ', 'JEDEC 2', 'JEDEC 3', 'XMP 1  ', 'XMP 2  ', 'XMP 3  ', 'XMP 4  ', 'XMP 5  ', 'EXPO 0 ', 'EXPO 1 '];
    const words = [...marks(11), 'XMP 1', 'XMP 2', 'XMP 3', 'XMP 4', 'XMP 5', 'EXPO 0', 'EXPO 1', '        Freq  tCL tRCD', ...names.map((n) => `${n} ${row}`), 'end'];
    const all = lines(page(words), machine('DDR5', { profiles: [profile('JEDEC', 4800, 40, 1.1), profile('EXPO', 6000, 30, 1.35)] }));
    expect(all).toHaveLength(11);
    expect(all[0]).toBe('        Freq  tCL tRCD');
    expect(all[1]).toMatch(/^JEDEC {3}4800 {3}40/);
    expect(all.slice(4, 9)).toEqual(['XMP 1', 'XMP 2', 'XMP 3', 'XMP 4', 'XMP 5']);
    expect(all[9]).toMatch(/^EXPO 0 {2}6000 {3}30/);
    expect(all[10]).toBe('EXPO 1');
  });

  it('leaves other tables alone', () => {
    expect(asrockMemory(page([...marks(8), 'Something else'])).lines.size).toBe(0);
  });
});
