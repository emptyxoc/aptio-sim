import type {
  ColourRecord, GeometryRecord, LayoutNode, LayoutPage, LayoutStyle, Origin, Warning,
} from '@aptio/contracts';
import { ByteReader } from '../reader.ts';
import { PROPERTIES, commonProperty } from './properties.ts';
import type { Numbering, PropertyInfo } from './properties.ts';
import { readPe } from './pe.ts';
import { parseWidgetTables, styleValue } from './tables.ts';
import type { NativeSize, RawBinding, RawSheet, RawStyleList, TableOptions } from './tables.ts';

export interface WidgetLayoutOptions extends TableOptions {
  moduleGuid: string;
  /** Id of the module in the image. Needed when a GUID occurs twice, for example one setup per CPU family. */
  moduleId?: string;
  /** Resolution of the values when the image holds only one set of sheets. Leave out when not known. */
  singleNative?: { width: number; height: number };
  /** Names a page from its nodes; undefined when the page is not known. */
  role?: (page: LayoutPage) => string | undefined;
}

export interface WidgetLayouts {
  pages: LayoutPage[];
  colours: ColourRecord[];
  geometry: GeometryRecord[];
  warnings: Warning[];
  /** Pages whose sheet was found through the code, and all pages. */
  boundByCode: number;
  numbering: Numbering;
}

const SIZES: Record<NativeSize, { width: number; height: number }> = { low: { width: 1024, height: 768 }, tall: { width: 1600, height: 1200 }, high: { width: 1920, height: 1080 } };

/** Role of pages that hold only style lists, for rows and controls the firmware creates at run time. */
export const TEMPLATE_ROLE = 'templates';

/**
 * Reads the widget tables of one interface module (the PE file as stored) into layout pages.
 *
 * - One page per widget table and resolution. Its id is `<module>@<table offset>`, with `/1920x1080`
 *   (or another size) behind it when the image holds several. `native` gives the same as numbers.
 * - Style numbers repeat with other values in other sheets, so every node already carries the
 *   properties of its own page's sheet.
 * - Lists that no node uses become pages with role 'templates': one pseudo node per style.
 */
export function readWidgetLayouts(data: Uint8Array, options: WidgetLayoutOptions): WidgetLayouts | null {
  const pe = readPe(data);
  if (!pe) return null;
  const raw = parseWidgetTables(data, pe, options);
  if (raw.tables.length === 0 || raw.sheets.length === 0) return null;
  const r = new ByteReader(data);
  const { moduleGuid, moduleId = moduleGuid, numbering } = options;
  const at = (offset: number): Origin => ({ tag: 'extracted', moduleGuid, offset });
  const hex = (n: number): string => n.toString(16).toUpperCase();
  const sizeText = (n?: NativeSize): string => (n ? `/${SIZES[n].width}x${SIZES[n].height}` : '');
  const twoSizes = raw.sheets.some((s) => s.native === 'high');
  const nativeOf = (n?: NativeSize): Pick<LayoutPage, 'native'> => {
    const size = n ? SIZES[n] : twoSizes ? undefined : options.singleNative;
    return size ? { native: { ...size } } : {};
  };

  const cache = new Map<RawStyleList, LayoutStyle[]>();
  const stylesOf = (list: RawStyleList): LayoutStyle[] => {
    let out = cache.get(list);
    if (!out) {
      out = list.records.map((x) => {
        const common = commonProperty(x.property, numbering);
        const info: PropertyInfo | undefined = common === null ? undefined : PROPERTIES.get(common);
        return {
          style: list.style, property: x.property, ...(info ? { name: info.name, nameStatus: info.status } : {}),
          value: styleValue(r, x.offset, x.property, numbering), raw: data.subarray(x.offset + 8, x.offset + 24),
        };
      });
      cache.set(list, out);
    }
    return out;
  };
  const firstList = new Map<RawSheet, Map<number, RawStyleList>>();
  for (const s of raw.sheets) {
    const m = new Map<number, RawStyleList>();
    for (const l of s.lists) if (!m.has(l.style)) m.set(l.style, l);
    firstList.set(s, m);
  }

  const pages: LayoutPage[] = [];
  const used = new Set<RawStyleList>();
  const usedOn = new Map<RawStyleList, string>();
  const buildPage = (b: RawBinding, suffix: string): LayoutPage => {
    const id = `${moduleId}@${hex(b.table.offset)}${suffix}`;
    const indexOf = new Map<number, number>();
    const nodes = b.table.nodes.map((n, index): LayoutNode => {
      const parent = n.parent === 0 ? undefined : indexOf.get(n.parent);
      // Later nodes may repeat a widget number; children refer to the nearest one before them.
      indexOf.set(n.widget, index);
      let list: RawStyleList | undefined;
      let main = true;
      for (const s of [b.sheet, ...b.extra]) {
        list = firstList.get(s)!.get(n.style);
        if (list) { main = s === b.sheet; break; }
      }
      // A page of one size may borrow by nearness a sheet that names no size. The sheet stays free: on AM5 ASUS boards it is the menu's own.
      if (list) { if (b.by === 'code' || !b.native || b.sheet.native === b.native) used.add(list); if (!usedOn.has(list)) usedOn.set(list, id); }
      return {
        index, parentIndex: parent ?? null, widgetClass: n.widgetClass, widgetId: n.widget, styleId: n.style,
        ...(n.stringId ? { stringId: n.stringId } : {}), ...(n.handler ? { handler: n.handler - pe.imageBase } : {}),
        styles: list ? stylesOf(list) : [],
        // Structure is read, but which sheet belongs to it is a rule unless the code shows it.
        origin: b.by === 'code' && main ? at(n.offset) : { ...at(n.offset), tag: 'inferred', rule: 'nearest-style-sheet' },
      };
    });
    return { id, ...nativeOf(b.native), nodes, origin: at(b.table.offset) };
  };
  const seen = new Map<string, number>();
  for (const b of raw.bindings) {
    const base = `${b.table.offset}${sizeText(b.native)}`;
    const n = seen.get(base) ?? 0;
    seen.set(base, n + 1);
    pages.push(buildPage(b, sizeText(b.native) + (n ? `/variant${n}` : '')));
  }
  for (const t of raw.tables) {
    if (raw.bindings.some((b) => b.table === t)) continue;
    pages.push(buildPage({ table: t, sheet: { offset: 0, end: 0, lists: [] }, extra: [], by: 'nearest', covered: 0, missing: t.nodes.length }, ''));
  }
  for (const s of raw.sheets) {
    const free = s.lists.filter((l) => !used.has(l));
    if (free.length === 0) continue;
    pages.push({
      id: `${moduleId}@${hex(s.offset)}${sizeText(s.native)}`, role: TEMPLATE_ROLE, ...nativeOf(s.native), origin: at(s.offset),
      nodes: free.map((l, index) => ({
        index, parentIndex: null, widgetClass: 0, widgetId: l.style, styleId: l.style, styles: stylesOf(l), origin: at(l.offset),
      })),
    });
  }
  if (options.role) {
    for (const p of pages) {
      const role = p.role ?? options.role(p);
      if (role) p.role = role;
    }
  }

  // Flat lists for the report. Every stored record once, also when several pages share a sheet.
  const colours: ColourRecord[] = [];
  const geometry: GeometryRecord[] = [];
  for (const s of raw.sheets) {
    for (const l of s.lists) {
      stylesOf(l).forEach((x, i) => {
        const common = commonProperty(x.property, numbering);
        const role = common === null ? undefined : PROPERTIES.get(common)?.role;
        const origin = at(l.records[i]!.offset);
        if (typeof x.value !== 'number') return;
        if (role === 'colour') colours.push({ widget: x.style, property: x.name!, argb: x.value, origin });
        else if (role === 'geometry') {
          const page = usedOn.get(l);
          geometry.push({ ...(page ? { page } : {}), widget: x.style, property: x.name!, value: x.value, origin });
        }
      });
    }
  }
  const warnings: Warning[] = [];
  if (raw.truncated) warnings.push({ code: 'layout-limit', severity: 'warn', message: 'The interface layout is larger than the limit; the rest was skipped.', origin: at(0) });
  const missing = raw.bindings.reduce((n, b) => n + b.missing, 0);
  if (missing > 0) warnings.push({ code: 'layout-style-missing', severity: 'info', message: `${missing} interface elements have no style record.`, origin: at(0) });
  return { pages, colours, geometry, warnings, boundByCode: raw.bindings.filter((b) => b.by === 'code').length, numbering };
}
