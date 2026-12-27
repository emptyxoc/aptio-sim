import { asusLines } from '@aptio/bindings';
import { createHardwareStore, presetFromIdentity } from '@aptio/hardware-sim';
import { describe, expect, it } from 'vitest';
import { hasImage, loadModel } from '../asus/drive.ts';

const id = 'asus-sabertooth-990fx-r1-1604';

const PAGES = [
  ['asus-z97-a-3503', 9, ['JEDEC ID', 'Frequency', 'Voltage', 'tCL', 'tRCD', 'tRP', 'tRAS', 'tRC', 'Command Rate']],
  ['asus-x570-pro-5044', 16, ['JEDEC ID', 'Frequency', 'Voltage', 'tCL', 'tRCD', 'tRP', 'tRAS', 'tRC', 'tRRD_S', 'tRRD_L', 'tRFC1', 'tRFC2', 'tRFC4', 'tFAW', 'tCCD_L', 'Command Rate']],
  ['asus-b850i-neo-1804', 16, ['JEDEC ID', 'Frequency', 'tCL', 'tRCD', 'tRP', 'tRAS', 'tRC', 'tWR', 'EXPO ID', 'Frequency', 'tCL', 'tRCD', 'tRP', 'tRAS', 'tRC', 'tWR']],
] as const;
for (const [board, count, names] of PAGES) {
  it.skipIf(!hasImage(board))(`fills SPD Information of ${board}`, async () => {
    const model = await loadModel(board);
    const preset = presetFromIdentity(model.identity, model.variants)!;
    const state = createHardwareStore({ presets: [preset], presetId: preset.id }).get();
    const slot = state.memory.slots.findIndex((s) => s.populated);
    const one = new Set([model.formSets.find((s) => s.forms.some((f) => f.items.some((i) => asusLines(model).lines.has(i.key))))!].flatMap((s) => s.forms.flatMap((f) => f.items.filter((i) => i.kind === 'subtitle').map((i) => i.key))));
    const texts = [...asusLines(model).lines].filter(([key]) => one.has(key)).map(([, line]) => line(state, slot) ?? '').filter((t) => t !== '');
    expect(texts.map((t) => t.split(/\(|\s{2,}/)[0])).toEqual(names);
    expect(texts).toHaveLength(count);
  }, 60_000);
}

describe.skipIf(!hasImage(id))('lines the ASUS setup driver writes', () => {
  it('fills CPU Configuration and SPD Information in the order of the driver', async () => {
    const model = await loadModel(id);
    const preset = presetFromIdentity(model.identity, model.variants)!;
    const state = createHardwareStore({ presets: [preset], presetId: preset.id }).get();
    const { lines, module } = asusLines(model);
    expect(module).toHaveLength(1);
    const used = state.memory.slots.findIndex((s) => s.populated);
    const texts = [...lines.values()].map((line) => line(state, used)?.trim() ?? '');
    expect(texts[0]).toBe(state.cpu.model);
    expect(texts.slice(4, 8).map((t) => t.split(':')[0])).toEqual(['L1 Instruction Cache', 'L1 Data Cache', 'L2 Cache', 'Total L3 Cache per Socket']);
    const memory = texts.filter((t) => /^(?:Frequency|Voltage|CAS#|RAS#|t[A-Z]|Command)/.test(t)).map((t) => t.split(/\(|\s{2,}/)[0]);
    expect(memory).toEqual(['Frequency', 'Voltage', 'CAS# Lantency', 'RAS# to CAS#', 'RAS# Precharge', 'tRAS', 'Command Rate', 'tRC', 'tRFC', 'tWTR', 'tRTP', 'tWR', 'tRRD', 'tFAW', 'tCWL']);
    const empty = state.memory.slots.findIndex((s) => !s.populated);
    if (empty >= 0) expect([...lines.values()].slice(8).map((line) => line(state, empty)).filter((t) => t !== '')).toEqual([]);
  }, 60_000);
});
