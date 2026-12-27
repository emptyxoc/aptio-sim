import type { Expr, FirmwareModel, HardwareState } from '@aptio/contracts';
import { createSession } from '@aptio/form-engine';
import { createHardwareStore, presetFromIdentity } from '@aptio/hardware-sim';
import { hasImage } from '@aptio/test-corpus';
import { describe, expect, it } from 'vitest';
import { findDetectedBytes, findPermissionBytes, hasPlainRatio } from '../src/asus-amd.ts';
import { applySettingEffects, createRuntimeProvider } from '../src/index.ts';
import { loadModel } from '../tools/coverage.ts';
import { makeModel } from './model.ts';
import type { Item } from './model.ts';

const cpu = (cpuid: string, cores = 8, profiles: string[] = []): HardwareState =>
  ({ cpu: { manufacturer: 'AMD', cpuid, cores }, memory: { profiles: profiles.map((kind) => ({ kind })) }, board: { chipset: 'X670E', model: '' } }) as unknown as HardwareState;
const is = (questionId: number, value: number): Expr => [{ op: 'eqIdVal', questionId, value }];
const isNot = (questionId: number, ...values: number[]): Expr => [{ op: 'eqIdValList', questionId, values }, { op: 'not' }];
const byte = (id: number, offset: number, store = 'AutoDetectData'): Item => ({ kind: 'numeric', prompt: '', id, store: [store, offset], range: [0, 255] });

function detected(kinds: number[]): FirmwareModel {
  return makeModel([{ id: 1, title: 'Ai Tweaker', items: [
    ...[0, 1, 5, 6, 8, 20, 21, 30, 31, 32, 33].map((o) => byte(100 + o, o)),
    { kind: 'oneOf', prompt: 'Memory Frequency', id: 1, store: ['S', 0], options: ['Auto'], suppressIf: [isNot(101, ...kinds)] },
    { kind: 'oneOf', prompt: 'Trcdrd', id: 2, store: ['S', 1], options: ['Auto'], suppressIf: [isNot(100, 23, 25)] },
    { kind: 'oneOf', prompt: 'GPU Boost', id: 3, store: ['S', 2], options: ['Auto'], suppressIf: [[...is(105, 1), { op: 'not' }]] },
    ...[[0, 1, 2], [0, 2, 3], [0, 1, 3]].map((values, i): Item => ({ kind: 'oneOf', prompt: 'D.O.C.P.', id: 10 + i, store: ['S', 3], options: ['Profile #1'], suppressIf: [[...isNot(90, 5), { op: 'eqIdValList', questionId: 106, values }, { op: 'or' }]] })),
    { kind: 'oneOf', prompt: 'CCD Control', id: 4, store: ['S', 4], options: ['Auto'], suppressIf: [isNot(108, 16, 12)] },
    ...[0, 1].flatMap((d): Item[] => [
      { kind: 'subtitle', prompt: `CCD ${d}`, suppressIf: [is(120 + d, 0)] },
      ...[0, 1].map((x): Item => ({ kind: 'string', prompt: `CCX${x} Ratio`, id: 40 + 2 * d + x, store: ['S', 10 + 2 * d + x], suppressIf: [is(120 + d, 0), is(130 + 2 * d + x, 0)] })),
    ]),
  ] }]);
}
const bytes = (m: FirmwareModel, state: HardwareState): Record<number, number | null> => Object.fromEntries(findDetectedBytes(m).map((b) => [b.offset, b.value(state)]));

describe('what the ASUS driver finds out about an AMD processor', () => {
  it('writes the kind as one bit over two bytes', () => {
    const m = detected([128, 512]);
    const kind = (cpuid: string): number => { const b = bytes(m, cpu(cpuid)); return b[1]! + 256 * b[2]!; };
    expect(['800F11', '800F82', '810F10', '810F81', '870F10', '860F01', 'A20F10', 'A50F00', 'A60F12', 'B40F40'].map(kind)).toEqual([2, 4, 16, 64, 128, 256, 512, 1024, 2, 16]);
  });

  it('writes it as a plain number where the conditions compare with 3, 5, 6 or 7', () => {
    const m = detected([5, 7]);
    expect(['800F82', '870F10', 'A20F10', 'A50F00'].map((c) => bytes(m, cpu(c))[1])).toEqual([2, 5, 7, 8]);
    expect(bytes(m, cpu('A20F10'))[2]).toBeUndefined();
  });

  it('finds family, graphics, profiles, cores, dies and complexes by their conditions', () => {
    const m = detected([128, 512]);
    const pick = (b: Record<number, number | null>): unknown[] => [0, 5, 6, 8, 20, 21, 30, 31, 32, 33].map((o) => b[o]);
    expect(pick(bytes(m, cpu('A20F10', 16, ['JEDEC', 'XMP'])))).toEqual([25, 0, 1, 16, 1, 1, 1, 0, 1, 0]);
    expect(pick(bytes(m, cpu('870F10', 8, ['XMP', 'XMP'])))).toEqual([23, 0, 3, 8, 1, 0, 1, 1, 0, 0]);
    expect(pick(bytes(m, cpu('860F01', 6)))).toEqual([23, 1, 0, 6, 1, 0, 1, 1, 0, 0]);
  });

  it('knows from which processor on the ratio stands alone', () => {
    expect(['800F82', '810F81', 'A20F10'].map((c) => hasPlainRatio(cpu(c)))).toEqual([false, true, true]);
  });

  it('allows overclocking on AM5, but not of the processor on A620', () => {
    const S = 'VARSTORE_OCMR_SETTINGS_NAME';
    const m = makeModel([{ id: 1, title: 'Ai Tweaker', items: [
      byte(101, 1), byte(1, 10, S), byte(2, 11, S), byte(3, 13, S),
      { kind: 'oneOf', prompt: 'Memory Frequency', id: 10, store: [S, 20], options: ['Auto'], suppressIf: [[...is(1, 1), { op: 'not' }]] },
      { kind: 'oneOf', prompt: 'CPU Core Ratio', id: 11, store: [S, 21], options: ['Auto'], suppressIf: [[...is(2, 1), { op: 'not' }]] },
      { kind: 'oneOf', prompt: 'EXPO', id: 12, store: [S, 22], options: ['Profile #0'], suppressIf: [[...isNot(10, 7), ...is(3, 0), { op: 'or' }]] },
    ] }]);
    const value = (s: HardwareState): unknown[] => findPermissionBytes(m).map((b) => [b.offset, b.value(s)]);
    const state = cpu('B40F40', 16, ['EXPO', 'XMP']);
    expect(value(state)).toEqual([[10, 1], [11, 1], [13, 1]]);
    expect(value({ ...state, board: { ...state.board, chipset: 'A620' } })).toEqual([[10, 1], [11, null], [13, 1]]);
  });
});

const B550 = 'asus-b550-plus-3645';
describe.skipIf(!hasImage(B550))(B550, () => {
  it('shows the rows of a Ryzen 5000 in the second setup of the file', async () => {
    const model = await loadModel(B550);
    const preset = presetFromIdentity(model.identity, model.variants);
    const hardware = createHardwareStore({ presets: [preset], presetId: preset.id });
    const session = createSession(model);
    session.setRuntimeProvider(createRuntimeProvider(model, hardware));
    applySettingEffects(session, hardware);
    const tab = session.tabs().find((t) => t.title.trim() === 'Ai Tweaker')!;
    expect(session.tabs()).toHaveLength(8);
    expect(tab.formSetId).toMatch(/^899407D7[^#]*#1\//);
    const rows = () => session.page(tab).rows.filter((r) => r.visible && r.prompt.trim() !== '');
    expect(rows().map((r) => r.prompt.trim()).slice(0, 10)).toEqual([
      'Target CPU Speed : 3400MHz', 'Target DRAM Frequency : 3600MHz', 'Target FCLK Frequency : 1800MHz', 'Ai Overclock Tuner', 'SB Clock Spread Spectrum',
      'ASUS Performance Enhancement', 'Memory Frequency', 'FCLK Frequency', 'CPU Core Ratio', 'CPU Core Ratio (Per CCX)',
    ]);
    session.setValue(rows().find((r) => r.prompt === 'Ai Overclock Tuner')!.key, 5);
    expect(rows().find((r) => r.prompt.trim() === 'D.O.C.P.')?.valueText).toMatch(/^D\.O\.C\.P DDR4-3600 \d+-\d+-\d+-\d+-1\.\d\dV$/);
    const timing = session.page(rows().find((r) => r.prompt === 'DRAM Timing Control')!.target!);
    expect(timing.rows.filter((r) => r.visible).length).toBeGreaterThan(40);
  }, 60_000);
});
