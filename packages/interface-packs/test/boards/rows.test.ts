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
  expect(rows.find((r) => r.prompt.trim() === 'Min. CPU Cache Ratio')).toMatchObject({ valueText: 'Auto', numeric: true });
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

/** Name and value of the rows whose name matches, each pair once. */
const pairs = (rows: PageRow[], name: RegExp): string[] => [...new Set(rows.filter((r) => name.test(r.prompt.trim())).map((r) => `${r.prompt.trim()} = ${r.valueText.trim()}`))];

it.skipIf(!here('asus-x299-deluxe-4401'))('fills the power limits of an ASUS board the way its setup writes them', async () => {
  expect(pairs(await allRows('asus-x299-deluxe-4401'), /^Current .*(Package Power|Load-line|Current Limit)/)).toEqual([
    'Current CPU Load-line Calibration = LEVEL 3', 'Current Long Duration Package Power Limit = 140 Watt', 'Current Package Power Time Window = 1 Sec',
    'Current Short Duration Package Power Limit = 175 Watt', 'Current CPU Integrated VR Current Limit = 190 A']);
}, TIMEOUT);

it.skipIf(!here('asus-b850i-neo-1804'))('shows the monitored voltages, but not the raw inputs beside them', async () => {
  const found = pairs(await allRows('asus-b850i-neo-1804'), / Voltage$/);
  expect(found).toContain('12V Voltage = 12.096 V');
  expect(found.filter((t) => /^SIO /.test(t))).toEqual([]);
}, TIMEOUT);

it.skipIf(!here('msi-7823va3'))('fills MSI\'s page about the processor and the ME version', async () => {
  const rows = await allRows('msi-7823va3');
  expect(pairs(rows, /^ME (FW |Firmware )?Version$/).every((t) => /= \d+\.\d+\.\d+\.\d+$/.test(t))).toBe(true);
  expect(rows.some((r) => r.prompt.trim() === 'B85M GAMING (MS-7823)')).toBe(true);
}, TIMEOUT);

it.skipIf(!here('asrock-h610m-hvs-1801'))('gives a board that offers only DDR4 speeds DDR4 memory', async () => {
  const model = await loadModel('asrock-h610m-hvs-1801');
  expect([model.identity.memoryType?.value, presetFromIdentity(model.identity, model.variants).state.memory.generation]).toEqual(['DDR4', 'DDR4']);
}, TIMEOUT);

it.skipIf(!here('gb-z590i-vision-d-f9'))('reads the dark text of a light Gigabyte VISION', async () => {
  const model = await loadModel('gb-z590i-vision-d-f9');
  const of = (name: string): number | undefined => model.resources.geometry.find((g) => g.page === 'gigabyte/grid' && g.widget === 'colours' && g.property === name)?.value;
  expect(['text', 'panelHead', 'panelLabel', 'panelValue', 'tabActive', 'track'].map((n) => of(n)?.toString(16))).toEqual(['ff404040', 'ffbe8a5a', 'ffa0a0a0', 'ff404040', 'ffbe8a5a', 'ffbababa']);
}, TIMEOUT);

it.each([['asrock-x570s-riptide-580', 0xfff5f5f5], ['asrock-b650e-taichi', 0xffffffff], ['asrock-z890-aqua', 0xff000000]] as const)('reads the text colour of %s', async (id, colour) => {
  if (!here(id)) return;
  const style = (await loadModel(id)).resources.layouts?.flatMap((l) => l.nodes.flatMap((n) => n.styles)).find((s) => s.name === 'colour.text');
  expect(style?.value).toBe(colour);
}, TIMEOUT);

it.skipIf(!here('msi-7c35vae'))('writes "YES" on MSI\'s page of processor features only for what the processor has', async () => {
  const found = pairs(await allRows('msi-7c35vae'), /^(SSE4 Extensions|SSE5 Extensions|3D-NOW|Secure Virtual Machine)$/);
  expect(found).toEqual(['SSE4 Extensions = YES', 'SSE5 Extensions = N/A', '3D-NOW = N/A', 'Secure Virtual Machine = YES']);
}, TIMEOUT);

it.skipIf(!here('asus-z890-apex-3503'))('offers the XMP profiles of a Z890 Apex under "Ai Overclock Tuner"', async () => {
  const tuner = (await allRows('asus-z890-apex-3503')).find((r) => r.prompt.trim() === 'Ai Overclock Tuner');
  expect(tuner?.options?.map((o) => o.text)).toEqual(['Auto', 'Manual', 'XMP I', 'XMP II']);
}, TIMEOUT);

it.skipIf(!here('asus-m13-apex-2501'))('shows the processor rows of an ASUS board that depend on what the processor can do', async () => {
  const names = (await allRows('asus-m13-apex-2501')).map((r) => r.prompt.trim());
  expect(names).toEqual(expect.arrayContaining(['Hyper-Threading', 'Intel (VMX) Virtualization Technology', 'Turbo Mode', 'CPU C-states', 'VT-d']));
}, TIMEOUT);

it.skipIf(!here('asrock-x570s-riptide-580'))('shows the memory settings of an ASRock AM4 board', async () => {
  const rows = await allRows('asrock-x570s-riptide-580');
  expect(rows.find((r) => r.prompt.trim() === 'Load XMP Setting')?.options?.map((o) => o.text)).toEqual(['Auto', 'XMP 2.0 Profile 1: DDR4-3600 16-19-19-39 1.35V']);
  expect(rows.some((r) => r.prompt.includes('DRAM Frequency'))).toBe(true);
}, TIMEOUT);

it.skipIf(!here('asus-x299-deluxe-4401'))('shows the Skylake-X copy of an X299 page', async () => {
  const names = (await allRows('asus-x299-deluxe-4401')).map((r) => r.prompt.trim());
  expect(names).toEqual(expect.arrayContaining(['CPU Cache Voltage', 'CPU Input Voltage']));
  expect(names).not.toContain('CPU Core/Cache Voltage');
}, TIMEOUT);
