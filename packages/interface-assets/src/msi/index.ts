import { FirmwareError } from '@aptio/contracts';
import type { FirmwareModule, InterfaceResources, LayoutPage } from '@aptio/contracts';
import { ByteReader, DEFAULT_ASSET_LIMITS, emptyResources, packIdFor, sniffPicture } from '../common/index.ts';
import type { AssetLimits } from '../common/index.ts';
import { readWidgetLayouts } from '../common/widget-tables/index.ts';
import { readGse } from './gse.ts';
import { readNumberText } from './number-text.ts';
import { readBootIcons, readClick2, readClick5, readDriverIcons } from './click5.ts';

export { GSE_COLOURS, GSE_LAYOUT } from './gse.ts';
/** Numbers of the pictures in "$MsI$" files: `<pack id of the plain scan>@<offset>`. A file may leave numbers out (B150M PRO-DH has no 2). */
export const MSI_NUMBERS = 'msi-numbers';

export { CLICK5_BAR, CLICK5_ICONS, CLICK5_INFO, CLICK5_MAIN, CLICK5_THEME } from './click5.ts';

const AMITSE_GUID = 'B1DA0ADF-4F77-4070-A88E-BFFE1C60529A';

/** 004D5349-24xx-0000-55AA-55AA55AA55AA: size (2 is 1920x1080, 0 is 1024x768), product series, group. */
const PACK_GUID = /^004D5349-([0-9A-F])([0-9A-F])([0-9A-F]{2})-0000-55AA-55AA55AA55AA$/;
/** "$MsI$" */
const MAGIC = [0x24, 0x4d, 0x73, 0x49, 0x24];

export interface MsiEntry { index: number; offset: number; size: number }

/**
 * Click BIOS X picture container: "$MsI$", u16 count, then per picture u16 number, u32 size and the
 * file. Seen in X870 Tomahawk 1.A94 and Z890 Tomahawk 1.AD.
 */
export function parseMsiPack(data: Uint8Array): { entries: MsiEntry[]; complete: boolean } | null {
  if (data.length < 7 || MAGIC.some((x, i) => data[i] !== x)) return null;
  const r = new ByteReader(data);
  const count = r.u16(5);
  const entries: MsiEntry[] = [];
  let at = 7;
  for (let i = 0; i < count; i++) {
    if (at + 6 > data.length) return { entries, complete: false };
    const index = r.u16(at);
    const size = r.u32(at + 2);
    if (size > data.length - at - 6) return { entries, complete: false };
    entries.push({ index, offset: at + 6, size });
    at += 6 + size;
  }
  return { entries, complete: true };
}

/** Pictures and widget trees of Click BIOS X, or the tables of Click BIOS 5. */
export function extractMsi(modules: FirmwareModule[], limits: AssetLimits = DEFAULT_ASSET_LIMITS): InterfaceResources {
  const out = emptyResources();
  const budget = { count: limits.maxPictures, bytes: limits.maxTotalBytes };
  const packsOf = new Map<number, number>();
  const guard = (m: FirmwareModule, read: () => void): void => {
    try {
      read();
    } catch (e) {
      if (!(e instanceof FirmwareError)) throw e;
      out.warnings.push({ code: e.code, severity: 'warn', message: e.message, origin: { tag: 'extracted', moduleGuid: m.guid } });
    }
  };
  for (const m of modules) {
    const name = PACK_GUID.exec(m.guid);
    if (!name) continue;
    m.sections.forEach((s, si) => {
      if (s.kind !== 'pe32' && s.kind !== 'volume') guard(m, () => {
        if (!readPack(m, si, s.data, out, budget)) return;
        const series = Number.parseInt(name[2]!, 16);
        packsOf.set(series, (packsOf.get(series) ?? 0) + 1);
      });
    });
  }
  // The board's product series is a number in its setup data; the image holds pictures only for that one.
  const series = [...packsOf].sort((a, b) => b[1] - a[1])[0]?.[0];
  const setup = modules.find((m) => m.guid === AMITSE_GUID);
  if (setup) guard(setup, () => { out.geometry.push(...readNumberText(modules)); });
  if (series === undefined) {
    const tse = modules.find((m) => m.guid === AMITSE_GUID);
    if (tse) guard(tse, () => {
      const old = readClick5(modules) ?? readClick2(modules) ?? readGse(modules);
      if (!old) return;
      for (const x of old.geometry) out.geometry.push(x);
      for (const x of old.colours) out.colours.push(x);
      for (const m of modules) m.sections.forEach((s, si) => {
        const pack = s.kind === 'pe32' || s.kind === 'volume' ? null : parseMsiPack(s.data);
        for (const e of pack?.entries ?? []) out.geometry.push({ widget: MSI_NUMBERS, property: `${packIdFor('plain', m, si)}@${e.offset}`, value: e.index, origin: { tag: 'extracted', moduleGuid: m.guid, offset: e.offset } });
      });
      readBootIcons(modules, out, parseMsiPack);
      readDriverIcons(modules, out);
    });
    return out;
  }
  for (const m of modules) {
    if (m.guid !== AMITSE_GUID) continue;
    for (const s of m.sections) if (s.kind === 'pe32') guard(m, () => {
      const res = readWidgetLayouts(s.data, { numbering: 'm', moduleGuid: m.guid, moduleId: m.id, series, role: pageRole });
      if (!res) return;
      (out.layouts ??= []).push(...res.pages);
      for (const x of res.colours) out.colours.push(x);
      for (const x of res.geometry) out.geometry.push(x);
      out.warnings.push(...res.warnings);
    });
  }
  return out;
}

function readPack(m: FirmwareModule, si: number, data: Uint8Array, out: InterfaceResources, budget: { count: number; bytes: number }): boolean {
  const pack = parseMsiPack(data);
  if (!pack || pack.entries.length === 0) return false;
  const id = packIdFor('msi-clickx', m, si);
  const r = new ByteReader(data);
  const used = new Set<number>();
  let skipped = 0;
  for (const e of pack.entries) {
    if (used.has(e.index) || e.size === 0) continue;
    if (budget.count <= 0 || budget.bytes < e.size) { skipped++; continue; }
    used.add(e.index);
    const head = sniffPicture(r, e.offset);
    out.pictures.push({
      id: `${id}:${e.index}`, packId: id, index: e.index, format: head?.format ?? 'vendor',
      width: head?.width ?? 0, height: head?.height ?? 0, bytes: data.subarray(e.offset, e.offset + e.size),
      origin: { tag: 'extracted', moduleGuid: m.guid, offset: e.offset },
    });
    budget.count--;
    budget.bytes -= e.size;
  }
  const origin = { tag: 'extracted', moduleGuid: m.guid, offset: 0 } as const;
  out.packs.push({ id, type: 'msi-clickx', count: used.size, origin, meta: { container: '$MsI$', entries: pack.entries.length } });
  if (!pack.complete) out.warnings.push({ code: 'pack-incomplete', severity: 'warn', message: 'A picture pack ends early or is damaged; later pictures are missing.', origin });
  if (skipped) out.warnings.push({ code: 'picture-limit', severity: 'warn', message: `${skipped} pictures were skipped because of the size limit.`, origin });
  return true;
}

/** By the numbers of the root widget. Checked against the page texts of X870 and Z890 Tomahawk. */
function pageRole(page: LayoutPage): string | undefined {
  const styles = new Set(page.nodes.filter((n) => n.parentIndex === null).map((n) => n.styleId));
  if (styles.has(0x614000)) return 'advanced';
  if (styles.has(0x602000)) return 'ez';
  return undefined;
}
