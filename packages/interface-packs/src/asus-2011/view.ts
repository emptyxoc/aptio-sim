import type { HostRequest, KeyInput, Origin, PackContext, PackView, PageRow, PointerInput, Rect } from '@aptio/contracts';
import type { Painter, Picture, SetupTexts } from '@aptio/renderer';
import {
  BitmapFont, DoubleClick, OptionPopup, PictureCache, Scene, SetupController, cutText, formatNumber, plainText, scrollFromThumb, scrollThumb, weekday, wrapText,
} from '@aptio/renderer';
import type { TseStrings } from '../ami-text/strings.ts';
import { readTseStrings } from '../ami-text/strings.ts';
import { setupFont } from '../ami-text/view.ts';
import type { WindowActions } from '../gigabyte-windows/window.ts';
import { HiddenSettings } from '../msi-click5/fans.ts';
import { Dialogs } from '../shared/dialogs.ts';
import { SetupExtras } from '../shared/extras.ts';
import { memoryOf } from '../shared/memory.ts';
import type { EzTarget } from './ez.ts';
import { Asus2011Ez, EZ_PICTURES } from './ez.ts';
import { NoteWindow2011 } from './note.ts';
import type { Design } from './profile.ts';
import type { TabKind } from './profile.ts';
import { CELL_HEIGHT, CELL_WIDTH, INFERRED, tabKind, tabPicture } from './profile.ts';

const AMITSE = 'B1DA0ADF-4F77-4070-A88E-BFFE1C60529A';
const WHITE = 0xffffffff;
/** The row bar and the value beside it. */
const BAR = { x: 40, width: 456, height: 24 };
const VALUE = { x: 504, width: 120 };
/** Text values end here, date and time too. */
const VALUE_END = 624;
const LINK = { icon: 48, text: 72, width: 424 };
/** ROG tabs: a tab that would end right of this goes to the second page. */
const TABS_END = 848;
const two = (n: number | undefined): string => String(n ?? 0).padStart(2, '0');
const notDrawn = (what: string): HostRequest => ({ type: 'blocked-function', name: what, reason: 'not-drawn' });
type State = 0 | 1 | 2;
/** One button of the Exit window; null is the line between two groups. */
type ExitItem = { label: string; run(): void; key?: string; help?: string; origin?: Origin } | null;

/** Advanced Mode of ASUS setups from 2011 to 2014 (docs/pack-asus-2011.md). */
export class Asus2011View implements PackView {
  readonly #ctx: PackContext;
  readonly #d: Design;
  readonly #scene: Scene;
  readonly #font: BitmapFont;
  readonly #pictures: PictureCache;
  readonly #dialogs: Dialogs;
  readonly #clicks = new DoubleClick();
  readonly controller: SetupController;
  #strings: TseStrings;
  #legend: string[] = [];
  #language: string;
  /** The Exit menu is a window over the page, not a tab. */
  #exit: { items: ExitItem[]; index: number } | null = null;
  readonly #extras: SetupExtras;
  readonly #ez: Asus2011Ez | null;
  #note: NoteWindow2011 | null = null;
  ezMode = false;
  #helpAt = { key: '', line: 0 };

  constructor(ctx: PackContext, design: Design) {
    this.#ctx = ctx;
    this.#d = design;
    this.#scene = new Scene(ctx.canvasKit, ctx.requestRedraw);
    this.#font = new BitmapFont(ctx.canvasKit, setupFont(ctx));
    this.#pictures = new PictureCache(ctx.canvasKit, ctx.resources, { bmpAlpha: true });
    this.#language = ctx.session.language;
    this.#strings = readTseStrings(ctx.session.model, this.#language);
    this.#legend = this.#readLegend();
    this.#dialogs = new Dialogs(this.#theme(), ctx.size);
    this.#extras = new SetupExtras(ctx, () => this.controller);
    this.controller = new SetupController(ctx, {
      keyMap: { ...this.#strings.keyMap, F12: 'screenshot' },
      viewport: design.rows,
      rowHeight: (row) => this.#height(row),
      popupViewport: 20,
      texts: { ...this.#strings.texts, helpText: this.#strings.helpText },
      tabFilter: (tabs) => tabs.filter((t) => this.#kind(t.formId) !== 'exit'),
      onCommand: (command, c) => {
        if (command !== 'exit' && !(command === 'back' && c.depth === 0)) return false;
        this.#openExit();
        return this.#exit !== null;
      },
      pageFilter: this.#extras.pageFilter,
      onSaved: (changes) => { memoryOf(ctx.session).lastSaved = changes; },
      onActivate: (row, c) => {
        if (/^asus ez mode$/i.test(plainText(c.englishPrompt(row) ?? row.prompt).trim())) { this.#toEz(); return true; }
        if (row.kind !== 'checkbox' || row.options || !c.canEdit(row)) return false;
        const options = [{ value: false, text: this.#strings.disabled }, { value: true, text: this.#strings.enabled }];
        c.overlay = { kind: 'options', row, popup: new OptionPopup(options, row.value === true || row.value === 1, options.length) };
        ctx.requestRedraw();
        return true;
      },
    });
    // My Favorites comes first on ROG boards and is empty until items are added.
    const first = this.controller.tabs.findIndex((t) => this.#kind(t.formId) !== 'favorites');
    if (first > 0) this.controller.selectTab(first);
    this.#ez = this.#makeEz();
  }

  // ----- EZ Mode

  #makeEz(): Asus2011Ez | null {
    const ctx = this.#ctx;
    const pictures = new Map(ctx.resources.pictures.filter((p) => p.origin.moduleGuid === EZ_PICTURES).map((p) => [p.index, p.id]));
    if (!pictures.has(0x200) || !pictures.has(0x205)) return null;
    const f = this.#font;
    return new Asus2011Ez({
      session: ctx.session, hardware: ctx.hardware, settings: new HiddenSettings(ctx.session), finder: this.#extras.finder, size: ctx.size,
      board: ctx.identity.board.value ?? '-', version: ctx.identity.biosVersion.value ?? '-', shortcut: this.#addsShortcuts, faint: this.#d.colours.version,
      face: { font: f, baseline: f.ascent, line: CELL_HEIGHT, measure: (t) => f.width(t) },
      own: (n) => { const id = pictures.get(n); return id === undefined ? null : this.#pictures.get(id); },
      common: (n) => this.#picture('common', n), advanced: (n) => this.#picture('advanced', n),
      pieces: (p, r, state) => this.#pieces(p, r, state), go: (target) => this.#go(target),
    }, this.#actions(() => this.#openExit()));
  }

  #actions(close: () => void): WindowActions {
    const { session, requestRedraw } = this.#ctx;
    return {
      set: (row, value) => {
        const r = session.setValue(row.key, value as never);
        if (!r.ok) this.controller.refuse(r.reason);
        else if (r.warning) this.controller.warn(r.warning);
        this.controller.refresh();
      },
      close, redraw: () => requestRedraw(),
    };
  }

  /** The key list says so: "F4: Add to Shortcut and My Favorites". */
  get #addsShortcuts(): boolean { return this.#strings.legendKeys.some((e) => e.key === 'F4') || this.#legend.some((l) => /^F4\s*:/.test(l)); }

  #toEz(): void {
    if (!this.#ez) { this.#ctx.request(notDrawn('EZ Mode')); return; }
    this.ezMode = true;
    this.#ctx.requestRedraw();
  }

  #toAdvanced(): void { this.ezMode = false; this.controller.refresh(); this.#ctx.requestRedraw(); }

  #go(target: EzTarget): void {
    const c = this.controller;
    switch (target) {
      case 'exit': this.#openExit(); break;
      case 'advanced': c.ask('', this.#text(/^Enter Advanced Mode\?$/) ?? 'Enter Advanced Mode?', () => this.#toAdvanced()); break;
      case 'language': this.#extras.chooseLanguage(this.#text(/^Select Language$/) ?? 'Select Language'); break;
      case 'boot': this.#extras.bootMenu('Boot Menu'); break;
      case 'defaults': c.run('optimized-defaults'); break;
      case 'shortcut': this.#shortcut(); break;
      case 'clock': this.#extras.setClock('System Date & Time'); break;
      case 'sata': {
        const drives = this.#ctx.hardware.get().storage.filter((d) => d.kind.startsWith('sata') || d.kind === 'optical');
        c.message({ title: this.#text(/^SATA Information$/) ?? 'SATA Information', text: drives.map((d) => `${d.port}: ${d.model} (${d.capacityGB.toFixed(1)}GB)`).join('\n') || '-', buttons: [{ id: 'ok', label: c.texts.ok }] });
        break;
      }
    }
    this.#ctx.requestRedraw();
  }

  /** The entries added with F4. What a new board has in this list is not known. */
  #shortcut(): void {
    if (!this.#addsShortcuts) { this.#ctx.request(notDrawn('Shortcut')); return; }
    const { session } = this.#ctx;
    const entries = memoryOf(session).favourites.flatMap((f) => { const row = session.page(f.ref).rows.find((r) => r.key === f.key); return row ? [{ f, row }] : []; });
    const title = this.#text(/^Shortcut$/) ?? 'Shortcut';
    if (entries.length === 0) { this.controller.message({ title, text: '-', buttons: [{ id: 'ok', label: this.controller.texts.ok }] }); return; }
    this.controller.choose(title, entries.map(({ row }, i) => ({ value: i, text: plainText(row.prompt).trim() })), null, (v) => {
      const e = entries[Number(v)];
      if (e) { this.ezMode = false; this.controller.goTo(e.f.ref, e.f.key); }
    });
  }

  #openNote(): void {
    const f = this.#font;
    this.#note = new NoteWindow2011({
      face: { font: f, baseline: f.ascent, line: CELL_HEIGHT, measure: (t) => f.width(t) }, size: this.#ctx.size,
      window: (p, r, title) => this.#window(p, r, title), pieces: (p, r, state) => this.#pieces(p, r, state),
    }, memoryOf(this.#ctx.session), this.#actions(() => { this.#note = null; }));
    this.#ctx.requestRedraw();
  }

  #lastModified(): void {
    const c = this.controller;
    const lines = memoryOf(this.#ctx.session).lastSaved.map((x) => `${plainText(x.prompt).trim()} [${x.from}]->[${x.to}]`);
    c.message({ title: 'Last Modified', text: lines.slice(0, 24).join('\n') || '-', buttons: [{ id: 'ok', label: c.texts.ok }] });
  }

  // ----- PackView

  draw(canvas: unknown, timeMs: number): void {
    if (this.#ctx.session.language !== this.#language) {
      this.#language = this.#ctx.session.language;
      this.#strings = readTseStrings(this.#ctx.session.model, this.#language);
      Object.assign(this.controller.texts, this.#strings.texts satisfies Partial<SetupTexts>, { helpText: this.#strings.helpText });
      this.#legend = this.#readLegend();
      this.#exit = null;
    }
    this.#scene.frame(canvas, timeMs, (p) => {
      p.clear(0xff000000);
      if (this.ezMode && this.#ez) this.#ez.draw(p, timeMs); else this.#page(p);
      this.#note?.draw(p, timeMs);
      if (this.#exit) this.#exitMenu(p, this.#exit);
      if (this.controller.overlay) this.#dialogs.draw(p, this.controller.overlay, this.controller);
    });
  }

  #page(p: Painter): void {
    this.#frame(p);
    this.#tabs(p);
    if (this.controller.depth > 0) this.#crumb(p);
    this.#list(p);
    this.#help(p);
  }

  pointer(input: PointerInput): void { this.#scene.pointer(input); }

  key(input: KeyInput): boolean {
    const plain = !input.shift && !input.ctrl && !input.alt;
    if (this.#exit && !this.controller.overlay) return this.#exitKey(input.key);
    if (this.#note && !this.controller.overlay) return this.#note.key(input) || true;
    if (!this.controller.overlay && plain) {
      if (input.key === 'F7' && this.#ez) { if (this.ezMode) this.#go('advanced'); else this.#toEz(); return true; }
      if (input.key === 'F3' && (this.ezMode || this.#addsShortcuts)) { this.#shortcut(); return true; }
      if (input.key === 'F4' && !this.ezMode && this.#addsShortcuts) { if (!this.#extras.toggleFavourite()) this.#ctx.request(notDrawn('Add to Shortcut')); return true; }
      if (input.key === 'F8' && (this.ezMode || this.#strings.legendKeys.some((e) => e.key === 'F8'))) { this.#go('boot'); return true; }
    }
    if (this.ezMode && this.#ez && !this.controller.overlay && !/^F(?:1|5|10|12)$/.test(input.key)) return this.#ez.key(input) || true;
    if (this.controller.key(input)) return true;
    const named = this.controller.overlay || !plain ? undefined : this.#strings.legendKeys.find((e) => e.key === input.key);
    if (named) this.#ctx.request(notDrawn(named.label));
    return named !== undefined;
  }

  regions(): ReturnType<Scene['regions']> { return this.#scene.regions(); }
  masks(): Rect[] { return this.#scene.masks(); }
  cursor(): 'default' | 'pointer' | 'text' | 'none' { return this.#scene.cursor(); }

  dispose(): void {
    this.controller.dispose();
    this.#scene.dispose();
    this.#font.dispose();
    this.#pictures.dispose();
  }

  // ----- helpers

  readonly #kinds = new Map<number, TabKind | null>();
  #kind(formId: number): TabKind | null {
    const known = this.#kinds.get(formId);
    if (known !== undefined) return known;
    const { model } = this.#ctx.session;
    const entry = model.rootMenu.find((x) => x.formId === formId);
    const set = model.formSets.find((s) => s.id === entry?.formSetId);
    const id = set?.forms.find((x) => x.formId === formId)?.titleId;
    const languages = model.stringTables.find((t) => t.id === set?.stringTableId)?.languages ?? {};
    const english = Object.keys(languages).find((l) => /^en/i.test(l));
    const kind = id === undefined || !english ? null : tabKind(plainText(languages[english]?.[id] ?? ''));
    this.#kinds.set(formId, kind);
    return kind;
  }

  #picture(pack: 'advanced' | 'common', index: number): Picture | null {
    const id = this.#d.id(pack, index);
    return id === null ? null : this.#pictures.get(id);
  }

  #write(p: Painter, text: string, x: number, top: number, colour: number, width = 1024): void {
    p.text(this.#font, cutText(text, this.#font, width), x, top + this.#font.ascent, colour);
  }

  #centre(p: Painter, text: string, x: number, width: number, top: number, colour: number): void {
    this.#write(p, text, x + Math.trunc((width - this.#font.width(text)) / 2), top, colour, width);
  }

  /** A button of three pieces: left end, repeated middle, right end. `base` is its right end. */
  #pieces(p: Painter, r: Rect, state: State): void {
    const base = 0x250 + state * 3;
    const right = this.#picture('common', base);
    const left = this.#picture('common', base + 1);
    const lw = left?.width ?? 0;
    const rw = right?.width ?? 0;
    p.picture(left, r.x, r.y);
    p.picture(this.#picture('common', base + 2), r.x + lw, r.y, { width: r.width - lw - rw });
    p.picture(right, r.x + r.width - rw, r.y);
  }

  /** A text of the setup browser in the chosen language, found by its English wording. */
  #text(english: RegExp): string | null {
    for (const table of this.#ctx.session.model.stringTables) {
      if (!table.moduleId.toUpperCase().startsWith(AMITSE)) continue;
      const name = Object.keys(table.languages).find((l) => /^en/i.test(l));
      for (const [id, text] of Object.entries((name ? table.languages[name] : undefined) ?? {})) {
        if (english.test(plainText(text).trim())) return table.languages[this.#language]?.[Number(id)] || text;
      }
    }
    return null;
  }

  /** Each image has the key list twice or more. The one shown names F12 (both boards with screenshots) and not F6. */
  #readLegend(): string[] {
    const own = this.#text(/Select Screen(?![\s\S]*F6\s*:)[\s\S]*F12\s*: Print Screen$/);
    return (own === null ? this.#strings.legend : plainText(own).trim().split(/\r?\n/)).map((l) => l.trim());
  }

  #theme(): ConstructorParameters<typeof Dialogs>[0] {
    const c = this.#d.colours;
    const rog = this.#d.kind === 'rog';
    const f = this.#font;
    return {
      font: f, baseline: f.ascent, line: CELL_HEIGHT, measure: (t) => f.width(t),
      back: rog ? 0xff363636 : 0xff617a82, text: WHITE, frame: 0xff878787, accent: rog ? 0xffe90000 : 0xff43aecc, grayed: c.grayed,
      selected: rog ? c.bar : 0xff43aecc, selectedText: WHITE, editText: 0xff000000, editFill: 0xffa0a0a0,
      item: CELL_HEIGHT, scale: 1024 / 1920, origin: INFERRED.dialog,
      window: { side: 24, header: 44, bottom: CELL_HEIGHT, draw: (p, r, title) => this.#window(p, r, title) },
      button: (p, r, label, focused) => {
        const height = this.#picture('common', 0x250)?.height ?? r.height;
        this.#pieces(p, { ...r, y: r.y + ((r.height - height) >> 1), height }, focused ? 1 : 0);
        this.#centre(p, label, r.x, r.width, r.y + ((r.height - CELL_HEIGHT) >> 1), WHITE);
      },
    };
  }

  #window(p: Painter, r: Rect, title: string): void {
    for (const [base, y, height] of [[0x240, r.y, 44], [0x243, r.y + 44, r.height - 44]] as const) {
      const right = this.#picture('common', base);
      const left = this.#picture('common', base + 1);
      const lw = left?.width ?? 0;
      const rw = right?.width ?? 0;
      const part = (pic: Picture | null): { src: Rect } | object => (pic ? { src: { x: 0, y: 0, width: pic.width, height: Math.min(height, pic.height) } } : {});
      const middle = this.#picture('common', base + 2);
      p.picture(left, r.x, y, part(left));
      p.picture(middle, r.x + lw, y, { ...part(middle), width: r.width - lw - rw, height });
      p.picture(right, r.x + r.width - rw, y, part(right));
    }
    p.rect({ x: r.x, y: r.y + r.height - 1, width: r.width, height: 1 }, this.#d.kind === 'rog' ? 0xff575757 : 0xff000000);
    this.#centre(p, title, r.x, r.width, r.y + 12, WHITE);
  }

  // ----- fixed parts

  #frame(p: Painter): void {
    const d = this.#d;
    const c = d.colours;
    const rog = d.kind === 'rog';
    const { size } = this.#ctx;
    if (rog) {
      p.picture(this.#picture('common', 0x200), 0, 0);
      p.picture(this.#picture('advanced', 0x101), 0, 0);
      // The logo changes to the board's name and back; how long each picture stays was not found, so the first one stays.
      p.picture(this.#picture('advanced', 0x210), 0, 0);
    } else {
      p.picture(this.#picture('advanced', 0x101), 0, 0);
      const title = this.#picture('advanced', 0x141);
      // On ROG boards (M5 Gene, Crosshair V Formula-Z) logo and title are part of the background, and this picture is another one.
      if (title?.width === 167) {
        p.picture(this.#picture('advanced', 0x140), 13, 8);
        p.picture(title, 113, 8);
        p.picture(this.#picture('advanced', 0x142), 113 + title.width, 8);
      }
    }
    p.region({ id: 'screen', role: 'picture', rect: { x: 0, y: 0, ...size }, origin: d.origin }, { click: (button) => this.#right(button) });
    const { version } = this.#strings;
    if (version) {
      this.#centre(p, version, 0, size.width, size.height - 22, c.version);
      p.region({ id: 'version', role: 'text', rect: { x: 0, y: size.height - 22, width: size.width, height: CELL_HEIGHT }, label: version, origin: this.#strings.origin });
    }

    const exit = rog ? { x: 828, y: 9, width: 156, height: 29 } : { x: 894, y: 5, width: 120, height: 26 };
    const state: State = this.#exit ? 1 : p.hovered('exit') ? 2 : 0;
    const label = plainText(this.#ctx.session.tabs().find((t) => this.#kind(t.formId) === 'exit')?.title ?? '').trim();
    if (rog) {
      this.#pieces(p, exit, state === 1 ? 2 : state);
      p.picture(this.#picture('common', 0x25b), 847, 14);
      this.#centre(p, label, 828, 156, 14, WHITE);
    } else {
      p.picture(this.#picture('advanced', state === 0 ? 0x11b : 0x11c), exit.x, exit.y);
      this.#centre(p, label, exit.x, exit.width, 8, state === 0 ? c.tab : c.tabHover);
    }
    p.region({ id: 'exit', role: 'button', rect: exit, label, origin: d.origin }, { click: (b) => { if (b === 0) this.#openExit(); }, cursor: 'pointer' });
  }

  #tabs(p: Painter): void {
    const c = this.controller;
    const colours = this.#d.colours;
    const rog = this.#d.kind === 'rog';
    interface Place { index: number; page: number; rect: Rect; icon: Picture | null }
    const places: Place[] = [];
    let x = 40;
    let page = 0;
    c.tabs.forEach((tab, index) => {
      const state: State = index === c.tabBar.index ? 2 : p.hovered(`tab:${index}`) ? 1 : 0;
      const number = tabPicture(this.#kind(tab.formId), state);
      const icon = number === null ? null : this.#picture('advanced', number);
      if (!rog) { places.push({ index, page, icon, rect: { x: 8 + 169 * index, y: 50, width: 162, height: 72 } }); return; }
      const width = (icon?.width ?? 0) + this.#font.width(plainText(tab.title).trim()) + 40;
      if (x + width > TABS_END && x > 40) { x = 40; page++; }
      places.push({ index, page, icon, rect: { x, y: 52, width, height: 28 } });
      x += width;
    });
    const shown = places.find((t) => t.index === c.tabBar.index)?.page ?? 0;
    for (const { index, rect, icon, page: at } of places) {
      if (at !== shown) continue;
      const tab = c.tabs[index]!;
      const label = plainText(tab.title).trim();
      const active = index === c.tabBar.index;
      const colour = active ? colours.tabActive : p.hovered(`tab:${index}`) ? colours.tabHover : colours.tab;
      if (rog) {
        p.picture(icon, rect.x + 16, 57);
        this.#write(p, label, rect.x + (icon?.width ?? 0) + 24, 58, colour);
        p.picture(this.#picture('advanced', 0x11e), rect.x + rect.width - 1, 57);
      } else {
        p.picture(icon, rect.x, rect.y);
        this.#centre(p, label, rect.x, rect.width, 100, colour);
      }
      p.region({ id: `tab:${index}`, role: 'tab', rect, label, origin: tab.origin, focused: active }, {
        click: (button) => { if (button === 0) c.selectTab(index); else this.#right(button); }, cursor: 'pointer',
      });
    }
    if (!rog || page === 0) return;
    for (let i = 0; i <= page; i++) {
      const rect = { x: 897 + i * 19, y: 59, width: 9, height: 8 };
      p.picture(this.#picture('advanced', i === shown ? 0x13c : 0x13b), rect.x, rect.y);
      const first = places.find((t) => t.page === i);
      if (first) p.region({ id: `tab-page:${i}`, role: 'button', rect, label: `Tabs, page ${i + 1}`, origin: this.#d.origin }, { click: (b) => { if (b === 0) c.selectTab(first.index); }, cursor: 'pointer' });
    }
  }

  #crumb(p: Painter): void {
    const c = this.controller;
    const rog = this.#d.kind === 'rog';
    const parent = `${plainText(c.tabs[c.tabBar.index]?.title ?? '').trim()}\\ `;
    const title = `${plainText(c.page?.title ?? '').trim()} >`;
    const rect = rog ? { x: 40, y: 95, width: 40, height: 29 } : { x: 16, y: 128, width: 120, height: 26 };
    const over = p.hovered('back');
    if (rog) {
      this.#pieces(p, rect, over ? 2 : 0);
      p.picture(this.#picture('advanced', 0x13d), 50, 101);
    } else {
      p.picture(this.#picture('advanced', over ? 0x11f : 0x11e), rect.x, rect.y);
      this.#centre(p, 'Back', rect.x + 8, rect.width, 131, over ? WHITE : this.#d.colours.tab);
    }
    const x = rog ? 96 : 152;
    const y = rog ? 95 : 7 * CELL_HEIGHT;
    this.#write(p, parent, x, y, rog ? WHITE : this.#d.colours.tab);
    this.#write(p, title, x + this.#font.width(parent), y, WHITE);
    p.region({ id: 'path', role: 'text', rect: { x, y, width: this.#font.width(parent + title), height: CELL_HEIGHT }, label: parent + title });
    p.region({ id: 'back', role: 'button', rect, label: 'Back', origin: this.#d.origin }, { click: () => c.run('back'), cursor: 'pointer' });
  }

  #help(p: Painter): void {
    const d = this.#d;
    const { help } = d;
    const x = help.column * CELL_WIDTH;
    const top = help.row * CELL_HEIGHT;
    const row: { key?: string; help?: string; origin?: Origin } | null | undefined = this.#exit ? this.#exit.items[this.#exit.index] : this.controller.focused;
    const text = fill(plainText(row?.help ?? '')).trimEnd();
    const key = row?.key ?? '';
    if (this.#helpAt.key !== key) this.#helpAt = { key, line: 0 };
    const lines = wrapText(text, this.#font, help.columns * CELL_WIDTH);
    const most = Math.max(0, lines.length - help.rows);
    const first = Math.min(this.#helpAt.line, most);
    lines.slice(first, first + help.rows).forEach((l, i) => this.#write(p, l.text, x, top + i * CELL_HEIGHT, d.colours.help));
    p.region({ id: 'help', role: 'help', rect: { x, y: top, width: help.columns * CELL_WIDTH, height: help.rows * CELL_HEIGHT }, label: text, origin: row?.origin ?? d.origin }, {
      click: (button) => this.#right(button),
      wheel: (delta) => { this.#helpAt = { key, line: Math.max(0, Math.min(most, first + Math.sign(delta))) }; },
    });

    if (d.kind === 'rog') {
      p.line(688, 421, 994, 421, 0xff303030);
      // Both names are constants in AMITSE's code, in English for every language.
      for (const [id, label, left, width] of [['quick-note', 'Quick Note', 692, 124], ['last-modified', 'Last Modified', 832, 154]] as const) {
        // On the board the last line of pixels goes missing once the help text has been drawn again. Not imitated.
        const rect = { x: left, y: 424, width, height: 29 };
        this.#pieces(p, rect, p.hovered(id) ? 2 : 0);
        this.#centre(p, label, left, width, 429, WHITE);
        p.region({ id, role: 'button', rect, label, origin: d.origin }, { click: (b) => { if (b !== 0) return; if (id === 'quick-note') this.#openNote(); else this.#lastModified(); }, cursor: 'pointer' });
      }
    }
    this.#legend.forEach((line, i) => {
      const y = (d.legend.row + i) * CELL_HEIGHT;
      this.#write(p, line, x, y, d.legend.mark.test(line) ? d.colours.legendMark : d.colours.legend, 1024 - x);
      p.region({ id: `legend:${i}`, role: 'text', rect: { x, y, width: this.#font.width(line), height: CELL_HEIGHT }, label: line, origin: this.#strings.origin });
    });
  }

  // ----- item list

  /** In cells: items take two, texts one for each line. */
  #height(row: PageRow): number {
    if (isLine(row)) return 1;
    if (row.kind === 'subtitle' || row.kind === 'text') return this.#lines(row).length;
    return row.kind === 'date' || row.kind === 'time' ? 1 : Math.max(2, this.#lines(row).length);
  }

  #lines(row: PageRow): string[] {
    const text = fill(plainText(row.prompt)).replace(/\s+$/, '');
    const cells = row.kind === 'subtitle' || row.kind === 'ref' || (row.kind === 'text' && row.valueText.trim() === '') ? this.#d.textColumns : 56;
    return text === '' ? [''] : wrapText(text, this.#font, cells * CELL_WIDTH).map((l) => l.text);
  }

  #list(p: Painter): void {
    const c = this.controller;
    const d = this.#d;
    const area = { x: BAR.x, y: d.firstRow * CELL_HEIGHT, width: VALUE_END - BAR.x, height: d.rows * CELL_HEIGHT };
    p.region({ id: 'menu', role: 'region', rect: area, label: plainText(c.page?.title ?? ''), origin: d.origin }, {
      wheel: (delta) => { c.list.scrollBy(Math.sign(delta) * 3); }, click: (button) => this.#right(button),
    });
    for (const { index, top } of c.list.visible()) {
      const row = c.rows[index];
      // An item without room for all its lines is left out (Rampage IV Black Edition).
      if (row && top >= 0 && top + this.#height(row) <= d.rows) this.#row(p, row, index, area.y + top * CELL_HEIGHT);
    }
    this.#scrollBar(p);
  }

  #row(p: Painter, row: PageRow, index: number, top: number): void {
    const c = this.controller;
    const colours = this.#d.colours;
    const { option } = this.#d;
    const height = this.#height(row) * CELL_HEIGHT;
    const focused = index === c.list.index && row.selectable && !this.#exit;
    const rect = { x: BAR.x, y: top, width: VALUE_END - BAR.x, height };
    if (isLine(row)) {
      colours.line.forEach((colour, i) => p.line(BAR.x, top + 9 + i, 609, top + 9 + i, colour));
      p.region({ id: `row:${row.key}`, role: 'row', rect, label: '', rowKey: row.key, origin: row.origin });
      return;
    }
    const act = {
      click: (button: number): void => {
        if (button !== 0) { this.#right(button); return; }
        if (!row.selectable) return;
        c.focus(index);
        if (this.#clicks.hit(row.key)) c.activate(row);
      },
    };
    const label = this.#lines(row);
    p.region({ id: `row:${row.key}`, role: 'row', rect, label: label.join(' ').trim(), rowKey: row.key, origin: row.origin, focused }, act);
    const x = this.#d.textColumn * CELL_WIDTH;
    const dim = row.grayed || !row.visible;
    const write = (at: number, y: number, colour: number): void => label.forEach((l, i) => this.#write(p, l, at, y + i * CELL_HEIGHT, colour, VALUE_END - at));

    if (row.kind === 'subtitle' || row.kind === 'text') {
      const colour = /^\s*Target\b/.test(label[0]!) ? colours.target : dim || !row.selectable ? colours.fixed : colours.text;
      write(x, top, colour);
      const value = this.#value(row);
      if (row.kind === 'text' && value !== '') this.#plainValue(p, row, value, top, colour, act);
      return;
    }
    const colour = dim ? colours.grayed : colours.text;
    if (row.kind === 'ref' || row.kind === 'action' || row.kind === 'resetButton') {
      const state = focused ? 1 : 0;
      const icon = this.#d.kind === 'rog' ? this.#picture('common', 0x314 + state) : this.#picture('advanced', focused ? 0x125 : 0x126);
      if (focused) p.rect({ x: LINK.text, y: top, width: LINK.width, height: CELL_HEIGHT }, colours.bar);
      p.picture(icon, LINK.icon, top);
      write(LINK.text, top, colour);
      return;
    }
    const button = row.kind === 'oneOf' || row.kind === 'checkbox' || row.kind === 'orderedList';
    if (focused) {
      const bar = { x: BAR.x, y: top + (button ? option.bar : 0), width: BAR.width, height: button ? BAR.height : CELL_HEIGHT };
      p.rect(bar, colours.bar);
    }
    write(x, top + (button ? option.text : 0), colour);
    if (row.kind === 'date' || row.kind === 'time') { this.#plainValue(p, row, this.#value(row), top, colour, act); return; }
    if (row.kind === 'password') return;
    if (button) this.#option(p, row, focused, top); else this.#edit(p, row, focused, dim, top);
  }

  #plainValue(p: Painter, row: PageRow, value: string, top: number, colour: number, act: { click(button: number): void }): void {
    const width = this.#font.width(value);
    const rect = { x: VALUE_END - width, y: top, width, height: CELL_HEIGHT };
    this.#write(p, value, rect.x, top, colour);
    p.region({ id: `value:${row.key}`, role: 'value', rect, label: value, rowKey: row.key, origin: row.valueOrigin }, act);
    if (row.valueOrigin.tag === 'simulated' || row.kind === 'date' || row.kind === 'time') p.mask(rect);
  }

  #open(row: PageRow): (button: number) => void {
    const c = this.controller;
    return (button) => {
      if (button !== 0) this.#right(button);
      else if (row.selectable) { c.focus(c.rows.indexOf(row)); c.activate(row); }
    };
  }

  #option(p: Painter, row: PageRow, focused: boolean, top: number): void {
    const { option, kind, colours } = this.#d;
    const rect = { x: VALUE.x, y: top + option.button, width: VALUE.width, height: kind === 'rog' ? 29 : 26 };
    if (kind === 'rog') this.#pieces(p, rect, focused ? 1 : p.hovered(`value:${row.key}`) ? 2 : 0);
    else p.picture(this.#picture('advanced', focused ? 0x122 : 0x123), rect.x, rect.y);
    const value = this.#value(row);
    // Longer texts keep ten letters: "By All Cor..." (P8Z68-V PRO).
    const shown = value.length > 14 ? `${value.slice(0, 10)}...` : value;
    this.#centre(p, shown, rect.x, rect.width, top + option.label, row.grayed ? colours.version : colours.value);
    p.region({ id: `value:${row.key}`, role: 'value', rect, label: value, rowKey: row.key, origin: row.valueOrigin }, { click: this.#open(row), cursor: 'pointer' });
  }

  #edit(p: Painter, row: PageRow, focused: boolean, dim: boolean, top: number): void {
    const { colours, kind } = this.#d;
    const o = this.controller.overlay;
    const typed = o?.kind === 'number' && o.row.key === row.key ? o.input.text : null;
    const rect = { x: kind === 'rog' ? VALUE.x : VALUE.x - 2, y: top, width: VALUE.width, height: CELL_HEIGHT };
    const field = this.#picture('advanced', 0x105);
    if (field) p.picture(field, rect.x, rect.y, { src: { x: 0, y: 0, width: field.width, height: Math.min(field.height, CELL_HEIGHT) } });
    if (focused) p.rect({ x: rect.x + 1, y: rect.y + 1, width: rect.width - 2, height: 17 }, colours.editFocus);
    const auto = row.kind === 'string' && row.value === '' && this.#kind(this.controller.tabs[this.controller.tabBar.index]?.formId ?? 0) === 'tweaker';
    const shown = typed ?? (auto ? 'Auto' : this.#value(row));
    const colour = dim ? colours.editGrayed : row.changed ? colours.changed : colours.edit;
    this.#write(p, shown, rect.x + 2, top, colour, rect.width - 4);
    if (typed !== null) p.rect({ x: rect.x + 2 + this.#font.width(typed), y: top + 15, width: CELL_WIDTH, height: 2 }, colour);
    p.region({ id: `value:${row.key}`, role: 'value', rect, label: shown, rowKey: row.key, origin: auto ? INFERRED.auto : row.valueOrigin }, { click: this.#open(row), cursor: 'pointer' });
  }

  #value(row: PageRow): string {
    const v = row.value;
    const c = this.controller;
    if ((row.kind === 'date' || row.kind === 'time') && Array.isArray(v) && v.length >= 3) {
      const parts = row.key === c.focused?.key && c.dateTime ? c.dateTime.parts : v;
      const [a, b, d] = [Number(parts[0]), Number(parts[1]), Number(parts[2])];
      return row.kind === 'time' ? `[${two(a)}:${two(b)}:${two(d)}]` : `[${this.#day(weekday(a, b, d))} ${two(b)}/${two(d)}/${String(a).padStart(4, '0')}]`;
    }
    if (row.kind === 'checkbox') return v === true || v === 1 ? this.#strings.enabled : this.#strings.disabled;
    if (row.kind === 'numeric' && row.valueText === '' && typeof v === 'number') return formatNumber(v, row.question?.radix ?? 'dec');
    if (row.kind === 'orderedList' && Array.isArray(v)) return v.map((x) => row.options?.find((o) => o.value === x)?.text ?? String(x)).join(', ');
    return fill(plainText(row.valueText).replaceAll('\n', ' ')).trim();
  }

  /** Whole names: "[Thursday 12/30/2010]". */
  #day(n: number): string {
    const name = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'][n] ?? '';
    return this.#text(new RegExp(`^${name}$`)) ?? name;
  }

  #scrollBar(p: Painter): void {
    const { list } = this.controller;
    const rog = this.#d.kind === 'rog';
    const view = list.options.viewport;
    const total = list.total();
    if (total <= view) {
      if (rog) {
        p.line(664, 152, 664, 667, 0xff000000);
        p.line(665, 152, 665, 667, 0xff7b7f8a);
        p.line(666, 152, 666, 667, 0xff000000);
      }
      return;
    }
    const track = rog ? { start: 152, length: 513 } : { start: 363, length: 158 };
    const thumb = scrollThumb(track, total, view, list.scroll, 16);
    const arrows = rog ? [{ x: 655, y: 133, width: 17, height: 27 }, { x: 655, y: 657, width: 17, height: 27 }] : [{ x: 658, y: 338, width: 25, height: 25 }, { x: 658, y: 521, width: 25, height: 25 }];
    if (rog) {
      arrows.forEach((r, i) => p.picture(this.#picture('common', (i === 0 ? 0x320 : 0x323) + (p.pressed(`scroll:${i}`) ? 2 : p.hovered(`scroll:${i}`) ? 1 : 0)), r.x, r.y));
      p.ninePatch(this.#picture('common', 0x32b), { x: 659, y: track.start, width: 8, height: track.length }, { left: 0, right: 0, top: 5, bottom: 5 });
      p.ninePatch(this.#picture('common', p.hovered('scroll-bar') ? 0x32d : 0x32c), { x: 659, y: thumb.start, width: 8, height: thumb.length }, { left: 0, right: 0, top: 5, bottom: 5 });
    } else {
      p.rect({ x: 669, y: track.start, width: 3, height: track.length }, 0xff29383d);
      p.rect({ x: 669, y: thumb.start, width: 3, height: thumb.length }, WHITE);
      arrows.forEach((r, i) => p.picture(this.#picture('advanced', (i === 0 ? 0x132 : 0x134) + (p.hovered(`scroll:${i}`) ? 1 : 0)), r.x, r.y));
    }
    const rect = { x: arrows[0]!.x, y: track.start, width: arrows[0]!.width, height: track.length };
    p.region({ id: 'scroll-bar', role: 'region', rect, label: 'Scroll bar', origin: this.#d.origin }, {
      drag: (_x, y) => { list.scrollTo(scrollFromThumb(track, thumb.length, total, view, y - (thumb.length >> 1))); },
    });
    arrows.forEach((r, i) => p.region({ id: `scroll:${i}`, role: 'button', rect: r, label: i === 0 ? 'Up' : 'Down', origin: this.#d.origin }, {
      press: () => { list.scrollBy(i === 0 ? -1 : 1); }, cursor: 'pointer',
    }));
  }

  // ----- Exit menu

  #openExit(): void {
    if (this.ezMode) {
      // Texts of the EZ Mode program, in its order.
      const c = this.controller;
      const items: ExitItem[] = [
        { label: this.#text(/^Save Changes & Reset$/) ?? 'Save Changes & Reset', run: () => c.run('save-exit') },
        { label: this.#text(/^Exit Without Saving$/) ?? 'Exit Without Saving', run: () => c.confirmExit() },
        { label: this.#text(/^Advanced Mode$/) ?? 'Advanced Mode', run: () => this.#toAdvanced() },
      ];
      this.#exit = { items, index: 0 };
      this.#ctx.requestRedraw();
      return;
    }
    const tab = this.#ctx.session.tabs().find((t) => this.#kind(t.formId) === 'exit');
    if (!tab) return;
    const items = this.#ctx.session.page(tab).rows.map((row): ExitItem => (row.selectable
      ? { label: plainText(row.prompt).trim(), key: row.key, origin: row.origin, ...(row.help ? { help: row.help } : {}), run: () => { const { target: _own, ...rest } = row; this.controller.activate(rest); } } : null));
    const index = items.findIndex((i) => i !== null);
    if (index < 0) return;
    this.#exit = { items, index };
    this.#ctx.requestRedraw();
  }

  #exitKey(key: string): boolean {
    const e = this.#exit!;
    if (key === 'Escape') this.#exit = null;
    else if (key === 'Enter') this.#exitRun(e.items[e.index]!);
    else if (key === 'ArrowDown' || key === 'ArrowUp' || key === 'Tab') {
      const step = key === 'ArrowUp' ? -1 : 1;
      let i = e.index;
      do i = (i + step + e.items.length) % e.items.length; while (!e.items[i]);
      e.index = i;
    } else return false;
    this.#ctx.requestRedraw();
    return true;
  }

  #exitRun(item: NonNullable<ExitItem>): void {
    this.#exit = null;
    item.run();
    this.#ctx.requestRedraw();
  }

  #exitMenu(p: Painter, e: { items: ExitItem[]; index: number }): void {
    p.modal();
    const close = (button: number): void => { if (button === 2) { this.#exit = null; this.#ctx.requestRedraw(); } };
    p.region({ id: 'outside', role: 'region', rect: { x: 0, y: 0, ...this.#ctx.size } }, { click: close });
    const box = { x: 129, y: 228, width: 450, height: 386 };
    // ROG boards have a red picture for this too, which they do not use (Rampage IV Black Edition).
    if (this.#d.kind === 'rog') this.#window(p, box, '');
    else p.picture(this.#picture('advanced', 0x102), box.x, box.y);
    p.region({ id: 'dialog', role: 'dialog', rect: box, label: 'Exit', origin: this.#d.origin }, { click: close });
    let y = box.y + 82;
    for (const [i, row] of e.items.entries()) {
      if (!row) {
        p.line(151, Math.round(y + 14), 557, Math.round(y + 14), WHITE);
        y += 49;
        continue;
      }
      const id = `exit:${i}`;
      const rect = { x: 174, y: Math.round(y), width: 360, height: this.#picture('common', 0x250)?.height ?? 29 };
      const { label } = row;
      this.#pieces(p, rect, i === e.index ? 1 : p.hovered(id) ? 2 : 0);
      this.#centre(p, label, rect.x + 4, rect.width, rect.y + 2, WHITE);
      p.region({ id, role: 'button', rect, label, ...(row.key ? { rowKey: row.key } : {}), ...(row.origin ? { origin: row.origin } : {}), focused: i === e.index }, { click: (b) => { if (b === 0) this.#exitRun(row); else close(b); }, cursor: 'pointer' });
      y += 47.5;
    }
  }

  #right(button: number): void { if (button === 2) this.controller.run('back'); }
}

/** The menus mark a dividing line with this text. */
const isLine = (row: PageRow): boolean => row.kind === 'text' && row.prompt.trim() === ':--:';
/** The texts are printf templates: "100%%" is shown as "100%". */
const fill = (text: string): string => text.replaceAll('%%', '%');
