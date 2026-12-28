import type { KeyInput, Origin, PackContext, PackView, PageRow, PointerInput, Rect } from '@aptio/contracts';
import type { Painter, Picture, SetupTexts } from '@aptio/renderer';
import { BitmapFont, DoubleClick, Scene, SetupController, consoleFontData, cutText, formatNumber, plainText, scrollFromThumb, scrollThumb, wrapText } from '@aptio/renderer';
import type { TseStrings } from '../ami-text/strings.ts';
import { readTseStrings } from '../ami-text/strings.ts';
import { Dialogs } from '../shared/dialogs.ts';
import { dialogTheme } from './dialogs.ts';
import type { FlashTexts } from '../gigabyte-windows/classic.ts';
import { flashDate, flashFileName } from '../gigabyte-windows/flash.ts';
import { FanCurves, findText, readFanForms, readSpd, windowOf } from '../gigabyte-windows/model.ts';
import type { ModernKit } from '../gigabyte-windows/modern.ts';
import { ModernFanWindow, ModernFlashWindow, ModernSpdWindow } from '../gigabyte-windows/modern.ts';
import type { BoardWindow } from '../gigabyte-windows/window.ts';
import type { EasyKit, EasyTarget } from '../gigabyte-windows/easy.ts';
import { ModernEasy } from '../gigabyte-windows/easy.ts';
import { HiddenSettings } from '../msi-click5/fans.ts';
import { ucLook } from '../gigabyte-windows/uc-look.ts';
import type { ModernLook } from '../gigabyte-windows/modern.ts';
import { themeNumber } from '../gigabyte-old/themes.ts';
import { memoryOf } from '../shared/memory.ts';
import { modernLook, pictureStrip } from './look.ts';
import type { SetupFont } from './page.ts';
import { PageAssets, PageData } from './page.ts';
import { SetupExtras } from '../shared/extras.ts';
import { EARLIER, FIXED, INFERRED, KEY_MAP, NOT_DRAWN, STATE, notDrawn } from './profile.ts';

/** Form set of the main setup in every Aptio image with Gigabyte's graphical setup. */
const MAIN_FORM_SET = '7B59104A-C00D-4158-87FF-F04D6396A915';
/** CoolGUIDxe and the first of its seven texts for the days of the week. */
const SETUP_MODULE = '3B87CD35-0D65-415E-8B35-0DDADA13F30E';
const FIRST_WEEKDAY = 0x6d;

/** "5.10GHz|x51" on a card: the unit is what follows the last digit, at most 8 characters; a second part follows "|". */
export function splitCardValue(text: string): { number: string; unit: string; extra: string } {
  const [first = '', extra = ''] = text.split('|');
  const digits = /^[^]*\d/.exec(first)?.[0] ?? first;
  return { number: digits.trim(), unit: first.slice(digits.length, digits.length + 8).trim(), extra: extra.trim() };
}

const two = (n: number | undefined): string => String(n ?? 0).padStart(2, '0');
const middle = (room: number, used: number): number => Math.trunc((room - used) / 2);

/** Advanced Mode of "UC BIOS 2.0", drawn from the records of the theme the board starts with. */
export class GigabyteView implements PackView {
  readonly #ctx: PackContext;
  readonly #scene: Scene;
  readonly #data: PageData | null;
  readonly #assets: PageAssets | null;
  readonly #dialogs: Dialogs | null;
  readonly #plain: BitmapFont;
  readonly #clicks = new DoubleClick();
  readonly #unsubscribe: () => void;
  readonly controller: SetupController;
  readonly #extras: SetupExtras;
  readonly #curves = new FanCurves(7);
  #window: BoardWindow | null = null;
  readonly #easy: BoardWindow | null;
  easyMode = false;
  #strings: TseStrings;
  #language: string;

  constructor(ctx: PackContext) {
    this.#ctx = ctx;
    this.#scene = new Scene(ctx.canvasKit, ctx.requestRedraw);
    this.#plain = new BitmapFont(ctx.canvasKit, consoleFontData());
    const data = PageData.read(ctx.resources);
    const assets = data ? new PageAssets(ctx.canvasKit, ctx.resources, data) : null;
    // Without the setup's own fonts every text would sit in the wrong place.
    const usable = assets?.font(24) ? data : null;
    this.#data = usable;
    this.#assets = usable ? assets : null;
    if (!usable) assets?.dispose();
    this.#dialogs = this.#data && this.#assets ? new Dialogs(dialogTheme(this.#data, this.#assets), ctx.size) : null;
    this.#language = ctx.session.language;
    this.#strings = readTseStrings(ctx.session.model, this.#language);
    this.#extras = new SetupExtras(ctx, () => this.controller);
    this.controller = new SetupController(ctx, {
      pageFilter: this.#extras.pageFilter,
      keyMap: KEY_MAP,
      viewport: this.#data ? Math.trunc(this.#data.number('item-list', 'height') / this.#data.number('row', 'height', 32)) : 20,
      popupViewport: 18,
      texts: this.#texts(),
      onActivate: (row, c) => {
        const kind = row.kind === 'ref' && !row.target && !row.grayed ? windowOf(c.englishPrompt(row) ?? row.prompt) : null;
        return kind !== null ? this.#openWindow(kind) : this.#extras.activate(row, c);
      },
    });
    this.#easy = this.#data && this.#assets ? this.#makeEasy(this.#data, this.#assets) : null;
    this.#unsubscribe = ctx.hardware.subscribe(ctx.requestRedraw);
  }

  /** A theme of 2023: other tabs, buttons and stripes than the themes of 2025. */
  get #earlier(): boolean { return this.#data?.number('page', 'earlierTheme') === 1; }

  /** The windows of the earlier theme look as on the boards that have it in the engine before this one. */
  #look(d: PageData, a: PageAssets): ModernLook {
    if (!this.#earlier) return modernLook(d, a);
    return ucLook((n) => a.picture(themeNumber(n)), (p, s, r) => pictureStrip(p, a, [themeNumber(s[0]), themeNumber(s[1]), themeNumber(s[2])], r), (n) => a.font(n)!);
  }

  #makeEasy(d: PageData, a: PageAssets): BoardWindow | null {
    const ctx = this.#ctx;
    const kit: EasyKit = {
      session: ctx.session, hardware: ctx.hardware, size: ctx.size, settings: new HiddenSettings(ctx.session),
      board: (ctx.identity.board.value ?? '-').replace(/-CF$/i, ''), version: ctx.identity.biosVersion.value ?? '-',
      lift: (n) => a.font(n)?.baseline ?? n,
      go: (target) => this.#go(target),
      fanName: this.#byNumber(d.number('button:A100C104', 'text'))?.text ?? 'Smart Fan 6', font: (n) => a.font(n), picture: (n) => a.picture(n),
      background: (p) => { this.#backdrop(p, d, a); this.#clock(p, d, a); }, frame: () => {}, strip: () => {},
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
    const pic = (n: number): Picture | null => a.picture(n);
    const image = (p: Painter, n: number, r: Rect): void => { p.picture(pic(n), r.x, r.y, { width: r.width, height: r.height, filter: 'linear' }); };
    const [easy, advanced] = [pic(0x15), pic(0x0a)];
    if (!easy || !advanced) return null;
    if (this.#earlier) {
      const { modes, easyIcons: icons, corner } = EARLIER;
      return new ModernEasy(kit, actions, {
        text: d.colour('window', 'text', 0xffffffff), accent: d.entry(EARLIER.accent, 0xffff6400), faint: d.entry(9, 0xff787878), grayed: d.entry(EARLIER.grayed, 0xff505050), line: 0xff242424, field: d.entry(4, 0xff505050),
        easy: { picture: easy, x: modes.easyX }, advanced: { normal: advanced, hover: pic(modes.advanced[2]), x: modes.advancedX },
        chip: (p, r, active) => image(p, active ? EARLIER.tab.active : EARLIER.tab.normal, r), button: (p, r, active) => image(p, active ? EARLIER.button.hover : EARLIER.button.normal, r),
        toggle: { on: pic(0x45b), off: pic(0x45a) },
        icons: { help: pic(icons.help), language: pic(icons.language), defaults: pic(icons.defaults), exit: pic(icons.exit), favorites: pic(icons.favorites), search: pic(icons.search), flash: pic(icons.flash), memory: pic(icons.memory), fan: pic(icons.fan), disk: pic(icons.disk) },
        corner: { art: pic(corner.art), drive: pic(corner.drive), x3d: null }, smallFan: pic(icons.fan), fanTitle: true,
      });
    }
    // Both share the middle of the page, like on a board with the earlier theme.
    const x = 1262 - ((easy.width + advanced.width) >> 1);
    const light = (d.colour('window', 'text') & 0xff) < 0x80;
    return new ModernEasy(kit, actions, {
      text: d.colour('window', 'text', 0xffffffff), accent: d.entry(1, 0xffff6400), faint: d.entry(9, 0xff808080), grayed: d.entry(13, 0xff505050), line: light ? 0xffb8b8b8 : 0xff242424, field: d.entry(4, 0xff505050),
      easy: { picture: easy, x }, advanced: { normal: advanced, hover: pic(0x0c), x: x + easy.width },
      chip: (p, r, active) => image(p, active ? 0x41f : 0x41e, r), button: (p, r, active) => image(p, active ? 0x451 : 0x450, r),
      toggle: { on: pic(0x45b), off: pic(0x45a) },
      icons: { help: pic(0x8bf), language: pic(0x8b4), defaults: pic(0x8b9), exit: pic(0x8b8), favorites: pic(0x8b6), search: pic(0x8be), flash: pic(0x8b5), memory: pic(0x8c1), fan: pic(0x8b7), disk: pic(0x80b) },
      corner: { art: pic(0x801), drive: pic(0x806), x3d: pic(0x807) }, smallFan: pic(0xa1e),
    });
  }


  // ----- PackView

  draw(canvas: unknown, timeMs: number): void {
    this.#checkLanguage();
    this.#scene.frame(canvas, timeMs, (p) => {
      p.clear(0xff000000);
      const { controller: c } = this;
      if (!this.#data || !this.#assets) {
        p.text(this.#plain, 'The page layout could not be read from this file.', 20, 40, 0xffffffff);
        p.region({ id: 'no-layout', role: 'region', rect: { x: 0, y: 0, ...this.#ctx.size }, label: 'No page layout in the file' });
        return;
      }
      if (this.#window) this.#window.draw(p, timeMs);
      else if (this.easyMode && this.#easy) this.#easy.draw(p, timeMs);
      else this.#page(p, this.#data, this.#assets);
      if (c.overlay) this.#dialogs?.draw(p, c.overlay, c);
    });
  }

  #page(p: Painter, d: PageData, a: PageAssets): void {
    this.#header(p, d, a);
    this.#tabs(p, d, a);
    this.#list(p, d, a);
    this.#help(p, d, a);
    this.#panel(p, d, a);
    this.#buttons(p, d, a);
    if (this.#earlier && this.controller.depth > 0) this.#below(p, d, a);
  }

  pointer(input: PointerInput): void { this.#scene.pointer(input); }

  key(input: KeyInput): boolean {
    const c = this.controller;
    if (this.#window && !c.overlay && input.key !== 'F12') return this.#window.key(input) || /^F\d+$/.test(input.key);
    const easy = this.#easyKey(input);
    if (easy !== null) return easy;
    if (!c.overlay && input.ctrl && input.key.toLowerCase() === 's' && this.#openWindow('spd')) return true;
    if (!c.overlay && !input.ctrl && !input.alt && !input.shift) {
      if ((input.key === 'F6' && this.#openWindow('fan')) || (input.key === 'F8' && this.#openWindow('flash'))) return true;
      if (input.key === 'Insert' && this.#extras.toggleFavourite()) return true;
      if (input.key === 'F11' && this.#extras.openFavourites()) return true;
      if (input.key === 'F9' && this.#extras.openNamed(/^system info\.?$/i)) return true;
      if (input.key === 'F3') { this.#extras.profiles('save', findText(this.#ctx.session, /^Save Profiles$/)?.text ?? 'Save Profiles'); return true; }
      if (input.key === 'F4') { this.#extras.profiles('load', findText(this.#ctx.session, /^Load Profiles$/)?.text ?? 'Load Profiles'); return true; }
      const other = NOT_DRAWN[input.key];
      if (other !== undefined) { this.#ctx.request(notDrawn(other)); return true; }
      // A tab names this key itself: "Favorites (F11)".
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
    this.#assets?.dispose();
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

  #openWindow(kind: 'fan' | 'spd' | 'flash'): boolean {
    const { session, hardware, identity, size } = this.#ctx;
    const [d, a] = [this.#data, this.#assets];
    if (!d || !a) return false;
    const kit: ModernKit = {
      session, hardware, size, font: (n) => a.font(n), look: this.#look(d, a),
      page: (p, title) => {
        this.#backdrop(p, d, a);
        this.#clock(p, d, a);
        const { title: plate } = EARLIER;
        const f = a.font(this.#earlier ? plate.font : 28);
        if (this.#earlier) p.picture(a.picture(plate.picture), plate.x, plate.y);
        if (f) p.text(f.font, title, 929 - (f.measure(title) >> 1), 54 - (f.line >> 1) + f.baseline, this.#earlier ? d.entry(plate.colour, 0xff151515) : d.colour('window', 'text'));
        p.region({ id: 'window-title', role: 'text', rect: { x: 714, y: 29, width: 430, height: 48 }, label: title });
      },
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
    if (kind === 'fan') {
      const forms = readFanForms(session);
      if (!forms) return false;
      this.#window = new ModernFanWindow(kit, actions, forms, this.#curves, this.#byNumber(d.number('button:A100C104', 'text'))?.text ?? 'Smart Fan 6', (name) => this.#ctx.request(notDrawn(name)));
    } else if (kind === 'spd') {
      if (!readSpd(session, hardware.get(), 0)) return false;
      this.#window = new ModernSpdWindow(kit, actions, named(/^SPD Info$/i, 'SPD Info'), (p) => this.#page(p, d, a));
    } else {
      const about: FlashTexts = {
        file: flashFileName(identity), model: (identity.board.value ?? '-').replace(/-CF$/i, ''), version: identity.biosVersion.value ?? '-', date: flashDate(identity),
        chip: hardware.get().cpu.manufacturer === 'Intel' ? 'Intel SAF mode 32MB' : 'MXIC 25L25673G 32MB',
      };
      this.#window = new ModernFlashWindow(kit, actions, 'Q-Flash', about, () => this.#ctx.request({ type: 'reset', saved: false }));
    }
    this.#ctx.requestRedraw();
    return true;
  }

  // ----- texts

  #checkLanguage(): void {
    if (this.#ctx.session.language === this.#language) return;
    this.#language = this.#ctx.session.language;
    this.#strings = readTseStrings(this.#ctx.session.model, this.#language);
    Object.assign(this.controller.texts, this.#texts());
  }

  #texts(): Partial<SetupTexts> {
    return { ...this.#strings.texts, helpText: this.#find(/F1\s*:\s*Help[^]*F2\s*:\s*Classic Mode[^]*F10\s*:/)?.text ?? this.#strings.helpText };
  }

  /** A text of the image in the chosen language, found by its English wording. */
  #find(english: RegExp): { text: string; origin: Origin } | null {
    for (const table of this.#ctx.session.model.stringTables) {
      const name = Object.keys(table.languages).find((l) => /^en/i.test(l));
      for (const [id, text] of Object.entries((name ? table.languages[name] : undefined) ?? {})) {
        if (english.test(text)) return { text: (table.languages[this.#language]?.[Number(id)] || text).replace(/\r\n?/g, '\n'), origin: table.origin };
      }
    }
    return null;
  }

  /** A text by its number in the string table the main menus use. */
  #byNumber(id: number): { text: string; origin: Origin } | null {
    const { model } = this.#ctx.session;
    const tableId = model.formSets.find((s) => s.id === model.rootMenu[0]?.formSetId)?.stringTableId;
    const table = model.stringTables.find((s) => s.id === tableId);
    const name = Object.keys(table?.languages ?? {}).find((l) => /^en/i.test(l));
    const text = table?.languages[this.#language]?.[id] || (name ? table?.languages[name]?.[id] : undefined);
    return table && text ? { text, origin: table.origin } : null;
  }

  /** A text of the setup module itself. */
  #own(id: number): { text: string; origin: Origin } | null {
    const table = this.#ctx.session.model.stringTables.find((s) => s.id.startsWith(`${SETUP_MODULE}#`));
    const name = Object.keys(table?.languages ?? {}).find((l) => /^en/i.test(l));
    const text = table?.languages[this.#language]?.[id] || (name ? table?.languages[name]?.[id] : undefined);
    return table && text ? { text, origin: table.origin } : null;
  }

  // ----- fixed parts

  #backdrop(p: Painter, d: PageData, a: PageAssets): void {
    if (this.#earlier) {
      const { top, bottom, bottomY, colour } = EARLIER.backdrop;
      p.rect({ x: 0, y: 0, ...this.#ctx.size }, d.entry(colour, 0xff000000));
      p.picture(a.picture(top), 0, 0);
      p.picture(a.picture(bottom), 0, bottomY);
    } else p.picture(a.picture(d.number('background', 'picture')), 0, 0);
    p.region({ id: 'screen', role: 'picture', rect: { x: 0, y: 0, ...this.#ctx.size }, ...withOrigin(d.origin(this.#earlier ? 'page' : 'background', this.#earlier ? 'earlierTheme' : 'picture')) }, { click: (button) => this.#right(button) });
    const logo = a.picture(d.number('logo', 'picture'));
    if (logo) {
      const at = { x: d.number('logo', 'x'), y: d.number('logo', 'y') };
      p.picture(logo, at.x, at.y);
      p.region({ id: 'logo', role: 'picture', rect: { ...at, width: logo.width, height: logo.height }, ...withOrigin(d.origin('logo')) });
    }
  }

  #header(p: Painter, d: PageData, a: PageAssets): void {
    this.#backdrop(p, d, a);
    if (this.#earlier) {
      this.#modes(p, d, a);
      const end = this.#clock(p, d, a);
      const gear = a.picture(EARLIER.gear);
      if (gear && end) p.picture(gear, end.x + end.width + 2, end.y);
      return;
    }
    const icon = (id: string, label: string, run: () => void): void => {
      const widget = `icon:${id}`;
      if (!d.has(widget, 'x')) return;
      const rect = d.rect(widget);
      p.picture(a.picture(d.number(widget, 'picture')), rect.x, rect.y);
      p.region({ id: widget, role: 'button', rect, label, ...withOrigin(d.origin(widget)) }, { click: (button) => { if (button === 0) run(); }, cursor: 'pointer' });
    };
    // What the icons do is taken from their pictures: question mark, camera, magnifier.
    icon('A0001001', 'Help', () => this.controller.run('help'));
    icon('A0001002', 'Screenshot', () => this.controller.run('screenshot'));
    icon('A0001003', 'Search', () => this.controller.run('search'));
    const l = FIXED.languageButton;
    p.picture(a.picture(l.fill), l.x, l.y, { width: l.width, height: l.height });
    const globe = a.picture(l.icon);
    if (globe) p.picture(globe, l.x + middle(l.width, globe.width), l.y + middle(l.height, globe.height));
    p.region({ id: 'language', role: 'button', rect: { x: l.x, y: l.y, width: l.width, height: l.height }, label: 'Language', origin: { tag: 'inferred', rule: 'gigabyte-header-icon-centred' } },
      { click: () => this.#extras.chooseLanguage('System Language'), cursor: 'pointer' });
    this.#clock(p, d, a);
  }

  #modes(p: Painter, d: PageData, a: PageAssets): void {
    const { modes } = EARLIER;
    const origin = d.origin('page', 'earlierTheme');
    const over = p.hovered('mode:easy');
    const easy = a.picture(modes.easy[over ? 2 : 1]);
    const advanced = a.picture(modes.advanced[0]);
    if (easy) {
      p.picture(easy, modes.easyX, 0);
      p.region({ id: 'mode:easy', role: 'button', rect: { x: modes.easyX, y: 0, width: easy.width, height: easy.height }, label: 'Easy Mode', ...withOrigin(origin) }, { click: (b) => { if (b === 0) this.key({ key: 'F2', shift: false, ctrl: false, alt: false }); }, cursor: 'pointer' });
    }
    if (advanced) {
      p.picture(advanced, modes.advancedX, 0);
      p.region({ id: 'mode:advanced', role: 'button', rect: { x: modes.advancedX, y: 0, width: advanced.width, height: advanced.height }, label: 'Advanced Mode', ...withOrigin(origin) });
    }
  }

  #clock(p: Painter, d: PageData, a: PageAssets): Rect | null {
    const small = a.font(d.number('clock', 'dateFontSize'));
    const large = a.font(d.number('clock', 'timeFontSize'));
    if (!small || !large) return null;
    const now = new Date(this.#ctx.hardware.get().clockMs);
    const date = `${two(now.getUTCMonth() + 1)}/${two(now.getUTCDate())}/${now.getUTCFullYear()}`;
    const time = `${two(now.getUTCHours())}:${two(now.getUTCMinutes())}`;
    const dateWidth = small.measure('0000/00/00');
    const width = FIXED.clockGap + dateWidth + large.measure('00:00');
    const height = d.number('clock', 'height');
    const rect = { x: d.number('clock', 'right') - FIXED.clockGap - dateWidth, y: d.number('theme.window:1', 'y') + middle(d.number('theme.window:1', 'height'), height), width, height };
    const colour = d.entry(5, d.colour('window', 'text'));
    // "%02d/%02d/%02d\n%s" in the module: the day of the week stands below the date.
    const lines = [date, this.#own(FIRST_WEEKDAY + now.getUTCDay())?.text].filter((x) => x !== undefined);
    const top = rect.y + middle(height, lines.length * small.line);
    lines.forEach((x, i) => p.text(small.font, x, rect.x, top + i * small.line + small.baseline, colour));
    p.text(large.font, time, rect.x + small.measure(date) + FIXED.clockGap, rect.y + middle(height, large.line) + large.baseline, colour);
    const all = { ...rect, y: Math.min(rect.y, top), height: Math.max(height, lines.length * small.line) };
    p.region({ id: 'clock', role: 'text', rect: all, label: 'Date and time', origin: { tag: 'simulated' } });
    p.mask(all);
    return all;
  }

  /** Tabs of one width across the page, each with an icon. */
  #earlierTabs(p: Painter, d: PageData, a: PageAssets, f: SetupFont): void {
    const c = this.controller;
    const { tab: look } = EARLIER;
    const size = a.picture(look.normal);
    if (!size) return;
    const count = c.tabs.length;
    const step = size.width + (count > 1 ? Math.trunc((d.number('tab', 'room') - count * size.width) / (count - 1)) : 0);
    c.tabs.forEach((tab, i) => {
      const r = { x: d.number('tab', 'firstX') + i * step, y: d.number('tab', 'firstY'), width: size.width, height: size.height };
      const active = i === c.tabBar.index;
      const hover = !active && p.hovered(`tab:${i}`);
      p.picture(a.picture(active || hover ? look.active : look.normal), r.x, r.y);
      const number = EARLIER.tabIcons[i];
      const icon = number === undefined ? null : (hover ? a.picture(number + EARLIER.hoverIcon) : null) ?? a.picture(number);
      const gap = icon ? icon.width + look.iconGap : 0;
      const title = plainText(tab.title);
      const text = cutText(title, f.font, r.width - gap);
      const x = r.x + middle(r.width, f.measure(text) + gap);
      if (icon) p.picture(icon, x, r.y + middle(r.height, icon.height));
      p.text(f.font, text, x + gap, r.y + middle(r.height, f.line) + f.baseline, active || hover ? d.colour('window', 'text') : d.entry(look.text, d.colour('window', 'text')));
      p.region({ id: `tab:${i}`, role: 'tab', rect: r, label: title, origin: tab.origin, focused: active }, {
        click: (button) => { if (button === 0) c.selectTab(i); else this.#right(button); }, cursor: 'pointer',
      });
    });
  }

  #tabs(p: Painter, d: PageData, a: PageAssets): void {
    const c = this.controller;
    const f = a.font(d.number('window', 'fontSize', 24));
    if (!f) return;
    if (this.#earlier) { this.#earlierTabs(p, d, a, f); return; }
    const bar = d.rect('tab-bar');
    const height = d.number('tab', 'height');
    let { x } = bar;
    c.tabs.forEach((tab, i) => {
      const title = plainText(tab.title);
      const width = f.measure(title) + d.number('tab', 'textPadding');
      const r = { x, y: bar.y + d.number('tab', 'y'), width, height };
      const active = i === c.tabBar.index;
      const state = active ? STATE.active : 0;
      const line = d.stateNumber('tab', state, 'frameThickness') ?? 0;
      const colour = d.state('tab', state, 'frame');
      if (line > 0 && colour !== undefined) p.rect({ x: r.x, y: r.y + r.height - line, width: r.width, height: line }, colour);
      p.text(f.font, title, r.x + middle(width, f.measure(title)), r.y + middle(height, f.line) + f.baseline, d.state('tab', state, 'text') ?? d.colour('window', 'text'));
      p.region({ id: `tab:${i}`, role: 'tab', rect: r, label: title, origin: tab.origin, focused: active }, {
        click: (button) => { if (button === 0) c.selectTab(i); else this.#right(button); }, cursor: 'pointer',
      });
      x += width + d.number('tab', 'gap');
    });
  }

  // ----- item list

  #list(p: Painter, d: PageData, a: PageAssets): void {
    const c = this.controller;
    const f = a.font(d.number('window', 'fontSize', 24));
    if (!f) return;
    const area = d.rect('item-list');
    const height = d.number('row', 'height');
    const inset = d.number('row', 'x');
    const scrolls = c.list.total() > c.list.options.viewport;
    const width = area.width - 2 * inset - (scrolls ? FIXED.scrollBar.width : 0);
    p.region({ id: 'menu', role: 'region', rect: area, label: plainText(c.page?.title ?? ''), ...withOrigin(d.origin('item-list')) }, {
      wheel: (delta) => { c.list.scrollBy(Math.sign(delta) * 3); }, click: (button) => this.#right(button),
    });
    if (this.#earlier) {
      const count = c.list.options.viewport;
      for (let i = 0; i < count; i++) {
        p.rect({ x: area.x + inset, y: area.y + i * height, width, height }, d.colour('row', `stripe${(count - i) % 2}`));
      }
    }
    p.clip(area, () => {
      for (const { index, top } of c.list.visible()) {
        const row = c.rows[index];
        if (row) this.#row(p, d, a, f, row, index, { x: area.x + inset, y: area.y + top * height, width, height });
      }
    });
    if (scrolls) this.#scrollBar(p, d, a, { x: area.x + area.width - FIXED.scrollBar.width, y: area.y, width: FIXED.scrollBar.width, height: area.height });
  }

  #row(p: Painter, d: PageData, a: PageAssets, f: SetupFont, row: PageRow, index: number, r: Rect): void {
    const c = this.controller;
    const focused = index === c.list.index && row.selectable;
    if (focused && this.#earlier) pictureStrip(p, a, EARLIER.selection, r);
    else if (focused) p.rect(r, d.state('row', STATE.active, 'fill') ?? 0);
    const colour = d.colour('row', row.grayed || !row.visible ? 'grayedText' : focused ? 'selectedText' : row.kind === 'subtitle' ? 'textRowText' : 'text');
    const cell = d.number('row', 'cellHeight');
    if (row.kind === 'ref' && !c.opensNothing(row)) {
      const marker = a.picture(FIXED.submenuMarker);
      if (marker) p.picture(marker, r.x + d.number('row', 'markerX'), r.y + middle(cell, marker.height));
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
    const top = r.y + d.number('row', 'textY') + f.baseline;
    const labelX = d.number('row', 'labelX');
    const valueX = d.number('row', 'valueX');
    const value = this.#value(row);
    if (value !== '' && memoryOf(this.#ctx.session).favourites.some((x) => x.key === row.key)) {
      const star = a.picture(d.number('row', 'rightMarkerPicture'));
      if (star) p.picture(star, r.x + valueX - FIXED.starGap - star.width, r.y + middle(cell, star.height));
    }
    const room = (value === '' ? r.width : valueX - FIXED.cellGap) - labelX;
    const write = (text: string, x: number, size: number, argb: number): void => {
      p.clip({ x: r.x + x, y: r.y, width: size, height: r.height }, () => p.text(f.font, text, r.x + x, top, argb));
    };
    if (row.prompt !== '') write(plainText(row.prompt).replaceAll('\n', ' '), labelX, room, colour);
    const o = c.overlay;
    const edited = o?.kind === 'number' && o.row.key === row.key ? o.input.text : null;
    if (value === '' && edited === null) return;
    const column = d.number('row', 'extraX1', r.width) - valueX - FIXED.cellGap;
    const box = { x: r.x + valueX, y: r.y + d.number('row', 'textY'), width: column, height: Math.min(cell, r.height - d.number('row', 'textY')) };
    if (edited !== null) p.rect(box, d.colour('row', 'editFill'));
    const shown = edited ?? value;
    // The next columns are empty on these rows, so a long value may run on.
    write(shown, valueX, r.width - valueX, edited === null ? colour : d.colour('row', 'editText'));
    p.region({ id: `value:${row.key}`, role: 'value', rect: { ...box, width: Math.max(column, Math.min(f.font.width(shown), r.width - valueX)) }, label: shown, rowKey: row.key, origin: row.valueOrigin }, act);
    if (row.kind === 'date' || row.kind === 'time') p.mask(box);
  }

  /** Only date and time get brackets; every other value stands as it is. */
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

  #scrollBar(p: Painter, d: PageData, a: PageAssets, r: Rect): void {
    const { list } = this.controller;
    const view = list.options.viewport;
    p.picture(a.picture(FIXED.scrollBar.arrow), r.x, r.y);
    p.picture(a.picture(FIXED.scrollBar.arrow), r.x, r.y + r.height - r.width, { flipY: true });
    const track = { start: r.y + r.width, length: r.height - 2 * r.width };
    const thumb = scrollThumb(track, list.total(), view, list.scroll, 24);
    p.rect({ x: r.x + 3, y: thumb.start, width: r.width - 6, height: thumb.length }, d.state('info-panel', 0, 'frame') ?? (this.#earlier ? d.entry(EARLIER.accent, 0xffff6400) : 0xff808080));
    p.region({ id: 'scroll-bar', role: 'region', rect: r, label: 'Scroll bar: its look is not read from the file', origin: INFERRED.scrollBar }, {
      press: (_button, _x, y) => { if (y < track.start) list.scrollBy(-1); else if (y >= track.start + track.length) list.scrollBy(1); },
      drag: (_x, y) => { list.scrollTo(scrollFromThumb(track, thumb.length, list.total(), view, y - (thumb.length >> 1))); },
    });
  }

  // ----- help, panel, buttons

  #help(p: Painter, d: PageData, a: PageAssets): void {
    const f = a.font(d.number('help', 'fontSize'));
    const text = plainText(this.controller.focused?.help ?? '');
    if (!f || text === '') return;
    const rect = d.rect('help');
    p.clip(rect, () => {
      wrapText(text, f.font, rect.width - 2 * FIXED.help.x).forEach((l, i) => {
        p.text(f.font, l.text, rect.x + FIXED.help.x, rect.y + FIXED.help.y + i * f.line + f.baseline, d.colour('help', 'text'));
      });
    });
    p.region({ id: 'help', role: 'help', rect, label: text, ...withOrigin(d.origin('help')) });
  }

  /**
   * An ordinary form of the main form set, drawn as cards: a subtitle is a heading, a text row is a value card,
   * two of them side by side. Positions and sizes come from the panel code of the setup module (docs/pack-gigabyte.md).
   */
  #panel(p: Painter, d: PageData, a: PageAssets): void {
    const rect = d.rect('info-panel');
    const colour = d.state('info-panel', 0, 'frame');
    if (colour !== undefined) p.frame(rect, colour, d.stateNumber('info-panel', 0, 'frameThickness') ?? 1);
    const { resources, session } = this.#ctx;
    const form = resources.geometry.find((g) => g.page === 'gigabyte/info-panel' && g.property === 'form');
    const formSet = form && session.model.formSets.find((s) => s.guid === MAIN_FORM_SET && s.forms.some((x) => x.formId === form.value));
    if (form && formSet) {
      p.region({ id: 'info-panel', role: 'region', rect, label: 'Information panel', origin: form.origin }, { click: (button) => this.#right(button) });
      p.clip(rect, () => this.#cards(p, d, a, rect, session.page({ formSetId: formSet.id, formId: form.value }).rows));
      return;
    }
    const f = a.font(22);
    const note = 'Not read from the file yet';
    if (f) p.text(f.font, note, rect.x + middle(rect.width, f.measure(note)), rect.y + middle(rect.height, f.line) + f.baseline, d.colour('row', 'grayedText'));
    p.region({ id: 'info-panel', role: 'region', rect, label: 'Information panel: its content is not read from the file yet', origin: INFERRED.panel });
  }

  #cards(p: Painter, d: PageData, a: PageAssets, panel: Rect, rows: PageRow[]): void {
    const { cards } = FIXED;
    let y = cards.top;
    let second = false;
    for (const row of rows) {
      if (!row.visible || row.grayed || (row.kind !== 'text' && row.kind !== 'subtitle')) continue;
      if (row.kind === 'subtitle') {
        if (second) y += cards.valueStep;
        second = false;
        const rect = { x: panel.x + cards.x, y: panel.y + y, width: cards.headingWidth, height: cards.headingHeight };
        const title = plainText(row.prompt).trim();
        const f = a.font(cards.headingFont);
        const line = title === '' ? a.picture(cards.linePicture) : null;
        if (line) p.picture(line, rect.x + 4, rect.y + (rect.height >> 1), { width: rect.width - 8, height: 1 });
        if (f && title !== '') p.text(f.font, title, rect.x, rect.y + cards.headingTextY + f.baseline, d.entry(cards.headingColour));
        p.region({ id: `panel:${row.key}`, role: 'text', rect, label: title, rowKey: row.key, origin: row.origin });
        y += cards.headingStep;
        continue;
      }
      const rect = { x: panel.x + (second ? cards.secondX : cards.x), y: panel.y + y, width: second ? cards.secondWidth : cards.firstWidth, height: cards.valueHeight };
      this.#card(p, d, a, rect, row);
      if (second) y += cards.valueStep;
      second = !second;
    }
  }

  #card(p: Painter, d: PageData, a: PageAssets, rect: Rect, row: PageRow): void {
    const { cards } = FIXED;
    const [label, value, unit, extra] = [a.font(cards.labelFont), a.font(cards.valueFont), a.font(cards.unitFont), a.font(cards.extraFont)];
    if (!label || !value || !unit || !extra) return;
    const text = plainText(row.valueText).trim();
    const name = plainText(row.prompt).trim();
    p.clip(rect, () => {
      p.text(label.font, name, rect.x, rect.y + cards.labelY + label.baseline, d.entry(cards.labelColour));
      const colour = d.entry(cards.valueColour);
      const parts = splitCardValue(text);
      p.text(value.font, parts.number, rect.x, rect.y + cards.valueY + value.baseline, colour);
      let x = rect.x + value.measure(parts.number) + cards.gap;
      if (parts.unit !== '') {
        p.text(unit.font, parts.unit, x, rect.y + cards.unitY + unit.baseline, colour);
        x += unit.measure(parts.unit) + cards.extraGap;
      }
      if (parts.extra !== '') p.text(extra.font, parts.extra, x, rect.y + cards.valueY + value.line - extra.line + extra.baseline, colour);
    });
    p.region({ id: `panel:${row.key}`, role: 'value', rect, label: `${name}: ${text}`, rowKey: row.key, origin: row.valueOrigin });
    // Measured by the board while the page is open, so never part of a comparison.
    if (row.valueOrigin.tag === 'simulated') p.mask({ ...rect, y: rect.y + cards.valueY, height: rect.height - cards.valueY });
  }

  /** Smart Fan, Q-Flash, help and search, each with the picture its record names. */
  #earlierButtons(p: Painter, d: PageData, a: PageAssets, f: SetupFont): void {
    const press = (key: string) => (): void => { this.key({ key, shift: false, ctrl: false, alt: false }); };
    const flash = d.origin('button:A100C103');
    const list: [id: string, text: { text: string; origin: Origin } | null, suffix: string, name: string, run: () => void][] = [
      ['A100C104', this.#byNumber(d.number('button:A100C104', 'text')), ' [F6]', 'Smart Fan', press('F6')],
      ['A100C103', flash ? { text: 'Q-Flash', origin: flash } : null, ' [F8]', 'Q-Flash', press('F8')],
      ['A100C114', this.#own(d.number('button:A100C114', 'text') & 0x7fff), '', 'Help', press('F1')],
      ['A100C10C', null, '', 'Search', () => this.controller.run('search')],
    ];
    for (const [id, text, suffix, name, run] of list) {
      const widget = `button:${id}`;
      if (!d.has(widget, 'x')) continue;
      const r = d.rect(widget);
      p.picture(a.picture(p.hovered(widget) ? EARLIER.button.hover : EARLIER.button.normal), r.x, r.y, { width: r.width, height: r.height, filter: 'linear' });
      const icon = a.picture(d.number(widget, 'picture'));
      const gap = icon ? icon.width + (text ? 4 : 0) : 0;
      const label = text ? `${text.text}${suffix}` : '';
      const shown = cutText(label, f.font, r.width - gap - 4);
      const x = r.x + middle(r.width, f.measure(shown) + gap);
      if (icon) p.picture(icon, x, r.y + middle(r.height, icon.height));
      p.text(f.font, shown, x + gap, r.y + middle(r.height, f.line) + f.baseline, d.colour('window', 'text'));
      p.region({ id: widget, role: 'button', rect: r, label: label || name, ...withOrigin(text?.origin ?? d.origin(widget)) }, { click: (b) => { if (b === 0) run(); else this.#right(b); }, cursor: 'pointer' });
    }
  }

  /** What the earlier theme adds to a page below a tab's own: where one is, and the way back. */
  #below(p: Painter, d: PageData, a: PageAssets): void {
    const { path, back } = EARLIER;
    const f = a.font(d.number('window', 'fontSize', 24));
    if (f) {
      const rect = { x: path.x, y: path.y, width: d.number('item-list', 'width'), height: path.height };
      const text = cutText(this.controller.trail.map((x) => plainText(x).trim()).filter((x) => x !== '').join(path.separator), f.font, rect.width);
      p.text(f.font, text, rect.x, rect.y + middle(rect.height, f.line) + f.baseline, d.colour('window', 'text'));
      p.region({ id: 'path', role: 'text', rect, label: text, origin: INFERRED.path });
    }
    const [pic, b, text] = [a.picture(back.picture), a.font(back.font), this.#own(back.text)];
    if (!pic || !b || !text) return;
    const room = d.rect('theme.window:6');
    const width = pic.width + back.gap + b.measure(text.text);
    const x = room.x + middle(room.width, width);
    p.picture(pic, x, room.y + middle(room.height, pic.height));
    p.text(b.font, text.text, x + pic.width + back.gap, room.y + middle(room.height, b.line) + b.baseline, p.hovered('back') ? back.hover : d.colour('window', 'text'));
    p.region({ id: 'back', role: 'button', rect: { x, y: room.y, width, height: room.height }, label: text.text, origin: text.origin }, { click: (button) => { if (button === 0 || button === 2) this.controller.run('back'); }, cursor: 'pointer' });
  }

  #buttons(p: Painter, d: PageData, a: PageAssets): void {
    const f = a.font(FIXED.buttonFont);
    if (this.#earlier) { if (f) this.#earlierButtons(p, d, a, f); return; }
    const button = (id: string, text: { text: string; origin: Origin } | null, key: string): void => {
      const widget = `button:${id}`;
      if (!d.has(widget, 'x') || !text || !f) return;
      const rect = d.rect(widget);
      const label = `${text.text} [${key}]`;
      p.picture(a.picture(d.stateNumber('button', 0, 'fillPicture') ?? 0), rect.x, rect.y, { width: rect.width, height: rect.height });
      const shown = cutText(label, f.font, rect.width - 8);
      p.text(f.font, shown, rect.x + middle(rect.width, f.measure(shown)), rect.y + middle(rect.height, f.line) + f.baseline, d.state('button', 0, 'text') ?? d.colour('window', 'text'));
      p.region({ id: widget, role: 'button', rect, label, origin: text.origin }, { click: (b) => { if (b === 0) this.key({ key, shift: false, ctrl: false, alt: false }); }, cursor: 'pointer' });
    };
    // A fixed text in the module, the same in every language.
    const origin = d.origin('button:A100C103');
    button('A100C103', origin ? { text: 'Q-Flash', origin } : null, 'F8');
    button('A100C104', this.#byNumber(d.number('button:A100C104', 'text')), 'F6');
  }

  #right(button: number): void {
    if (button !== 2) return;
    if (this.#window) this.#window.key({ key: 'Escape', shift: false, ctrl: false, alt: false });
    else this.controller.run('back');
  }
}

const withOrigin = (origin: Origin | undefined): { origin?: Origin } => (origin ? { origin } : {});
