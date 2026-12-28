import type { ColourRecord, FirmwareModule, GeometryRecord, Origin, Warning } from '@aptio/contracts';
import type { ByteReader } from '../common/index.ts';
import { CLASS, DESIGN, readTabBarShift, readThemeStyle } from './page-layout.ts';
import type { LayoutResult, PageRect, Paint, Size } from './page-layout.ts';
import { rvaToOffset } from './pe.ts';
import type { PeImage } from './pe.ts';
import type { ThemeRecord } from './theme.ts';

export interface LoadedLibrary { module: FirmwareModule; pe: PeImage; result: LayoutResult }
export interface LoadedTheme { module: FirmwareModule; reader: ByteReader; pe: PeImage; theme: ThemeRecord }
interface PageRecords { geometry: GeometryRecord[]; colours: ColourRecord[]; warnings: Warning[] }

export interface GigabyteOptions {
  /**
   * Work through a theme's own functions with given inputs, instruction by instruction. That comes close
   * to emulating firmware code. The owner approved it on 25 Dec 2026 for these theme functions only
   * On unless set to false; then the page lacks the looks only that code holds.
   */
  interpretThemeCode?: boolean;
}

/** With this metric the marker and the label of a row stand two columns further right. */
const WIDER_START = 23;
const FIRST_COLUMNS = ['markerX', 'labelX'];

/** Page name of the records below. One set per theme, because themes change sizes as well as colours. */
export const advancedPage = (themeGuid: string): string => `${themeGuid}/advanced`;

/**
 * Joins the window library's layout with each theme of the image. A theme gets a full set of records or
 * none: a page drawn from half of the values would look right and be wrong.
 */
export function advancedPages(libraries: LoadedLibrary[], themes: LoadedTheme[], options: GigabyteOptions = {}): PageRecords {
  const out: PageRecords = { geometry: [], colours: [], warnings: [] };
  if (libraries.length === 0) {
    const first = themes[0];
    if (first) out.warnings.push(warn(first.module, 'The image has themes but no window library that holds the page layout.'));
    return out;
  }
  if (libraries.length > 1) {
    out.warnings.push(warn(libraries[1]!.module, 'The image has more than one window library. No page layout was taken.'));
    return out;
  }
  const library = libraries[0]!;
  if ('missing' in library.result) {
    out.warnings.push(warn(library.module, `The page layout could not be read. Not found: ${library.result.missing.join(', ')}.`));
    return out;
  }
  const interpret = options.interpretThemeCode ?? true;
  const { layout } = library.result;
  const fitting = themes.filter((t) => t.theme.version >= (layout.earlier?.minThemeVersion ?? layout.minThemeVersion));
  // The start code takes the first theme when none has the version it looks for.
  const known = fitting.some((t) => t.theme.version === layout.defaultThemeVersion);
  for (const t of fitting) {
    const page = resolve(library, t, interpret, known ? null : t === fitting[0]);
    if ('missing' in page) {
      out.warnings.push(warn(t.module, `The page layout with theme "${t.theme.name}" is not complete. Not found: ${page.missing.join(', ')}.`));
      continue;
    }
    out.geometry.push(...page.geometry);
    out.colours.push(...page.colours);
  }
  if (out.geometry.length > 0 && !interpret) {
    out.warnings.push({
      ...warn(library.module, 'Looks that only the theme code holds were not read: tabs, bottom buttons, selected row, panel frame, and how far a theme moves the tab bar.'),
      code: 'gigabyte-theme-code',
    });
  }
  return out;
}

const warn = (m: FirmwareModule, message: string): Warning =>
  ({ code: 'gigabyte-layout', severity: 'warn', message, origin: { tag: 'extracted', moduleGuid: m.guid } });

function resolve(library: LoadedLibrary, t: LoadedTheme, interpret: boolean, assumed: boolean | null): { geometry: GeometryRecord[]; colours: ColourRecord[] } | { missing: string[] } {
  if ('missing' in library.result) return library.result;
  const { layout } = library.result;
  const page = advancedPage(t.module.guid);
  const earlier = t.theme.version < layout.minThemeVersion ? layout.earlier : null;
  const geometry: GeometryRecord[] = [];
  const colours: ColourRecord[] = [];
  const missing: string[] = [];
  const origin = (m: FirmwareModule, pe: PeImage, at: number, rule?: string): Origin => {
    const offset = rvaToOffset(pe, at);
    return { tag: rule ? 'inferred' : 'extracted', moduleGuid: m.guid, ...(offset === null ? {} : { offset }), ...(rule ? { rule } : {}) };
  };
  const inLibrary = (at: number, rule?: string): Origin => origin(library.module, library.pe, at, rule);
  const inTheme = (at: number): Origin => origin(t.module, t.pe, at);

  const size = (v: Size): number => (typeof v === 'number' ? v : t.theme.metrics.get(v.metric) ?? v.fallback);
  const put = (widget: string, property: string, value: number, from: Origin): void => {
    geometry.push({ page, widget, property, value, origin: from });
  };
  const putRect = (widget: string, q: PageRect): void => {
    for (const property of ['x', 'y', 'width', 'height'] as const) put(widget, property, size(q[property]), inLibrary(q.at));
  };

  // An id the theme has no picture for is looked up in a table that only exists at run time (observed for
  // the two bottom buttons, 0x833 and 0x835). Such a widget gets no picture record.
  const putPicture = (widget: string, property: string, id: number, from: Origin): void => {
    if (t.theme.resourceToImage.get(id)) put(widget, property, id, from);
  };

  put('page', 'width', DESIGN.width, inLibrary(layout.scaleX));
  put('page', 'height', DESIGN.height, inLibrary(layout.scaleY));
  // Which theme starts when no other one is stored in the settings.
  const first = assumed ?? t.theme.version === layout.defaultThemeVersion;
  put('page', 'defaultTheme', first ? 1 : 0, inLibrary(layout.versionsAt, assumed === null ? undefined : 'gigabyte-first-theme-for-this-layout'));
  put('page', 'earlierTheme', earlier ? 1 : 0, inLibrary(layout.versionsAt));
  for (const { widget, rect } of layout.rectangles) putRect(widget, rect);
  const shift = interpret ? readTabBarShift(t.reader, t.pe, t.theme) : null;
  if (!interpret) {
    // The library's own position. A theme can move the bar, so its place on the screen is a guess.
    for (const g of geometry) {
      if (g.widget === 'tab-bar' && (g.property === 'x' || g.property === 'y')) g.origin = { ...g.origin, tag: 'inferred', rule: 'theme-shift-not-read' };
    }
  } else if (!shift) missing.push('tab bar shift');
  else {
    for (const g of geometry) {
      if (g.widget !== 'tab-bar' || (g.property !== 'x' && g.property !== 'y') || shift[g.property] === 0) continue;
      g.value += shift[g.property];
      g.origin = inTheme(shift.at);
    }
  }
  for (const b of earlier?.buttons ?? layout.buttons) {
    const widget = `button:${b.id.toString(16).toUpperCase()}`;
    putRect(widget, b.rect);
    if (b.text !== null) put(widget, 'text', b.text, inLibrary(b.rect.at));
    putPicture(widget, 'picture', b.picture, inLibrary(b.rect.at));
  }
  if (earlier) {
    put('tab', 'firstX', earlier.tabs.x, inLibrary(earlier.tabs.at));
    put('tab', 'firstY', size(earlier.tabs.y), inLibrary(earlier.tabs.at));
    put('tab', 'room', earlier.tabs.room, inLibrary(earlier.tabs.at));
  }
  // The code that makes the icons leaves at once for an earlier theme.
  for (const b of earlier ? [] : layout.icons) {
    const widget = `icon:${b.id.toString(16).toUpperCase()}`;
    putRect(widget, b.rect);
    putPicture(widget, 'picture', b.picture, inLibrary(b.rect.at));
  }
  const unit = size(layout.numbers.find((n) => n.widget === 'row' && n.property === 'columnUnit')?.value ?? 0);
  for (const n of layout.numbers) {
    const picture = n.property === 'picture' || n.property.endsWith('Picture');
    if (picture) putPicture(n.widget, n.property, size(n.value), inLibrary(n.at, n.rule));
    else put(n.widget, n.property, size(n.value) + (n.widget === 'row' && FIRST_COLUMNS.includes(n.property) && t.theme.metrics.get(WIDER_START) ? 2 * unit : 0), inLibrary(n.at, n.rule));
  }

  const table = new Map(t.theme.colours.map((c) => [c.index, c]));
  const putPaint = (widget: string, property: string, paint: Paint, at: number): void => {
    if ('argb' in paint) { colours.push({ theme: t.module.guid, widget, property, argb: paint.argb, origin: inLibrary(at) }); return; }
    const c = table.get(paint.colour);
    if (!c) { missing.push(`colour ${paint.colour}`); return; }
    colours.push({ theme: t.module.guid, widget, property, argb: c.argb, origin: { tag: 'extracted', moduleGuid: t.module.guid, offset: c.offset } });
  };
  for (const c of layout.colours) putPaint(c.widget, c.property, c.paint, c.at);

  t.theme.stripes?.forEach((argb, i) => {
    colours.push({ theme: t.module.guid, widget: 'row', property: `stripe${i}`, argb, origin: { tag: 'extracted', moduleGuid: t.module.guid, offset: t.theme.offset } });
  });

  // Looks the theme sets itself. `state:N` is the library's own state number; 6 stands for all states.
  const styles = [
    { widget: 'tab', window: { cls: CLASS.button, style: layout.tabStyle } },
    { widget: 'button', window: { cls: CLASS.button, style: layout.buttonStyle } },
    { widget: 'row', window: { cls: CLASS.row, style: 0 } },
    { widget: 'info-panel', window: { cls: CLASS.panel, style: 0 } },
  ];
  // An earlier theme sets none; the library's own looks stay.
  for (const { widget, window } of interpret && !earlier ? styles : []) {
    const style = readThemeStyle(t.reader, t.pe, t.theme, window);
    if (!style || style.length === 0) { missing.push(`theme style of ${widget}`); continue; }
    for (const e of style) {
      const property = `state:${e.state}:${e.part}`;
      if (e.argb !== undefined) colours.push({ theme: t.module.guid, widget, property, argb: e.argb, origin: inTheme(e.at) });
      if (e.picture !== undefined) putPicture(widget, `${property}Picture`, e.picture, inTheme(e.at));
      if (e.thickness !== undefined) put(widget, `${property}Thickness`, e.thickness, inTheme(e.at));
    }
  }
  return missing.length > 0 ? { missing } : { geometry, colours };
}
