import type { Expr, FirmwareModel, HardwareState } from '@aptio/contracts';
import { describe, expect, it } from 'vitest';
import { findAodBytes } from '../src/aod-amd.ts';
import { findMsiBytes, msiProfileLines } from '../src/msi-amd.ts';
import { makeModel, SET } from './model.ts';
import type { Item } from './model.ts';

const cpu = (cpuid: string, model = 'AMD Ryzen', cores = 8, chipset = 'B550'): HardwareState => ({
  cpu: { manufacturer: 'AMD', cpuid, model, cores, threads: cores * 2 }, board: { chipset, model: '' },
  memory: { slots: [{ label: 'DIMMA2', populated: true }], profiles: [
    { kind: 'XMP', speedMTs: 3600, timings: { cl: 16, rcd: 19, rp: 18, ras: 39, cr: 1 }, voltage: 1.35 },
    { kind: 'EXPO', speedMTs: 6000, timings: { cl: 30, rcd: 38, rp: 37, ras: 96, cr: 2 }, voltage: 1.4 },
  ] },
}) as unknown as HardwareState;
const byte = (offset: number, width: 1 | 2 = 1): Item => ({ kind: 'numeric', prompt: '', id: 100 + offset, store: ['MsiOcInfoFlag', offset, width], range: [0, 255] });
const zero = (offset: number): Expr => [{ op: 'eqIdVal', questionId: 100 + offset, value: 0 }];
const profileText = (key: string, suppressIf: Expr[]): Item => ({ kind: 'text', prompt: '', text: key, suppressIf });

const am4 = makeModel([{ id: 1, title: 'OC', items: [
  ...[1, 12, 38, 72, 88, 89, 90, 93, 95].map((o) => byte(o)), byte(8, 2), byte(10, 2), byte(227),
  { kind: 'oneOf', prompt: 'A-XMP', id: 1, store: ['Setup', 0], options: ['Disabled', 'Profile 1'], suppressIf: [zero(72)] },
  profileText('a', [zero(72)]), profileText('b', [zero(72)]),
  { kind: 'ref', prompt: 'DigitALL Power', id: 2, suppressIf: [zero(227)] },
] }]);
const am5 = makeModel([{ id: 1, title: 'OC', items: [
  ...[1, 14, 19, 20, 76, 78, 85].map((o) => byte(o)), byte(148, 2),
  { kind: 'oneOf', prompt: 'EXPO', id: 1, store: ['Setup', 0], options: ['Disabled', 'Profile 1'], suppressIf: [zero(85)] },
  ...[0, 1].map((bit) => profileText(`p${bit}`, [[{ op: 'eqIdValList', questionId: 1, values: [0, 2 - bit] }, { op: 'eqIdValList', questionId: 185, values: Array.from({ length: 32 }, (_, v) => v).filter((v) => !(v & (1 << bit))) }, { op: 'or' }]])),
] }]);
const value = (m: FirmwareModel, s: HardwareState, offset: number): number | null | undefined => findMsiBytes(m).find((b) => b.offset === offset)?.value(s);

describe('what the MSI driver finds out about an AMD processor', () => {
  it('numbers the kinds of processor', () => {
    expect(['800F11', '800F82', '810F81', '870F10', '860F01', 'A20F10', 'A50F00', '600F20'].map((c) => value(am4, cpu(c), 1))).toEqual([1, 3, 2, 4, 5, 6, 7, 15]);
    expect(['A60F12', 'A70F52', 'A70F80', 'B40F40', 'B60F00'].map((c) => value(am5, cpu(c), 1))).toEqual([2, 3, 4, 5, 6]);
  });

  it('writes dies, complexes, chipset, tuning and stacked cache on AM4', () => {
    const at = (s: HardwareState) => [12, 38, 88, 89, 90, 93, 95, 227].map((o) => value(am4, s, o));
    expect(at(cpu('870F10', 'AMD Ryzen 9 3950X', 16))).toEqual([0, 1, 16, 2, 2, 1, 0, 1]);
    expect(at(cpu('A20F12', 'AMD Ryzen 7 5800X3D'))).toEqual([1, 1, 8, 2, 1, 0, 1, 1]);
    expect(at(cpu('800F11'))).toEqual([0, 0, 8, 2, 0, 0, 0, 1]);
    expect([10, 11].map((o) => value(am4, cpu('A20F10'), o))).toEqual([0xe9, 0x43]);
    expect(value(am4, cpu('A50F00'), 8)).not.toBe(0);
    expect(value(am4, cpu('A20F10'), 8)).toBe(0);
  });

  it('writes the processor line and the filled slots on AM5', () => {
    const s = cpu('A60F12', 'AMD Ryzen 7 7800X3D');
    expect([14, 20, 76, 78, 148].map((o) => value(am5, s, o))).toEqual([0x42, 0, 0, 1, 1]);
  });

  it('knows the layout of older AM5 firmware', () => {
    const early = makeModel([{ id: 1, title: 'OC', items: [...[1, 13, 18, 19, 26, 57, 58, 59, 60, 64, 107, 108, 109, 110, 111].map((o) => byte(o)), byte(14, 2)] }]);
    const s = cpu('A60F12', 'AMD Ryzen 9 7950X', 16, 'A620');
    expect([1, 13, 14, 15, 18, 19, 57, 59].map((o) => value(early, s, o))).toEqual([2, 2, 0xfa, 0x43, 1, 1, 0, 1]);
    expect([107, 108, 109, 110, 111].map((o) => value(early, s, o))).toEqual([2, 1, 1, 8, 16]);
    expect(value(early, cpu('A60F12', 'AMD Ryzen 7 7800X3D'), 19)).toBe(0);
    const first = makeModel([{ id: 1, title: 'OC', items: [...[1, 10, 15, 16, 54, 55, 56, 57, 61, 118, 119, 120, 121, 122].map((o) => byte(o)), byte(11, 2)] }]);
    expect([1, 10, 11, 12, 15, 16, 54, 56, 118, 119, 120, 121, 122].map((o) => value(first, s, o))).toEqual([2, 2, 0xfa, 0x43, 1, 1, 0, 1, 2, 1, 1, 8, 16]);
  });

  it('leaves an unknown layout alone', () => {
    expect(findMsiBytes(makeModel([{ id: 1, title: 'OC', items: [byte(1), byte(2)] }]))).toEqual([]);
  });

  it('fills the profile lines with the template of the driver', () => {
    const lines = (m: FirmwareModel, line: string): string[] => [...msiProfileLines({ ...m, driverLines: [line] }).values()].map((l) => String((l as (s: HardwareState) => unknown)(cpu('A20F10'))));
    expect(lines(am4, 'Profile%d: DDR4 %dMHz %d-%d-%d-%d')).toEqual(['Profile1: DDR4 3600MHz 16-19-18-39', 'Profile2: None']);
    expect(lines(am5, 'Profile%d: DDR5 %dMT/s %d-%d-%d-%d %d.%02dV')).toEqual(['Profile1: DDR5 6000MT/s 30-38-37-96 1.40V', 'Profile2: None']);
    expect(msiProfileLines(am4).size).toBe(0);
  });
});

describe('rows of the pages "AMD Overclocking"', () => {
  it('follow the processor mask and, for ECO Mode, its power', () => {
    const flag = { varStoreId: `${SET}/1`, mask: 0x480000 };
    const b = findAodBytes({ varStores: [], driverFlags: [{ ...flag, offset: 0 }, { ...flag, offset: 1, only: 'up-to-65w' }, { ...flag, offset: 2, only: 'over-65w' }] });
    const at = (s: HardwareState) => b.map((x) => x.value(s));
    expect(at(cpu('A20F10', 'AMD Ryzen 9 5950X 16-Core Processor'))).toEqual([1, 0, 1]);
    expect(at(cpu('870F10', 'AMD Ryzen 5 3600 6-Core Processor'))).toEqual([1, 1, 0]);
    expect(at(cpu('800F11'))).toEqual([0, 0, 0]);
  });

  it('are all there on AM5 desktop processors, fewer on the ones with large graphics', () => {
    const b = findAodBytes({ varStores: [{ id: 'x/1', kind: 'efi', name: 'AodSetupRpl', guid: '', size: 16 }] });
    expect(b.map((x) => [x.offset, x.value(cpu('B40F40')), x.value(cpu('A70F52'))])).toEqual([[2, 3, 1], [3, 1, 1], [4, 1, 1], [5, 1, 1], [6, 1, 1], [7, 1, 1], [8, 1, 1], [9, 1, 0], [10, 1, 0], [11, 1, 0], [13, 0, 0]]);
    const at = (offset: number, s: HardwareState) => b.find((x) => x.offset === offset)!.value(s);
    expect([at(3, cpu('A60F12', 'AMD Ryzen 7 7800X3D 8-Core Processor')), at(3, cpu('B40F40', 'AMD Ryzen 7 9800X3D 8-Core Processor'))]).toEqual([0, 1]);
    expect([at(2, cpu('A70F52', 'AMD Ryzen 7 8700F')), at(7, cpu('A70F52', 'AMD Ryzen 7 8700F')), at(13, cpu('A70F52', 'AMD Ryzen 7 8700F'))]).toEqual([9, 0, 1]);
  });
});
