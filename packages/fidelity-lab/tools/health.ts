/**
 * Opens firmware files like the app does and walks through every page the menus reach.
 *   node packages/fidelity-lab/tools/health.ts <part> <parts> [filter]
 * One JSON line per image in extracted-local/health/<part>.jsonl, pictures of the first tabs beside it.
 * `frames` is a checksum of every picture drawn: equal before and after a change means no pixel moved.
 */
import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, readdirSync, statSync, writeFileSync } from 'node:fs';
import { basename, join } from 'node:path';
import type { HostRequest, PackView } from '@aptio/contracts';
import { applySettingEffects, createRuntimeProvider } from '@aptio/bindings';
import { analyse } from '@aptio/firmware-core';
import { createSession } from '@aptio/form-engine';
import { createHardwareStore, presetFromIdentity, presetsFor } from '@aptio/hardware-sim';
import { choosePack } from '@aptio/interface-packs';
import { createUnpackEngine } from '@aptio/parser-wasm';
import type { SetupController } from '@aptio/renderer';
import { createRasterHost, loadCanvasKit } from '@aptio/renderer';
import { LOCAL_IMAGES } from '@aptio/test-corpus';

const OUT = process.env.HEALTH_OUT ?? 'extracted-local/health';
const MAX_PAGES = 400;

// The setups show the time of this computer. It stands still here, or no two runs would draw the same.
const NOW = Date.UTC(2026, 11, 25, 12, 0, 0);
const RealDate = Date;
globalThis.Date = class extends RealDate {
  constructor(...args: unknown[]) { super(...((args.length > 0 ? args : [NOW]) as [number])); }
  static override now(): number { return NOW; }
} as DateConstructor;

function images(): { id: string; path: string }[] {
  const list = LOCAL_IMAGES.filter((i) => existsSync(i.path)).map((i) => ({ id: i.id, path: i.path }));
  const known = new Set(list.map((l) => l.path.toLowerCase()));
  for (const d of readdirSync('corpus-local')) {
    const dir = join('corpus-local', d, 'image');
    if (d.startsWith('_') || !existsSync(dir)) continue;
    const file = readdirSync(dir).map((f) => join(dir, f)).filter((f) => statSync(f).isFile()).sort((a, b) => statSync(b).size - statSync(a).size)[0];
    if (file && !known.has(join(process.cwd(), file).toLowerCase())) list.push({ id: d, path: file });
  }
  return list;
}

const [part = 0, parts = 1] = process.argv.slice(2, 4).map(Number);
const filter = new RegExp(process.argv[4] ?? '.');
mkdirSync(OUT, { recursive: true });
const canvasKit = await loadCanvasKit();
const engine = await createUnpackEngine();
const lines: string[] = [];
for (const { id, path } of images().filter((i) => filter.test(i.id)).filter((_, k) => k % parts === part)) {
  const t0 = performance.now();
  let o: Record<string, unknown>;
  try { o = await check(id, path); } catch (e) { o = { result: 'crash', error: (e as Error).stack?.split('\n').slice(0, 3).join(' ') }; }
  const line = JSON.stringify({ id, ...o, seconds: Math.round((performance.now() - t0) / 100) / 10 });
  lines.push(line);
  console.log(line);
  writeFileSync(join(OUT, `${part}.jsonl`), `${lines.join('\n')}\n`);
}

async function check(id: string, path: string): Promise<Record<string, unknown>> {
  const r = await analyse({ fileName: basename(path), bytes: new Uint8Array(readFileSync(path)) }, engine);
  if (!('model' in r)) return { result: 'rejected', why: JSON.stringify(r).slice(0, 220) };
  const m = r.model;
  const pack = choosePack(m.interface, m.identity);
  const size = pack.sizes[0]!;
  const session = createSession(m);
  const own = presetFromIdentity(m.identity, m.variants);
  const presets = [...(own ? [own] : []), ...presetsFor(m.identity, m.variants)];
  const hardware = createHardwareStore({ presets, ...(presets[0] ? { presetId: presets[0].id } : {}), clockMs: Date.UTC(2026, 11, 25, 12, 0, 0) });
  session.setRuntimeProvider(createRuntimeProvider(m, hardware));
  applySettingEffects(session, hardware);
  const host = createRasterHost({ canvasKit: canvasKit as never, size });
  const requests = new Set<string>();
  const view = pack.createView({
    session, hardware, resources: m.resources, identity: m.identity, interface: m.interface, canvasKit, size,
    requestRedraw() {}, request(q: HostRequest) { if (q.type === 'blocked-function') requests.add(q.name); },
  }) as PackView & { controller?: SetupController; setup?: SetupController };
  // The text pack keeps its controller to itself: only its first pages are drawn.
  const c = view.controller ?? view.setup ?? null;
  const failures: string[] = [];
  let pages = 0;
  let rows = 0;
  let empty = 0;
  let nameless = 0;
  const seen = new Set<string>();
  const frames = createHash('sha1');
  let drawn = 0;
  let drawMs = 0;
  const draw = (where: string): void => { try { const t = performance.now(); const px = host.draw(view, 0); drawMs += performance.now() - t; drawn++; frames.update(px); } catch (e) { if (failures.length < 5) failures.push(`${where}: ${String(e).slice(0, 160)}`); } };
  const visit = (where: string, depth: number): void => {
    if (!c) return;
    pages++;
    draw(where);
    rows += c.rows.length;
    if (c.rows.length === 0) empty++;
    nameless += c.rows.filter((x) => x.selectable && x.prompt.trim() === '').length;
    for (let i = 0; i < c.rows.length && depth < 7 && pages < MAX_PAGES; i++) {
      const x = c.rows[i]!;
      if (x.kind !== 'ref' || !x.target || !x.selectable || x.grayed) continue;
      const key = JSON.stringify(x.target);
      if (seen.has(key)) continue;
      seen.add(key);
      const from = c.depth;
      c.activate(x);
      if (c.overlay) c.cancel();
      if (c.depth > from) {
        visit(`${where} > ${x.prompt.trim()}`, depth + 1);
        while (c.depth > from) c.back();
      }
    }
  };
  const tabs = c?.tabs.map((t) => t.title.trim()) ?? session.tabs().map((t) => t.title);
  if (!c) for (let i = 0; i < tabs.length; i++) {
    draw(`tab ${i}`);
    if (i < 3) writeFileSync(join(OUT, `${id}-${i}.png`), host.png());
    view.key({ key: 'ArrowRight', shift: false, ctrl: false, alt: false });
  }
  // One picture of the overclocking menu: the fullest page of most boards.
  const best = c ? [/^(extreme|ai) tweaker/i, /^(oc )?tweaker/i, /overclock/i, /^m\.?i\.?t/i, /^main/i].map((t) => tabs.findIndex((n) => t.test(n))).find((i) => i >= 0) ?? 0 : -1;
  if (c && best >= 0) {
    c.selectTab(best);
    if ('home' in view) (view as { home: boolean }).home = false;
    draw('menu');
    writeFileSync(join(OUT, `${id}-m.png`), host.png());
    if ('home' in view) (view as { home: boolean }).home = true;
  }
  c?.tabs.forEach((t, i) => {
    c.selectTab(i);
    draw(t.title);
    if (i < 3) writeFileSync(join(OUT, `${id}-${i}.png`), host.png());
    visit(t.title, 0);
  });
  view.dispose();
  host.dispose();
  return {
    result: 'opened', board: `${m.identity.manufacturer.value} ${m.identity.board.value}`, core: m.identity.coreVersion?.value, family: m.interface.family, vendor: m.interface.vendor, confidence: m.interface.confidence, pack: pack.id, preset: presets[0]?.id, hardware: presets.length,
    tabs, pages, rows, empty, nameless, pictures: m.resources.pictures.length, fonts: m.resources.fonts.length, layouts: m.resources.layouts?.length ?? 0, failures, frames: frames.digest('hex').slice(0, 16), drawMs: Math.round(drawMs / Math.max(1, drawn) * 10) / 10, warnings: [...new Set(m.warnings.map((w) => w.code))],
  };
}
