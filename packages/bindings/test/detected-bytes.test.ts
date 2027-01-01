import type { Expr, FirmwareModel, HardwareState } from '@aptio/contracts';
import { describe, expect, it } from 'vitest';
import { asusProfileTexts, findXmpBytes } from '../src/asus-profiles.ts';
import { asusTargetLines } from '../src/asus-targets.ts';
import { countValue, featureValue, findCountBytes, findFeatureBytes, findSlotBytes, slotValue } from '../src/intel-features.ts';
import { asrockProfileTexts, findProfileCopies } from '../src/profile-copies.ts';
import { makeModel } from './model.ts';
import type { Item } from './model.ts';

const byte = (store: string, offset: number): Item => ({ kind: 'numeric', prompt: '', id: 100 + offset, store: [store, offset], range: [0, 255] });
const is = (offset: number, value: number): Expr => [{ op: 'eqIdVal', questionId: 100 + offset, value }];
const not = (e: Expr): Expr => [...e, { op: 'not' }];
const among = (offset: number, values: number[]): Expr => [{ op: 'eqIdValList', questionId: 100 + offset, values }];
const list = (prompt: string, id: number, options: string[], suppressIf: Expr[] = []): Item => ({ kind: 'oneOf', prompt, id, store: ['Setup', 0], options, suppressIf });
const form = (items: Item[], over: Parameters<typeof makeModel>[1] = {}): FirmwareModel => makeModel([{ id: 1, title: 'OC', items }], over);

const intel = (model: string, cpuid: string, cores: number, threads: number, efficiencyCores?: number): HardwareState => ({
  cpu: { manufacturer: 'Intel', model, cpuid, cores, threads, cacheL3KB: 8192, ...(efficiencyCores && { efficiencyCores }) },
}) as unknown as HardwareState;
const memory = (generation: 'DDR3' | 'DDR4' | 'DDR5', kinds: string[] = ['JEDEC', 'XMP']): HardwareState => ({
  memory: { generation, timings: { cr: 2 }, profiles: kinds.map((kind, i) => ({ kind, speedMTs: 3200 + 400 * i, timings: { cl: 16 + i, rcd: 18, rp: 18, ras: 38 }, voltage: 1.35 })) },
}) as unknown as HardwareState;

describe('ASUS: the byte for XMP profiles', () => {
  it('is found by the two copies of "Ai Overclock Tuner", and not mixed up with the one for certified modules', () => {
    const m = form([byte('OCMR', 5), byte('OCMR', 8),
      list('Ai Overclock Tuner', 1, ['Auto', 'Manual'], [not(is(5, 0)), is(8, 1)]),
      list('Ai Overclock Tuner', 2, ['Auto', 'Manual', 'XMP I', 'ROG Certified'], [is(5, 0), is(8, 0)])]);
    expect(findXmpBytes(m).map((p) => p.offset)).toEqual([5]);
  });

  it('is found by the condition of the option', () => {
    const m = form([byte('OCMR', 21), list('Ai Overclock Tuner', 1, ['Auto', 'XMP I'])]);
    const tuner = m.formSets[0]!.forms[0]!.items[1]!;
    if (tuner.kind === 'oneOf') tuner.options![1]!.suppressIf = [is(21, 0)];
    expect(findXmpBytes(m).map((p) => p.offset)).toEqual([21]);
  });

  it('writes the profile as the driver does, for each kind of memory', () => {
    const options = [{ value: 0, text: 'Profile #1' }, { value: 1, text: 'Profile #2' }];
    const write = (line: string, s: HardwareState, prompt = 'XMP'): unknown => {
      const m = { ...form([list(prompt, 1, ['Profile #1'])]), driverLines: [line] };
      const q = m.formSets[0]!.forms[0]!.items[0]!;
      const texts = asusProfileTexts(m, q.kind === 'oneOf' ? q : undefined, prompt, options, s);
      return texts && [...texts];
    };
    expect(write('XMP DDR4-%4d %d-%d-%d-%d', memory('DDR4'))).toEqual([[0, 'XMP DDR4-3600 17-18-18-38-1.35V']]);
    expect(write('  XMP DDR3-%4d %d-%d-%d-%d', memory('DDR3'))).toEqual([[0, 'XMP DDR3-3600 17-18-18-38-2N-1.35V']]);
    expect(write('DDR5-%4d %d-%d-%d-%d', memory('DDR5', ['JEDEC', 'XMP', 'XMP']))).toEqual([[0, 'DDR5-3600 17-18-18-38-1.35V-1.35V'], [1, 'DDR5-4000 18-18-18-38-1.35V-1.35V']]);
    expect(write('DDR5-%4d %d-%d-%d-%d', memory('DDR5'), 'EXPO')).toBeNull();
    expect(write('Target DRAM Frequency : %dMHz', memory('DDR5'))).toBeNull();
  });
});

describe('the setting held twice, for one profile and for two', () => {
  const values = (m: FirmwareModel): unknown[] => findProfileCopies(m).map((c) => [c.offset, c.values]);
  const one = ['Auto', 'XMP %d.%d Profile 1'];
  const two = [...one, 'XMP %d.%d Profile 2'];
  it('reads all three forms of conditions', () => {
    const name = 'Extreme Memory Profile(X.M.P)';
    expect(values(form([byte('Info', 0), list(name, 1, ['Disabled', 'Enabled'], [among(0, [0, 2])]), list(name, 2, ['Disabled', 'Profile 1', 'Profile 2'], [among(0, [0, 1])])]))).toEqual([[0, [0, 1, 2]]]);
    expect(values(form([byte('DRAM', 45), list('Load XMP Setting', 1, one, [not(is(45, 1))]), list('Load XMP Setting', 2, two, [not(is(45, 3))]),
      list('Load XMP Setting', 3, ['AMD AMP Profile', ...one], [not(is(45, 5))])]))).toEqual([[45, [0, 1, 3]]]);
    expect(values(form([byte('NB', 9), byte('NB', 10), list('Load XMP Setting', 1, one, [[...is(9, 0), ...is(10, 1), { op: 'or' }]]), list('Load XMP Setting', 2, two, [is(10, 0)])]))).toEqual([[9, [0, 1, 1]], [10, [0, 0, 1]]]);
  });
  it('leaves a setting that exists once alone', () => {
    expect(values(form([byte('NB', 9), list('Load XMP Setting', 1, two, [is(9, 0)])]))).toEqual([]);
  });
});

it('fills the lists of ASRock and leaves out profiles the modules do not have', () => {
  const t = (texts: string[], s: HardwareState): unknown[] => [...asrockProfileTexts(texts.map((text, value) => ({ value, text })), s) ?? []];
  expect(t(['Auto', 'XMP %d.%d Profile 1: DDR4-%d %d-%d-%d-%d %d.%dV', 'XMP %d.%d Profile 2'], memory('DDR4'))).toEqual([[1, 'XMP 2.0 Profile 1: DDR4-3600 17-18-18-38 1.35V'], [2, null]]);
  expect(t(['Auto', 'DDR5-%d %d-%d-%d-%d %d.%dV', 'XMP1-%d %d-%d-%d-%d %d.%dV', 'EXPO-%d %d-%d-%d-%d %d.%dV', 'EXPO-%d %d-%d-%d-%d %d.%dV'], memory('DDR5', ['JEDEC', 'EXPO'])))
    .toEqual([[1, 'DDR5-3200 16-18-18-38 1.35V'], [2, null], [3, 'EXPO-3600 17-18-18-38 1.35V'], [4, null]]);
  expect(t(['Auto', 'Manual'], memory('DDR4'))).toEqual([]);
});

describe('what the drivers of Intel boards find out about the processor', () => {
  const row = (prompt: string, ...offsets: number[]): Item => ({ kind: 'text', prompt, text: '', suppressIf: offsets.map((o) => is(o, 0)) });
  const m = form([...[1, 4, 7, 19, 13, 14, 26, 40, 41, 42].map((o) => byte('SetupCpuFeatures', o)),
    row('Turbo Mode', 1), row('Hyper-Threading', 4), row('AES', 7), row('Intel(R) Speed Shift Technology', 19), row('Active E-Cores', 13), row('CPU Core Voltage', 14),
    row('CPU GT Voltage', 14, 1), row('Software Guard Extensions (SGX)', 26), row('Intel Trusted Execution Technology', 40), row('Turbo Mode', 41), row('Hyper-Threading', 42),
    { kind: 'text', prompt: 'Other', text: '', suppressIf: [is(42, 3)] }]);
  const read = (s: HardwareState): Record<number, number | null> => Object.fromEntries(findFeatureBytes(m).map((f) => [f.offset, featureValue(f, s)]));

  it('takes the meaning of a byte from the one row it hides', () => {
    expect(read(intel('Intel(R) Core(TM) i7-8700K CPU @ 3.70GHz', '906EA', 6, 12))).toEqual({ 1: 1, 4: 1, 7: 1, 19: 1, 13: 0, 14: 1, 26: 1, 41: 1 });
  });
  it('follows the processor', () => {
    expect(read(intel('Intel(R) Core(TM) Ultra 9 285K', 'C0662', 24, 24, 16))).toMatchObject({ 4: 0, 13: 1, 19: 1, 26: 0 });
    expect(read(intel('Intel(R) Core(TM) i7-4790K CPU @ 4.00GHz', '306C3', 4, 8))).toMatchObject({ 19: 0, 26: 0 });
    expect(read(intel('Intel(R) Core(TM) i5-9400 CPU @ 2.90GHz', '906EA', 6, 6))).toMatchObject({ 4: 0, 14: null });
  });
  it('says nothing about AMD processors', () => {
    const s = intel('AMD Ryzen 7 5800X', 'A20F10', 8, 16);
    s.cpu.manufacturer = 'AMD';
    expect(new Set(Object.values(read(s)))).toEqual(new Set([null]));
  });
});

it('counts the cores behind "Active Efficient Cores" and "n-Core Ratio Limit"', () => {
  const m = form([byte('CpuSetup', 1), byte('CpuSetup', 2), byte('OCMR', 3), byte('OCMR', 4),
    list('Active Efficient Cores', 1, ['All', '0'], [is(1, 0)]), list('Active Performance Cores', 2, ['All', '1'], [is(2, 0)]),
    list('Efficient 2-Core Ratio Limit', 3, ['Auto'], [among(3, [0, 1])]), list('3-Core Ratio Limit', 4, ['Auto'], [among(4, [0, 1, 2])]), list('4-Core Ratio Limit', 5, ['Auto'], [among(3, [0, 2])])]);
  const read = (s: HardwareState): unknown => Object.fromEntries(findCountBytes(m).map((c) => [c.offset, countValue(c, s)]));
  expect(read(intel('Intel(R) Core(TM) Ultra 9 285K', 'C0662', 24, 24, 16))).toEqual({ 1: 16, 2: 8, 3: 16, 4: 8 });
  expect(read(intel('Intel(R) Core(TM) i5-12400', '90672', 6, 12))).toEqual({ 1: 0, 2: 6, 3: 0, 4: 6 });
});

describe('the speed lines of ASUS', () => {
  const state = (model: string, currentRatio: number): HardwareState => ({ cpu: { model, currentRatio, bclkMHz: 100 } }) as unknown as HardwareState;
  it('takes the line with the same subject, and "Turbo-Mode" before the plain one', () => {
    const line = asusTargetLines(['Target CPU Graphics Frequency: %dMHz', 'Target CPU Turbo-Mode Frequency : %dMHz', 'Target CPU Frequency : %dMHz', 'Target CPU @ AVX Frequency : %dMHz']);
    const s = state('Intel(R) Core(TM) i9-9900K CPU @ 3.60GHz', 47);
    expect(line('Target CPU Turbo-Mode Speed: N/A', '4700MHz', s)).toBe('Target CPU Turbo-Mode Frequency : 4700MHz');
    expect(line('Target iGPU Speed : N/A', '1200MHz', s)).toBe('Target CPU Graphics Frequency: 1200MHz');
    expect(line('Target DRAM Speed : N/A', '3600MHz', s)).toBeNull();
    expect(line('Current CPU Speed : N/A', '3600MHz', s)).toBeNull();
  });
  it('writes the speed with one core and with all cores where the driver has both', () => {
    const line = asusTargetLines(['Target CPU Performance Core Turbo-Mode Speed : %dMHz / %dMHz', 'Target CPU Efficient Core Speed: %dMHz / %dMHz']);
    const s = state('Intel(R) Core(TM) Ultra 9 285K', 54);
    expect(line('Target CPU Performance Core Speed: N/A', '5400MHz', s)).toBe('Target CPU Performance Core Turbo-Mode Speed : 5700MHz / 5400MHz');
    expect(line('Target CPU Efficient Core Speed: N/A', '4300MHz', s)).toBe('Target CPU Efficient Core Speed: 4300MHz / 4300MHz');
  });
});

describe('bytes that stand for more than one thing', () => {
  const row = (prompt: string, ...suppressIf: Expr[]): Item => ({ kind: 'text', prompt, text: '', suppressIf });
  const either = (a: number, b: number): Expr => [...is(a, 0), ...is(b, 0), { op: 'or' }];
  const value = (items: Item[], s: HardwareState): unknown => Object.fromEntries(findFeatureBytes(form(items)).map((f) => [f.offset, featureValue(f, s)]));
  const board = (s: HardwareState, chipset: string): HardwareState => ({ ...s, board: { chipset } }) as unknown as HardwareState;
  const comet = intel('Intel(R) Core(TM) i9-10900K CPU @ 3.70GHz', 'A0655', 10, 20);
  const rocket = intel('11th Gen Intel(R) Core(TM) i9-11900K @ 3.50GHz', 'A0671', 8, 16);

  it('knows gear modes from Rocket Lake on', () => {
    const items = [byte('ProcMitAttrib', 24), row('Gear Mode', is(24, 0))];
    expect(value(items, comet)).toEqual({ 24: 0 });
    expect(value(items, rocket)).toEqual({ 24: 1 });
  });
  it('sets both overclocking bytes of MSI only where board and processor are made for it', () => {
    const items = [byte('OcInfoPassToSetup', 11), byte('OcInfoPassToSetup', 12), row('CPU Ratio Offset When Running AVX', either(12, 11))];
    expect(value(items, board(comet, 'Z490'))).toEqual({ 11: 1, 12: 1 });
    expect(value(items, board(comet, 'B460'))).toEqual({ 11: null, 12: null });
  });
  it('takes the unlocked ratio from a row that also needs the turbo', () => {
    const items = [byte('SetupCpuFeatures', 1), byte('SetupCpuFeatures', 3), row('Turbo Mode', is(1, 0)), row('CPU  Ratio', either(1, 3))];
    expect(value(items, comet)).toEqual({ 1: 1, 3: 1 });
  });
  it('does not take a byte that chooses between two copies of a page for a feature', () => {
    const copies = [byte('NBPlatformData', 15), row('Hyper-Threading', is(15, 0)), row('Hyper-Threading', is(15, 1))];
    expect(value(copies, comet)).toEqual({});
    expect(value([...copies, row('Turbo Ratio Cores 0', is(15, 0))], intel('Intel(R) Core(TM) i9-7900X CPU @ 3.30GHz', '50654', 10, 20))).toEqual({ 15: 1 });
  });
  it('fills the slots of the memory page from the modules', () => {
    const s = { memory: { slots: ['A', 'A', 'B', 'B'].map((channel, i) => ({ channel, label: `DIMM_${channel}${i % 2 + 1}`, populated: i % 2 === 1 })) } } as unknown as HardwareState;
    const page = (offsets: number[], labels: string[]): FirmwareModel => form([...offsets.map((o) => byte('SetupVolatileData', o)), ...labels.flatMap((l, i) => [row(l), row('Size', is(offsets[i]!, 0))])]);
    const all = page([11, 12, 13, 14], ['Channel 0 Slot 0', 'Channel 0 Slot 1', 'Channel 1 Slot 0', 'Channel 1 Slot 1']);
    expect(findSlotBytes(all).map((b) => [b.offset, slotValue(b, s)])).toEqual([[11, 0], [12, 1], [13, 0], [14, 1]]);
    expect(findSlotBytes(page([11], ['Channel 0 Slot 0'])).map((b) => slotValue(b, s))).toEqual([1]);
  });
});
