/**
 * Dev tool: writes the extracted pictures of Gigabyte, ASRock and MSI images and an index.html to
 * extracted-local\<vendor>\<image>\ (git-ignored).
 *   node packages\interface-assets\tools\contact-sheet-gigabyte.ts [fixture id ...]
 */
import { mkdirSync, rmSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { deflateSync } from 'node:zlib';
import type { FirmwareModule, InterfaceResources, PictureRef } from '@aptio/contracts';
import { hasFixture, loadFixture } from '@aptio/test-corpus';
import { extractAsrock } from '../src/asrock/index.ts';
import { extractPlainPictures } from '../src/common/index.ts';
import { extractFonts } from '../src/fonts/index.ts';
import { extractGigabyte } from '../src/gigabyte/index.ts';
import { extractMsi } from '../src/msi/index.ts';

const ROOT = resolve(import.meta.dirname, '../../../extracted-local');
const DEFAULT_IDS = ['gb-x870-tachyon-f10', 'GB-Z890-TACHYON-F2'];

const crcTable = Array.from({ length: 256 }, (_, n) => {
  let c = n;
  for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
  return c >>> 0;
});

function rgbaToPng(w: number, h: number, rgba: Uint8Array): Uint8Array {
  const chunk = (type: string, body: Uint8Array): Buffer => {
    const b = Buffer.concat([Buffer.from(type, 'latin1'), body]);
    let c = 0xffffffff;
    for (const x of b) c = crcTable[(c ^ x) & 0xff]! ^ (c >>> 8);
    const head = Buffer.alloc(4);
    head.writeUInt32BE(body.length);
    const tail = Buffer.alloc(4);
    tail.writeUInt32BE((c ^ 0xffffffff) >>> 0);
    return Buffer.concat([head, b, tail]);
  };
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(w, 0);
  ihdr.writeUInt32BE(h, 4);
  ihdr[8] = 8;
  ihdr[9] = 6;
  const raw = Buffer.alloc((w * 4 + 1) * h);
  for (let y = 0; y < h; y++) raw.set(rgba.subarray(y * w * 4, (y + 1) * w * 4), y * (w * 4 + 1) + 1);
  return Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 13, 10, 26, 10]), chunk('IHDR', ihdr), chunk('IDAT', deflateSync(raw)), chunk('IEND', Buffer.alloc(0))]);
}

const EXT: Partial<Record<PictureRef['format'], string>> = { png: 'png', jpeg: 'jpg', bmp: 'bmp', gif: 'gif', rgba: 'png', tga: 'tga' };
const esc = (s: string): string => s.replace(/[&<>"]/g, (c) => `&#${c.charCodeAt(0)};`);
const css = (argb: number): string => `rgba(${(argb >>> 16) & 255},${(argb >>> 8) & 255},${argb & 255},${((argb >>> 24) / 255).toFixed(3)})`;

function writeSheet(dir: string, title: string, res: InterfaceResources): void {
  rmSync(dir, { recursive: true, force: true });
  mkdirSync(dir, { recursive: true });
  const html: string[] = [`<!doctype html><meta charset="utf-8"><title>${esc(title)}</title><style>
body{font:13px sans-serif;background:#556;color:#fff;margin:12px}figure{display:inline-block;margin:6px;padding:6px;background:#334;vertical-align:top;max-width:420px}
img{max-width:400px;max-height:260px;display:block;background:repeating-conic-gradient(#888 0 25%,#aaa 0 50%) 0 0/16px 16px}figcaption{margin-top:4px;word-break:break-all}
.c{display:inline-block;width:76px;height:44px;margin:2px;font-size:11px;border:1px solid #000;text-shadow:0 0 3px #000}td{padding:2px 8px}</style><h1>${esc(title)}</h1>`];
  res.packs.forEach((pack, n) => {
    const sub = `${String(n).padStart(2, '0')}-${pack.type}-${(pack.origin.moduleGuid ?? '').slice(0, 8)}`;
    mkdirSync(join(dir, sub), { recursive: true });
    const theme = res.themes.find((t) => t.id === pack.meta?.['theme']);
    html.push(`<h2>${esc(sub)} ${theme ? esc(theme.label) : ''}: ${pack.count}</h2>`);
    for (const p of res.pictures) {
      if (p.packId !== pack.id) continue;
      const file = `${String(p.index).padStart(4, '0')}_${p.width}x${p.height}.${EXT[p.format] ?? 'bin'}`;
      writeFileSync(join(dir, sub, file), p.format === 'rgba' ? rgbaToPng(p.width, p.height, p.bytes) : p.bytes);
      html.push(`<figure><img src="${sub}/${file}" loading="lazy"><figcaption>#${p.index} ${p.width}x${p.height} ${p.format}${p.name ? `<br>res ${esc(p.name)}` : ''}</figcaption></figure>`);
    }
  });
  for (const t of res.themes) {
    html.push(`<h2>Colours: ${esc(t.label)}</h2>`);
    for (const c of res.colours) if (c.theme === t.id) html.push(`<span class="c" style="background:${css(c.argb)}">${esc(String(c.property))}<br>${c.argb.toString(16).padStart(8, '0')}</span>`);
  }
  if (res.geometry.length > 0) {
    html.push('<h2>Geometry records</h2><table>');
    for (const g of res.geometry) html.push(`<tr><td>${esc(g.page ?? '')}<td>${esc(String(g.widget))}<td>${esc(String(g.property))}<td>${g.value}`);
    html.push('</table>');
  }
  if (res.fonts.length > 0) {
    mkdirSync(join(dir, 'fonts'), { recursive: true });
    html.push('<h2>Fonts</h2>');
    res.fonts.forEach((f, i) => {
      const file = `font${i}.${f.kind === 'truetype' ? 'ttf' : f.kind === 'opentype' ? 'otf' : 'bin'}`;
      writeFileSync(join(dir, 'fonts', file), f.bytes);
      html.push(`<p>${esc(`${f.kind} ${f.family ?? ''} ${f.style ?? ''} ${f.pixelHeight ?? ''} ${f.bytes.length} bytes, ${f.origin.moduleGuid} + 0x${(f.origin.offset ?? 0).toString(16)}`)}`);
      if (f.kind === 'truetype' || f.kind === 'opentype') html.push(`<style>@font-face{font-family:f${i};src:url(fonts/${file})}</style><div style="font:32px f${i}">Advanced Mode 0123456789 CPU Vcore 1.250V Tweaker</div>`);
    });
  }
  writeFileSync(join(dir, 'index.html'), html.join('\n'));
}

const VENDORS: Record<string, (m: FirmwareModule[]) => InterfaceResources> = {
  gigabyte: extractGigabyte, asrock: extractAsrock, msi: extractMsi,
};

const ids = process.argv.slice(2);
for (const id of ids.length > 0 ? ids : DEFAULT_IDS) {
  if (!hasFixture(id)) { console.log(`${id}: no fixture`); continue; }
  const lower = id.toLowerCase();
  const vendor = lower.startsWith('asrock') ? 'asrock' : lower.startsWith('msi') ? 'msi' : 'gigabyte';
  const modules = loadFixture(id);
  const t0 = performance.now();
  const res = VENDORS[vendor]!(modules);
  const read = new Set(res.packs.map((p) => p.origin.moduleGuid));
  const plain = extractPlainPictures(modules, (m) => read.has(m.guid));
  res.packs.push(...plain.packs);
  for (const p of plain.pictures) res.pictures.push(p);
  res.fonts.push(...extractFonts(modules));
  const ms = Math.round(performance.now() - t0);
  writeSheet(join(ROOT, vendor, id), id, res);
  console.log(`${id}: ${res.packs.length} packs, ${res.pictures.length} pictures, ${res.fonts.length} fonts, ${res.colours.length} colours, ${res.geometry.length} geometry values, themes: ${res.themes.map((t) => t.label).join(', ') || 'none'} (${ms} ms)`);
  for (const p of res.packs) console.log(`   ${p.type.padEnd(16)} ${String(p.count).padStart(4)}  ${p.id}`);
  for (const f of res.fonts) console.log(`   font ${f.kind} "${f.family ?? ''}" ${f.style ?? ''} ${f.pixelHeight ?? ''} ${f.bytes.length} bytes ${f.id}`);
  for (const w of res.warnings) console.log(`   ${w.severity}: ${w.message}`);
}
