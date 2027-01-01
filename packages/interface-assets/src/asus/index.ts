import { FirmwareError } from '@aptio/contracts';
import type { FirmwareModule, InterfaceResources, LayoutPage, PictureFormat } from '@aptio/contracts';
import { ByteReader, DEFAULT_ASSET_LIMITS, emptyResources, indexOfBytes, packIdFor, sniffPicture } from '../common/index.ts';
import type { AssetLimits } from '../common/index.ts';
import { PACK_PROPERTY, TEMPLATE_ROLE, readWidgetLayouts } from '../common/widget-tables/index.ts';
import type { Numbering } from '../common/widget-tables/index.ts';
import { readAsusFanCurves } from './fan-curves.ts';
import { readAsusFields } from './number-fields.ts';
import { readOldColours } from './old.ts';
import { parseResFile } from './res.ts';

export { isResFile, parseResFile } from './res.ts';
export type { ResEntry, ResFile } from './res.ts';

/** AMITSE: draws the setup utility and holds its widget tables. */
export const AMITSE_GUID = 'B1DA0ADF-4F77-4070-A88E-BFFE1C60529A';

/** Known picture packs. From 2014 on there is one; before, each program had its own: 3D9D911C is Advanced Mode, 4B13CE01 EZ Mode. */
export const ASUS_PACKS: Readonly<Record<string, string>> = {
  'CC5840D2-D8EA-459E-BAF4-349AC710EBBE': 'asus-setup',
  '3D9D911C-510E-4834-95A7-7E3E1DEE6778': 'asus-ez-2011',
  '4B13CE01-3370-466E-A251-4D0AB6B5A9E8': 'asus-advanced-2011',
  '0E0DB566-F7A9-4DBF-9A74-FA5B1371A12F': 'asus-common-2011',
  '3DCE5A33-0152-4B67-99DC-B8E0A25DDF59': 'asus-ezflash-2011',
};

/** CC5840D2-D8EA-459E-BAF4-349AC710EBBE as stored. */
const PACK_GUID_BYTES = [0xd2, 0x40, 0x58, 0xcc, 0xea, 0xd8, 0x9e, 0x45, 0xba, 0xf4, 0x34, 0x9a, 0xc7, 0x10, 0xeb, 0xbe];

/** Pictures, colours, geometry and widget trees of an ASUS image. Fonts are added by the package entry point. */
export function extractAsus(modules: FirmwareModule[], limits: AssetLimits = DEFAULT_ASSET_LIMITS): InterfaceResources {
  const out = emptyResources();
  const budget = { count: limits.maxPictures, bytes: limits.maxTotalBytes };
  const guard = (m: FirmwareModule, read: () => void): void => {
    try {
      read();
    } catch (e) {
      if (!(e instanceof FirmwareError)) throw e;
      out.warnings.push({ code: e.code, severity: 'warn', message: e.message, origin: { tag: 'extracted', moduleGuid: m.guid } });
    }
  };
  for (const m of modules) {
    m.sections.forEach((s, si) => {
      if (s.kind === 'pe32' && m.guid === AMITSE_GUID) guard(m, () => { readLayout(m, s.data, out); });
      else if (s.kind !== 'pe32' && s.kind !== 'volume') guard(m, () => { readPack(m, si, s.data, out, budget); });
    });
  }
  out.colours.push(...readOldColours(modules));
  out.geometry.push(...readAsusFields(modules), ...readAsusFanCurves(modules));
  reportMissingPictures(out);
  return out;
}

/** Some style lists name pictures that no pack of the image holds. The page then has a gap; it is not filled. */
function reportMissingPictures(out: InterfaceResources): void {
  const main = new Set(out.packs.filter((p) => p.type === 'asus-setup').map((p) => p.id));
  if (main.size === 0) return;
  const have = new Set(out.pictures.filter((p) => main.has(p.packId)).map((p) => p.index));
  const seen = new Set<string>();
  for (const page of out.layouts ?? []) {
    for (const n of page.nodes) {
      for (const s of n.styles) {
        if (typeof s.value !== 'number' || s.value === 0 || have.has(s.value) || !/^(picture|icon|switchPicture)(Focus|Hover|FocusHover|Disabled|\d+)?$/.test(s.name ?? '')) continue;
        const key = `${page.id}:${s.style}:${s.value}`;
        if (seen.has(key)) continue;
        seen.add(key);
        const where = page.role === TEMPLATE_ROLE ? 'a style that no element uses' : `element ${n.index}`;
        out.warnings.push({
          code: 'layout-picture-missing', severity: 'info', origin: page.origin,
          message: `Picture ${s.value} is not in the image. It is named by ${where} of page ${page.id}, style ${s.style.toString(16).toUpperCase()}.`,
        });
      }
    }
  }
}

function readPack(m: FirmwareModule, si: number, data: Uint8Array, out: InterfaceResources, budget: { count: number; bytes: number }): void {
  const res = parseResFile(data);
  if (!res || res.entries.length === 0) return;
  const id = packIdFor(ASUS_PACKS[m.guid] ?? 'asus-res', m, si);
  const r = new ByteReader(data);
  const usedIndex = new Set<number>();
  let count = 0;
  let skipped = 0;
  for (const e of res.entries) {
    const head = sniffPicture(r, e.dataOffset);
    const whole = head !== null && head.size <= e.dataSize;
    if (budget.count <= 0 || budget.bytes < e.dataSize) { skipped++; continue; }
    if (!whole && e.dataSize === 0) continue;
    // Entries with a text name get numbers above the 16-bit ordinals, so that no ordinal is shadowed.
    let index = typeof e.name === 'number' ? e.name : 0x10000 + e.position;
    if (usedIndex.has(index)) index = 0x10000 + e.position;
    usedIndex.add(index);
    const format: PictureFormat = whole ? head.format : 'vendor';
    out.pictures.push({
      id: `${id}:${index}`, packId: id, index, ...(typeof e.name === 'string' ? { name: e.name } : {}),
      format, width: whole ? head.width : 0, height: whole ? head.height : 0,
      bytes: data.subarray(e.dataOffset, e.dataOffset + (whole ? head.size : e.dataSize)),
      origin: { tag: 'extracted', moduleGuid: m.guid, offset: e.dataOffset },
    });
    count++;
    budget.count--;
    budget.bytes -= e.dataSize;
  }
  out.packs.push({
    id, type: ASUS_PACKS[m.guid] ?? 'asus-res', count, origin: { tag: 'extracted', moduleGuid: m.guid, offset: 0 },
    meta: { container: 'win32-res', entries: res.entries.length },
  });
  if (!res.complete) out.warnings.push({ code: 'pack-incomplete', severity: 'warn', message: 'A picture pack ends early or is damaged; later pictures are missing.', origin: { tag: 'extracted', moduleGuid: m.guid } });
  if (skipped) out.warnings.push({ code: 'picture-limit', severity: 'warn', message: `${skipped} pictures were skipped because of the size limit.`, origin: { tag: 'extracted', moduleGuid: m.guid } });
}

/** The number in front of the pack GUID in the style records tells which numbering is in use. */
function detectNumbering(data: Uint8Array): Numbering | null {
  const r = new ByteReader(data);
  let a = 0;
  let b = 0;
  let n = 0;
  for (let o = indexOfBytes(data, PACK_GUID_BYTES); o >= 0 && n < 65536; o = indexOfBytes(data, PACK_GUID_BYTES, o + 16), n++) {
    if (o < 8) continue;
    const p = r.u32(o - 4);
    if (p === PACK_PROPERTY.a) a++;
    // 0x173 exists in 'a' too (state 4), but never without the more frequent 0x16F.
    else if (p === PACK_PROPERTY.b) b++;
  }
  return a === 0 && b === 0 ? null : a >= b ? 'a' : 'b';
}

function readLayout(m: FirmwareModule, data: Uint8Array, out: InterfaceResources): void {
  const numbering = detectNumbering(data);
  if (!numbering) return;
  // Images with one set of sheets scale from 1024x768 (docs/assets-asus.md).
  const res = readWidgetLayouts(data, { numbering, moduleGuid: m.guid, moduleId: m.id, singleNative: { width: 1024, height: 768 }, role: pageRole });
  if (!res) return;
  (out.layouts ??= []).push(...res.pages);
  out.colours.push(...res.colours);
  out.geometry.push(...res.geometry);
  out.warnings.push(...res.warnings);
}

/**
 * Roles by the numbers of the root widget, which are the same in all images with widget tables.
 * Checked against the page texts (docs/assets-asus.md).
 */
function pageRole(page: LayoutPage): string | undefined {
  const root = page.nodes[0];
  if (!root) return undefined;
  if (root.widgetClass === 0x7da) return 'dialog';
  switch (root.styleId) {
    case 0x7800: return 'advanced';
    case 0xb800: return 'ez';
    default: return undefined;
  }
}
