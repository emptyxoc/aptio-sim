import type { HardwareState, KeyInput, Origin, PackContext, PackView, PageRow, PointerInput, Rect } from '@aptio/contracts';
import type { Painter, Picture, SetupTexts } from '@aptio/renderer';
import { BitmapFont, DoubleClick, OptionPopup, PictureCache, Scene, SetupController, cutText, formatNumber, plainText, scrollFromThumb, scrollThumb, weekday, wrapText } from '@aptio/renderer';
import type { TseStrings } from '../ami-text/strings.ts';
import { legendKeys, readTseStrings } from '../ami-text/strings.ts';
import { setupFont } from '../ami-text/view.ts';
import { KEY_MAP, notDrawn } from '../gigabyte/profile.ts';
import { makeOldFont, readSheetFont } from '../gigabyte-old/font.ts';
import type { OldFont } from '../gigabyte-old/font.ts';
import { flashDate, flashFileName } from '../gigabyte-windows/flash.ts';
import { findText } from '../gigabyte-windows/model.ts';
import { Dialogs } from '../shared/dialogs.ts';
import { SetupExtras } from '../shared/extras.ts';
import { BOARD3D_PICTURES, Board3dPage } from './board3d.ts';
import { SkinFlashWindow } from './flash.ts';
import type { Area, Skin } from './skin.ts';
import { BUTTON, CELL, PART, PLACE, TEXT_TOP } from './skin.ts';

const WHITE = 0xffffffff;
const DIALOG: Origin = { tag: 'inferred', rule: 'gigabyte-skin-dialog-size-not-read' };
const NOW: Origin = { tag: 'simulated', rule: 'gigabyte-skin-current-value' };
const SIX_TABS: Origin = { tag: 'inferred', rule: 'gigabyte-skin-tabs-without-chipset-and-security' };
/** The first and the last tab are one cell wider than the others. */
const TAB = { width: 21, height: 100, count: 6 };
/** Lines of the F9 window: labels of the Setup driver and what stands beside them. */
export const ABOUT: [RegExp, (ctx: PackContext) => string | null][] = [
  [/^(?:M\/B|Model Name)$/, ({ identity }) => identity.board.value ?? null],
  [/^BIOS Version$/, ({ identity }) => identity.biosVersion.value ?? null],
  [/^BIOS Date$/, ({ identity }) => flashDate(identity)],
  [/^(?:CPU Name|Processor Type)$/, ({ hardware }) => hardware.get().cpu.model],
  [/^Total Memory(?: Size)?$/, ({ hardware }) => `${hardware.get().memory.slots.reduce((n, d) => n + (d.populated ? d.capacityMB : 0), 0)}MB`],
  [/^LAN MAC Address$/, () => '00-00-00-00-00-00'],
];

const x = (column: number): number => column * CELL.width;
const y = (row: number): number => row * CELL.height + CELL.top;
const box = (column: number, row: number, columns: number, rows: number): Rect => ({ x: x(column), y: y(row), width: x(columns), height: rows * CELL.height });
/** What the board prints between a setting and its button: the value in use now. Wording and places as on F12 pictures. */
const CURRENT: [RegExp, (h: HardwareState) => string | null][] = [
  [/^CPU\/PCIe Base Clock$/, (h) => `${h.cpu.bclkMHz.toFixed(2)}MHz`],
  [/^CPU Clock Ratio$/, (h) => String(h.cpu.currentRatio)],
  [/^CPU Frequency$/, (h) => `${((h.cpu.currentRatio * h.cpu.bclkMHz) / 1000).toFixed(2)}GHz`],
  [/^System Memory Multiplier$/, (h) => (h.memory.speedMTs / 100).toFixed(2)],
  [/^Memory Frequency(?: ?\(MHz\))?$/, (h) => `${h.memory.speedMTs}MHz`],
  [/^Profile DDR Voltage$/, (h) => volts(h, 'dram', 2)],
  [/^Profile VTT Voltage$/, (h) => volts(h, 'vccio', 2)],
  [/^CPU Vcore$/, (h) => volts(h, 'vcore', 3)],
  [/^CPU Vtt$/, (h) => volts(h, 'vccio', 3)],
  [/^DRAM Voltage(?: \(CH A\/B\))?$/, (h) => volts(h, 'dram', 3)],
];
const volts = (h: HardwareState, rail: string, digits: number): string | null => (h.voltages[rail] === undefined ? null : `${h.voltages[rail].toFixed(digits)}V`);
const two = (n: number | undefined): string => String(n ?? 0).padStart(2, '0');

/** The text setup browser with Gigabyte's picture skin, 2012 to 2014 (docs/pack-gigabyte-old.md). */
export class GigabyteSkinView implements PackView {
  readonly #ctx: PackContext;
  readonly #skin: Skin;
  readonly #scene: Scene;
  readonly #font: BitmapFont;
  readonly #pictures: PictureCache;
  readonly #dialogs: Dialogs;
  readonly #clicks = new DoubleClick();
  /** The 2014 build: a third button instead of the 3D picture, all three wider, and arrows in the colour of the text. */
  #stMode = false;
  readonly #unsubscribe: () => void;
  readonly controller: SetupController;
  #strings: TseStrings;
  #keys: { lines: string[]; legend: { key: string; label: string }[] };
  #language: string;
  #window: SkinFlashWindow | null = null;
  readonly #extras: SetupExtras;
  readonly #board: Board3dPage | null;
  readonly #letters = new Map<number, OldFont>();
  /** The page with the picture of the board instead of the menus. */
  boardMode = false;

  constructor(ctx: PackContext, skin: Skin) {
    this.#ctx = ctx;
    this.#skin = skin;
    this.#scene = new Scene(ctx.canvasKit, ctx.requestRedraw);
    this.#font = new BitmapFont(ctx.canvasKit, setupFont(ctx));
    const masks = new Map<string, string>();
    for (const [part, mask] of [[PART.button, PART.buttonMask], [PART.bar, PART.buttonMask], [PART.window, PART.windowMask]] as const) {
      const [a, b] = [skin.parts.get(part), skin.parts.get(mask)];
      if (a && b) masks.set(a, b);
    }
    this.#pictures = new PictureCache(ctx.canvasKit, ctx.resources, { masks });
    this.#language = ctx.session.language;
    this.#strings = readTseStrings(ctx.session.model, this.#language);
    this.#keys = keyList(this.#strings);
    this.#stMode = this.#keys.legend.some((e) => /smart tweak mode/i.test(e.label));
    this.#dialogs = this.#makeDialogs();
    this.#extras = new SetupExtras(ctx, () => this.controller);
    this.controller = new SetupController(ctx, {
      keyMap: { ...KEY_MAP, ...this.#strings.keyMap },
      viewport: skin.areas.list.rows,
      rowHeight: (row) => this.#lines(row).length,
      popupViewport: 18,
      texts: this.#texts(),
      tabFilter: (tabs) => (tabs.length <= TAB.count ? tabs : tabs.filter((t) => !/^(?:chipset|security)$/i.test(plainText(t.title).trim()))),
      onActivate: (row, c) => {
        if (row.kind !== 'checkbox' || row.options || !c.canEdit(row)) return this.#extras.activate(row, c);
        const options = [{ value: false, text: this.#strings.disabled }, { value: true, text: this.#strings.enabled }];
        c.overlay = { kind: 'options', row, popup: new OptionPopup(options, row.value === true || row.value === 1, options.length) };
        ctx.requestRedraw();
        return true;
      },
    });
    this.#board = this.#makeBoard();
    this.#unsubscribe = ctx.hardware.subscribe(ctx.requestRedraw);
  }

  #makeBoard(): Board3dPage | null {
    const ctx = this.#ctx;
    const { resources, session, hardware } = ctx;
    const table = resources.layouts?.find((l) => l.role === 'gigabyte-3d');
    const own = new Map(resources.pictures.filter((p) => p.origin.moduleGuid === BOARD3D_PICTURES).map((p) => [p.index, p]));
    if (!table || !own.has(0x9) || !own.has(0xb)) return null;
    for (const f of resources.fonts) {
      if (f.kind !== 'gigabyte-font' || f.origin.moduleGuid !== BOARD3D_PICTURES) continue;
      const source = readSheetFont(f);
      if (source) this.#letters.set(source.height, makeOldFont(ctx.canvasKit, f.id, source, source.height, false));
    }
    const c = this.controller;
    return new Board3dPage({
      session, hardware, pictures: this.#pictures, own, table, finder: this.#extras.finder, face: (size) => this.#letters.get(size) ?? null,
      current: (name) => CURRENT.find(([re]) => re.test(name))?.[1](hardware.get()) ?? null,
      go: (target) => {
        if (target === 'advanced') this.#toBoard(false);
        else if (target === 'language') this.#extras.chooseLanguage('System Language');
        else c.run(target === 'defaults' ? 'optimized-defaults' : 'save-exit');
      },
    }, {
      set: (row, value) => {
        const r = session.setValue(row.key, value as never);
        if (!r.ok) c.refuse(r.reason);
        else if (r.warning) c.warn(r.warning);
        c.refresh();
      },
      close: () => this.#toBoard(false), redraw: () => ctx.requestRedraw(),
    });
  }

  #toBoard(on: boolean): void {
    if (on && !this.#board) { this.#ctx.request(notDrawn('3D BIOS')); return; }
    this.boardMode = on;
    if (!on) this.controller.refresh();
    this.#ctx.requestRedraw();
  }

  // ----- PackView

  draw(canvas: unknown, timeMs: number): void {
    if (this.#ctx.session.language !== this.#language) {
      this.#language = this.#ctx.session.language;
      this.#strings = readTseStrings(this.#ctx.session.model, this.#language);
      this.#keys = keyList(this.#strings);
      Object.assign(this.controller.texts, this.#texts());
    }
    this.#scene.frame(canvas, timeMs, (p) => {
      p.clear(0xff000000);
      if (this.boardMode && this.#board) this.#board.draw(p, timeMs);
      else if (this.#window) this.#window.draw(p, timeMs);
      else this.#page(p);
      if (this.controller.overlay) this.#dialogs.draw(p, this.controller.overlay, this.controller);
    });
  }

  #page(p: Painter): void {
    p.picture(this.#part(PART.background), 0, 0);
    p.region({ id: 'screen', role: 'picture', rect: { x: 0, y: 0, ...this.#ctx.size }, ...this.#partOrigin(PART.background) }, { click: (b) => this.#right(b) });
    this.#frames(p);
    this.#tabs(p);
    this.#line(p);
    this.#list(p);
    this.#side(p);
    this.#footer(p);
  }

  pointer(input: PointerInput): void {
    this.#scene.pointer(input);
    if (this.boardMode && !this.controller.overlay) this.#board?.move(input);
  }

  key(input: KeyInput): boolean {
    const c = this.controller;
    if (this.#window && !c.overlay && input.key !== 'F12') return this.#window.key(input) || /^F\d+$/.test(input.key);
    if (!c.overlay && !input.ctrl && !input.alt && !input.shift) {
      const named = this.#keys.legend.find((e) => e.key === input.key)?.label ?? '';
      // The setup starts with the board; F1 and F2 change between it and the menus.
      if (/3D Mode/i.test(named)) { this.#toBoard(true); return true; }
      if (this.boardMode && this.#board) return !/^F(?:7|10|12)$/.test(input.key) ? this.#board.key(input) || true : c.key(input);
      if (input.key === 'F8') { this.#openFlash(); return true; }
      if (input.key === 'F9') { this.#about(); return true; }
      const profiles = /^(save|load) profiles?/i.exec(named)?.[1]?.toLowerCase();
      if (profiles === 'save' || profiles === 'load') { this.#extras.profiles(profiles, named); return true; }
      const other = (/Smart Tweak|Dashboard Mode|Windows Mode/i.test(named) ? named : undefined) ?? this.#keys.legend.find((e) => e.key === input.key && !(input.key in KEY_MAP) && !(input.key in this.#strings.keyMap))?.label;
      if (other !== undefined) { this.#ctx.request(notDrawn(other)); return true; }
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
    this.#font.dispose();
    this.#pictures.dispose();
  }

  // ----- pieces

  #texts(): Partial<SetupTexts> { return { ...this.#strings.texts, helpText: this.#strings.helpText }; }

  #part(n: number): Picture | null {
    const id = this.#skin.parts.get(n);
    return id === undefined ? null : this.#pictures.get(id);
  }

  #partOrigin(n: number): { origin?: Origin } {
    const origin = this.#ctx.resources.pictures.find((p) => p.id === this.#skin.parts.get(n))?.origin;
    return origin ? { origin } : {};
  }

  #colour(n: number): number { return this.#skin.colours[n] ?? WHITE; }

  /** Text at pixel `left` in the row of cells that starts at `top`. */
  #write(p: Painter, text: string, left: number, top: number, colour: number, width = 1024): void {
    p.text(this.#font, cutText(text, this.#font, width), left, top + TEXT_TOP + this.#font.ascent, colour);
  }

  #centre(p: Painter, text: string, r: Rect, colour: number): void {
    this.#write(p, text, r.x + ((r.width - this.#font.width(text)) >> 1), r.y, colour, r.width);
  }

  /** Left end, repeated middle and right end, each one cell wide, from one row of a part. */
  #strip(p: Painter, part: number, r: Rect, row = 0): void {
    const pic = this.#part(part);
    if (!pic) return;
    const w = CELL.width;
    const src = (i: number): Rect => ({ x: i * w, y: row * CELL.height, width: w, height: CELL.height });
    p.picture(pic, r.x, r.y, { src: src(0) });
    p.tile(pic, { x: r.x + w, y: r.y, width: r.width - 2 * w, height: CELL.height }, { src: src(1) });
    p.picture(pic, r.x + r.width - w, r.y, { src: src(2) });
  }

  /** A box from a part three cells wide: `top` pixels, a repeated row of 25, and a bottom row of 25. */
  #box(p: Painter, part: number, r: Rect, top: number): void {
    const pic = this.#part(part);
    if (!pic) return;
    const w = CELL.width;
    const h = CELL.height;
    const middle = r.height - top - h;
    for (const [i, left, width] of [[0, r.x, w], [1, r.x + w, r.width - 2 * w], [2, r.x + r.width - w, w]] as const) {
      p.tile(pic, { x: left, y: r.y, width, height: top }, { src: { x: i * w, y: 0, width: w, height: top } });
      p.tile(pic, { x: left, y: r.y + top, width, height: middle }, { src: { x: i * w, y: top, width: w, height: h } });
      p.tile(pic, { x: left, y: r.y + top + middle, width, height: h }, { src: { x: i * w, y: top + h, width: w, height: h } });
    }
  }

  // ----- fixed parts

  /** Each area stands in a frame one cell larger on every side. */
  #frames(p: Painter): void {
    const { list, help, keys } = this.#skin.areas;
    for (const a of [list, help, keys]) this.#box(p, PART.frame, box(a.column - 1, a.row - 1, a.columns + 2, a.rows + 2), CELL.height);
  }

  #tabs(p: Painter): void {
    const c = this.controller;
    const strip = this.#part(PART.tabs);
    const area = this.#skin.areas.tabs;
    const cell = Math.trunc((strip?.width ?? 1024) / TAB.count);
    let column = area.column;
    c.tabs.forEach((tab, i) => {
      const columns = i === 0 || i === c.tabs.length - 1 ? TAB.width + 1 : TAB.width;
      const rect = { x: x(column), y: y(area.row), width: x(columns), height: TAB.height };
      column += columns;
      const active = i === c.tabBar.index;
      const state = active ? 2 : p.hovered(`tab:${i}`) ? 1 : 0;
      if (strip && i < TAB.count) p.picture(strip, rect.x, rect.y, { src: { x: i * cell, y: state * TAB.height, width: Math.min(rect.width, strip.width - i * cell), height: TAB.height } });
      const title = plainText(tab.title).trim();
      this.#centre(p, title, { ...rect, y: rect.y + 3 * CELL.height, height: CELL.height }, active ? this.#colour(0) : this.#colour(15));
      p.region({ id: `tab:${i}`, role: 'tab', rect, label: title, origin: c.tabs.length < this.#ctx.session.tabs().length ? SIX_TABS : tab.origin, focused: active }, {
        click: (b) => { if (b === 0) c.selectTab(i); else this.#right(b); }, cursor: 'pointer',
      });
    });
  }

  /** The row below the tabs: way back and path in submenus, and the buttons on the right. */
  #line(p: Painter): void {
    const c = this.controller;
    const area = this.#skin.areas.tabs;
    const row = area.row + 4;
    const right = area.column + 128;
    const button = (id: string, column: number, columns: number, look: number, label: string, colour: number, press: () => void, origin: Origin): void => {
      const r = box(column, row, columns, 1);
      this.#strip(p, PART.button, r, look);
      this.#centre(p, label, r, colour);
      p.region({ id, role: 'button', rect: r, label, origin }, { click: (b) => { if (b === 0) press(); else this.#right(b); }, cursor: 'pointer' });
    };
    if (c.depth > 0) {
      button('back', area.column + 1, PLACE.back, BUTTON.light, 'Back', this.#colour(0), () => { c.run('back'); }, area.origin);
      const path = c.trail.map((t) => plainText(t).trim()).join('\\');
      const at = box(area.column + 10, row, right - PLACE.start - area.column - 11, 1);
      this.#write(p, path, at.x, at.y, this.#colour(15), at.width);
      p.region({ id: 'path', role: 'text', rect: at, label: path });
    }
    const start = this.#stMode ? null : this.#part(PART.start);
    if (start) {
      const r = { x: x(right - PLACE.start), y: y(row), width: start.width, height: CELL.height };
      p.picture(start, r.x, r.y, { src: { x: 0, y: (p.hovered('start') ? 1 : 0) * CELL.height, width: r.width, height: r.height } });
      p.region({ id: 'start', role: 'button', rect: r, label: '3D BIOS', ...this.#partOrigin(PART.start) }, { click: (b) => { if (b === 0) this.#toBoard(true); }, cursor: 'pointer' });
    }
    const wide = this.#stMode ? 14 : 12;
    const corner = (id: string, column: number, label: string, open?: () => void): void => button(id, column, wide, p.hovered(id) ? BUTTON.hover : BUTTON.normal, label, WHITE, open ?? (() => { this.#ctx.request(notDrawn(label)); }), area.origin);
    // "ST Mode" is a constant in AMITSE's code; places measured on a picture of Z97X-SOC.
    if (this.#stMode) corner('start', right - 43, 'ST Mode');
    corner('language', right - (this.#stMode ? 29 : PLACE.language), languageName(this.#language), () => this.#extras.chooseLanguage('System Language'));
    corner('flash', right - (this.#stMode ? 15 : PLACE.flash), 'Q-Flash', () => this.#openFlash());
  }

  /** Help above, keys below. */
  #side(p: Painter): void {
    const { help, keys } = this.#skin.areas;
    const row = this.controller.focused;
    const text = plainText(row?.help ?? '').trim();
    const place = (a: Area): Rect => box(a.column + 1, a.row, a.columns - 1, a.rows);
    const at = place(help);
    wrapText(text, this.#font, at.width).slice(0, help.rows).forEach((l, i) => this.#write(p, l.text, at.x, at.y + i * CELL.height, this.#colour(help.colour)));
    p.region({ id: 'help', role: 'help', rect: at, label: text, origin: row?.origin ?? help.origin }, { click: (b) => this.#right(b) });
    const low = place(keys);
    this.#keys.lines.slice(0, keys.rows).forEach((line, i) => {
      const r = { ...low, y: low.y + i * CELL.height, height: CELL.height };
      this.#write(p, line, r.x, r.y, this.#colour(keys.colour), r.width);
      p.region({ id: `legend:${i}`, role: 'text', rect: r, label: line, origin: this.#strings.origin });
    });
  }

  #footer(p: Painter): void {
    const text = this.#strings.copyright ?? this.#strings.version;
    const a = this.#skin.areas.footer;
    if (!text) return;
    const r = box(a.column, a.row, a.columns, a.rows);
    this.#centre(p, text, r, this.#colour(a.colour));
    p.region({ id: 'version', role: 'text', rect: r, label: text, origin: this.#strings.origin });
  }

  // ----- item list

  /** Settings and submenus take one row and are cut; only text without a value is broken into lines. */
  #lines(row: PageRow): string[] {
    const text = plainText(row.prompt).replace(/\s+$/, '');
    if (row.kind !== 'subtitle') return [text.replaceAll('\n', ' ')];
    return text === '' ? [''] : wrapText(text, this.#font, x(this.#skin.areas.list.columns - 2 * PLACE.margin)).map((l) => l.text);
  }

  #list(p: Painter): void {
    const c = this.controller;
    const a = this.#skin.areas.list;
    const area = box(a.column, a.row, a.columns, a.rows);
    p.region({ id: 'menu', role: 'region', rect: area, label: plainText(c.page?.title ?? ''), origin: a.origin }, {
      wheel: (delta) => { c.list.scrollBy(Math.sign(delta) * 3); }, click: (b) => this.#right(b),
    });
    p.clip(area, () => {
      for (const { index, top } of c.list.visible()) {
        const row = c.rows[index];
        if (row) this.#row(p, row, index, area.y + top * CELL.height);
      }
    });
    if (c.list.total() > c.list.options.viewport) this.#scrollBar(p);
  }

  #row(p: Painter, row: PageRow, index: number, top: number): void {
    const c = this.controller;
    const a = this.#skin.areas.list;
    const lines = this.#lines(row);
    const left = a.column + PLACE.margin;
    const focused = index === c.list.index && row.selectable;
    const dim = row.grayed || !row.visible;
    const rect = { x: x(a.column), y: top, width: x(a.columns - 2), height: lines.length * CELL.height };
    const act = {
      click: (b: number): void => {
        if (b !== 0) { this.#right(b); return; }
        if (!row.selectable) return;
        c.focus(index);
        if (this.#clicks.hit(row.key)) c.activate(row);
      },
    };
    p.region({ id: `row:${row.key}`, role: 'row', rect, label: lines.join(' ').trim(), rowKey: row.key, origin: row.origin, focused }, act);
    if (row.kind === 'subtitle') {
      lines.forEach((l, i) => this.#write(p, l, x(left), top + i * CELL.height, this.#colour(dim ? 1 : 14)));
      return;
    }
    const value = this.#value(row);
    if (row.kind === 'text') {
      this.#write(p, lines[0]!, x(left), top, this.#colour(dim ? 1 : 15), x(value === '' ? a.columns - 4 : PLACE.second));
      if (value !== '') this.#plainValue(p, row, value, x(left + PLACE.second), top, this.#colour(dim ? 1 : 15), act);
      return;
    }
    const menu = row.kind === 'ref' || row.kind === 'action' || row.kind === 'resetButton';
    const end = menu ? a.columns - 2 * PLACE.margin : PLACE.value - 1;
    // The bar starts one cell before the name and is drawn below the text.
    if (focused) this.#strip(p, PART.bar, { x: x(left - 1), y: top, width: x(end + 1), height: CELL.height });
    const colour = this.#colour(dim ? 1 : focused ? 15 : 9);
    if (row.kind === 'ref' && lines[0]!.trim() !== '' && !c.opensNothing(row)) this.#write(p, '\u25ba', x(left - 2), top, dim || this.#stMode ? colour : WHITE);
    this.#write(p, lines[0]!, x(left), top, colour, x(end));
    if (menu) return;
    if (row.kind === 'date' || row.kind === 'time') { this.#plainValue(p, row, value, x(left + PLACE.date), top, colour, act); return; }
    const now = CURRENT.find(([re]) => re.test(lines[0]!.trim()))?.[1](this.#ctx.hardware.get());
    if (now) {
      const at = { x: x(left + PLACE.current), y: top, width: this.#font.width(now), height: CELL.height };
      this.#write(p, now, at.x, top, colour);
      p.region({ id: `now:${row.key}`, role: 'text', rect: at, label: now, rowKey: row.key, origin: NOW }, act);
      p.mask(at);
    }
    if (row.kind === 'password') return;
    this.#button(p, row, value, focused, box(left + PLACE.value, 0, PLACE.valueWidth, 1), top);
  }

  #button(p: Painter, row: PageRow, value: string, focused: boolean, at: Rect, top: number): void {
    const c = this.controller;
    const rect = { ...at, y: top };
    const o = c.overlay;
    const typed = o?.kind === 'number' && o.row.key === row.key ? o.input.text : null;
    this.#strip(p, PART.button, rect, typed !== null ? BUTTON.light : focused ? BUTTON.focused : BUTTON.normal);
    if (typed !== null) {
      this.#write(p, typed, rect.x + CELL.width, top, this.#colour(0), rect.width - 2 * CELL.width);
      p.rect({ x: rect.x + CELL.width + this.#font.width(typed), y: top + 20, width: CELL.width, height: 2 }, this.#colour(0));
    } else {
      // Texts over ten letters keep seven.
      const long = row.kind !== 'numeric' && value.length > 10;
      this.#centre(p, long ? `${value.slice(0, 7)}...` : value, rect, dim(row) ? this.#colour(7) : WHITE);
    }
    p.region({ id: `value:${row.key}`, role: 'value', rect, label: typed ?? value, rowKey: row.key, origin: row.valueOrigin }, {
      click: (b) => {
        if (b !== 0) this.#right(b);
        else if (row.selectable) { c.focus(c.rows.indexOf(row)); c.activate(row); }
      },
      cursor: 'pointer',
    });
    if (row.valueOrigin.tag === 'simulated') p.mask(rect);
  }

  #plainValue(p: Painter, row: PageRow, value: string, left: number, top: number, colour: number, act: { click(b: number): void }): void {
    const a = this.#skin.areas.list;
    const rect = { x: left, y: top, width: Math.min(this.#font.width(value), x(a.column + a.columns - 2) - left), height: CELL.height };
    this.#write(p, value, left, top, colour, rect.width);
    p.region({ id: `value:${row.key}`, role: 'value', rect, label: value, rowKey: row.key, origin: row.valueOrigin }, act);
    if (row.valueOrigin.tag === 'simulated' || row.kind === 'date' || row.kind === 'time') p.mask(rect);
  }

  #value(row: PageRow): string { return rowValue(row, this.controller, this.#strings); }

  #scrollBar(p: Painter): void {
    const { list } = this.controller;
    const a = this.#skin.areas.list;
    const view = list.options.viewport;
    const left = x(a.column + a.columns - 2);
    const pic = this.#part(PART.scroll);
    const cell = (top: number, state: number, piece: number): void => { p.picture(pic, left, top, { src: { x: state * 16, y: piece * CELL.height, width: 16, height: CELL.height } }); };
    const first = y(a.row);
    const last = y(a.row + a.rows - 1);
    for (let i = 1; i < a.rows - 1; i++) cell(first + i * CELL.height, 0, 2);
    cell(first, p.hovered('scroll:0') ? 1 : 0, 0);
    cell(last, p.hovered('scroll:1') ? 1 : 0, 4);
    // The thumb covers whole rows.
    const track = { start: 0, length: a.rows - 2 };
    const thumb = scrollThumb(track, list.total(), view, list.scroll, 2);
    const from = Math.min(Math.round(thumb.start), track.length - 2);
    const rows = Math.max(2, Math.min(track.length - from, Math.round(thumb.length)));
    const bar = this.#part(PART.thumb);
    for (let i = 0; i < rows; i++) {
      p.picture(bar, left, first + (1 + from + i) * CELL.height, { src: { x: 0, y: (i === 0 ? 0 : i === rows - 1 ? 2 : 1) * CELL.height, width: 16, height: CELL.height } });
    }
    const pixels = { start: first + CELL.height, length: track.length * CELL.height };
    p.region({ id: 'scroll-bar', role: 'region', rect: { x: left, y: pixels.start, width: 16, height: pixels.length }, label: 'Scroll bar', origin: a.origin }, {
      drag: (_x, at) => { list.scrollTo(scrollFromThumb(pixels, rows * CELL.height, list.total(), view, at - ((rows * CELL.height) >> 1))); },
    });
    [first, last].forEach((top, i) => p.region({ id: `scroll:${i}`, role: 'button', rect: { x: left, y: top, width: 16, height: CELL.height }, label: i === 0 ? 'Up' : 'Down', origin: a.origin }, {
      press: () => { list.scrollBy(i === 0 ? -1 : 1); }, cursor: 'pointer',
    }));
  }

  // ----- windows

  #about(): void {
    const lines = ABOUT.flatMap(([re, value]) => { const label = findText(this.#ctx.session, re)?.text.trim(); const text = value(this.#ctx); return label && text ? [`${label} : ${text}`] : []; });
    const title = this.#keys.legend.find((e) => e.key === 'F9')?.label ?? 'System Information';
    this.controller.message({ title, text: lines.join('\n'), buttons: [{ id: 'ok', label: this.controller.texts.ok }] });
  }

  #openFlash(): void {
    const { identity, size } = this.#ctx;
    this.#window = new SkinFlashWindow({
      size,
      page: (p) => this.#page(p),
      window: (p, r, title, close) => this.#windowFrame(p, r, title, close),
      entry: (p, r, text, focused) => { this.#strip(p, PART.button, r, focused ? BUTTON.chosen : BUTTON.entry); this.#centre(p, text, r, this.#colour(focused ? 0 : 15)); },
      button: (p, r, text, focused) => { this.#strip(p, PART.button, r, focused ? BUTTON.focused : BUTTON.normal); this.#centre(p, text, r, WHITE); },
      write: (p, text, left, top) => this.#write(p, text, left, top, WHITE),
      centre: (p, text, r) => this.#centre(p, text, r, WHITE),
      measure: (text) => this.#font.width(text),
      bar: (p, r) => this.#strip(p, PART.bar, r),
    }, {
      set: () => {}, close: () => { this.#window = null; this.#ctx.requestRedraw(); }, redraw: () => this.#ctx.requestRedraw(),
    }, {
      file: flashFileName(identity), model: identity.board.value ?? '-', version: identity.biosVersion.value ?? '-', date: flashDate(identity), chip: '',
    }, () => this.#ctx.request({ type: 'reset', saved: false }));
    this.#ctx.requestRedraw();
  }

  #windowFrame(p: Painter, r: Rect, title: string, cancel: () => void): void {
    this.#box(p, PART.window, r, 2 * CELL.height);
    this.#centre(p, title, { ...r, y: r.y + 15 }, WHITE);
    const close = this.#part(PART.close);
    if (!close) return;
    const at = { x: r.x + r.width - 7 * CELL.width, y: r.y, width: close.width, height: CELL.height };
    p.picture(close, at.x, at.y, { src: { x: 0, y: (p.hovered('close') ? 1 : 0) * CELL.height, width: at.width, height: at.height } });
    p.region({ id: 'close', role: 'button', rect: at, label: 'Close', ...this.#partOrigin(PART.close) }, { click: (b) => { if (b === 0) cancel(); }, cursor: 'pointer' });
  }

  #makeDialogs(): Dialogs {
    const f = this.#font;
    return new Dialogs({
      font: f, baseline: TEXT_TOP + f.ascent, line: CELL.height, measure: (t) => f.width(t), text: WHITE, selectedText: WHITE,
      back: 0xff014286, frame: 0xff43aecc, accent: WHITE, grayed: this.#colour(7), selected: 0xff0060c1,
      editText: this.#colour(0), editFill: 0xffe0e0e0, item: CELL.height, scale: 1024 / 1920, origin: DIALOG,
      // The title bar is two rows high.
      window: {
        side: 12, header: 2 * CELL.height, bottom: 0,
        draw: (p, r, title) => this.#windowFrame(p, r, title, () => { this.controller.cancel(); }),
      },
      // Both windows on the F12 pictures are 36 cells wide and 8 rows higher than their list.
      entries: {
        width: x(33), below: 5 * CELL.height,
        draw: (p, r, text, focused, grayed) => {
          this.#strip(p, PART.button, r, focused ? BUTTON.chosen : BUTTON.entry);
          this.#centre(p, text, r, this.#colour(focused ? 0 : grayed ? 7 : 15));
        },
      },
      button: (p, r, label, focused) => {
        const at = { ...r, y: r.y + ((r.height - CELL.height) >> 1), height: CELL.height };
        this.#strip(p, PART.button, at, focused ? BUTTON.focused : BUTTON.normal);
        this.#centre(p, label, at, WHITE);
      },
    }, this.#ctx.size);
  }

  #right(button: number): void { if (button === 2) this.controller.run('back'); }
}

/** The text of a row's value, as the setup writes it. */
export function rowValue(row: PageRow, c: SetupController, strings: TseStrings): string {
  const v = row.value;
  if ((row.kind === 'date' || row.kind === 'time') && Array.isArray(v) && v.length >= 3) {
    const parts = row.key === c.focused?.key && c.dateTime ? c.dateTime.parts : v;
    const [a, b, d] = [Number(parts[0]), Number(parts[1]), Number(parts[2])];
    return row.kind === 'time' ? `[${two(a)}:${two(b)}:${two(d)}]` : `[${strings.weekdays[weekday(a, b, d)] ?? ''} ${two(b)}/${two(d)}/${String(a).padStart(4, '0')}]`;
  }
  if (row.kind === 'checkbox') return v === true || v === 1 ? strings.enabled : strings.disabled;
  if (row.kind === 'numeric' && row.valueText === '' && typeof v === 'number') return formatNumber(v, row.question?.radix ?? 'dec');
  if (row.kind === 'orderedList' && Array.isArray(v)) return v.map((k) => row.options?.find((o) => o.value === k)?.text ?? String(k)).join(', ');
  return plainText(row.valueText).replaceAll('\n', ' ').trim();
}

/** The F12 pictures of Z77X-UP7 show the list with "3D Mode"; boards without a 3D page name their other mode there. */
export function keyList(s: TseStrings): { lines: string[]; legend: { key: string; label: string }[] } {
  const list = s.mouseLegends.find((l) => /smart tweak mode/i.test(l.english)) ?? s.mouseLegends.find((l) => /3d mode/i.test(l.english)) ?? s.mouseLegends[0];
  return list ? { lines: list.text.trimEnd().split('\n').map((l) => l.trimEnd()), legend: legendKeys(list.english, list.text) } : { lines: s.legend, legend: s.legendKeys };
}

export const dim = (row: PageRow): boolean => row.grayed || !row.visible;

export function languageName(code: string): string {
  try {
    const name = new Intl.DisplayNames([code], { type: 'language' }).of(code.split('-')[0]!) ?? code;
    return name.charAt(0).toUpperCase() + name.slice(1);
  } catch {
    return code;
  }
}
