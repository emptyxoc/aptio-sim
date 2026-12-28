import type { ByteReader } from '../common/index.ts';
import { rvaToOffset } from './pe.ts';
import type { PeImage } from './pe.ts';
import type { ThemeRecord } from './theme.ts';
import { listFunctions, traceFunction } from './x64.ts';
import type { CallEvent, StoreEvent, Sym, Trace, Value } from './x64.ts';

/**
 * Layout of the Advanced Mode page, read from the window library module (CoolGUIDxe) of the
 * "UC BIOS 2.0" interface. Observed in X870 AORUS TACHYON ICE F10, X870 AORUS ELITE WIFI7 ICE F13g and
 * Z890 AORUS TACHYON ICE F2. docs/assets-gigabyte.md holds the evidence for every value.
 *
 * Nothing here is an address of one build. The two function tables of the module are found as runs of
 * code pointers and checked by the scale functions they must hold; every other function is recognised
 * by the window ids, messages and table calls it uses. Offsets inside the two tables are the interface
 * the theme modules are compiled against.
 */
const MAIN = {
  screenSize: 0x18, picture: 0x2f8, createWindow: 0xb0, registerClass: 0x4d0,
  makeBrush: 0x5a0, setBrushes: 0x5b0, initFont: 0x5f8,
} as const;
const HELPER = { offsetRect: 0x140, x: 0x1d8, y: 0x1e0 } as const;
const MAIN_MIN = 192;
const HELPER_MIN = 61;
const THEME = { version: 0x40, colour: 0x88, style: 0x98, metric: 0xa0, rectangle: 0xa8 } as const;

/** The design size all constants refer to. */
export const DESIGN = { width: 1920, height: 1080 } as const;
const ID = {
  list: 0xa100c900, help: 0xa100ca01, panel: 0xa100cb00, scrollBar: 0xa100cc00, tabBar: 0xa100cd00, headerRow: 0xa100c901,
  tab: 0xa100c000, buttonA: 0xa100c103, buttonB: 0xa100c104, clock: 0xa0001000, icon: 0xa0001001,
} as const;
/** Smart Fan, Q-Flash, help and search under the page of the earlier themes. */
const EARLIER_BUTTONS = [0xa100c104, 0xa100c103, 0xa100c114, 0xa100c10c] as const;
/** Window classes, as the module registers them. */
export const CLASS = { row: 95, list: 94, panel: 37, help: 38, button: 15 } as const;

/** A number of design pixels, or a theme metric with the default the code passes. */
export type Size = number | { metric: number; fallback: number };
/** A fixed colour, or an entry of the theme's colour table. */
export type Paint = { argb: number } | { colour: number };
export interface PageRect { x: Size; y: Size; width: Size; height: Size; at: number }

export interface PageLayout {
  /** Themes from this record version on use the layout below. */
  minThemeVersion: number;
  /** The start code picks the theme with this record version when it is not told another one. Null when no number stands in that compare (Z890 AORUS MASTER AI TOP F21b). */
  defaultThemeVersion: number | null;
  versionsAt: number;
  /** The two scale functions, as evidence for the design size. */
  scaleX: number;
  scaleY: number;
  rectangles: { widget: string; rect: PageRect }[];
  /** `text` is a string number of the setup, or null when the code points at a fixed text instead. */
  buttons: { id: number; picture: number; text: number | null; rect: PageRect }[];
  icons: { id: number; picture: number; rect: PageRect }[];
  numbers: { widget: string; property: string; value: Size; at: number; rule?: string }[];
  colours: { widget: string; property: string; paint: Paint; at: number }[];
  /** Parts the engine draws in another way for themes older than `minThemeVersion`. Null when the engine has no such parts. */
  earlier: EarlierPage | null;
  /** Style codes the theme's style function gets for a tab and for a bottom button. */
  tabStyle: number;
  buttonStyle: number;
}

/** Themes of 2023 in the engine of 2025 (X670E AORUS MASTER F43): tabs of one width, four buttons, no icons in the header. */
export interface EarlierPage {
  minThemeVersion: number;
  /** The tabs start at x and share `room`; their width is the picture's. */
  tabs: { x: number; y: Size; room: number; at: number };
  /** `text` null: a fixed text of the module; 0: none. */
  buttons: { id: number; picture: number; text: number | null; rect: PageRect }[];
}

export type LayoutResult = { layout: PageLayout } | { missing: string[] };

const isSym = <K extends Sym['k']>(v: Value | undefined, k: K): v is Extract<Sym, { k: K }> =>
  v !== undefined && v !== null && typeof v !== 'number' && v.k === k;
const unsigned = (v: Value): number | null => (typeof v === 'number' ? v >>> 0 : null);
const small = (v: Value | undefined, max = 200): v is number => typeof v === 'number' && v > 0 && v <= max;

/** True when the module holds the ids of the item list and the tab bar, so it is worth reading. */
export function looksLikeWindowLibrary(data: Uint8Array): boolean {
  let list = false;
  let bar = false;
  for (let i = data.indexOf(0xa1, 3); i >= 0 && !(list && bar); i = data.indexOf(0xa1, i + 1)) {
    if (data[i - 1] !== 0 || data[i - 3] !== 0) continue;
    if (data[i - 2] === 0xc9) list = true;
    else if (data[i - 2] === 0xcd) bar = true;
  }
  return list && bar;
}

/** `value * screen size / design size`, with the division compiled as a multiplication. */
function scaleKind(r: ByteReader, pe: PeImage, rva: number | undefined): 'x' | 'y' | null {
  const o = rva === undefined ? null : rvaToOffset(pe, rva);
  if (o === null || !r.has(o, 48)) return null;
  for (let i = o; i < o + 32; i++) {
    if (r.u8(i) !== 0xb8) continue;
    const magic = r.u32(i + 1);
    if (magic === 0x88888889) return 'x';
    if (magic === 0xf2b9d649) return 'y';
  }
  return null;
}

/** The two function tables: runs of pointers into the code section, stored outside of it. */
function findTables(r: ByteReader, pe: PeImage): { main: number[]; helper: number[] } | null {
  const text = pe.sections.find((s) => pe.entryRva >= s.rva && pe.entryRva - s.rva < s.size);
  if (!text) return null;
  let main: number[] = [];
  let helper: number[] | null = null;
  for (const s of pe.sections) {
    if (s === text) continue;
    let run: number[] = [];
    const last = Math.min(s.offset + s.size, s.offset + 0x80000, r.length);
    for (let o = s.offset; o + 8 <= last; o += 8) {
      const v = r.u64(o);
      if (v !== null && v >= text.rva && v - text.rva < text.size) {
        run.push(v);
        if (o + 16 <= last) continue;
      }
      if (run.length >= HELPER_MIN) {
        if (scaleKind(r, pe, run[HELPER.x / 8]) === 'x' && scaleKind(r, pe, run[HELPER.y / 8]) === 'y') helper ??= run;
        else if (run.length > main.length) main = run;
      }
      run = [];
    }
  }
  return helper && main.length >= MAIN_MIN ? { main, helper } : null;
}

export function readPageLayout(r: ByteReader, pe: PeImage): LayoutResult {
  const tables = findTables(r, pe);
  if (!tables) return { missing: ['function tables'] };
  const functions = listFunctions(r, pe);
  const main = (offset: number): number => tables.main[offset / 8]!;
  const X = tables.helper[HELPER.x / 8]!;
  const Y = tables.helper[HELPER.y / 8]!;
  const budget = { left: 1_500_000 };
  const starts = new Map(functions.map((f) => [f.start, f]));
  const scalers = new Map<number, boolean>();
  /** A function that scales the four sides of a rectangle in place: calls X, Y, X, Y and nothing else. */
  const scalesRect = (target: number): boolean => {
    let v = scalers.get(target);
    if (v === undefined) {
      const f = starts.get(target);
      const t = f && f.end - f.start <= 0x80 ? traceFunction(r, pe, f, { budget }) : null;
      v = t !== null && t.calls.map((c) => c.target).join() === [X, Y, X, Y].join() && t.stores.length === 4;
      scalers.set(target, v);
    }
    return v;
  };

  // Constants are given in design pixels: at the design size the scale functions return their argument.
  const result = (c: CallEvent, write: (p: Value, v: number) => void): Value | undefined => {
    if (c.target === X || c.target === Y) return c.args[0];
    if (c.target !== null && scalesRect(c.target)) return null;
    if (c.target === main(MAIN.screenSize)) {
      write(c.args[0], DESIGN.width);
      write(c.args[1], DESIGN.height);
      return null;
    }
    return undefined;
  };
  const traces = functions.map((f) => traceFunction(r, pe, f, { result, budget }));
  if (budget.left <= 0) return { missing: ['code size'] };
  const byStart = new Map(traces.map((t) => [t.start, t]));

  const calls = (t: Trace, target: number): CallEvent[] => t.calls.filter((c) => c.target === target);
  const scales = (t: Trace): CallEvent[] => t.calls.filter((c) => c.target === X || c.target === Y);
  const windows = (t: Trace): CallEvent[] => calls(t, main(MAIN.createWindow));
  /** The one function that fits. Two that fit are as bad as none. */
  const only = (test: (t: Trace) => boolean): Trace | null => {
    const hits = traces.filter(test);
    return hits.length === 1 ? hits[0]! : null;
  };
  const windowOf = (t: Trace | null, id: number, cls?: number): CallEvent | null => {
    const hits = t ? windows(t).filter((c) => unsigned(c.args[0]) === id && (cls === undefined || c.stack(4) === cls)) : [];
    return hits.length === 1 ? hits[0]! : null;
  };
  /** Style codes a function writes into windows it has just made. */
  const styleStores = (t: Trace): { style: number; made: CallEvent }[] =>
    t.stores.flatMap((s) => (s.disp === 6 && isSym(s.base, 'ret') && typeof s.value === 'number' ? [{ style: s.value, made: s.base.call }] : []));

  const missing: string[] = [];
  /** Runs one reader; a reader that returns null marks its part as missing. */
  const part = <T>(name: string, read: () => T | null): T | null => {
    const v = read();
    if (v === null) missing.push(name);
    return v;
  };

  const page = part('page layout', () =>
    only((t) => windowOf(t, ID.list, CLASS.list) !== null && windowOf(t, ID.help, CLASS.help) !== null && windowOf(t, ID.panel, CLASS.panel) !== null));
  if (!page) return { missing };
  // The theme pointer is the global whose metric function gives the width of the item list.
  const widthOfList = windowOf(page, ID.list)!.stack(0);
  const themeGlobal = isSym(widthOfList, 'ret') && widthOfList.call.table?.disp === THEME.metric ? widthOfList.call.table.global : null;
  if (themeGlobal === null) return { missing: ['theme calls'] };

  const themeCall = (v: Value, disp: number): CallEvent | null =>
    (isSym(v, 'ret') && v.call.table?.disp === disp && v.call.table.global === themeGlobal ? v.call : null);
  const size = (v: Value): Size | null => {
    if (typeof v === 'number') return v;
    const c = themeCall(v, THEME.metric);
    const [id, fallback] = c?.args ?? [null, null];
    return typeof id === 'number' && typeof fallback === 'number' ? { metric: id, fallback } : null;
  };
  const paintOf = (v: Value): Paint | null => {
    if (typeof v === 'number') return { argb: v >>> 0 };
    const c = themeCall(v, THEME.colour);
    return c && typeof c.args[0] === 'number' ? { colour: c.args[0] } : null;
  };
  /** Rectangle of a call that takes id, parent, x, y, width, height. */
  const rectOf = (c: CallEvent): PageRect | null => {
    const [x, y, width, height] = [c.args[2], c.args[3], c.stack(0), c.stack(1)].map(size);
    const good = (v: Size | null | undefined, max: number): v is Size => v !== null && v !== undefined && (typeof v !== 'number' || (v >= 0 && v <= max));
    if (!good(x, DESIGN.width) || !good(y, DESIGN.height) || !good(width, DESIGN.width) || !good(height, DESIGN.height)) return null;
    return { x, y, width, height, at: c.at };
  };

  const rectangles: PageLayout['rectangles'] = [];
  for (const [widget, id] of [['item-list', ID.list], ['info-panel', ID.panel], ['help', ID.help]] as const) {
    const q = part(widget, () => rectOf(windowOf(page, id)!));
    if (q) rectangles.push({ widget, rect: q });
  }
  const bar = part('tab bar', () => {
    const w = windowOf(only((t) => windowOf(t, ID.tabBar) !== null), ID.tabBar);
    return w ? rectOf(w) : null;
  });
  if (bar) rectangles.push({ widget: 'tab-bar', rect: bar });

  const numbers: PageLayout['numbers'] = [];
  const colours: PageLayout['colours'] = [];
  const add = (widget: string, property: string, value: Size, at: number, rule?: string): void => {
    numbers.push({ widget, property, value, at, ...(rule ? { rule } : {}) });
  };

  const versions = part('theme version of the layout', () => {
    // The start code looks a theme up by one version (==), then sets a flag per layout generation (>=).
    // The highest flag switches this layout on.
    const of = (u: Trace, cond: number): number[] =>
      u.compares.flatMap((c) => (isSym(c.of, 'member') && c.of.disp === THEME.version && c.cond === cond && c.to > 0 && c.to < 0x100 ? [c.to] : []));
    const t = only((u) => of(u, 3).length >= 1 && of(u, 4).length <= 1);
    if (!t) return null;
    const preferred = of(t, 4)[0] ?? null;
    const [cond, to] = preferred === null ? [3, Math.max(...of(t, 3))] : [4, preferred];
    return { min: Math.max(...of(t, 3)), preferred, at: t.compares.find((c) => c.cond === cond && c.to === to)!.at };
  });

  let buttonStyle = -1;
  const buttons = part('bottom buttons', () => {
    // Of the two variants, the one that counts from the right edge asks for the screen size.
    const isButton = (c: CallEvent): boolean => { const id = unsigned(c.args[0]); return id === ID.buttonA || id === ID.buttonB; };
    const t = only((u) => calls(u, main(MAIN.screenSize)).length === 1 && page.calls.some((c) => c.target === u.start) && u.calls.filter(isButton).length === 2);
    const found = t ? t.calls.filter(isButton) : [];
    const builder = found[0]?.target != null ? byStart.get(found[0].target) : undefined;
    if (!builder) return null;
    const styles = styleStores(builder);
    const height = styles[0]?.made.stack(1);
    if (styles.length !== 1 || !small(height)) return null;
    buttonStyle = styles[0]!.style;
    const out: PageLayout['buttons'] = [];
    for (const c of found) {
      const [x, y, width, text, picture] = [c.args[2], c.args[3], c.stack(0), c.stack(1), c.stack(3)];
      if (typeof x !== 'number' || typeof y !== 'number' || typeof width !== 'number' || typeof picture !== 'number') return null;
      out.push({ id: unsigned(c.args[0])!, picture, text: small(text, 0xffff) ? text : null, rect: { x, y, width, height, at: c.at } });
    }
    return out;
  });

  const tabStyle = part('tab buttons', () => {
    // Placement asks each tab for its text (message 0x217) and has exactly four scaled constants.
    // Both sides of a branch hold some of them, so the function is read in address order.
    let hit: CallEvent[] | null = null;
    for (const f of functions) {
      if (!byStart.get(f.start)!.calls.some((c) => c.target === Y)) continue;
      const t = traceFunction(r, pe, f, { result, budget, linear: true });
      const s = scales(t);
      if (s.map((c) => (c.target === X ? 'x' : 'y')).join('') !== 'yxyy' || !s.every((c) => small(c.args[0]))) continue;
      if (!t.calls.some((c) => c.args[1] === 0x217)) continue;
      if (hit) return null;
      hit = s;
    }
    if (!hit) return null;
    (['gap', 'textPadding', 'height', 'y'] as const).forEach((property, i) => add('tab', property, hit[i]!.args[0] as number, hit[i]!.at));
    // A tab is a button whose builder sets its look (0x609) and its selected state (0x601).
    const t = only((u) => u.calls.some((c) => c.args[1] === 0x601) && u.calls.some((c) => c.args[1] === 0x609)
      && calls(u, main(MAIN.makeBrush)).length === 3 && styleStores(u).length === 1);
    return t ? styleStores(t)[0]!.style : null;
  });

  part('row height', () => {
    const t = only((u) => scales(u).length === 1 && scales(u)[0]!.target === Y && u.calls.some((c) => unsigned(c.args[0]) === ID.scrollBar));
    const c = t ? scales(t)[0]! : null;
    if (!c || !small(c.args[0])) return null;
    add('row', 'height', c.args[0], c.at);
    return true;
  });
  part('row window', () => {
    const makes = (c: CallEvent): boolean => c.stack(4) === CLASS.row && small(c.args[2]);
    const t = only((u) => windows(u).some(makes));
    const c = t ? windows(t).find(makes)! : null;
    if (!c) return null;
    add('row', 'x', c.args[2] as number, c.at);
    return true;
  });
  part('row text', () => {
    const t = only((u) => u.compares.some((c) => c.to >>> 0 === ID.headerRow) && scales(u).some((c) => c.target === X && isSym(c.args[0], 'mul'))
      && scales(u).some((c) => c.target === Y && isSym(c.args[0], 'global')));
    if (!t) return null;
    const unit = scales(t).find((c) => c.target === X && isSym(c.args[0], 'mul'))!;
    const top = scales(t).find((c) => c.target === Y && isSym(c.args[0], 'global'))!;
    const cell = scales(t).find((c) => c.target === Y && small(c.args[0]));
    const global = (top.args[0] as Extract<Sym, { k: 'global' }>).rva;
    const { by } = unit.args[0] as Extract<Sym, { k: 'mul' }>;
    const o = rvaToOffset(pe, global);
    if (o === null || !r.has(o, 4) || !cell || by < 2 || by > 64) return null;
    const first = r.i32(o);
    // The start code replaces the stored value once an outline font is loaded.
    const later = traces.flatMap((u) => u.stores).filter((s) => isSym(s.base, 'addr') && s.base.rva === global);
    if (!small(first, 30) || later.length > 1 || (later[0] && !small(later[0].value, 30))) return null;
    if (later[0]) {
      add('row', 'textY', later[0].value as number, later[0].at, 'outline-font-loaded');
      add('row', 'textYBitmapFont', first, top.at);
    } else add('row', 'textY', first, top.at);
    add('row', 'cellHeight', cell.args[0] as number, cell.at);

    // Every row builder stores the address of its column table at +8 of the row data.
    const users = new Map<number, { count: number; at: number }>();
    for (const u of traces) {
      for (const s of u.stores) {
        if (s.disp !== 8 || !isSym(s.value, 'addr')) continue;
        const e = users.get(s.value.rva);
        if (e) e.count++;
        else users.set(s.value.rva, { count: 1, at: s.at });
      }
    }
    const ranked = [...users].filter(([rva]) => columnTable(r, pe, rva) !== null).sort((a, b) => b[1].count - a[1].count);
    if (!ranked[0] || ranked[0][1].count < 4 || ranked[1]?.[1].count === ranked[0][1].count) return null;
    const { at } = ranked[0][1];
    add('row', 'columnUnit', by, unit.at);
    columnTable(r, pe, ranked[0][0])!.forEach((n, i) => add('row', ['markerX', 'labelX', 'valueX'][i] ?? `extraX${i - 2}`, n * by, at));
    return true;
  });

  const fontsOf = (t: Trace | undefined): { size: number; paint: Paint | null; at: number }[] =>
    (t ? calls(t, main(MAIN.initFont)) : []).flatMap((c) => (small(c.args[1], 96) ? [{ size: c.args[1], paint: paintOf(c.args[2]), at: c.at }] : []));
  const oneFont = (widget: string, t: Trace | undefined): true | null => {
    const f = fontsOf(t);
    if (f.length !== 1 || !f[0]!.paint) return null;
    add(widget, 'fontSize', f[0]!.size, f[0]!.at);
    colours.push({ widget, property: 'text', paint: f[0]!.paint, at: f[0]!.at });
    return true;
  };
  part('default font', () => oneFont('window', byStart.get(main(MAIN.createWindow))));
  part('help text', () => {
    const made = traces.flatMap((t) => calls(t, main(MAIN.registerClass))).filter((c) => c.args[3] === CLASS.help);
    const proc = made.length === 1 ? made[0]!.args[0] : null;
    return isSym(proc, 'addr') ? oneFont('help', byStart.get(proc.rva)) : null;
  });

  part('row colours', () => {
    // Slots of a window: state s at 0x88 + 8 s, with text, fill, picture and frame.
    const slotsOf = (t: Trace): Map<number, { store: StoreEvent; brush: CallEvent }> => {
      const slots = new Map<number, { store: StoreEvent; brush: CallEvent }>();
      for (const store of t.stores) {
        if (store.disp < 0x88 || store.disp > 0xb6 || !isSym(store.value, 'ret') || store.value.call.target !== main(MAIN.makeBrush)) continue;
        slots.set(store.disp, { store, brush: store.value.call });
      }
      return slots;
    };
    const colourSlots: [number, string][] = [
      [0x88, 'text'], [0xb0, 'selectedText'], [0x90, 'grayedText'], [0xa0, 'editText'], [0xa2, 'editFill'],
      [0xa8, 'textRowText'], [0xae, 'headedColumnText'], [0x96, 'limitYellowText'], [0x9e, 'limitRedText'],
    ];
    const t = only((u) => {
      const s = slotsOf(u);
      return s.size >= 12 && colourSlots.every(([disp]) => s.has(disp)) && s.has(0xb2);
    });
    if (!t) return null;
    const slots = slotsOf(t);
    for (const [disp, property] of colourSlots) {
      const s = slots.get(disp)!;
      const paint = paintOf(s.brush.args[1]);
      if (!paint) return null;
      colours.push({ widget: 'row', property, paint, at: s.store.at });
    }
    for (const [disp, property] of [[0x9c, 'rightMarkerPicture'], [0xac, 'optionMarkerPicture']] as const) {
      const s = slots.get(disp);
      const id = s ? pictureOf(s.brush.args[0]) : null;
      if (!s || id === null) return null;
      add('row', property, id, s.store.at);
    }
    return true;
  });

  part('background and logo', () => {
    const t = only((u) => u.calls.some((c) => c.table?.disp === THEME.rectangle && c.args[0] === 1) && calls(u, main(MAIN.makeBrush)).length === 2
      && u.stores.some((s) => s.disp === 0x1c && small(s.value)) && u.stores.some((s) => s.disp === 0x20 && small(s.value)));
    if (!t) return null;
    const [back, logo] = calls(t, main(MAIN.makeBrush)).map((c) => ({ id: pictureOf(c.args[0]), at: c.at }));
    if (!back || !logo || back.id === null || logo.id === null) return null;
    add('background', 'picture', back.id, back.at);
    add('logo', 'picture', logo.id, logo.at);
    for (const [disp, property] of [[0x1c, 'x'], [0x20, 'y']] as const) {
      const s = t.stores.find((e) => e.disp === disp && small(e.value))!;
      add('logo', property, s.value as number, s.at);
    }
    return true;
  });
  part('clock', () => {
    const t = only((u) => windowOf(u, ID.clock) !== null);
    const w = windowOf(t, ID.clock);
    const right = t ? scales(t).find((c) => c.target === X && themeCall(c.args[0], THEME.metric)) : undefined;
    const edge = right ? size(right.args[0]) : null;
    const f = fontsOf(t ?? undefined);
    const height = w?.stack(1);
    if (!w || edge === null || f.length !== 2 || !small(height)) return null;
    add('clock', 'right', edge, right!.at);
    add('clock', 'height', height, w.at);
    add('clock', 'dateFontSize', f[0]!.size, f[0]!.at);
    add('clock', 'timeFontSize', f[1]!.size, f[1]!.at);
    return true;
  });
  const icons = part('header icons', () => {
    const isIcon = (c: CallEvent): boolean => { const id = unsigned(c.args[0]); return id !== null && id >= ID.icon && id < ID.icon + 3; };
    const t = only((u) => u.calls.filter(isIcon).length === 3 && u.calls.filter(isIcon).every((c) => rectOf(c) !== null && typeof c.stack(2) === 'number'));
    return t ? t.calls.filter(isIcon).map((c) => ({ id: unsigned(c.args[0])!, picture: c.stack(2) as number, rect: rectOf(c)! })) : null;
  });

  const readEarlier = (): EarlierPage | null => {
    if (!versions) return null;
    const isTab = (c: CallEvent): boolean => unsigned(c.args[0]) === ID.tab;
    const isButton = (c: CallEvent): boolean => (EARLIER_BUTTONS as readonly number[]).includes(unsigned(c.args[0]) ?? 0);
    const straight = (t: Trace | null): Trace | null => {
      const f = t && starts.get(t.start);
      return f ? traceFunction(r, pe, f, { result, budget, linear: true }) : null;
    };
    const start = straight(only((u) => u.compares.some((c) => c.at === versions.at)));
    const older = (start?.compares ?? []).flatMap((c) => (isSym(c.of, 'member') && c.of.disp === THEME.version && c.to > 0 && c.to < versions.min ? [c.to] : []));
    const builder = only((u) => page.calls.some((c) => c.target === u.start) && u.calls.filter(isButton).length === EARLIER_BUTTONS.length);
    const bar = straight(only((u) => u.calls.some(isTab) && scales(u).some((c) => typeof c.args[0] === 'number' && c.args[0] > DESIGN.width / 2)));
    const tab = bar?.calls.find(isTab);
    const room = bar ? scales(bar).find((c) => typeof c.args[0] === 'number' && c.args[0] > DESIGN.width / 2) : undefined;
    const [x, y] = [tab?.args[2], tab ? size(tab.args[3]) : null];
    if (older.length === 0 || !builder || !tab || typeof x !== 'number' || x < 0 || x > 400 || y === null || typeof room?.args[0] !== 'number' || room.args[0] > DESIGN.width) return null;
    const list: EarlierPage['buttons'] = [];
    for (const c of builder.calls.filter(isButton)) {
      const [bx, by, width, text, picture] = [c.args[2], c.args[3], c.stack(0), c.stack(1), c.stack(3)];
      const height = buttons?.[0]?.rect.height;
      if (typeof bx !== 'number' || typeof by !== 'number' || typeof width !== 'number' || typeof picture !== 'number' || height === undefined) return null;
      list.push({ id: unsigned(c.args[0])!, picture, text: typeof text === 'number' ? text : null, rect: { x: bx, y: by, width, height, at: c.at } });
    }
    return { minThemeVersion: Math.max(...older), tabs: { x, y, room: room.args[0], at: tab.at }, buttons: list };
  };

  if (missing.length > 0) return { missing };
  return { layout: { earlier: readEarlier(), minThemeVersion: versions!.min, defaultThemeVersion: versions!.preferred, versionsAt: versions!.at, scaleX: X, scaleY: Y, rectangles, buttons: buttons!, icons: icons!, numbers, colours, tabStyle: tabStyle!, buttonStyle } };
}

/** Resource id of a picture fetched by a direct call. Builds differ in which register holds the id. */
function pictureOf(v: Value): number | null {
  if (!isSym(v, 'ret') || v.call.target === null) return null;
  const ids = v.call.args.slice(0, 2).filter((a): a is number => typeof a === 'number' && a > 0 && a < 0x10000);
  return ids.length === 1 ? ids[0]! : null;
}

/** Ten column positions; they must rise, and the list ends where they stop rising. */
function columnTable(r: ByteReader, pe: PeImage, rva: number): number[] | null {
  const o = rvaToOffset(pe, rva);
  if (o === null || !r.has(o, 40)) return null;
  const out: number[] = [];
  for (let i = 0; i < 10; i++) {
    const v = r.i32(o + 4 * i);
    if (v <= (out[i - 1] ?? 0) || v > DESIGN.width / 12) break;
    out.push(v);
  }
  return out.length >= 4 ? out : null;
}

export interface StyleColour {
  /** 0 normal, 1 to 5 other states, 6 all states. */
  state: number;
  part: 'text' | 'fill' | 'picture' | 'frame';
  argb?: number;
  picture?: number;
  thickness?: number;
  at: number;
}

/**
 * What the theme's style function (+0x98) sets for one kind of window. The library queues this call when
 * it creates a window, so the theme's values replace the ones the creating code has set.
 * The function is a chain of compares on window id, style code and class. Those three are the only
 * inputs; every other value stays unknown.
 */
export function readThemeStyle(r: ByteReader, pe: PeImage, theme: ThemeRecord, window: { cls: number; style: number; id?: number }): StyleColour[] | null {
  const functions = new Map(listFunctions(r, pe).map((f) => [f.start, f]));
  const fn = functions.get(r.u64(theme.offset + THEME.style) ?? -1);
  if (!fn) return null;
  let main = -1;
  const t = traceFunction(r, pe, fn, {
    args: [{ k: 'arg', n: 0 }, window.cls, window.style, window.id ?? 1],
    budget: { left: 20_000 },
    result: (c) => {
      if (!c.table) return undefined;
      if (c.table.disp === MAIN.makeBrush) main = c.table.global;
      // The scale functions sit in the second table.
      if ((c.table.disp === HELPER.x || c.table.disp === HELPER.y) && c.table.global !== main) return c.args[0];
      return c.table.disp === MAIN.setBrushes || c.table.disp === MAIN.makeBrush || c.table.disp === MAIN.picture ? { k: 'ret', call: c } : undefined;
    },
    enter: (c) => (c.target !== null ? functions.get(c.target) ?? null : null),
  });
  const out: StyleColour[] = [];
  for (const c of t.calls) {
    if (c.table?.disp !== MAIN.setBrushes) continue;
    const state = c.args[1];
    if (typeof state !== 'number' || state < 0 || state > 6) return null;
    for (const [i, name] of (['text', 'fill', 'picture', 'frame'] as const).entries()) {
      const v = c.word(c.args[2], 2 * i);
      // 0xFFFF leaves the slot as it is.
      if (v === 0xffff) continue;
      if (!isSym(v, 'ret') || v.call.table?.disp !== MAIN.makeBrush) return null;
      const [picture, argb, thickness] = v.call.args;
      const entry: StyleColour = { state, part: name, at: c.at };
      if (picture === 0 && typeof argb === 'number') entry.argb = argb >>> 0;
      else if (isSym(picture, 'ret') && picture.call.table?.disp === MAIN.picture && typeof picture.call.args[0] === 'number') entry.picture = picture.call.args[0];
      else return null;
      if (name === 'frame') {
        if (!small(thickness, 64)) return null;
        entry.thickness = thickness;
      }
      out.push(entry);
    }
  }
  return out;
}

/**
 * Metric 34 is not a number: the theme moves the tab bar rectangle it is given a pointer to.
 * Zero when the theme leaves the rectangle alone, null when the code has another form.
 */
export function readTabBarShift(r: ByteReader, pe: PeImage, theme: ThemeRecord): { x: number; y: number; at: number } | null {
  const start = r.u64(theme.offset + THEME.metric);
  const fn = listFunctions(r, pe).find((f) => f.start === start);
  if (!fn) return null;
  const t = traceFunction(r, pe, fn, { args: [34, { k: 'arg', n: 1 }, null, null], budget: { left: 4000 } });
  const c = t.calls[0];
  if (!c) return { x: 0, y: 0, at: fn.start };
  const [, x, y] = c.args;
  if (t.calls.length !== 1 || c.table?.disp !== HELPER.offsetRect || typeof x !== 'number' || typeof y !== 'number') return null;
  return Math.abs(x) <= 200 && Math.abs(y) <= 200 ? { x, y, at: c.at } : null;
}
