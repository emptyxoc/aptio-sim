/**
 * Development tool: node packages/interface-assets/tools/contact-sheet-asus.ts <local image id>...
 * Writes extracted-local/asus/<id>/ (git-ignored): pictures, index.html, layout.json, layout.txt.
 */
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import type { FirmwareModule, InterfaceResources, LayoutPage } from '@aptio/contracts';
import { createUnpackEngine, toFirmwareModules } from '@aptio/parser-wasm';
import { LOCAL_IMAGES, hasFixture, loadFixture } from '@aptio/test-corpus';
import { TEMPLATE_ROLE, extractResources } from '../src/index.ts';

const ROOT = join(import.meta.dirname, '..', '..', '..', 'extracted-local', 'asus');
const EXT: Record<string, string> = { png: 'png', jpeg: 'jpg', bmp: 'bmp', gif: 'gif' };
const hex = (n: number, w = 0): string => n.toString(16).toUpperCase().padStart(w, '0');
const esc = (s: string): string => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/"/g, '&quot;');

async function modulesOf(id: string, useFixture: boolean): Promise<{ modules: FirmwareModule[]; source: string }> {
  const image = LOCAL_IMAGES.find((i) => i.id === id);
  if (!image) throw new Error(`Unknown image ${id}`);
  if (useFixture && image.fixture && hasFixture(image.fixture)) return { modules: loadFixture(image.fixture), source: `fixture ${image.fixture}` };
  const engine = await createUnpackEngine();
  const result = engine.unpack(new Uint8Array(readFileSync(image.path)));
  // The tree is freed afterwards, so the section bytes are copied first.
  const modules = toFirmwareModules(result).map((m) => ({ ...m, sections: m.sections.map((s) => ({ ...s, data: s.data.slice() })) }));
  result.dispose();
  return { modules, source: image.path };
}

function layoutJson(id: string, r: InterfaceResources): unknown {
  const page = (p: LayoutPage): unknown => ({
    id: p.id, role: p.role, native: p.native, offset: p.origin.offset,
    nodes: p.nodes.map((n) => ({
      i: n.index, parent: n.parentIndex, class: `0x${hex(Number(n.widgetClass))}`, widget: `0x${hex(n.widgetId)}`,
      style: n.styleId === undefined ? undefined : `0x${hex(n.styleId)}`, string: n.stringId, handler: n.handler,
      from: n.origin.tag === 'inferred' ? n.origin.rule : undefined,
      props: n.styles.map((s) => ({ p: `0x${hex(s.property)}`, name: s.name, status: s.nameStatus, v: s.name?.startsWith('colour') || s.name?.startsWith('background') ? `#${hex(Number(s.value), 8)}` : s.value })),
    })),
  });
  return {
    image: id,
    fonts: r.fonts.map((f) => ({ id: f.id, moduleGuid: f.origin.moduleGuid, family: f.family, style: f.style, kind: f.kind })),
    packs: r.packs.filter((p) => p.type !== 'plain').map((p) => ({ id: p.id, type: p.type, count: p.count })),
    pages: (r.layouts ?? []).map(page),
  };
}

function layoutText(r: InterfaceResources): string {
  const lines: string[] = [];
  for (const p of r.layouts ?? []) {
    lines.push('', `${p.role ?? 'page'} ${p.id} (${p.nodes.length})`);
    const depth: number[] = [];
    for (const n of p.nodes) {
      const d = n.parentIndex === null ? 0 : (depth[n.parentIndex] ?? 0) + 1;
      depth.push(d);
      const geo = ['x', 'y', 'width', 'height'].map((k) => n.styles.find((s) => s.name === k)?.value ?? '-').join(',');
      const rest = n.styles.filter((s) => !['x', 'y', 'width', 'height'].includes(s.name ?? ''))
        .map((s) => `${s.name ?? hex(s.property)}=${typeof s.value === 'number' ? (s.value > 0xffff ? `#${hex(s.value, 8)}` : /picture|icon/i.test(s.name ?? '') ? hex(s.value) : s.value) : s.value.slice(0, 8)}`).join(' ');
      lines.push(`${'  '.repeat(d + 1)}${hex(n.widgetId)} c${hex(Number(n.widgetClass))} s${hex(n.styleId ?? 0)} [${geo}]${n.stringId ? ` str${n.stringId}` : ''} ${rest}`);
    }
  }
  return lines.join('\n');
}

const args = process.argv.slice(2);
const useFixture = args.includes('--fixture');
for (const id of args.filter((a) => !a.startsWith('--'))) {
  const { modules, source } = await modulesOf(id, useFixture);
  const r = extractResources({ modules });
  const dir = join(ROOT, id);
  mkdirSync(join(dir, 'pictures'), { recursive: true });
  const html: string[] = [`<!doctype html><meta charset="utf-8"><title>${esc(id)}</title><style>body{background:#444;color:#eee;font:12px sans-serif}figure{display:inline-block;margin:6px;padding:4px;background:#555;vertical-align:top}img{max-width:260px;max-height:200px;display:block;background:#777}h2{clear:both}</style><h1>${esc(id)}</h1>`];
  for (const pack of r.packs) {
    html.push(`<h2>${esc(pack.id)} (${pack.count})</h2>`);
    for (const p of r.pictures.filter((x) => x.packId === pack.id)) {
      const name = `${pack.type === 'plain' ? `plain_${p.origin.moduleGuid}_${hex(p.origin.offset ?? 0)}` : `${pack.type}_${hex(p.index, 4)}`}.${EXT[p.format] ?? 'bin'}`;
      writeFileSync(join(dir, 'pictures', name), p.bytes);
      html.push(`<figure><img loading="lazy" src="pictures/${esc(name)}"><figcaption>${pack.type === 'plain' ? p.index : hex(p.index, 4)} ${p.width}x${p.height} ${p.format}</figcaption></figure>`);
    }
  }
  writeFileSync(join(dir, 'index.html'), html.join('\n'));
  if (r.layouts?.length) {
    writeFileSync(join(dir, 'layout.json'), JSON.stringify(layoutJson(id, r), null, 1));
    writeFileSync(join(dir, 'layout.txt'), layoutText(r));
  }
  const pages = (r.layouts ?? []).filter((p) => p.role !== TEMPLATE_ROLE);
  console.log(`${id} (${source}): ${r.packs.length} packs, ${r.pictures.length} pictures, ${r.fonts.length} fonts, ${r.colours.length} colours, ${r.geometry.length} geometry, ${pages.length} pages, ${pages.reduce((n, p) => n + p.nodes.length, 0)} nodes`);
}
