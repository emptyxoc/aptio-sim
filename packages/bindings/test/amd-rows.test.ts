import type { Expr, HardwareState } from '@aptio/contracts';
import { describe, expect, it } from 'vitest';
import { createEcoPage } from '../src/aod-amd.ts';
import { findAsrockBytes } from '../src/asrock-amd.ts';
import { findGigabyteBytes } from '../src/gigabyte-amd.ts';
import { createMachineBytes } from '../src/machine.ts';
import { makeModel, SET } from './model.ts';
import type { Item } from './model.ts';

const cpu = (cpuid: string, model: string, cores = 8): HardwareState => ({
  cpu: { manufacturer: 'AMD', cpuid, model, cores, threads: cores * 2, family: '' }, board: { chipset: '', model: '' }, memory: { slots: [], profiles: [] },
}) as unknown as HardwareState;
const R3600 = cpu('870F10', 'AMD Ryzen 5 3600 6-Core Processor', 6);
const R5950 = cpu('A20F10', 'AMD Ryzen 9 5950X 16-Core Processor', 16);
const R7950 = cpu('A60F12', 'AMD Ryzen 9 7950X 16-Core Processor', 16);
const R7800 = cpu('A60F12', 'AMD Ryzen 7 7800X3D 8-Core Processor');
const R9950 = cpu('B40F40', 'AMD Ryzen 9 9950X 16-Core Processor', 16);
const R9700 = cpu('B40F40', 'AMD Ryzen 7 9700X 8-Core Processor');

const list = (id: number, values: number[]): Expr => [{ op: 'eqIdValList', questionId: id, values }];
const is = (id: number, value: number): Expr => [{ op: 'eqIdVal', questionId: id, value }];
const not = (e: Expr): Expr => [...e, { op: 'not' }];
const byte = (name: string, offset: number): Item => ({ kind: 'numeric', prompt: '', id: 100 + offset, store: [name, offset], range: [0, 255] });
const row = (prompt: string, ...suppressIf: Expr[]): Item => ({ kind: 'numeric', prompt, store: ['Setup', 0], range: [0, 255], suppressIf });

describe('Gigabyte: ProcMitAttrib on AMD boards', () => {
  const S = 'ProcMitAttrib';
  const at = (items: Item[], s: HardwareState) => Object.fromEntries(findGigabyteBytes(makeModel([{ id: 1, title: 'Tweaker', items }])).map((b) => [b.offset, b.value(s)]));

  it('reads kind, dies, complexes and lock of AM4 from the rows', () => {
    const items = [19, 20, 21, 28, 30].map((o) => byte(S, o)).concat([
      row('CPU Ratio Mode', is(130, 1), list(119, [0, 1, 2, 3, 5, 7])), row('CPU Clock Ratio', is(130, 1)), row('CPU Vcore', list(130, [1])),
      row('CCD0 CCX0 Ratio', not(is(120, 1))), row('CCD0 CCX1 Ratio', [...not(is(120, 1)), ...is(128, 1), { op: 'or' }]), row('CCD1 CCX0  Ratio', not(is(121, 1))),
      row('XMP High Frequency Support', list(119, [0, 1, 2, 3, 5, 6, 7])),
    ]);
    expect(at(items, R3600)).toEqual({ 19: 4, 20: 1, 21: 0, 28: 0, 30: 0 });
    expect(at(items, R5950)).toEqual({ 19: 6, 20: 1, 21: 1, 28: 1, 30: 0 });
    expect(at(items, cpu('A20F12', 'AMD Ryzen 7 5800X3D 8-Core Processor'))).toMatchObject({ 21: 0, 30: 1 });
  });

  it('does not take a lock written as "not 0" for an ability', () => {
    const lock = not(is(128, 0));
    const model = makeModel([{ id: 1, title: 'Tweaker', items: [byte(S, 28), row('CPU Ratio Mode', lock), row('CPU Clock Ratio', lock), row('CPU Vcore', lock)] }]);
    const value = (s: HardwareState) => createMachineBytes(model)(s).filter((b) => b.offset === 28).map((b) => b.value);
    expect(value(R7950)).toEqual([0]);
    expect(value(R7800)).toEqual([1]);
  });

  it('knows the AM5 kinds', () => {
    const items = [byte(S, 17), row('Core Tuning Config', not(is(117, 4))), row('Processor CK ODT impedance', list(117, [1, 4]))];
    expect([R7950, cpu('A70F52', 'AMD Ryzen 5 8600G'), R9950, R3600].map((s) => at(items, s)[17])).toEqual([1, 2, 4, null]);
  });
});

describe('ASRock: AOD_SETUP on AM5 boards', () => {
  const S = 'AOD_SETUP';
  const items = [0, 1, 2, 5].map((o) => byte(S, o)).concat([
    row('TDP to 105W', list(100, [0, 1, 2, 4, 5])), row('CCD1 [CCX0 Frequency]', is(101, 1)), row('GFX Overclocking', [...is(102, 0), ...list(100, [2, 4, 5]), { op: 'or' }]), row('CPU Overclocking', is(105, 1)),
  ]);
  it('reads the bytes from the rows', () => {
    const at = (s: HardwareState) => Object.fromEntries(findAsrockBytes(makeModel([{ id: 1, title: 'OC Tweaker', items }])).map((b) => [b.offset, b.value(s)]));
    expect(at(R9950)).toEqual({ 0: 3, 1: 0, 2: 1, 5: 0 });
    expect(at(R7800)).toEqual({ 0: 0, 1: 1, 2: 1, 5: 1 });
  });
  it('leaves the AM4 variable of the same name alone', () => {
    expect(findAsrockBytes(makeModel([{ id: 1, title: 'x', items: [byte(S, 5), row('CPU Overclocking', is(105, 1))] }]))).toEqual([]);
  });
});

describe('processor type of the AMI setup code', () => {
  const model = makeModel([{ id: 1, title: 'x', items: [byte('AmiAmdSbSuppressIfSetupData', 0)] }]);
  const type = (s: HardwareState, variant: string | null = null) => createMachineBytes(model)(s, variant).map((b) => b.value);
  it('follows the processor, and the setup variant where there is one', () => {
    expect([cpu('800F82', ''), R3600, R5950, cpu('A50F00', ''), R7950].map((s) => type(s))).toEqual([[1], [8], [8], [9], [2]]);
    expect(type(R7950, 'cpu-phx')).toEqual([3]);
    expect(type(cpu('830F10', ''))).toEqual([]);
  });
});

describe('ECO Mode on AM5', () => {
  const help = 'Adjust CPU Control limits 65W: PPT=88W 105W: PPT=142W';
  const model = makeModel([{ id: 1, title: 'ECO Mode', items: [{ kind: 'subtitle', prompt: 'ECO Mode' }, byte('AodSetupRpl', 2), { kind: 'subtitle', prompt: '' }] },
    { id: 2, title: 'Texts', items: [help, '45W', '65W', '105W'].map((prompt): Item => ({ kind: 'subtitle', prompt })) }]);
  const options = (s: HardwareState, formId = 1) => createEcoPage(model)({ formSetId: SET, formId }, [], s).flatMap((g) => g.rows).map((r) => [r.prompt, r.help, r.options?.map((o) => o.text)]);
  it('offers the limits below the one of the processor', () => {
    expect(options(R9950)).toEqual([['ECO Mode', help, ['Auto', '65W', '105W']]]);
    expect(options(R9700)).toEqual([['ECO Mode', help, ['Auto', '105W']]]);
  });
  it('adds nothing elsewhere', () => {
    expect(options(cpu('A70F52', 'AMD Ryzen 5 8600G w/ Radeon 760M Graphics'))).toEqual([]);
    expect(options(R9950, 2)).toEqual([]);
  });
});
