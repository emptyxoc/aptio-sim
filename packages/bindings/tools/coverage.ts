/**
 * How many run-time rows on the pages a user can reach get a text from the rules.
 *   node packages/bindings/tools/coverage.ts <image id>... [--rows] [--unbound] [--preset=<id>]
 * Pages: everything that visible links reach from the tabs, in the as-shipped view.
 */
import { readFileSync } from 'node:fs';
import { EMPTY_RESOURCES } from '@aptio/contracts';
import type { FirmwareModel, PageRow } from '@aptio/contracts';
import { analyse } from '@aptio/firmware-core';
import { createSession } from '@aptio/form-engine';
import { createHardwareStore, presetFromIdentity, presetsFor } from '@aptio/hardware-sim';
import { createUnpackEngine } from '@aptio/parser-wasm';
import { hasImage, LOCAL_IMAGES } from '@aptio/test-corpus';
import { applySettingEffects, createRuntimeProvider } from '../src/index.ts';

const args = process.argv.slice(2);
const flags = new Set(args.filter((a) => a.startsWith('--')));
const ids = args.filter((a) => !a.startsWith('--'));
const preset = args.find((a) => a.startsWith('--preset='))?.slice(9);

export interface Coverage {
  id: string;
  pages: number;
  /** Rows with a value, rows that rightly keep "N/A" because nothing is connected, rows without a rule. */
  filled: number;
  kept: number;
  unbound: PageRow[];
  generated: number;
  rows: { page: string; prompt: string; before: string; after: string; rule: string }[];
}

export async function loadModel(id: string): Promise<FirmwareModel> {
  const image = LOCAL_IMAGES.find((i) => i.id === id);
  if (!image || !hasImage(id)) throw new Error(`No image ${id} on this machine.`);
  const engine = await createUnpackEngine();
  const result = await analyse({ fileName: image.path.split('\\').pop()!, bytes: readFileSync(image.path) }, { engine, extractResources: () => ({ ...EMPTY_RESOURCES }) });
  if (!('model' in result)) throw new Error(`${id}: ${JSON.stringify(result).slice(0, 300)}`);
  return result.model;
}

export function measure(id: string, model: FirmwareModel, presetId?: string): Coverage {
  const own = presetFromIdentity(model.identity, model.variants);
  const presets = [own, ...presetsFor(model.identity, model.variants)];
  const hardware = createHardwareStore({ presets, presetId: presetId ?? own.id });
  const plain = createSession(model);
  const session = createSession(model);
  const provider = createRuntimeProvider(model, hardware);
  session.setRuntimeProvider(provider);
  applySettingEffects(plain, hardware);
  applySettingEffects(session, hardware);
  const out: Coverage = { id, pages: 0, filled: 0, kept: 0, unbound: [], generated: 0, rows: [] };
  const queue = session.tabs().map((t) => ({ formSetId: t.formSetId, formId: t.formId }));
  const seen = new Set(queue.map((r) => `${r.formSetId}|${r.formId}`));
  for (let i = 0; i < queue.length; i++) {
    const before = new Map(plain.page(queue[i]!).rows.map((r) => [r.key, r]));
    const page = session.page(queue[i]!);
    out.pages++;
    for (const row of page.rows) {
      if (row.target) {
        const key = `${row.target.formSetId}|${row.target.formId}`;
        if (!seen.has(key)) { seen.add(key); queue.push(row.target); }
      }
      const was = before.get(row.key);
      if (!was) { out.generated++; out.rows.push({ page: page.title, prompt: row.prompt, before: '(generated)', after: row.valueText, rule: 'boot-list' }); continue; }
      if (!provider.isRuntime(row)) continue;
      const how = provider.explain(row.key);
      if (!how) { out.unbound.push(row); out.rows.push({ page: page.title, prompt: row.prompt, before: was.valueText, after: row.valueText, rule: '-' }); continue; }
      const changed = row.valueText !== was.valueText || row.prompt !== was.prompt;
      if (changed) out.filled++; else out.kept++;
      out.rows.push({ page: page.title, prompt: row.prompt, before: was.valueText, after: row.valueText, rule: how.ruleId });
    }
  }
  return out;
}

if (process.argv[1]?.endsWith('coverage.ts')) {
  for (const id of ids) {
    const from = performance.now();
    try {
      const model = await loadModel(id);
      const c = measure(id, model, preset);
      const all = c.filled + c.kept + c.unbound.length;
      console.log(`${id} | ${model.identity.board.value} | level ${model.level} | pages ${c.pages} | run-time rows ${all} | filled ${c.filled} | kept ${c.kept} | unbound ${c.unbound.length} | bound ${all ? Math.round(((all - c.unbound.length) * 100) / all) : 0} % | generated ${c.generated} | ${Math.round(performance.now() - from)} ms`);
      if (flags.has('--rows')) for (const r of c.rows) console.log(`  [${r.page}] ${r.prompt} : ${r.before} -> ${r.after}  (${r.rule})`);
      if (flags.has('--unbound')) for (const r of c.unbound) console.log(`  ? ${c.rows.find((x) => x.prompt === r.prompt && x.rule === '-')?.page} > ${r.prompt} : ${r.valueText}`);
    } catch (e) {
      console.log(`${id} | failed: ${e instanceof Error ? e.message : String(e)}`);
    }
  }
}
