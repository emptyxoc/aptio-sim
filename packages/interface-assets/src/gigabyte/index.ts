import { FirmwareError } from '@aptio/contracts';
import type { FirmwareModule, InterfaceResources, PicturePack, PictureRef } from '@aptio/contracts';
import { ByteReader, DEFAULT_ASSET_LIMITS, emptyResources, packIdFor } from '../common/index.ts';
import { HII_IMAGES, readPackageList } from '../fonts/hii.ts';
import { readImagePackage } from './hii-images.ts';
import { advancedPages } from './advanced-page.ts';
import { readBoard3d } from './board3d.ts';
import type { GigabyteOptions, LoadedLibrary, LoadedTheme } from './advanced-page.ts';
import { looksLikeWindowLibrary, readPageLayout } from './page-layout.ts';
import { FLAT_PAGE, readFlat } from './flat.ts';
import { listResources, readPe } from './pe.ts';
import { readNumberTexts, readPanelForm } from './setup-data.ts';
import { readTimingLimits } from './timing-limits.ts';
import { readGrid, readSheetFile } from './sheets.ts';
import { SKIN_PAGE, readSkinAreas, readSkinFile, readSkinPalette } from './skin.ts';
import { readTabBar } from './tabs.ts';
import { findThemeRecord } from './theme.ts';
import type { ThemeRecord } from './theme.ts';

export { findThemeRecord } from './theme.ts';
export type { ThemeRecord } from './theme.ts';
export { advancedPage } from './advanced-page.ts';
export { NUMBER_TEXT_PAGE, PANEL_PAGE } from './setup-data.ts';
export { GRID_PAGE } from './sheets.ts';
export { BOARD3D_ROLE } from './board3d.ts';
export { SKIN_PAGE } from './skin.ts';
export { FLAT_PAGE } from './flat.ts';
export { TABS_PAGE } from './tabs.ts';

/** CoolGUIDxe, the interface engine: Z170 to 800 series, and the Z97 generation. */
const ENGINES = ['3B87CD35-0D65-415E-8B35-0DDADA13F30E', '10A0D4D6-BB54-48E1-919F-78D3074A787F'];

const hex = (n: number): string => n.toString(16).toUpperCase().padStart(4, '0');

/**
 * Pictures, colours, window rectangles and themes of a Gigabyte image.
 * Pack meta of a theme pack holds `res:<hex id>` = picture index for every resource id the setup code
 * uses, and `metric:<id>` = value for the theme's size constants.
 * Geometry and colours with page `<theme GUID>/advanced` (see `advancedPage`) describe the Advanced Mode
 * page. A `gigabyte-layout` warning says that a page is absent, `gigabyte-theme-code` which looks are not read.
 * `NUMBER_TEXT_PAGE` and `PANEL_PAGE` hold what other drivers of the setup say about number settings and
 * the information panel (see setup-data.ts).
 * Plain pictures elsewhere and fonts are not included; the package entry point adds both.
 */
export function extractGigabyte(modules: FirmwareModule[], options: GigabyteOptions = {}): InterfaceResources {
  const out = emptyResources();
  const budget = { left: DEFAULT_ASSET_LIMITS.maxTotalBytes };
  const libraries: LoadedLibrary[] = [];
  const themes: LoadedTheme[] = [];
  for (const m of modules) {
    const board = readBoard3d(m);
    if (board) (out.layouts ??= []).push(board);
    m.sections.forEach((s, si) => {
      try {
        if (s.kind === 'raw' || s.kind === 'freeform') {
          const skin = readSkinFile(m, si, s.data);
          if (skin) out.packs.push(skin.pack);
          for (const p of skin?.pictures ?? []) out.pictures.push(p);
          const file = readSheetFile(m, si, s.data);
          if (file?.pack) out.packs.push(file.pack);
          for (const p of file?.pictures ?? []) out.pictures.push(p);
          out.fonts.push(...(file?.fonts ?? []));
        }
        if (s.kind !== 'pe32') return;
        const theme = readModule(m, si, s.data, out, budget);
        if (theme) themes.push(theme);
        out.geometry.push(...readSkinAreas(m, s.data));
        if (!out.colours.some((c) => c.widget === SKIN_PAGE)) out.colours.push(...readSkinPalette(m, s.data));
        if (ENGINES.includes(m.guid)) {
          out.geometry.push(...readGrid(m, s.data), ...readTabBar(m, s.data));
          if (!out.colours.some((c) => c.widget === FLAT_PAGE)) {
            const flat = readFlat(m, s.data);
            out.geometry.push(...flat.geometry);
            out.colours.push(...flat.colours);
          }
        }
        if (libraries.length < 2 && looksLikeWindowLibrary(s.data)) {
          const r = new ByteReader(s.data);
          const pe = readPe(r);
          if (pe) libraries.push({ module: m, pe, result: readPageLayout(r, pe) });
        }
      } catch (e) {
        if (!(e instanceof FirmwareError)) throw e;
        out.warnings.push({ code: e.code, severity: 'warn', message: e.message, origin: { tag: 'extracted', moduleGuid: m.guid } });
      }
    });
  }
  out.geometry.push(...readTimingLimits(modules));
  const pages = advancedPages(libraries, themes, options);
  out.geometry.push(...pages.geometry);
  out.colours.push(...pages.colours);
  out.warnings.push(...pages.warnings);
  return out;
}

function readModule(
  m: FirmwareModule, si: number, data: Uint8Array, out: InterfaceResources, budget: { left: number },
): LoadedTheme | null {
  const r = new ByteReader(data);
  const pe = readPe(r);
  if (!pe) return null;
  out.geometry.push(...readNumberTexts(m, r, data, pe));
  const panel = readPanelForm(m, r, data);
  if (panel) out.geometry.push(panel);
  const theme = findThemeRecord(r, pe);
  for (const res of listResources(r, pe)) {
    if (res.type !== 'HII') continue;
    const list = readPackageList(r, res.offset);
    for (const p of list?.packages ?? []) {
      if (p.type !== HII_IMAGES) continue;
      const found = readImagePackage(r, p.offset, p.length);
      const id = packIdFor('gigabyte-hii', m, si, p.offset);
      if (!found.complete) {
        out.warnings.push({
          code: 'gigabyte-pack-incomplete', severity: 'warn',
          message: `Picture pack is incomplete: ${found.reason}.`,
          origin: { tag: 'extracted', moduleGuid: m.guid, offset: p.offset },
        });
      }
      if (found.images.length === 0) continue;
      const { meta, names } = theme ? themeMeta(m, theme) : { meta: {} as Record<string, number | string>, names: new Map<number, string[]>() };
      meta['blocks'] = found.blocks;
      const pack: PicturePack = {
        id, type: theme ? 'gigabyte-theme' : 'gigabyte-hii', count: found.images.length,
        origin: { tag: 'extracted', moduleGuid: m.guid, offset: p.offset }, meta,
      };
      out.packs.push(pack);
      for (const i of found.images) {
        if (!i.duplicateOf && (budget.left -= i.bytes.length) < 0) throw new FirmwareError('asset-limit', 'Too much picture data.');
        const ref: PictureRef = {
          id: `${id}:${i.id}`, packId: id, index: i.id, format: i.format, width: i.width, height: i.height,
          bytes: i.bytes, origin: { tag: 'extracted', moduleGuid: m.guid, offset: i.offset },
        };
        const n = names.get(i.id);
        if (n) ref.name = n.join('|');
        out.pictures.push(ref);
      }
    }
  }
  if (!theme) return null;
  addTheme(m, theme, out);
  return { module: m, reader: r, pe, theme };
}

function themeMeta(m: FirmwareModule, theme: ThemeRecord): { meta: Record<string, number | string>; names: Map<number, string[]> } {
  const meta: Record<string, number | string> = { theme: m.guid, declaredPictures: theme.pictureCount, recordVersion: theme.version };
  const names = new Map<number, string[]>();
  for (const [resId, image] of [...theme.resourceToImage].sort((a, b) => a[0] - b[0])) {
    if (image === 0) continue;
    meta[`res:${hex(resId)}`] = image;
    const l = names.get(image);
    if (l) l.push(hex(resId));
    else names.set(image, [hex(resId)]);
  }
  for (const [metric, value] of theme.metrics) meta[`metric:${metric}`] = value;
  return { meta, names };
}

function addTheme(m: FirmwareModule, theme: ThemeRecord, out: InterfaceResources): void {
  const origin = (offset: number) => ({ tag: 'extracted' as const, moduleGuid: m.guid, offset });
  out.themes.push({ id: m.guid, label: theme.name, origin: origin(theme.offset) });
  for (const c of theme.colours) {
    out.colours.push({ theme: m.guid, widget: 'theme', property: c.index, argb: c.argb, origin: origin(c.offset) });
  }
  for (const q of theme.rectangles) {
    (['x', 'y', 'width', 'height'] as const).forEach((property, k) => {
      out.geometry.push({ page: m.guid, widget: `window:${q.index}`, property, value: q[property], origin: origin(q.offset + 4 * k) });
    });
  }
  if (theme.resourceToImage.size === 0) {
    out.warnings.push({
      code: 'gigabyte-image-map', severity: 'warn',
      message: `The table from resource ids to pictures of theme "${theme.name}" could not be read.`,
      origin: origin(theme.offset),
    });
  }
}
