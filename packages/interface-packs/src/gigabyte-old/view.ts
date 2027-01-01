import type { InterfaceResources, KeyInput, Origin, PackContext, PackView, PageRow, PointerInput, Rect, TabInfo } from '@aptio/contracts';
import type { Painter, Picture, SetupTexts } from '@aptio/renderer';
import { BitmapFont, DoubleClick, PictureCache, Scene, SetupController, consoleFontData, cutText, formatNumber, plainText, scrollFromThumb, scrollThumb, wrapText } from '@aptio/renderer';
import type { TseStrings } from '../ami-text/strings.ts';
import { readTseStrings } from '../ami-text/strings.ts';
import { KEY_MAP, NOT_DRAWN, notDrawn } from '../gigabyte/profile.ts';
import { SetupExtras } from '../shared/extras.ts';
import { inTabOrder, readTabEntries } from '../shared/gigabyte-tabs.ts';
import { Dialogs } from '../shared/dialogs.ts';
import type { ClassicKit, FlashTexts } from '../gigabyte-windows/classic.ts';
import { ClassicFanWindow, ClassicFlashWindow, ClassicSpdWindow, classicDialog, dialogRoom } from '../gigabyte-windows/classic.ts';
import { flashDate, flashFileName } from '../gigabyte-windows/flash.ts';
import { FanCurves, findText, readFanForms, readSpd, windowOf } from '../gigabyte-windows/model.ts';
import { EdgeFlashWindow } from '../gigabyte-windows/edge.ts';
import type { ModernKit } from '../gigabyte-windows/modern.ts';
import { ModernFanWindow, ModernFlashWindow, ModernSpdWindow } from '../gigabyte-windows/modern.ts';
import { ucLook } from '../gigabyte-windows/uc-look.ts';
import type { EasyKit, EasyTarget } from '../gigabyte-windows/easy.ts';
import { ClassicEasy, EdgeEasy, ModernEasy } from '../gigabyte-windows/easy.ts';
import { HiddenSettings } from '../msi-click5/fans.ts';
import type { BoardWindow } from '../gigabyte-windows/window.ts';
import type { OldFont, SheetFont } from './font.ts';
import { makeOldFont, readSheetFont } from './font.ts';
import { numbersOfTheme, sheetNumber } from './themes.ts';
import type { Frame, OldLayout, Strip } from './layout.ts';
import { AERO, part } from './layout.ts';

const MAIN_FORM_SET = '7B59104A-C00D-4158-87FF-F04D6396A915';
const DIALOG: Origin = { tag: 'inferred', rule: 'gigabyte-old-dialog-size-not-read' };
const SCROLL_BAR: Origin = { tag: 'inferred', rule: 'gigabyte-old-scroll-bar-not-read' };
/** The panel of the 1024 x 768 design slides 32 pixels every 50 ms and hides 5 s after it was opened. */
const SLIDE = { step: 32, every: 50, stay: 5000 };

const two = (n: number | undefined): string => String(n ?? 0).padStart(2, '0');
const middle = (room: number, used: number): number => Math.trunc((room - used) / 2);
const withOrigin = (origin: Origin | undefined): { origin?: Origin } => (origin ? { origin } : {});

interface Grid { left: number; top: number; columnWidth: number; rowHeight: number; font: number; first: number; rows: number; columns: readonly number[]; origin?: Origin }

function readGrid(resources: InterfaceResources, layout: OldLayout): Grid {
  const { fallback, firstRow } = layout.grid;
  const records = resources.geometry.filter((g) => g.page === 'gigabyte/grid');
  const number = (name: 'left' | 'top' | 'columnWidth' | 'rowHeight' | 'font' | 'first', other: number): number =>
    records.find((g) => g.widget === 'grid' && g.property === name)?.value ?? other;
  // An image with two copies of the setup (B550) has every record twice.
  const columns = records.filter((g, i) => g.widget === 'columns' && records.findIndex((o) => o.widget === 'columns' && o.property === g.property) === i).sort((a, b) => Number(a.property) - Number(b.property)).map((g) => g.value);
  const rowHeight = number('rowHeight', fallback.rowHeight);
  // VISION starts its list one row lower, above the same line.
  const lower = layout.look === 'classic' ? Math.max(0, number('first', 4) - 4) : 0;
  return {
    left: number('left', fallback.left), top: number('top', fallback.top), columnWidth: number('columnWidth', fallback.columnWidth),
    rowHeight, font: number('font', fallback.font), first: number('first', 5 - firstRow) + firstRow,
    rows: Math.trunc(layout.list.rect.height / (rowHeight * layout.grid.scaleY)) - lower,
    columns: columns.length >= 4 ? columns : fallback.columns, ...withOrigin(records[0]?.origin),
  };
}

/** x in 1/1024 of the width, fonts in 1/768 of the height. */
function clockOf(x: number | undefined, date: number | undefined, time: number | undefined): Partial<OldLayout['clock']> | null {
  return x === undefined || date === undefined || time === undefined ? null
    : { x: Math.trunc((x * 1920) / 1024), date: Math.trunc((date * 1080) / 768), time: Math.trunc((time * 1080) / 768) };
}

/** The design as this image has it: light colours, and place and size of the manufacturer's name. */
function asInImage(resources: InterfaceResources, design: OldLayout): OldLayout {
  const of = (widget: string, property: string): number | undefined =>
    resources.geometry.find((g) => g.page === 'gigabyte/grid' && g.widget === widget && g.property === property)?.value;
  if (design.look === 'uc') return ((of('colours', 'background') ?? 0) & 0xff) > 0x80 ? AERO : design;
  if (design.look !== 'classic') return design;
  const colour = (name: string, other: number): number => of('colours', name) ?? other;
  const own: OldLayout = {
    ...design,
    tabs: { ...design.tabs, text: colour('selected', design.tabs.text), activeText: colour('tabActive', design.tabs.activeText) },
    panel: { ...design.panel, headColour: colour('panelHead', design.panel.headColour), labelColour: colour('panelLabel', design.panel.labelColour), valueColour: colour('panelValue', 0xffffffff) },
    // The colour of the help text is not read: the one of other text on light ground.
    help: { ...design.help, colour: colour('panelValue', design.help.colour ?? 0xffffffff) },
    clock: { ...design.clock, ...clockOf(of('clock', 'x'), of('clock', 'date'), of('clock', 'time')) },
    scroll: { ...design.scroll, track: colour('track', design.scroll.track), thumb: colour('thumb', design.scroll.thumb), ...(design.scroll.caps ? { caps: { ...design.scroll.caps, colour: colour('cap', design.scroll.caps.colour) } } : {}) },
    colours: { ...design.colours, text: colour('text', 0xffffffff), selected: colour('selected', design.colours.selected), heading: colour('heading', design.colours.heading), grayed: colour('grayed', design.colours.grayed) },
  };
  const [x, y, width, height] = ['x', 'y', 'width', 'height'].map((n) => of('logo', n));
  return x === undefined || y === undefined || !width || !height ? own : { ...own, logo: { ...own.logo, rect: part(x, y, width, height) } };
}

/** For a file without a readable tab bar: the order in the manuals of the 100 to 400 series. */
const TAB_ORDER = ['m.i.t.', 'system', 'main', 'bios', 'peripherals', 'chipset', 'power', 'security', 'save & exit'];
function inManualOrder<T extends { title: string }>(tabs: T[]): T[] {
  const rank = (t: T): number => TAB_ORDER.indexOf(t.title.trim().toLowerCase().replace(/^m\.i\.t$/, 'm.i.t.'));
  return tabs.some((t) => rank(t) < 0) ? tabs : [...tabs].sort((a, b) => rank(a) - rank(b));
}

/** Advanced Mode of the Gigabyte setups with picture sheets and bitmap letters, drawn from one layout per design. */
export class GigabyteOldView implements PackView {
  readonly #ctx: PackContext;
  readonly #layout: OldLayout;
  readonly #grid: Grid;
  readonly #scene: Scene;
  readonly #pictures: PictureCache;
  readonly #ids = new Map<number, { id: string; origin: Origin }>();
  readonly #letters: SheetFont | null;
  readonly #fonts = new Map<number, OldFont>();
  readonly #dialogs: Dialogs | null;
  readonly #plain: BitmapFont;
  readonly #clicks = new DoubleClick();
  readonly #unsubscribe: () => void;
  readonly #panelForm: { formSetId: string; formId: number; origin: Origin } | null;
  readonly controller: SetupController;
  readonly #extras: SetupExtras;
  readonly #curves: FanCurves;
  #window: BoardWindow | null = null;
  readonly #easy: BoardWindow | null;
  easyMode = false;
  #strings: TseStrings;
  #language: string;
  /** Panel of the 1024 x 768 design: how far it is moved out, when it last moved, until when it stays. */
  readonly #slide = { out: 0, open: true, moved: 0, until: -1 };

  constructor(ctx: PackContext, design: OldLayout) {
    const layout = asInImage(ctx.resources, design);
    this.#ctx = ctx;
    this.#layout = layout;
    this.#grid = readGrid(ctx.resources, layout);
    this.#scene = new Scene(ctx.canvasKit, ctx.requestRedraw);
    this.#plain = new BitmapFont(ctx.canvasKit, consoleFontData());
    this.#pictures = new PictureCache(ctx.canvasKit, ctx.resources);
    // The largest file holds the pages; Z170X has two small ones for boards of other classes.
    const pack = ctx.resources.packs.filter((p) => p.type === 'gigabyte-sheet').sort((a, b) => b.count - a.count)[0];
    for (const p of ctx.resources.pictures) if (p.packId === pack?.id) this.#ids.set(p.index, { id: p.id, origin: p.origin });
    if (!pack) {
      // The first theme driver is the board's own; the others are its alternatives.
      const theme = ctx.resources.packs.find((p) => p.type === 'gigabyte-theme');
      const own = ctx.resources.pictures.filter((p) => p.packId === theme?.id);
      const exact = new Map<number, number>();
      for (const [key, index] of Object.entries(theme?.meta ?? {})) {
        const n = /^res:([0-9A-F]{1,4})$/.exec(key)?.[1];
        if (n !== undefined && !exact.has(Number(index))) exact.set(Number(index), sheetNumber(Number.parseInt(n, 16)));
      }
      const numbers = exact.size > 0 ? exact : numbersOfTheme(own);
      for (const p of own) { const n = numbers.get(p.index); if (n !== undefined) this.#ids.set(n, { id: p.id, origin: exact.size > 0 ? p.origin : { tag: 'inferred', rule: 'gigabyte-theme-in-sheet-order' } }); }
    }
    const file = ctx.resources.fonts.find((f) => f.kind === 'gigabyte-font');
    this.#letters = file ? readSheetFont(file) : null;
    this.#curves = new FanCurves(this.#layout.look === 'uc' ? 7 : 5);
    this.#dialogs = this.#letters ? this.#makeDialogs() : null;
    this.#language = ctx.session.language;
    this.#strings = readTseStrings(ctx.session.model, this.#language);
    this.#extras = new SetupExtras(ctx, () => this.controller);
    const bar = readTabEntries(ctx.resources);
    this.controller = new SetupController(ctx, { pageFilter: this.#extras.pageFilter, keyMap: KEY_MAP, viewport: this.#grid.rows, popupViewport: 18, ...(layout.look === 'edge' ? { tabFilter: (tabs: TabInfo[]) => inTabOrder(tabs, bar, ctx.session.model, ctx.session.language) ?? inManualOrder(tabs) } : {}), texts: this.#texts(), onActivate: (row, c) => {
      const kind = row.kind === 'ref' && !row.target && !row.grayed ? windowOf(c.englishPrompt(row) ?? row.prompt) : null;
      return kind !== null ? this.#openWindow(kind) : this.#extras.activate(row, c);
    } });
    this.#panelForm = this.#findPanelForm();
    this.#easy = this.#letters ? this.#makeEasy() : null;
    this.#unsubscribe = ctx.hardware.subscribe(ctx.requestRedraw);
  }

  #makeEasy(): BoardWindow | null {
    const ctx = this.#ctx;
    const { look, colours, paper } = this.#layout;
    const kit: EasyKit = {
      session: ctx.session, hardware: ctx.hardware, size: ctx.size, settings: new HiddenSettings(ctx.session),
      board: (ctx.identity.board.value ?? '-').replace(/-CF$/i, ''), version: ctx.identity.biosVersion.value ?? '-',
      lift: (n) => Math.round(n * 0.83),
      go: (target) => this.#go(target),
      fanName: this.#fanName(), font: (n) => this.#font(n), picture: (n) => this.#picture(n),
      background: (p) => this.#background(p, false), frame: (p, f, r) => this.#frame(p, f, r), strip: (p, s, r) => this.#strip(p, s, r),
    };
    const actions = {
      set: (row: PageRow, value: unknown): void => {
        const r = ctx.session.setValue(row.key, value as never);
        if (!r.ok) this.controller.refuse(r.reason);
        else if (r.warning) this.controller.warn(r.warning);
        this.controller.refresh();
      },
      close: () => this.controller.confirmExit(),
      redraw: () => ctx.requestRedraw(),
    };
    if (look === 'edge') return this.#picture(0x0a02) ? new EdgeEasy(kit, actions) : null;
    if (look === 'classic') return this.#picture(0x0508) ? new ClassicEasy(kit, actions, { text: colours.text ?? 0xffffffff, heading: colours.heading === 0xffff6a00 ? 0xffffd800 : colours.heading, faint: colours.grayed }) : null;
    const pic = (n: number): Picture | null => this.#picture(n);
    const text = paper === undefined ? 0xffffffff : 0xff505050;
    const image = (p: Painter, n: number, r: Rect): void => { p.picture(pic(n), r.x, r.y, { width: r.width, height: r.height, filter: 'linear' }); };
    return pic(0x1500) ? new ModernEasy(kit, actions, {
      text, accent: colours.heading, faint: 0xff787878, grayed: 0xff505050, line: paper === undefined ? 0xff181818 : 0xffc8c8c8, field: 0xff505050,
      easy: { picture: pic(0x1500), x: 876 }, advanced: { normal: pic(0x0a00), hover: pic(0x0c00), x: 1249 },
      chip: (p, r, active) => image(p, active ? 0x1f02 : 0x1e02, r), button: (p, r, active) => image(p, active ? 0x5102 : 0x5002, r),
      toggle: { on: pic(0x5b02), off: pic(0x5a02) },
      icons: { help: pic(0x3d06), language: pic(0x3206), defaults: pic(0x3706), exit: pic(0x3606), favorites: pic(0x3406), search: pic(0x3c06), flash: pic(0x3306), memory: pic(0x3e06), fan: pic(0x3506), disk: pic(0x0b06) },
      corner: { art: pic(0x0106), drive: pic(0x0606), x3d: null }, smallFan: pic(0x3506), fanTitle: true,
    }) : null;
  }


  // ----- PackView

  draw(canvas: unknown, timeMs: number): void {
    this.#checkLanguage();
    this.#scene.frame(canvas, timeMs, (p) => {
      p.clear(this.#layout.paper ?? 0xff000000);
      if (!this.#letters) {
        p.text(this.#plain, "The setup's letters could not be read from this file.", 20, 40, 0xffffffff);
        p.region({ id: 'no-font', role: 'region', rect: { x: 0, y: 0, ...this.#ctx.size }, label: 'No letters in the file' });
        return;
      }
      if (this.#window) this.#window.draw(p, timeMs);
      else if (this.easyMode && this.#easy) this.#easy.draw(p, timeMs);
      else this.#page(p, timeMs);
      if (this.controller.overlay) this.#dialogs?.draw(p, this.controller.overlay, this.controller);
    });
  }

  #page(p: Painter, timeMs: number): void {
    this.#background(p);
    this.#tabs(p);
    this.#list(p);
    this.#buttons(p);
    this.#panel(p, timeMs);
    this.#help(p);
  }

  pointer(input: PointerInput): void { this.#scene.pointer(input); }

  key(input: KeyInput): boolean {
    const c = this.controller;
    if (this.#window && !c.overlay && input.key !== 'F12') return this.#window.key(input) || /^F\d+$/.test(input.key);
    const easy = this.#easyKey(input);
    if (easy !== null) return easy;
    if (!c.overlay && input.ctrl && input.key.toLowerCase() === 's' && this.#openWindow('spd')) return true;
    if (input.key === 'Alt' && this.#layout.panel.closed !== undefined) { this.#togglePanel(); return true; }
    if (!c.overlay && !input.ctrl && !input.alt && !input.shift) {
      if ((input.key === 'F6' && this.#openWindow('fan')) || (input.key === 'F8' && this.#openWindow('flash'))) return true;
      if (input.key === 'Insert' && this.#extras.toggleFavourite()) return true;
      if (input.key === 'F11' && this.#extras.openFavourites()) return true;
      if (input.key === 'F9' && this.#extras.openNamed(/^system info\.?$/i)) return true;
      if (input.key === 'F3') { this.#extras.profiles('save', findText(this.#ctx.session, /^Save Profiles$/)?.text ?? 'Save Profiles'); return true; }
      if (input.key === 'F4') { this.#extras.profiles('load', findText(this.#ctx.session, /^Load Profiles$/)?.text ?? 'Load Profiles'); return true; }
      const other = input.key === 'F6' ? this.#fanName() : NOT_DRAWN[input.key];
      if (other !== undefined) { this.#ctx.request(notDrawn(other)); return true; }
      const tab = /^F\d+$/.test(input.key) ? c.tabs.findIndex((t) => t.title.includes(`(${input.key})`)) : -1;
      if (tab >= 0) { c.selectTab(tab); return true; }
    }
    return c.key(input);
  }

  regions(): ReturnType<Scene['regions']> { return this.#scene.regions(); }
  masks(): Rect[] { return this.#scene.masks(); }
  cursor(): 'default' | 'pointer' | 'text' | 'none' { return this.#scene.cursor(); }

  dispose(): void {
    this.#unsubscribe();
    this.controller.dispose();
    this.#scene.dispose();
    this.#plain.dispose();
    this.#pictures.dispose();
    for (const f of this.#fonts.values()) f.font.dispose();
  }

  // ----- windows

  #go(target: EasyTarget): void {
    const press = (key: string): void => { this.key({ key, shift: false, ctrl: false, alt: false }); };
    switch (target) {
      case 'fan': case 'flash': case 'spd': if (!this.#openWindow(target)) this.#ctx.request(notDrawn(target === 'fan' ? 'Smart Fan' : 'SPD Info')); break;
      case 'advanced': this.easyMode = false; break;
      case 'help': this.controller.run('help'); break;
      case 'defaults': press('F7'); break;
      case 'exit': press('F10'); break;
      case 'search': this.controller.run('search'); break;
      case 'language': this.#extras.chooseLanguage('System Language'); break;
      case 'favorites': press('F11'); break;
      case 'ezoc': if (this.#extras.openNamed(/^ez oc$/i)) this.easyMode = false; break;
    }
    this.#ctx.requestRedraw();
  }

  /** Keys while Easy Mode is in front. Null when the page below takes the key. */
  #easyKey(input: KeyInput): boolean | null {
    const plain = !input.ctrl && !input.alt && !input.shift;
    if (this.controller.overlay) return null;
    if (plain && input.key === 'F2' && this.#easy) { this.easyMode = !this.easyMode; this.#ctx.requestRedraw(); return true; }
    if (!this.easyMode || !this.#easy) return null;
    if (input.alt && input.key.toLowerCase() === 'f') { this.controller.run('search'); return true; }
    if (plain && input.key === 'F11') { if (this.#extras.openFavourites()) this.easyMode = false; return true; }
    if (/^F\d+$/.test(input.key) || input.ctrl) return null;
    return this.#easy.key(input) || true;
  }

  /** False when this design or this image has no such window. */
  #openWindow(kind: 'fan' | 'spd' | 'flash'): boolean {
    const { session, hardware, identity, size } = this.#ctx;
    const layout = this.#layout;
    if (!this.#letters) return false;
    const kit: ClassicKit = {
      session, hardware, size, font: (n) => this.#font(n), picture: (n) => this.#picture(n), frame: (p, f, r) => this.#frame(p, f, r), strip: (p, s, r) => this.#strip(p, s, r),
      page: (p, title) => { this.#background(p, false); this.#title(p, title); if (layout.look !== 'edge') this.#back(p, true); }, ...this.#units(),
      ...(layout.look === 'edge' ? { buttons: [0x0404, 0x0504] as const } : {}),
    };
    const actions = {
      set: (row: PageRow, value: unknown): void => {
        const r = session.setValue(row.key, value as never);
        if (!r.ok) this.controller.refuse(r.reason);
        else if (r.warning) this.controller.warn(r.warning);
      },
      close: () => { this.#window = null; this.#ctx.requestRedraw(); },
      redraw: () => this.#ctx.requestRedraw(),
    };
    const named = (re: RegExp, other: string): string => findText(session, re)?.text ?? other;
    const about: FlashTexts = {
      file: flashFileName(identity), model: (identity.board.value ?? '-').replace(/-CF$/i, ''), version: identity.biosVersion.value ?? '-', date: flashDate(identity),
      chip: layout.look === 'uc' ? 'Intel SAF mode 32MB' : 'MXIC 25L12873F 16MB',
    };
    const reboot = (): void => this.#ctx.request({ type: 'reset', saved: false });
    if (layout.look === 'uc') {
      const modern: ModernKit = {
        session, hardware, size, font: (n) => this.#font(n), look: ucLook((n) => this.#picture(n), (p, s, r) => this.#strip(p, s, r), (n) => this.#font(n)),
        page: (p, title) => {
          this.#background(p, false);
          p.picture(this.#picture(0x0503), 710, 29);
          const f = this.#font(28);
          p.text(f.font, title, 929 - (f.measure(title) >> 1), 54 - (f.line >> 1) + f.baseline, 0xff202020);
          p.region({ id: 'window-title', role: 'text', rect: { x: 710, y: 29, width: 443, height: 48 }, label: title });
        },
      };
      if (kind === 'fan') {
        const forms = readFanForms(session);
        if (!forms) return false;
        this.#window = new ModernFanWindow(modern, actions, forms, this.#curves, this.#fanName(), (name) => this.#ctx.request(notDrawn(name)));
      } else if (kind === 'spd') {
        if (!readSpd(session, hardware.get(), 0)) return false;
        this.#window = new ModernSpdWindow(modern, actions, named(/^SPD Info$/i, 'SPD Info'), (p) => this.#page(p, 0));
      } else this.#window = new ModernFlashWindow(modern, actions, 'Q-Flash', about, reboot);
      this.#ctx.requestRedraw();
      return true;
    }
    if (kind === 'fan') {
      const forms = readFanForms(session);
      if (!forms) return false;
      this.#window = new ClassicFanWindow(kit, actions, forms, this.#curves, this.#fanName());
    } else if (kind === 'spd') {
      if (!readSpd(session, hardware.get(), 0)) return false;
      this.#window = new ClassicSpdWindow(kit, actions, named(/^SPD Info$/i, 'SPD Info'), (p) => this.#page(p, 0));
    } else if (layout.look === 'edge') this.#window = new EdgeFlashWindow({ ...kit, art: (n) => this.#art(n) }, actions, named(/^Q-Flash$/i, 'Q-Flash'), about, reboot);
    else this.#window = new ClassicFlashWindow(kit, actions, named(/^Q-Flash$/i, 'Q-Flash'), about, reboot);
    this.#ctx.requestRedraw();
    return true;
  }

  /** The large pictures of Q-Flash are a sheet of their own. */
  #art(number: number): Picture | null {
    const pic = this.#ctx.resources.pictures.find((x) => x.index === number && x.packId.includes('5F9BEDF1-'));
    return pic ? this.#pictures.get(pic.id) : null;
  }

  #units(): Pick<ClassicKit, 'x' | 'y' | 'l'> {
    const { width, height } = this.#layout;
    return { x: (v) => Math.trunc((v * width) / 1024), y: (v) => Math.trunc((v * height) / 576), l: (v) => Math.trunc((v * height) / 768) };
  }

  /** The name of a window stands where the first tab of a page is. */
  #title(p: Painter, title: string): void {
    const l = this.#layout.tabs;
    const f = this.#font(l.font);
    const pic = this.#picture(l.normal);
    const lineY = l.y + l.height - (pic?.height ?? 0);
    if (pic) p.picture(pic, l.x + middle(l.width, pic.width), lineY);
    p.text(f.font, title, l.x + middle(l.width, f.measure(title)), lineY + 2 - f.line + f.baseline, 0xffffffff);
    p.region({ id: 'window-title', role: 'text', rect: { x: l.x, y: l.y, width: l.width, height: l.height }, label: title });
  }

  // ----- pictures, letters, texts

  #picture(number: number): Picture | null {
    const known = this.#ids.get(number);
    return known ? this.#pictures.get(known.id) : null;
  }

  #font(size: number): OldFont {
    let f = this.#fonts.get(size);
    if (!f) this.#fonts.set(size, f = makeOldFont(this.#ctx.canvasKit, 'gigabyte-old', this.#letters!, size, this.#layout.look !== 'edge' && this.#layout.width * 11 < this.#layout.height * 16));
    return f;
  }

  #checkLanguage(): void {
    if (this.#ctx.session.language === this.#language) return;
    this.#language = this.#ctx.session.language;
    this.#strings = readTseStrings(this.#ctx.session.model, this.#language);
    Object.assign(this.controller.texts, this.#texts());
  }

  #texts(): Partial<SetupTexts> {
    return { ...this.#strings.texts, helpText: this.#strings.helpText };
  }

  /** A text by its number in the string table the main menus use. */
  #byNumber(id: number | RegExp): { text: string; origin: Origin } | null {
    if (typeof id !== 'number') return findText(this.#ctx.session, id);
    const { model } = this.#ctx.session;
    const tableId = model.formSets.find((s) => s.id === model.rootMenu[0]?.formSetId)?.stringTableId;
    const table = model.stringTables.find((s) => s.id === tableId);
    const name = Object.keys(table?.languages ?? {}).find((l) => /^en/i.test(l));
    const text = table?.languages[this.#language]?.[id] || (name ? table?.languages[name]?.[id] : undefined);
    return table && text ? { text, origin: table.origin } : null;
  }

  #fanName(): string {
    return this.#fanText()?.text ?? 'Smart Fan';
  }

  #fanText(): { text: string; origin: Origin } | null {
    // Files with both names are of boards made for DDR5. The code of the B850 AORUS ELITE WIFI7 asks for "Smart Fan 6".
    const six = this.#ctx.hardware.get().memory.generation === 'DDR5' ? findText(this.#ctx.session, /^Smart Fan 6$/) : null;
    if (six) return six;
    const fan = this.#layout.buttons.list.find((b) => b.id === 'fan');
    const found = fan && typeof fan.text !== 'string' ? this.#byNumber(fan.text) : null;
    return found && /fan/i.test(found.text) ? found : findText(this.#ctx.session, /^Smart Fan \d$/);
  }

  // ----- frame pieces

  #strip(p: Painter, s: Strip, r: Rect): void {
    const [left, centre, right] = s.map((n) => this.#picture(n));
    if (!left || !centre || !right) return;
    const lw = Math.min(left.width, r.width >> 1);
    const rw = Math.min(right.width, r.width - lw);
    p.picture(left, r.x, r.y, { width: lw, height: r.height });
    p.picture(centre, r.x + lw, r.y, { width: r.width - lw - rw, height: r.height });
    p.picture(right, r.x + r.width - rw, r.y, { width: rw, height: r.height });
  }

  #frame(p: Painter, f: Frame, r: Rect): void {
    const [tl, t, tr, l, c, rt, bl, b, br] = f.map((n) => this.#picture(n));
    if (!tl || !t || !tr || !l || !c || !rt || !bl || !b || !br) return;
    const right = r.x + r.width;
    const bottom = r.y + r.height;
    p.tile(c, { x: r.x + tl.width, y: r.y + tl.height, width: r.width - tl.width - tr.width, height: r.height - tl.height - bl.height });
    p.tile(t, { x: r.x + tl.width, y: r.y, width: r.width - tl.width - tr.width, height: t.height });
    p.tile(b, { x: r.x + bl.width, y: bottom - b.height, width: r.width - bl.width - br.width, height: b.height });
    p.tile(l, { x: r.x, y: r.y + tl.height, width: l.width, height: r.height - tl.height - bl.height });
    p.tile(rt, { x: right - rt.width, y: r.y + tr.height, width: rt.width, height: r.height - tr.height - br.height });
    p.picture(tl, r.x, r.y);
    p.picture(tr, right - tr.width, r.y);
    p.picture(bl, r.x, bottom - bl.height);
    p.picture(br, right - br.width, bottom - br.height);
  }

  #background(p: Painter, page = true): void {
    const l = this.#layout;
    for (const b of l.backdrop) {
      if (b.page && !page) continue;
      p.clip(b.rect, () => {
        const pic = this.#picture(b.picture);
        if (b.natural) p.picture(pic, b.rect.x, b.rect.y);
        else p.picture(pic, b.rect.x, b.rect.y, { width: b.rect.width, height: b.rect.height, filter: 'linear' });
      });
    }
    p.region({ id: 'screen', role: 'picture', rect: { x: 0, y: 0, ...this.#ctx.size }, ...withOrigin(this.#ids.get(l.backdrop[0]?.picture ?? 0)?.origin) }, { click: (button) => this.#right(button) });
    const logo = this.#picture(l.logo.picture);
    if (logo) {
      const r = l.logo.rect === 'top' ? { x: middle(l.width, logo.width), y: 0, width: logo.width, height: logo.height } : l.logo.rect;
      p.picture(logo, r.x, r.y, { width: r.width, height: r.height, filter: 'linear' });
      p.region({ id: 'logo', role: 'picture', rect: r, origin: logo.ref.origin });
    }
    this.#clock(p, page);
  }

  #clock(p: Painter, page: boolean): void {
    const l = this.#layout.clock;
    const small = this.#font(l.date);
    const large = this.#font(l.time);
    const now = new Date(this.#ctx.hardware.get().clockMs);
    const day = `${two(now.getUTCMonth() + 1)}/${two(now.getUTCDate())}/${now.getUTCFullYear()}`;
    const week = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'][now.getUTCDay()]!;
    const time = `${two(now.getUTCHours())}:${two(now.getUTCMinutes())}`;
    const lines = [day, week];
    const top = middle(l.height, lines.length * small.line);
    const width = Math.max(...lines.map((x) => small.measure(x)));
    lines.forEach((x, i) => p.text(small.font, x, l.x - 4 - small.measure(x), top + i * small.line + small.baseline, 0xffffffff));
    p.text(large.font, time, l.x, top + large.baseline, 0xffffffff);
    const rect = { x: l.x - 4 - width, y: top, width: width + 4 + large.measure(time), height: Math.max(lines.length * small.line, large.line) };
    p.region({ id: 'clock', role: 'text', rect, label: 'Date and time', origin: { tag: 'simulated' } });
    p.mask(rect);
    const gear = l.gear === undefined || !page ? null : this.#picture(l.gear);
    if (gear) p.picture(gear, rect.x + rect.width + 2, rect.y);
  }

  #tabs(p: Painter): void {
    const c = this.controller;
    const l = this.#layout.tabs;
    const f = this.#font(l.font);
    const count = c.tabs.length;
    const step = l.step ?? (l.width + (count > 1 ? Math.trunc(((l.room ?? 0) - count * l.width) / (count - 1)) : 0));
    c.tabs.forEach((tab, i) => {
      const title = plainText(tab.title);
      const r = { x: l.x + i * step, y: l.y, width: l.width, height: l.height };
      const active = i === c.tabBar.index;
      const hover = !active && p.hovered(`tab:${i}`);
      const pic = this.#picture(active ? l.active : hover ? l.hover : l.normal);
      const colour = active ? l.activeText : hover ? l.hoverText : l.text;
      const text = cutText(title, f.font, r.width);
      const w = f.measure(text);
      if (l.picture === 'behind') {
        p.picture(pic, r.x, r.y);
        const icon = l.icons?.[i] === undefined ? null : this.#picture(l.icons[i]! + (hover ? 0x6400 : 0)) ?? this.#picture(l.icons[i]!);
        const gap = icon ? icon.width + 6 : 0;
        const x = r.x + middle(r.width, w + gap);
        if (icon) p.picture(icon, x, r.y + middle(r.height, icon.height));
        p.text(f.font, text, x + gap, r.y + middle(r.height, f.line) + f.baseline, colour);
      } else {
        const lineY = r.y + r.height - (pic?.height ?? 0);
        if (pic) p.picture(pic, r.x + middle(r.width, pic.width), lineY);
        p.text(f.font, text, r.x + middle(r.width, w), lineY + 2 - f.line + f.baseline, colour);
      }
      p.region({ id: `tab:${i}`, role: 'tab', rect: r, label: title, origin: tab.origin, focused: active }, {
        click: (button) => { if (button === 0) c.selectTab(i); else this.#right(button); }, cursor: 'pointer',
      });
    });
  }

  // ----- item list

  #x(column: number): number { return Math.trunc(column * this.#grid.columnWidth * this.#layout.grid.scaleX) + this.#grid.left; }
  #y(row: number): number { return Math.trunc(row * this.#grid.rowHeight * this.#layout.grid.scaleY) + this.#grid.top; }

  #list(p: Painter): void {
    const c = this.controller;
    const l = this.#layout;
    const f = this.#font(Math.trunc(this.#grid.font * l.grid.scaleY));
    if (l.list.frame) this.#frame(p, l.list.frame.pictures, l.list.frame.rect);
    p.region({ id: 'menu', role: 'region', rect: l.list.rect, label: plainText(c.page?.title ?? ''), ...withOrigin(this.#grid.origin) }, {
      wheel: (delta) => { c.list.scrollBy(Math.sign(delta) * 3); }, click: (button) => this.#right(button),
    });
    if (l.heads && c.ref?.formId === l.heads.form) {
      l.heads.texts.forEach((text, i) => p.text(f.font, text, this.#x(this.#grid.columns[3 + i] ?? 0), l.heads!.y + f.baseline, l.colours.heading));
    }
    if (l.list.stripes) {
      for (let i = 0; i < this.#grid.rows; i++) {
        const row = this.#grid.first + i;
        const y = this.#y(row);
        p.rect({ x: l.list.rect.x, y, width: l.list.rect.width, height: this.#y(row + 1) - y }, row % 2 ? l.list.stripes.odd : l.list.stripes.even);
      }
    }
    for (const { index, top } of c.list.visible()) {
      const row = c.rows[index];
      const y = this.#y(this.#grid.first + top);
      if (row) this.#row(p, f, row, index, { x: l.list.rect.x, y, width: l.list.rect.width, height: this.#y(this.#grid.first + top + 1) - y });
    }
    if (c.list.total() > c.list.options.viewport) this.#scrollBar(p);
  }

  #row(p: Painter, f: OldFont, row: PageRow, index: number, r: Rect): void {
    const c = this.controller;
    const l = this.#layout;
    const [mark, label, valueAt] = [this.#x(this.#grid.columns[0]!), this.#x(this.#grid.columns[1]!), this.#x(this.#grid.columns[2]!)];
    const focused = index === c.list.index && row.selectable;
    if (focused) {
      const x = l.highlight.left ?? mark - 8;
      this.#strip(p, l.highlight.pictures, { x, y: r.y - l.highlight.raise, width: l.highlight.right - x, height: r.height });
    }
    const colour = row.grayed || !row.visible ? l.colours.grayed : row.kind === 'subtitle' ? l.colours.heading : focused ? l.colours.selected : l.colours.text ?? 0xffffffff;
    if (row.kind === 'ref' && row.prompt.trim() !== '' && !c.opensNothing(row)) {
      const marker = this.#picture(l.marker);
      if (marker) p.picture(marker, mark, r.y + middle(r.height, marker.height));
    }
    const act = {
      click: (button: number): void => {
        if (button !== 0) { this.#right(button); return; }
        if (!row.selectable) return;
        c.focus(index);
        if (this.#clicks.hit(row.key)) c.activate(row);
      },
    };
    p.region({ id: `row:${row.key}`, role: 'row', rect: r, label: plainText(row.prompt), rowKey: row.key, origin: row.origin, focused }, act);
    const value = this.#value(row);
    const o = c.overlay;
    const edited = o?.kind === 'number' && o.row.key === row.key ? o.input.text : null;
    const end = r.x + r.width;
    const write = (text: string, x: number, right: number, argb: number): void => {
      p.clip({ x, y: r.y - 2, width: Math.max(0, right - x), height: r.height + 4 }, () => p.text(f.font, text, x, r.y + middle(r.height, f.line) + f.baseline, argb));
    };
    if (row.prompt !== '') write(plainText(row.prompt).replaceAll('\n', ' '), label, value === '' && edited === null ? end : valueAt - 4, colour);
    if (value === '' && edited === null) return;
    const next = this.#x(this.#grid.columns[3]!) - 4;
    const shown = edited ?? value;
    const box = { x: valueAt, y: r.y, width: next - valueAt, height: r.height };
    if (edited !== null) p.rect(box, 0xff404040);
    write(shown, valueAt, end, edited === null ? colour : l.colours.edit);
    p.region({ id: `value:${row.key}`, role: 'value', rect: { ...box, width: Math.max(box.width, Math.min(f.measure(shown), end - valueAt)) }, label: shown, rowKey: row.key, origin: row.valueOrigin }, act);
    if (row.kind === 'date' || row.kind === 'time') p.mask(box);
  }

  #value(row: PageRow): string {
    const v = row.value;
    const c = this.controller;
    if ((row.kind === 'date' || row.kind === 'time') && Array.isArray(v) && v.length >= 3) {
      const parts = row.key === c.focused?.key && c.dateTime ? c.dateTime.parts : v;
      return row.kind === 'date' ? `[${two(parts[1])}/${two(parts[2])}/${String(parts[0]).padStart(4, '0')}]` : `[${two(parts[0])}:${two(parts[1])}:${two(parts[2])}]`;
    }
    if (row.kind === 'checkbox' && typeof v === 'boolean') return v ? this.#strings.enabled : this.#strings.disabled;
    if (row.kind === 'numeric' && row.valueText === '' && typeof v === 'number') return formatNumber(v, row.question?.radix ?? 'dec');
    if (row.kind === 'orderedList' && Array.isArray(v)) return v.map((x) => row.options?.find((o) => o.value === x)?.text ?? String(x)).join(', ');
    return plainText(row.valueText).replaceAll('\n', ' ');
  }

  #scrollBar(p: Painter): void {
    const { list } = this.controller;
    const l = this.#layout.scroll;
    const r = l.rect;
    const view = list.options.viewport;
    p.rect(r, l.track);
    if (l.caps) {
      p.rect({ x: r.x, y: r.y, width: r.width, height: l.caps.height }, l.caps.colour);
      p.rect({ x: r.x, y: r.y + r.height - l.caps.height, width: r.width, height: l.caps.height }, l.caps.colour);
    }
    const track = { start: r.y + (l.caps?.height ?? 0) + l.inset, length: r.height - 2 * ((l.caps?.height ?? 0) + l.inset) };
    const thumb = scrollThumb(track, list.total(), view, list.scroll, 24);
    p.rect({ x: r.x + l.inset, y: thumb.start, width: r.width - 2 * l.inset, height: thumb.length }, l.thumb);
    p.region({ id: 'scroll-bar', role: 'region', rect: r, label: 'Scroll bar', ...(l.proven ? {} : { origin: SCROLL_BAR }) }, {
      press: (_button, _x, y) => { if (y < thumb.start) list.scrollBy(-view); else if (y >= thumb.start + thumb.length) list.scrollBy(view); },
      drag: (_x, y) => { list.scrollTo(scrollFromThumb(track, thumb.length, list.total(), view, y - (thumb.length >> 1))); },
    });
  }

  // ----- help, panel, buttons

  #help(p: Painter): void {
    const l = this.#layout.help;
    // With its own window the help only shows on request (F1), which the controller handles.
    if (l.box) return;
    const f = this.#font(l.font);
    const text = plainText(this.controller.focused?.help ?? '');
    if (text === '') return;
    const inset = { x: this.#grid.columnWidth, y: this.#grid.columnWidth >> 2 };
    p.clip(l.rect, () => {
      wrapText(text, f.font, l.rect.width - 2 * inset.x).forEach((t, i) => p.text(f.font, t.text, l.rect.x + inset.x, l.rect.y + inset.y + i * f.line + f.baseline, l.colour ?? 0xffffffff));
    });
    p.region({ id: 'help', role: 'help', rect: l.rect, label: text });
  }

  /** The form is named in the code of the 400 series and later. Before, it is recognised by its headings and its clock rows. */
  #findPanelForm(): { formSetId: string; formId: number; origin: Origin } | null {
    const { resources, session } = this.#ctx;
    const named = resources.geometry.find((g) => g.page === 'gigabyte/info-panel' && g.property === 'form');
    for (const s of session.model.formSets) {
      if (s.guid !== MAIN_FORM_SET) continue;
      if (named) {
        if (s.forms.some((f) => f.formId === named.value)) return { formSetId: s.id, formId: named.value, origin: named.origin };
        continue;
      }
      const table = session.model.stringTables.find((t) => t.id === s.stringTableId);
      const english = table?.languages[Object.keys(table.languages).find((l) => /^en/i.test(l)) ?? ''] ?? {};
      const is = (id: number, text: string): boolean => (english[id] ?? '').trim() === text;
      const form = s.forms.find((f) => f.items.length < 40
        && ['CPU', 'Memory', 'Voltage'].every((t) => f.items.some((i) => i.kind === 'subtitle' && is(i.promptId, t)))
        && f.items.some((i) => i.kind === 'text' && is(i.promptId, 'BCLK')));
      if (form) return { formSetId: s.id, formId: form.formId, origin: { tag: 'inferred', rule: 'gigabyte-panel-form-by-headings' } };
    }
    return null;
  }

  #togglePanel(open = !this.#slide.open): void {
    this.#slide.open = open;
    this.#slide.until = -1;
    this.#ctx.requestRedraw();
  }

  #panel(p: Painter, timeMs: number): void {
    const l = this.#layout.panel;
    const form = this.#panelForm;
    if (!form) return;
    const rect = { ...l.rect };
    if (l.closed !== undefined) {
      const s = this.#slide;
      const target = s.open ? 0 : l.rect.width - l.closed;
      if (s.until < 0) s.until = timeMs + SLIDE.stay;
      if (s.out !== target && timeMs - s.moved >= SLIDE.every) {
        s.moved = timeMs;
        s.out = s.open ? Math.max(target, s.out - SLIDE.step) : Math.min(target, s.out + SLIDE.step);
      } else if (s.open && timeMs >= s.until && !p.hovered('info-panel')) s.open = false;
      if (s.out !== target || s.open) this.#ctx.requestRedraw();
      rect.x += s.out;
    }
    if (l.picture !== undefined) p.picture(this.#picture(l.picture), rect.x, rect.y, { width: rect.width, height: rect.height, filter: 'linear' });
    p.region({ id: 'info-panel', role: 'region', rect, label: 'Information panel', origin: form.origin }, {
      click: (button) => { if (button === 0 && l.closed !== undefined) this.#togglePanel(); else this.#right(button); },
    });
    p.clip(rect, () => this.#cards(p, rect, this.#ctx.session.page(form).rows));
  }

  #cards(p: Painter, panel: Rect, rows: PageRow[]): void {
    const l = this.#layout.panel;
    const [head, name, value] = [this.#font(l.headFont), this.#font(l.labelFont), this.#font(l.valueFont)];
    let y = l.top;
    let second = false;
    for (const row of rows) {
      if (!row.visible || row.grayed || (row.kind !== 'text' && row.kind !== 'subtitle')) continue;
      const title = plainText(row.prompt).trim();
      if (row.kind === 'subtitle') {
        if (second) y += l.rowStep;
        second = false;
        const rect = { x: panel.x + l.x, y: panel.y + y, width: l.pairStep * 2, height: l.headStep - 2 };
        if (title === '') p.picture(this.#picture(l.line), rect.x + 4, rect.y + (rect.height >> 1), { width: rect.width - 8, height: 1 });
        else p.text(head.font, title, rect.x, rect.y + l.headY + head.baseline, l.headColour);
        p.region({ id: `panel:${row.key}`, role: 'text', rect, label: title, rowKey: row.key, origin: row.origin });
        y += l.headStep;
        continue;
      }
      const rect = { x: panel.x + l.x + (second ? l.pairStep : 0), y: panel.y + y, width: l.width, height: l.rowStep - 2 };
      const text = plainText(row.valueText).trim();
      p.clip(rect, () => {
        p.text(name.font, title, rect.x, rect.y + l.labelY + name.baseline, l.labelColour);
        p.text(value.font, text.replace('|', ' '), rect.x, rect.y + l.valueY + value.baseline, l.valueColour ?? 0xffffffff);
      });
      p.region({ id: `panel:${row.key}`, role: 'value', rect, label: `${title}: ${text}`, rowKey: row.key, origin: row.valueOrigin });
      if (row.valueOrigin.tag === 'simulated') p.mask({ ...rect, y: rect.y + l.valueY, height: rect.height - l.valueY });
      if (second) y += l.rowStep;
      second = !second;
    }
  }

  #buttonBack(p: Painter, rect: Rect, active: boolean): void {
    const l = this.#layout.buttons;
    const pic = this.#picture(active ? l.active : l.picture);
    if (pic && pic.width > 2 * l.ends) p.ninePatch(pic, rect, { left: l.ends, top: 0, right: l.ends, bottom: 0 }, { filter: 'linear' });
    else p.picture(pic, rect.x, rect.y, { width: rect.width, height: rect.height, filter: 'linear' });
  }

  #buttons(p: Painter): void {
    const l = this.#layout.buttons;
    const press = (key: string) => (b: number): void => { if (b === 0) this.key({ key, shift: false, ctrl: false, alt: false }); else this.#right(b); };
    for (const b of l.list) {
      const text = typeof b.text === 'string' ? { text: b.text, origin: undefined } : b.id === 'fan' && l.list.some((x) => x.suffix === ' [F6]') ? this.#fanText() : this.#byNumber(b.text);
      if (!text) continue;
      const f = this.#font(l.font);
      const hover = p.hovered(`button:${b.id}`);
      this.#buttonBack(p, b.rect, hover);
      const icon = b.icon === undefined ? null : this.#picture(b.icon);
      const label = `${text.text}${b.suffix}`;
      const gap = icon ? icon.width + (label === '' ? 0 : 6) : 0;
      const shown = cutText(label, f.font, b.rect.width - gap - 8);
      const x = b.rect.x + middle(b.rect.width, f.measure(shown) + gap);
      if (icon) p.picture(icon, x, b.rect.y + middle(b.rect.height, icon.height));
      p.text(f.font, shown, x + gap, b.rect.y + middle(b.rect.height, f.line) + f.baseline, 0xffffffff);
      p.region({ id: `button:${b.id}`, role: 'button', rect: b.rect, label: label || b.id, ...withOrigin(text.origin) }, { click: press(b.key), cursor: 'pointer' });
    }
    this.#back(p, this.controller.depth > 0);
  }

  #back(p: Painter, shown: boolean): void {
    if (!shown) return;
    const { back } = this.#layout;
    const f = this.#font(Math.trunc(this.#grid.font * this.#layout.grid.scaleY));
    const pic = this.#picture(back.picture);
    const text = this.#byNumber(back.text);
    const x = back.rect.x + 8;
    if (pic) p.picture(pic, x, back.rect.y + middle(back.rect.height, pic.height));
    p.text(f.font, text?.text ?? '', x + (pic ? pic.width + 6 : 0), back.rect.y + middle(back.rect.height, f.line) + f.baseline, p.hovered('back') ? 0xffff6a00 : 0xffffffff);
    p.region({ id: 'back', role: 'button', rect: back.rect, label: text?.text ?? 'Back', ...withOrigin(text?.origin) }, { click: (b) => { if (b === 0) this.key({ key: 'Escape', shift: false, ctrl: false, alt: false }); else this.#right(b); }, cursor: 'pointer' });
  }

  #makeDialogs(): Dialogs {
    const l = this.#layout;
    const f = this.#font(l.dialog.font);
    const side = l.dialog.side;
    const units = this.#units();
    const own = l.look === 'classic' && this.#picture(0x010e) !== null;
    const room = dialogRoom(units);
    return new Dialogs({
      font: f.font, baseline: f.baseline, line: f.line, measure: f.measure, text: 0xffffffff, selectedText: 0xffffffff,
      back: 0xff000000, frame: 0xff606060, accent: 0xffff6a00, grayed: l.colours.grayed, selected: 0xffc05000,
      editText: 0xffffffff, editFill: 0xff404040, item: l.dialog.item, scale: l.width / 1920, origin: DIALOG,
      window: own ? {
        side: room.left, right: room.right, header: room.top - f.line, bottom: room.bottom,
        draw: (p, r, title) => {
          const x = classicDialog(p, { ...units, font: (n) => this.#font(n), picture: (n) => this.#picture(n) }, r, title);
          p.picture(this.#picture(p.hovered('dialog-close') ? 0x1f0e : 0x1e0e), x.x, x.y, { width: x.width, height: x.height, filter: 'linear' });
          p.region({ id: 'dialog-close', role: 'button', rect: x, label: 'Close' }, { click: () => this.controller.cancel(), cursor: 'pointer' });
        },
      } : {
        side, header: 24 + l.dialog.edge, bottom: 30 + l.dialog.edge,
        draw: (p, r, title) => {
          const inner = l.dialog.edge + 4;
          p.rect({ x: r.x + inner, y: r.y + inner, width: r.width - 2 * inner, height: r.height - 2 * inner }, 0xff000000);
          this.#frame(p, l.dialog.frame, r);
          p.text(f.font, title, r.x + middle(r.width, f.measure(title)), r.y + l.dialog.edge + 14 + f.baseline, 0xffff6a00);
        },
      },
      highlight: (p, r) => this.#strip(p, l.highlight.pictures, { ...r, y: r.y - l.highlight.raise }),
      button: (p, r, label, focused) => {
        if (own) this.#strip(p, focused ? [0x170e, 0x180e, 0x190e] : [0x140e, 0x150e, 0x160e], r);
        else this.#buttonBack(p, r, focused);
        p.text(f.font, label, r.x + middle(r.width, f.measure(label)), r.y + middle(r.height, f.line) + f.baseline, focused ? l.look === 'uc' ? 0xffffffff : 0xffffd800 : 0xffffffff);
      },
    }, this.#ctx.size);
  }

  #right(button: number): void {
    if (button !== 2) return;
    if (this.#window) this.#window.key({ key: 'Escape', shift: false, ctrl: false, alt: false });
    else this.controller.run('back');
  }
}
