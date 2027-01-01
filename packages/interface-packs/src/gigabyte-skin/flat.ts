import type { InterfaceResources, KeyInput, Origin, PackContext, PackView, PageRow, PointerInput, Rect } from '@aptio/contracts';
import type { Painter, Picture, SetupTexts } from '@aptio/renderer';
import { BitmapFont, DoubleClick, OptionPopup, PictureCache, Scene, SetupController, cutText, plainText, scrollFromThumb, scrollThumb, wrapText } from '@aptio/renderer';
import type { TseStrings } from '../ami-text/strings.ts';
import { readTseStrings } from '../ami-text/strings.ts';
import { setupFont } from '../ami-text/view.ts';
import { KEY_MAP, notDrawn } from '../gigabyte/profile.ts';
import { flashDate, flashFileName } from '../gigabyte-windows/flash.ts';
import { findText } from '../gigabyte-windows/model.ts';
import { Dialogs } from '../shared/dialogs.ts';
import { SetupExtras } from '../shared/extras.ts';
import { SkinFlashWindow } from './flash.ts';
import { inTabOrder, readTabEntries } from '../shared/gigabyte-tabs.ts';
import type { TabEntry } from '../shared/gigabyte-tabs.ts';
import type { Area } from './skin.ts';
import { readAreas } from './skin.ts';
import { ABOUT, dim, keyList, languageName, rowValue } from './view.ts';

const DIALOG: Origin = { tag: 'inferred', rule: 'gigabyte-flat-dialog-size-not-read' };
/** CoolGUIDxe asks the board at run time which of the two titles it shows. */
const TITLE: Origin = { tag: 'inferred', rule: 'gigabyte-flat-title-is-dual-bios' };

/** Picture numbers CoolGUIDxe asks for, without the theme digit 5. */
const PICTURE = {
  page: 0x100, title: 0x200, logo: 0x400, popup: 0x203, close: 0x303, window: 0x703, lineAcross: 0xa03, lineDown: 0xb03, value: 0x1503, focused: 0x1603, thumb: 0x2803, track: 0x2903,
  button: { over: 0x204, pressed: 0x304, active: 0x404, rest: 0x504 },
} as const;
/** Constants in CoolGUIDxe's code of H170N-WIFI F4: 3a1e the logo, 3a5c the title, 2c80 the tabs, 8a7c the buttons, f6c4 the frame. */
const AT = { logo: 18, title: 128, tab: { x: 1, y: 32, width: 146, height: 52, text: 42, bottom: 46, side: 9 }, button: { y: 86, width: 110 }, frame: { side: 3, top: 11 } } as const;
/** AMITSE sets these when it starts (2c868). Cells from the start of the list, and from the start of a row. */
const ROW = { margin: 2, value: 61, box: 19 } as const;
const PRESSED = 0xffa0a0a0;

export interface FlatSkin {
  colours: readonly number[];
  areas: Record<'tabs' | 'list' | 'help' | 'keys' | 'footer', Area>;
  grid: { left: number; top: number; width: number; height: number };
  tabs: TabEntry[];
  buttons: ReadonlyMap<string, { x: number; origin: Origin }>;
  pictures: ReadonlyMap<number, string>;
}

/** What the setup draws with, or null when a table or a picture of the page is missing. */
export function readFlatSkin(resources: InterfaceResources): FlatSkin | null {
  const own = resources.geometry.filter((g) => g.page === 'gigabyte/flat');
  const value = (widget: string, property: string): number => own.find((g) => g.widget === widget && g.property === property)?.value ?? 0;
  const colours = resources.colours.filter((c) => c.widget === 'gigabyte/flat').sort((a, b) => Number(a.property) - Number(b.property)).map((c) => c.argb);
  const areas = readAreas(resources);
  const pack = resources.packs.filter((p) => p.type === 'gigabyte-sheet').sort((a, b) => b.count - a.count)[0];
  if (!areas || !pack || colours.length !== 16) return null;
  const pictures = new Map(resources.pictures.filter((p) => p.packId === pack.id).map((p) => [p.index, p.id]));
  const tabs = readTabEntries(resources);
  const buttons = new Map<string, { x: number; origin: Origin }>();
  for (const g of resources.geometry) {
    if (g.page !== 'gigabyte/tabs' || typeof g.widget !== 'string') continue;
    if (g.widget.startsWith('button:')) buttons.set(g.widget.slice(7), { x: g.value, origin: g.origin });
  }
  const grid = { left: value('grid', 'left'), top: value('grid', 'top'), width: value('grid', 'cellWidth'), height: value('grid', 'cellHeight') };
  if (tabs.length === 0 || grid.width === 0 || grid.height === 0) return null;
  if (![PICTURE.page, PICTURE.value, PICTURE.focused, PICTURE.lineAcross, PICTURE.lineDown].every((n) => pictures.has(n))) return null;
  return { colours, areas, grid, tabs, buttons, pictures };
}

/** The text setup drawn by the first CoolGUIDxe on one grey page: H170N-WIFI (docs/pack-gigabyte-old.md). */
export class GigabyteFlatView implements PackView {
  readonly #ctx: PackContext;
  readonly #skin: FlatSkin;
  readonly #scene: Scene;
  readonly #font: BitmapFont;
  readonly #pictures: PictureCache;
  readonly #dialogs: Dialogs;
  readonly #clicks = new DoubleClick();
  readonly #extras: SetupExtras;
  readonly #unsubscribe: () => void;
  readonly controller: SetupController;
  #strings: TseStrings;
  #keys: ReturnType<typeof keyList>;
  #language: string;
  #window: SkinFlashWindow | null = null;

  constructor(ctx: PackContext, skin: FlatSkin) {
    this.#ctx = ctx;
    this.#skin = skin;
    this.#scene = new Scene(ctx.canvasKit, ctx.requestRedraw);
    this.#font = new BitmapFont(ctx.canvasKit, setupFont(ctx));
    this.#pictures = new PictureCache(ctx.canvasKit, ctx.resources);
    this.#language = ctx.session.language;
    this.#strings = readTseStrings(ctx.session.model, this.#language);
    this.#keys = keyList(this.#strings);
    this.#dialogs = this.#makeDialogs();
    this.#extras = new SetupExtras(ctx, () => this.controller);
    this.controller = new SetupController(ctx, {
      keyMap: { ...KEY_MAP, ...this.#strings.keyMap },
      viewport: skin.areas.list.rows,
      rowHeight: (row) => this.#lines(row).length,
      popupViewport: 18,
      texts: this.#texts(),
      tabFilter: (tabs) => inTabOrder(tabs, skin.tabs, ctx.session.model, ctx.session.language) ?? tabs,
      onActivate: (row, c) => {
        if (row.kind !== 'checkbox' || row.options || !c.canEdit(row)) return this.#extras.activate(row, c);
        const options = [{ value: false, text: this.#strings.disabled }, { value: true, text: this.#strings.enabled }];
        c.overlay = { kind: 'options', row, popup: new OptionPopup(options, row.value === true || row.value === 1, options.length) };
        ctx.requestRedraw();
        return true;
      },
    });
    this.#unsubscribe = ctx.hardware.subscribe(ctx.requestRedraw);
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
      if (this.#window) this.#window.draw(p, timeMs); else this.#page(p);
      if (this.controller.overlay) this.#dialogs.draw(p, this.controller.overlay, this.controller);
    });
  }

  pointer(input: PointerInput): void { this.#scene.pointer(input); }

  key(input: KeyInput): boolean {
    const c = this.controller;
    if (this.#window && !c.overlay && input.key !== 'F12') return this.#window.key(input) || /^F\d+$/.test(input.key);
    if (!c.overlay && !input.ctrl && !input.alt && !input.shift) {
      const named = this.#keys.legend.find((e) => e.key === input.key)?.label ?? '';
      if (input.key === 'F8') { this.#openFlash(); return true; }
      if (input.key === 'F9') { this.#about(); return true; }
      const profiles = /^(save|load) profiles?/i.exec(named)?.[1]?.toLowerCase();
      if (profiles === 'save' || profiles === 'load') { this.#extras.profiles(profiles, named); return true; }
      if (named && !(input.key in KEY_MAP) && !(input.key in this.#strings.keyMap)) { this.#ctx.request(notDrawn(named)); return true; }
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

  #pic(n: number): Picture | null {
    const id = this.#skin.pictures.get(n);
    return id === undefined ? null : this.#pictures.get(id);
  }

  #from(n: number): { origin?: Origin } {
    const origin = this.#ctx.resources.pictures.find((p) => p.id === this.#skin.pictures.get(n))?.origin;
    return origin ? { origin } : {};
  }

  #colour(n: number): number { return this.#skin.colours[n] ?? 0xffffffff; }

  #cells(column: number, row: number, columns: number, rows: number): Rect {
    const g = this.#skin.grid;
    return { x: g.left + column * g.width, y: g.top + row * g.height, width: columns * g.width, height: rows * g.height };
  }

  /** Letters stand at the top of their row. */
  #write(p: Painter, text: string, x: number, top: number, colour: number, width = 1024): void {
    p.text(this.#font, cutText(text, this.#font, width), x, top + this.#font.ascent, colour);
  }

  #centre(p: Painter, text: string, r: Rect, colour: number): void {
    this.#write(p, text, r.x + ((r.width - this.#font.width(text)) >> 1), r.y + ((r.height - this.#font.lineHeight) >> 1), colour, r.width);
  }

  /** A picture cut into thirds: the corners stay, the rest repeats. */
  #thirds(p: Painter, n: number, r: Rect): void {
    const pic = this.#pic(n);
    if (!pic) return;
    const [x, y] = [Math.trunc(pic.width / 3), Math.trunc(pic.height / 3)];
    p.ninePatch(pic, r, { left: x, right: x, top: y, bottom: y }, { middle: 'tile' });
  }

  // ----- fixed parts

  #page(p: Painter): void {
    p.picture(this.#pic(PICTURE.page), 0, 0);
    p.region({ id: 'screen', role: 'picture', rect: { x: 0, y: 0, ...this.#ctx.size }, ...this.#from(PICTURE.page) }, { click: (b) => this.#right(b) });
    p.picture(this.#pic(PICTURE.logo), AT.logo, 0);
    const title = this.#pic(PICTURE.title);
    if (title) {
      p.picture(title, AT.title, 0);
      p.region({ id: 'title', role: 'picture', rect: { x: AT.title, y: 0, width: title.width, height: title.height }, label: 'UEFI DualBIOS', origin: TITLE });
    }
    this.#tabs(p);
    this.#buttons(p);
    const { list, help, keys } = this.#skin.areas;
    for (const a of [list, help, keys]) this.#frame(p, this.#cells(a.column - 1, a.row - 1, a.columns + 2, a.rows + 2));
    this.#list(p);
    this.#side(p);
    this.#footer(p);
  }

  #frame(p: Painter, r: Rect): void {
    const left = r.x + AT.frame.side;
    const right = Math.min(r.x + r.width, this.#ctx.size.width) - AT.frame.side;
    const top = r.y + AT.frame.top;
    const bottom = r.y + r.height - AT.frame.top;
    const [across, down] = [this.#pic(PICTURE.lineAcross), this.#pic(PICTURE.lineDown)];
    for (const y of [top, bottom - 2]) p.tile(across, { x: left, y, width: right - left, height: 2 });
    for (const x of [left, right - 2]) p.tile(down, { x, y: top, width: 2, height: bottom - top });
  }

  #tabs(p: Painter): void {
    const c = this.controller;
    const { tab } = AT;
    c.tabs.slice(0, this.#skin.tabs.length).forEach((entry, i) => {
      const look = this.#skin.tabs[i]!;
      const rect = { x: tab.x + i * tab.width, y: tab.y, width: tab.width, height: tab.height };
      const active = i === c.tabBar.index;
      const id = `tab:${i}`;
      p.picture(this.#pic(active ? look.active : p.hovered(id) ? look.over : look.rest), rect.x, rect.y);
      const title = plainText(entry.title).trim();
      const broken = this.#font.width(title) + tab.text >= tab.width - tab.side ? title.replace(' ', '\n') : title;
      const lines = broken.split('\n');
      const top = rect.y + tab.bottom - lines.length * this.#font.lineHeight;
      lines.forEach((l, n) => this.#write(p, l, rect.x + tab.text, top + n * this.#font.lineHeight, p.pressed(id) ? PRESSED : this.#colour(15)));
      p.region({ id, role: 'tab', rect, label: title, origin: entry.origin, focused: active }, { click: (b) => { if (b === 0) c.selectTab(i); else this.#right(b); }, cursor: 'pointer' });
    });
  }

  /** "S.T.Mode" stands in the table too; this board keeps it hidden. */
  #buttons(p: Painter): void {
    const c = this.controller;
    const button = (name: string, id: string, label: string, press: () => void): void => {
      const at = this.#skin.buttons.get(name);
      if (!at) return;
      const { rest, over, pressed } = PICTURE.button;
      const pic = this.#pic(p.pressed(id) ? pressed : p.hovered(id) ? over : rest);
      const r = { x: at.x, y: AT.button.y, width: AT.button.width, height: pic?.height ?? 32 };
      p.picture(pic, r.x, r.y, { width: r.width, height: r.height });
      this.#centre(p, label, r, this.#colour(15));
      p.region({ id, role: 'button', rect: r, label, origin: at.origin }, { click: (b) => { if (b === 0) press(); else this.#right(b); }, cursor: 'pointer' });
    };
    if (c.depth > 0) button('Back', 'back', 'Back', () => { c.run('back'); });
    button('English', 'language', languageName(this.#language), () => this.#extras.chooseLanguage('System Language'));
    button('Q-Flash', 'flash', 'Q-Flash', () => this.#openFlash());
  }

  #side(p: Painter): void {
    const { help, keys } = this.#skin.areas;
    const row = this.controller.focused;
    const text = plainText(row?.help ?? '').trim();
    const line = this.#skin.grid.height;
    const at = this.#cells(help.column, help.row, help.columns, help.rows);
    wrapText(text, this.#font, at.width).slice(0, help.rows).forEach((l, i) => this.#write(p, l.text, at.x, at.y + i * line, this.#colour(help.colour)));
    p.region({ id: 'help', role: 'help', rect: at, label: text, origin: row?.origin ?? help.origin }, { click: (b) => this.#right(b) });
    this.#keys.lines.slice(0, keys.rows).forEach((l, i) => {
      const r = this.#cells(keys.column, keys.row + i, Math.min(keys.columns, 128 - keys.column), 1);
      this.#write(p, l, r.x, r.y, this.#colour(keys.colour), r.width);
      p.region({ id: `legend:${i}`, role: 'text', rect: r, label: l, origin: this.#strings.origin });
    });
  }

  #footer(p: Painter): void {
    const text = this.#strings.copyright ?? this.#strings.version;
    const a = this.#skin.areas.footer;
    if (!text) return;
    const r = this.#cells(a.column, a.row, a.columns, a.rows);
    r.height = Math.min(r.height, this.#ctx.size.height - r.y);
    this.#write(p, text, r.x + ((r.width - this.#font.width(text)) >> 1), r.y, this.#colour(a.colour));
    p.region({ id: 'version', role: 'text', rect: r, label: text, origin: this.#strings.origin });
  }

  // ----- item list

  #lines(row: PageRow): string[] {
    const text = plainText(row.prompt).replace(/\s+$/, '');
    if (row.kind !== 'subtitle') return [text.replaceAll('\n', ' ')];
    return text === '' ? [''] : wrapText(text, this.#font, (this.#skin.areas.list.columns - 2 * ROW.margin) * this.#skin.grid.width).map((l) => l.text);
  }

  #list(p: Painter): void {
    const c = this.controller;
    const a = this.#skin.areas.list;
    const area = this.#cells(a.column, a.row, a.columns, a.rows);
    p.region({ id: 'menu', role: 'region', rect: area, label: plainText(c.page?.title ?? ''), origin: a.origin }, {
      wheel: (delta) => { c.list.scrollBy(Math.sign(delta) * 3); }, click: (b) => this.#right(b),
    });
    p.clip(area, () => {
      for (const { index, top } of c.list.visible()) {
        const row = c.rows[index];
        if (row) this.#row(p, row, index, area.y + top * this.#skin.grid.height);
      }
    });
    if (c.list.total() > c.list.options.viewport) this.#scrollBar(p);
  }

  #row(p: Painter, row: PageRow, index: number, top: number): void {
    const c = this.controller;
    const a = this.#skin.areas.list;
    const { height, width: cell } = this.#skin.grid;
    const lines = this.#lines(row);
    const width = a.columns - 2 * ROW.margin;
    const at = (column: number, columns: number): Rect => ({ ...this.#cells(a.column + ROW.margin + column, 0, columns, 1), y: top });
    const focused = index === c.list.index && row.selectable;
    const off = dim(row);
    const act = {
      click: (b: number): void => {
        if (b !== 0) { this.#right(b); return; }
        if (!row.selectable) return;
        c.focus(index);
        if (this.#clicks.hit(row.key)) c.activate(row);
      },
    };
    const whole = this.#cells(a.column, 0, a.columns - 2, 1);
    p.region({ id: `row:${row.key}`, role: 'row', rect: { ...whole, y: top, height: lines.length * height }, label: lines.join(' ').trim(), rowKey: row.key, origin: row.origin, focused }, act);
    const text = at(0, width);
    if (row.kind === 'subtitle') {
      lines.forEach((l, i) => this.#write(p, l, text.x, top + i * height, this.#colour(off ? 1 : 14)));
      return;
    }
    const value = rowValue(row, c, this.#strings);
    const label = at(0, ROW.value - 1);
    const colour = this.#colour(off ? 1 : row.kind === 'text' ? 15 : focused ? 14 : 9);
    const second = (): void => {
      if (value === '') return;
      const r = at(ROW.value, width - ROW.value);
      this.#write(p, value, r.x, top, colour, r.width);
      p.region({ id: `value:${row.key}`, role: 'value', rect: r, label: value, rowKey: row.key, origin: row.valueOrigin }, act);
      if (row.valueOrigin.tag === 'simulated' || row.kind === 'date' || row.kind === 'time') p.mask(r);
    };
    if (row.kind === 'text') {
      this.#write(p, lines[0]!, text.x, top, colour, value === '' ? text.width : label.width);
      second();
      return;
    }
    const menu = row.kind === 'ref' || row.kind === 'action' || row.kind === 'resetButton';
    // A submenu has a bar only under the cursor; an action always stands in its box.
    if (menu) {
      if (row.kind !== 'ref') this.#thirds(p, focused ? PICTURE.focused : PICTURE.value, at(0, width + 1));
      else if (focused) this.#thirds(p, PICTURE.focused, at(0, width + 1));
      if (row.kind === 'ref' && lines[0]!.trim() !== '' && !c.opensNothing(row)) this.#write(p, '\u25ba', text.x - 2 * cell, top, colour);
      this.#write(p, lines[0]!, text.x, top, colour, text.width);
      return;
    }
    if (focused) this.#thirds(p, PICTURE.focused, label);
    this.#write(p, lines[0]!, text.x, top, colour, label.width);
    if (row.kind === 'password') return;
    if (row.kind === 'date' || row.kind === 'time') { second(); return; }
    this.#valueBox(p, row, value, focused, at(ROW.value, ROW.box), colour);
  }

  #valueBox(p: Painter, row: PageRow, value: string, focused: boolean, rect: Rect, colour: number): void {
    const c = this.controller;
    const o = c.overlay;
    const typed = o?.kind === 'number' && o.row.key === row.key ? o.input.text : null;
    // A number has its box only under the cursor; a list of options always.
    const list = row.kind !== 'numeric' && row.kind !== 'string';
    if (list || focused || typed !== null) this.#thirds(p, focused ? PICTURE.focused : PICTURE.value, rect);
    const shown = typed ?? (list && value.length > ROW.box - 4 ? `${value.slice(0, ROW.box - 7)}...` : value);
    this.#write(p, value === '' && typed === null ? '' : `[${shown}]`, rect.x, rect.y, colour, rect.width);
    if (typed !== null) p.rect({ x: rect.x + this.#font.width(`[${typed}`), y: rect.y + this.#font.lineHeight - 2, width: this.#skin.grid.width, height: 2 }, colour);
    p.region({ id: `value:${row.key}`, role: 'value', rect, label: typed ?? value, rowKey: row.key, origin: row.valueOrigin }, {
      click: (b) => {
        if (b !== 0) this.#right(b);
        else if (row.selectable) { c.focus(c.rows.indexOf(row)); c.activate(row); }
      },
      cursor: 'pointer',
    });
    if (row.valueOrigin.tag === 'simulated') p.mask(rect);
  }

  #scrollBar(p: Painter): void {
    const { list } = this.controller;
    const a = this.#skin.areas.list;
    const r = this.#cells(a.column + a.columns - 1, a.row, 2, a.rows);
    const view = list.options.viewport;
    const column = (n: number, top: number, height: number): void => {
      const pic = this.#pic(n);
      const third = pic ? Math.trunc(pic.height / 3) : 0;
      if (pic) p.ninePatch(pic, { ...r, y: top, height, width: pic.width }, { left: 0, right: 0, top: third, bottom: third }, { middle: 'tile' });
    };
    const step = this.#skin.grid.height;
    const inner = { start: r.y + step, length: r.height - 2 * step };
    column(PICTURE.track, r.y, r.height);
    const thumb = scrollThumb(inner, list.total(), view, list.scroll, 2 * step);
    // The thumb covers whole rows.
    const start = inner.start + Math.round((thumb.start - inner.start) / step) * step;
    const length = Math.max(2 * step, Math.round(thumb.length / step) * step);
    column(PICTURE.thumb, Math.min(start, inner.start + inner.length - length), length);
    p.region({ id: 'scroll-bar', role: 'region', rect: { ...r, y: inner.start, height: inner.length }, label: 'Scroll bar', origin: a.origin }, {
      drag: (_x, y) => { list.scrollTo(scrollFromThumb(inner, length, list.total(), view, y - (length >> 1))); },
    });
    [r.y, r.y + r.height - step].forEach((y, i) => p.region({ id: `scroll:${i}`, role: 'button', rect: { ...r, y, height: step }, label: i === 0 ? 'Up' : 'Down', origin: a.origin }, {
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
    const white = this.#colour(15);
    this.#window = new SkinFlashWindow({
      size,
      page: (p) => this.#page(p),
      window: (p, r, title, close) => this.#windowFrame(p, r, title, close),
      entry: (p, r, text, focused) => { this.#thirds(p, focused ? PICTURE.focused : PICTURE.value, r); this.#centre(p, text, r, white); },
      button: (p, r, text, focused) => { this.#thirds(p, focused ? PICTURE.focused : PICTURE.value, r); this.#centre(p, text, r, white); },
      write: (p, text, left, top) => this.#write(p, text, left, top, white),
      centre: (p, text, r) => this.#centre(p, text, r, white),
      measure: (text) => this.#font.width(text),
      bar: (p, r) => this.#thirds(p, PICTURE.focused, r),
    }, {
      set: () => {}, close: () => { this.#window = null; this.#ctx.requestRedraw(); }, redraw: () => this.#ctx.requestRedraw(),
    }, {
      file: flashFileName(identity), model: identity.board.value ?? '-', version: identity.biosVersion.value ?? '-', date: flashDate(identity), chip: '',
    }, () => this.#ctx.request({ type: 'reset', saved: false }));
    this.#ctx.requestRedraw();
  }

  /** The window picture is two rows of title, one that repeats, and the lower edge. */
  #windowFrame(p: Painter, r: Rect, title: string, cancel: () => void): void {
    const pic = this.#pic(PICTURE.window);
    const row = this.#skin.grid.height;
    if (pic) p.ninePatch(pic, r, { left: 8, right: 8, top: 2 * row, bottom: row }, { middle: 'tile' });
    this.#centre(p, title, { ...r, height: 2 * row }, this.#colour(15));
    const close = this.#pic(PICTURE.close);
    if (!close) return;
    const at = { x: r.x + r.width - close.width, y: r.y, width: close.width, height: row };
    p.picture(close, at.x, at.y, { src: { x: 0, y: (p.hovered('close') ? 1 : 0) * row, width: at.width, height: at.height } });
    p.region({ id: 'close', role: 'button', rect: at, label: 'Close', ...this.#from(PICTURE.close) }, { click: (b) => { if (b === 0) cancel(); }, cursor: 'pointer' });
  }

  #makeDialogs(): Dialogs {
    const f = this.#font;
    const row = this.#skin.grid.height;
    const white = this.#colour(15);
    return new Dialogs({
      font: f, baseline: 3 + f.ascent, line: row, measure: (t) => f.width(t), text: white, selectedText: white,
      back: 0xff202020, frame: this.#colour(9), accent: this.#colour(7), grayed: this.#colour(1), selected: this.#colour(7),
      editText: white, editFill: 0xff000000, item: row, scale: 1024 / 1920, origin: DIALOG,
      window: { side: 12, header: 2 * row, bottom: 0, draw: (p, r, title) => this.#windowFrame(p, r, title, () => { this.controller.cancel(); }) },
      entries: {
        width: 33 * this.#skin.grid.width, below: 2 * row,
        draw: (p, r, text, focused, grayed) => { this.#thirds(p, focused ? PICTURE.focused : PICTURE.value, r); this.#centre(p, text, r, grayed ? this.#colour(1) : white); },
      },
      button: (p, r, label, focused) => { this.#thirds(p, focused ? PICTURE.focused : PICTURE.value, r); this.#centre(p, label, r, white); },
    }, this.#ctx.size);
  }

  #right(button: number): void { if (button === 2) this.controller.run('back'); }
}
