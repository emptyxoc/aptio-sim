/**
 * Lists settings that a page shows more than once under the same name, one line per image. Most of them are alternatives for
 * other processors or modules, whose conditions read a byte that a driver writes on a real board (bindings/src/machine.ts).
 *   node packages/fidelity-lab/tools/duplicates.ts <part> <parts> [filter]
 */
import { existsSync, readFileSync, readdirSync, statSync } from 'node:fs';
import { basename, join } from 'node:path';
import { applySettingEffects, createRuntimeProvider } from '@aptio/bindings';
import { analyse } from '@aptio/firmware-core';
import { createSession } from '@aptio/form-engine';
import { createHardwareStore, presetFromIdentity, presetsFor } from '@aptio/hardware-sim';
import { createUnpackEngine } from '@aptio/parser-wasm';
import { LOCAL_IMAGES } from '@aptio/test-corpus';

const [part = 0, parts = 1] = process.argv.slice(2, 4).map(Number);
const filter = new RegExp(process.argv[4] ?? '.');
const list = LOCAL_IMAGES.filter((i) => existsSync(i.path)).map((i) => ({ id: i.id as string, path: i.path }));
for (const id of readdirSync('corpus-local')) {
  const dir = join('corpus-local', id, 'image');
  if (id.startsWith('_') || !existsSync(dir)) continue;
  const file = readdirSync(dir).map((f) => join(dir, f)).filter((f) => statSync(f).isFile()).sort((a, b) => statSync(b).size - statSync(a).size)[0];
  if (file) list.push({ id, path: file });
}
const engine = await createUnpackEngine();
for (const { id, path } of list.filter((i) => filter.test(i.id)).filter((_, k) => k % parts === part)) {
  const r = await analyse({ fileName: basename(path), bytes: new Uint8Array(readFileSync(path)) }, engine);
  if (!('model' in r)) continue;
  const m = r.model;
  const session = createSession(m);
  const own = presetFromIdentity(m.identity, m.variants);
  const presets = [...(own ? [own] : []), ...presetsFor(m.identity, m.variants)];
  const hardware = createHardwareStore({ presets, ...(presets[0] ? { presetId: presets[0].id } : {}), clockMs: Date.UTC(2026, 11, 25, 12, 0, 0) });
  session.setRuntimeProvider(createRuntimeProvider(m, hardware));
  applySettingEffects(session, hardware);
  const seen = new Set<string>();
  const queue = session.tabs().map((t) => ({ formSetId: t.formSetId, formId: t.formId }));
  const out: string[] = [];
  while (queue.length > 0 && seen.size < 400) {
    const ref = queue.shift()!;
    const key = `${ref.formSetId}/${ref.formId}`;
    if (seen.has(key)) continue;
    seen.add(key);
    let page;
    try { page = session.page(ref); } catch { continue; }
    let names = new Map<string, number>();
    const flush = (): void => { for (const [n, k] of names) if (k > 1) out.push(`${page.title.trim()}: ${n} x${k}`); names = new Map(); };
    for (const row of page.rows) {
      if (row.target) queue.push(row.target);
      if (row.kind === 'subtitle') flush();
      else if (['oneOf', 'numeric', 'checkbox', 'ref'].includes(row.kind) && row.prompt.trim()) names.set(row.prompt.trim(), (names.get(row.prompt.trim()) ?? 0) + 1);
    }
    flush();
  }
  if (out.length > 0) console.log(`${id} | ${out.join(' ; ')}`);
}
