import { applySettingEffects, createRuntimeProvider } from '@aptio/bindings';
import type { PageRow } from '@aptio/contracts';
import { createSession } from '@aptio/form-engine';
import { createHardwareStore, presetFromIdentity } from '@aptio/hardware-sim';
import { existsSync } from 'node:fs';
import { expect, it } from 'vitest';
import { loadCanvasKit } from '@aptio/renderer';
import { choosePack } from '../../src/index.ts';
import { loadModel } from '../asus/drive.ts';
import { drive } from '../shared/drive.ts';

/** Rows of every page the menus reach, with the virtual hardware connected. */
async function allRows(id: string): Promise<PageRow[]> {
  const model = await loadModel(id);
  const session = createSession(model);
  const preset = presetFromIdentity(model.identity, model.variants);
  const hardware = createHardwareStore({ presets: [preset], presetId: preset.id, clockMs: 0 });
  session.setRuntimeProvider(createRuntimeProvider(model, hardware));
  applySettingEffects(session, hardware);
  const rows: PageRow[] = [];
  const seen = new Set<string>();
  const queue: { formSetId: string; formId: number }[] = session.tabs().map(({ formSetId, formId }) => ({ formSetId, formId }));
  while (queue.length > 0 && seen.size < 400) {
    const ref = queue.shift()!;
    const key = `${ref.formSetId}/${ref.formId}`;
    if (seen.has(key)) continue;
    seen.add(key);
    for (const row of session.page(ref).rows) { rows.push(row); if (row.target) queue.push(row.target); }
  }
  return rows;
}
const here = (id: string): boolean => existsSync(`corpus-local/${id}`);
const TIMEOUT = 60_000;

it.skipIf(!here('msi-7758vaa'))('shows the CPU ratio of a Z75A-G43 once', async () => {
  expect((await allRows('msi-7758vaa')).filter((r) => r.prompt.trim() === 'Adjust CPU Ratio')).toHaveLength(1);
}, TIMEOUT);

it.skipIf(!here('asrock-b85m-pro4'))('numbers the SATA ports of a B85M Pro4', async () => {
  const ports = (await allRows('asrock-b85m-pro4')).map((r) => /^SATA3_\d/.exec(r.prompt)?.[0]).filter((p) => p !== undefined);
  expect([...new Set(ports)]).toEqual(['SATA3_0', 'SATA3_1', 'SATA3_2', 'SATA3_3', 'SATA3_4', 'SATA3_5']);
}, TIMEOUT);

it.skipIf(!here('asus-z97-a-3503'))('shows empty ratios and voltages of a Z97-A as Auto, and an empty profile name as empty', async () => {
  const rows = await allRows('asus-z97-a-3503');
  expect(rows.find((r) => r.prompt.trim() === 'Min. CPU Cache Ratio')).toMatchObject({ valueText: 'Auto', valueOrigin: { tag: 'inferred' } });
  expect(rows.filter((r) => r.kind === 'string' && /name/i.test(r.prompt) && r.valueText === 'Auto')).toEqual([]);
}, TIMEOUT);

it.skipIf(!here('asus-z97-a-3503'))('takes a number typed over "Auto"', async () => {
  const model = await loadModel('asus-z97-a-3503');
  const d = drive(model, choosePack(model.interface, model.identity), await loadCanvasKit());
  try {
    d.key('ArrowRight', 'ArrowRight');
    const field = d.view.regions().find((r) => r.role === 'value' && r.rowKey && d.session.page(d.session.tabs()[2]!).rows.find((row) => row.key === r.rowKey)?.prompt.trim() === 'Min. CPU Cache Ratio');
    expect(field?.label).toBe('Auto');
    d.click(field!.id);
    d.key('3', '5', 'Enter');
    expect(d.find(field!.id)?.label).toBe('35');
  } finally { d.dispose(); }
}, TIMEOUT);

it.skipIf(!here('evga-z590-dark-207t00'))('fills the lines of a Z590 Dark in the words of its driver', async () => {
  const rows = await allRows('evga-z590-dark-207t00');
  const prompts = rows.map((r) => r.prompt.trimEnd());
  expect(prompts).toContain('XMP#1 DDR4-3600 18-22-22-42-1.35V');
  expect(prompts).toContain('XMP#2 Not Supported');
  expect(prompts.filter((p) => /^CPU_FAN1 Speed +\d+ RPM$/.test(p) && p.length === 53)).toHaveLength(1);
  expect(rows.find((r) => r.prompt.trim() === 'CPU Die Temperature')?.valueText).toMatch(/^\d+ C$/);
}, TIMEOUT);
