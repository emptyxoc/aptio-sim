import { describe, expect, it } from 'vitest';
import type { FirmwareIdentity, Sourced, Variant } from '@aptio/contracts';
import { createHardwareStore, platformOf, NO_HARDWARE, presetFromIdentity, PRESETS, presetsFor } from '../src/index.ts';

const v = <T>(value: T | null): Sourced<T> => ({ value, confidence: 'high', origin: { tag: 'extracted' }, source: 'test' });
const identity = (over: Partial<Record<keyof FirmwareIdentity, string | string[]>>): FirmwareIdentity => {
  const keys = ['coreVersion', 'projectVersion', 'biosTag', 'buildTime', 'signOn', 'biosVersion', 'biosDate', 'manufacturer', 'board', 'chipset', 'cpuFamilies', 'uefiVersion'] as const;
  return Object.fromEntries(keys.map((k) => [k, v(over[k] ?? null)])) as unknown as FirmwareIdentity;
};
const ids = (i: FirmwareIdentity, variants: Variant[] = []): string[] => presetsFor(i, variants).map((p) => p.id);

describe('platform', () => {
  it.each([
    ['Rampage III Extreme', 'X58', 'x58-980x'], ['X58A-UD7', 'X58', 'x58-980x'], ['P7P55D-E PRO', 'P55', 'p55-875k'], ['Maximus III Formula', 'P55', 'p55-875k'], ['P5Q3', 'P45', 'p45-q9650'], ['EP45T-UD3P', 'P45', 'p45-q9650'],
    ['M5A78L-M LX3', '760G', '990fx-fx8350'], ['P8Z68-V', 'Z68', 'z68-2600k'], ['Z77X-UP7', 'Z77', 'z77-3770k'], ['RAMPAGE IV EXTREME', 'X79', 'x79-4930k'],
    ['MAXIMUS VII IMPACT', 'Z97', 'z97-4790k'], ['Z97X-SOC FORCE', 'Z97', 'z97-4790k'], ['Z97 OC Formula', 'Z97', 'z97-4790k'],
    ['ROG RAMPAGE VI EXTREME', 'X299', 'x299-7900x'], ['MAXIMUS VIII IMPACT', 'Z170', 'z170-6700k'], ['MAXIMUS IX APEX', 'Z270', 'z270-7700k'],
    ['ROG MAXIMUS X APEX', 'Z370', 'z370-8700k'], ['ROG MAXIMUS XI GENE', 'Z390', 'z390-9900k'], ['ROG MAXIMUS XII APEX', 'Z490', 'z490-10900k'],
    ['ROG MAXIMUS Z690 APEX', 'Z690', 'z690-12900k-ddr5'], ['ROG MAXIMUS Z790 APEX ENCORE', 'Z790', 'z790-14900k'],
    ['Z890 AORUS TACHYON ICE', 'Z890', 'z890-285k'], ['X870 AORUS TACHYON ICE', 'X870', 'x870e-9950x'], ['Z690 AORUS ELITE DDR4', 'Z690', 'z690-12900k-ddr4'],
    ['X570 Taichi', 'X570', 'x570-5950x'], ['WRX80 Creator', 'WRX80', 'wrx80-5975wx'], ['C621', 'C621', 'c621-w3175x'], ['TUF GAMING B650-PLUS', 'B650', 'x870e-9950x'],
  ])('%s is %s', (board, chipset, first) => {
    expect(platformOf(identity({ board })).chipset).toBe(chipset);
    expect(ids(identity({ board }))[0]).toBe(first);
  });
  it('gives the small AM4 boards an AM4 processor', () => {
    for (const board of ['X300M-STX', 'A300M-STX']) for (const p of presetsFor(identity({ board }))) expect(p.sockets, board).toEqual(['AM4']);
  });
  it('the firmware chipset wins over the board name', () => {
    expect(platformOf(identity({ board: 'X', chipset: 'Intel Z890' }))).toMatchObject({ chipset: 'Z890', source: 'identity' });
  });
  it('offers only presets of the platform', () => {
    for (const p of presetsFor(identity({ board: 'Z890 AORUS MASTER' }))) expect(p.sockets).toEqual(['LGA1851']);
    expect(ids(identity({ board: 'X79-NOT', chipset: 'Intel Z999' }))).toEqual(['none']);
  });
  it('offers everything when the platform is unknown, but guesses nothing', () => {
    expect(ids(identity({}))).toEqual(['none', ...PRESETS.map((p) => p.id)]);
  });
  it('takes a processor the file has a microcode update for, not one that only has pages', () => {
    const variants: Variant[] = [{ id: 'a', label: 'Granite Ridge', cpuFamilies: ['Granite Ridge'], formSetIds: [] }];
    expect(ids(identity({ board: 'PRO B650M-B', cpuFamilies: ['Raphael (Zen 4)'] }), variants)[0]).toBe('x870e-7950x');
  });
  it('follows the processor family of the variants', () => {
    const variants: Variant[] = [{ id: 'a', label: 'Phoenix', cpuFamilies: ['Phoenix'], formSetIds: [] }];
    expect(ids(identity({ board: 'X870E AORUS MASTER' }), variants)).toEqual(['x870e-8700g', 'x870e-8600g-ddr5']);
    expect(ids(identity({ board: 'X870E AORUS MASTER' }))).toHaveLength(10);
  });
});

describe('presetFromIdentity', () => {
  it('takes the board from the firmware', () => {
    const p = presetFromIdentity(identity({ board: 'Z890 AORUS TACHYON ICE', manufacturer: 'Gigabyte Technology Co., Ltd.', biosVersion: 'F2', biosDate: '10/15/2024' }))!;
    expect(p.state.board).toMatchObject({ model: 'Z890 AORUS TACHYON ICE', biosVersion: 'F2', biosDate: '10/15/2024', chipset: 'Z890' });
    expect(p.state.memory.slots.map((s) => s.label)).toEqual(['DDR5_A1', 'DDR5_B1']);
    const store = createHardwareStore({ presets: [p], presetId: p.id });
    expect(store.get().board.model).toBe('Z890 AORUS TACHYON ICE');
    expect(store.tryUpdate((d) => { d.memory.slots[0]!.populated = false; })).toEqual({ ok: true });
  });
  it('leaves unknown fields empty instead of inventing them', () => {
    const p = presetFromIdentity(identity({ board: 'ROG MAXIMUS XI GENE' }))!;
    expect(p.state.board).toMatchObject({ manufacturer: '', biosVersion: '', revision: '' });
    expect(p.state.memory.slots).toHaveLength(2);
  });
  it('does not change the shipped preset, and invents no processor for an unsupported platform', () => {
    expect(PRESETS.find((p) => p.id === 'z390-9900k')!.state.board.model).toBe('ROG MAXIMUS XI HERO');
    const p = presetFromIdentity(identity({ chipset: 'Z999', board: 'Z999-UD7' }));
    expect(p.state).toMatchObject({ cpu: { model: '', cores: 0 }, memory: { slots: [] }, board: { model: 'Z999-UD7' } });
    const store = createHardwareStore({ presets: [p], presetId: p.id });
    expect(store.tryUpdate((d) => { d.storage.push({ id: 'a', kind: 'usb', name: 'a', manufacturer: '', model: 'a', capacityGB: 8, port: '', bootable: true }); })).toEqual({ ok: true });
    store.tick(1000);
    expect(NO_HARDWARE.state.board.model).toBe('');
  });
  it('knows the MB10-DS1 by its processor family and keeps firmware versions apart', () => {
    const own = presetFromIdentity(identity({ board: 'MB10-DS0', biosVersion: 'F11', biosDate: '2019-05-24', buildTime: '2019-05-24 15:12:50', cpuFamilies: ['Broadwell-DE (Xeon D)'] }));
    expect(own.id).toBe('mb10-ds1-manual@firmware');
    expect(own.state.cpu).toMatchObject({ cpuid: '50663', cores: 4 });
    expect(own.state.board).toMatchObject({ biosVersion: 'F11', biosDate: '2019-05-24 15:12:50', bmc: { firmware: '08.37' } });
    expect(own.state.board).not.toHaveProperty('me');
  });
});
