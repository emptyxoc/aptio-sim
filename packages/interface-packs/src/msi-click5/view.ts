import type { HostRequest, KeyInput, PackContext, PackView, PageRow, PointerInput, Rect, SceneRegion } from '@aptio/contracts';
import type { Painter, Picture, SetupOverlay, TextFont } from '@aptio/renderer';
import {
  BitmapFont, DoubleClick, FontLibrary, PictureCache, Scene, SetupController, cutText, plainText, scrollFromThumb, scrollThumb, wrapText,
} from '@aptio/renderer';
import { ShapedFont } from '../asus/interpreter/glyphs.ts';
import { isBlank } from '../asus/rows.ts';
import { ProgramTexts } from '../asus/sheets.ts';
import { setupFont } from '../ami-text/view.ts';
import { KEY_MAP, NOT_DRAWN } from '../msi/profile.ts';
import { Dialogs } from '../shared/dialogs.ts';
import { SetupExtras } from '../shared/extras.ts';
import type { BoardWindow, WindowActions } from '../gigabyte-windows/window.ts';
import type { Kit } from './ez.ts';
import { EzMode } from './ez.ts';
import { HiddenSettings } from './fans.ts';
import { BoardExplorer, HardwareMonitor, monitorStyle } from './monitor.ts';
import { programTexts, rowValue } from './texts.ts';
import type { Design, Layout, Part, State } from './profile.ts';
import { BOOT_ICONS, DEGREE, DIGITS4, FILE, GREY, ICONS, INFERRED, PAGE4, TILE_MENUS, TILE_MENUS2, TILE_NAMES, TILE_NAMES2, YELLOW, isTile, layoutOf } from './profile.ts';

const WHITE = 0xffffffff;
/** The setting behind the XMP buttons. */
const MEMORY_PROFILE = /^(?:extreme memory profile ?\(x\.?m\.?p\.?\)|a-xmp|xmp(?: profile)?|expo|memory profile|xmp\/expo|expo\/xmp|a-xmp\/expo)$/i;
const DAYS = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
const two = (n: unknown): string => String(Number(n ?? 0)).padStart(2, '0');
const notDrawn = (what: string): HostRequest => ({ type: 'blocked-function', name: what, reason: 'not-drawn' });
/** Lit lines of a digit: top, upper left, upper right, middle, lower left, lower right, bottom. */
const SEGMENTS = ['1110111', '0010010', '1011101', '1011011', '0111010', '1101011', '1101111', '1010010', '1111111', '1111011'];

/** Advanced Mode of Click BIOS 5, and Click BIOS 4 (docs/pack-msi-click5.md). */
export class Click5View implements PackView {
  readonly #ctx: PackContext;
  readonly #d: Design;
  readonly #m: Layout;
  readonly #scene: Scene;
  readonly #library: FontLibrary;
  readonly #console: BitmapFont;
  readonly #font: TextFont;
  /** Help, headings and keys: one pixel more after each letter and a wide space. */
  readonly #wide: TextFont;
  readonly #shaped: ShapedFont[] = [];
  readonly #pictures: PictureCache;
  readonly #texts: ProgramTexts;
  readonly #dialogs: Dialogs;
  readonly #tiles: Part[];
  readonly #clicks = new DoubleClick();
  readonly #unsubscribe: () => void;
  readonly controller: SetupController;
  readonly #extras: SetupExtras;
  /** The boot device that is being moved. */
  #held = -1;
  /** The board's picture between the six tiles, before a menu is opened. */
  home = true;
  tile = 0;
  /** Click BIOS 5 marks a tile on the first page only once the arrow keys were used. */
  #marked: boolean;
  #helpAt = { key: '', line: 0 };
  readonly #kit: Kit;
  /** EZ Mode, null on boards without it. It is in front while `ezMode` is set. */
  readonly #ez: EzMode | null;
  ezMode = false;
  /** Hardware Monitor or Board Explorer. */
  #front: BoardWindow | null = null;

  constructor(ctx: PackContext, design: Design) {
    this.#ctx = ctx;
    this.#d = design;
    const layout = layoutOf(design);
    // With HELP and INFO above it, the text starts lower, as in Click BIOS 5.
    this.#m = design.generation === 4 && design.help.tabs ? { ...layout, help: { ...layout.help, baseline: 291, rows: 19 } } : layout;
    this.#marked = design.generation !== 5;
    this.#scene = new Scene(ctx.canvasKit, ctx.requestRedraw);
    this.#library = new FontLibrary(ctx.canvasKit);
    this.#console = new BitmapFont(ctx.canvasKit, setupFont(ctx));
    const ref = ctx.resources.fonts.find((f) => f.id === design.font);
    // Edge pixels are 175 and 155 of 255 where Skia gives 219 and 205: a power of 2.2.
    const font = (spaced: boolean): TextFont => {
      if (!ref) return this.#console;
      const shaped = new ShapedFont(ctx.canvasKit, this.#library.outline(ref, {
      size: this.#m.size, hinting: 'normal', ascent: this.#m.ascent, lineHeight: this.#m.line, fallback: this.#console,
      ...(spaced ? { wholeAdvances: 'cut', letterSpacing: 1, spaceAdvance: 7 } : {}),
    }) ?? this.#console, () => 2.2);
      this.#shaped.push(shaped);
      return shaped;
    };
    this.#font = font(false);
    this.#wide = font(true);
    this.#pictures = new PictureCache(ctx.canvasKit, ctx.resources);
    this.#texts = new ProgramTexts(ctx.session.model, () => ctx.session.language);
    this.#tiles = design.main.filter((w) => isTile(w.rect));
    this.#dialogs = new Dialogs(this.#theme(), ctx.size);
    this.#extras = new SetupExtras(ctx, () => this.controller);
    const settings = new HiddenSettings(ctx.session);
    let fans: Kit['fans'] | null = null;
    this.#kit = {
      font: this.#font, accent: design.colours.accent, bar: design.colours.bar, texts: this.#texts, settings,
      get fans() { return fans ??= settings.fans(); },
      picture: (file, number) => this.#picture(number, file), hardware: () => ctx.hardware.get(),
    };
    this.#ez = design.generation === 5 && EzMode.has(this.#kit) ? new EzMode(this.#kit, {
      ...this.#actions(), close: () => this.controller.confirmExit(),
      open: (what) => {
        if (what === 'Hardware Monitor') { if (!this.#openWindow(what)) ctx.request(notDrawn(what)); return; }
        this.ezMode = false;
        if (what === 'M-Flash') this.#openTile(2);
        else if (!this.#key('F3')) ctx.request(notDrawn(what));
      },
    }) : null;
    this.controller = new SetupController(ctx, {
      pageFilter: this.#extras.pageFilter, onActivate: this.#extras.activate,
      keyMap: KEY_MAP, viewport: this.#m.list.rows, rowHeight: (row) => this.#lines(row).length, popupViewport: 20, texts: programTexts(this.#texts),
      onCommand: (command, c) => {
        if (command === 'back' && c.depth === 0 && !this.home) { this.home = true; return true; }
        if (command !== 'tab-next' && command !== 'tab-previous') return false;
        if (c.depth === 0) this.#moveTile(command === 'tab-next' ? 1 : -1);
        return true;
      },
    });
    this.#showTile(0);
    this.#unsubscribe = ctx.hardware.subscribe(ctx.requestRedraw);
  }

  // ----- PackView

  draw(canvas: unknown, timeMs: number): void {
    this.#scene.frame(canvas, timeMs, (p) => {
      p.clear(0xff000000);
      p.region({ id: 'screen', role: 'picture', rect: { x: 0, y: 0, ...this.#ctx.size }, origin: this.#d.origin }, { click: (b) => this.#right(b) });
      this.#header(p);
      if (this.ezMode && this.#ez) this.#ez.draw(p, timeMs);
      else this.#tileColumn(p);
      if (this.ezMode) { /* The lower part is drawn. */ }
      else if (this.home) this.#board(p);
      else {
        this.#path(p);
        this.#list(p);
        this.#help(p);
      }
      const o = this.controller.overlay;
      this.#front?.draw(p, timeMs);
      if (o?.kind === 'number') return;
      if (o) p.rect({ x: 0, y: 0, ...this.#ctx.size }, 0x80000000);
      if (o?.kind === 'options') this.#options(p, o); else if (o) this.#dialogs.draw(p, o, this.controller);
    });
  }

  pointer(input: PointerInput): void { this.#scene.pointer(input); }

  key(input: KeyInput): boolean {
    const c = this.controller;
    const plain = !input.ctrl && !input.alt && !c.overlay;
    if (this.#front && !c.overlay && !input.ctrl && !input.alt) return this.#front.key(input);
    if (plain && input.key === 'F7' && this.#d.generation === 5) { this.#toggleEz(); return true; }
    if (plain && this.ezMode && this.#ez && !/^F\d+$/.test(input.key) && this.#ez.key(input)) return true;
    if (plain && this.#key(input.key)) return true;
    const other = plain ? NOT_DRAWN[input.key] : undefined;
    if (other !== undefined) { this.#ctx.request(notDrawn(other)); return true; }
    if (plain && this.home && !/^(F\d+|Escape)$/.test(input.key)) {
      if (input.key === 'Enter') this.#openTile(this.tile);
      else if (/^Arrow(Down|Right)$|^Tab$/.test(input.key)) this.#moveTile(1);
      else if (/^Arrow(Up|Left)$/.test(input.key)) this.#moveTile(-1);
      else return false;
      this.#marked = true;
      this.#ctx.requestRedraw();
      return true;
    }
    if (plain && (input.key === 'k' || input.key === 'm')) { this.#scrollHelp(input.key === 'm' ? 1 : -1); return true; }
    const before = c.list.index;
    const used = c.key(input);
    // Submenus without a name are filled at start-up and do not appear.
    for (let i = 0; i < c.rows.length && !c.overlay && c.focused && isBlank(c.focused); i++) {
      const at = c.list.index;
      c.run(at < before ? 'up' : 'down');
      if (c.list.index === at) break;
    }
    return used;
  }

  /** Keys with a page or a window behind them. */
  #key(key: string): boolean {
    const x = this.#extras;
    const page = (done: boolean): boolean => { if (done) { this.home = false; this.ezMode = false; } return done; };
    switch (key) {
      case 'F2': return !this.home && x.toggleFavourite(this.#texts.find('Favorites Assistant') ?? 'Favorites Assistant');
      case 'F3': return page(x.openFavourites());
      case 'F4': return page(x.openNamed(/^cpu specifications?$/i));
      case 'F5': return page(x.openNamed(/^memory-z$/i));
      case 'F8': return page(x.goToRow(/^oc profile load from usb$/i));
      case 'F9': return page(x.goToRow(/^oc profile save to usb$/i));
      case 'F11': return x.bootMenu(this.#texts.find('Please select boot device:') ?? 'Please select boot device:');
      default: return false;
    }
  }

  #toggleEz(): void {
    if (this.#ez) this.ezMode = !this.ezMode; else this.#ctx.request(notDrawn('EZ Mode'));
    this.#ctx.requestRedraw();
  }

  #actions(): WindowActions {
    return {
      set: (row, value) => {
        const r = this.#ctx.session.setValue(row.key, value as never);
        if (r.ok && r.warning) this.controller.warn(r.warning);
        this.controller.refresh();
        this.#ctx.requestRedraw();
      },
      close: () => { this.#front = null; this.#ctx.requestRedraw(); },
      redraw: () => this.#ctx.requestRedraw(),
    };
  }

  /** False when the image has no pictures for this window. */
  #openWindow(name: string): boolean {
    const actions = { ...this.#actions(), message: (title: string, text: string): void => this.controller.message({ title, text, buttons: [{ id: 'ok', label: this.controller.texts.ok }] }) };
    const style = monitorStyle(this.#kit.picture);
    if (name === 'Hardware Monitor' && style !== null && this.#kit.fans.length > 0) this.#front = new HardwareMonitor(this.#kit, actions, style);
    else if (name === 'Board Explorer' && BoardExplorer.has(this.#kit.picture)) this.#front = new BoardExplorer(this.#kit, actions);
    else return false;
    this.#ctx.requestRedraw();
    return true;
  }

  regions(): SceneRegion[] { return this.#scene.regions(); }
  masks(): Rect[] { return this.#scene.masks(); }
  cursor(): 'default' | 'pointer' | 'text' | 'none' { return this.#scene.cursor(); }

  dispose(): void {
    this.#unsubscribe();
    this.controller.dispose();
    this.#scene.dispose();
    this.#pictures.dispose();
    for (const f of this.#shaped) f.dispose();
    this.#library.dispose();
    this.#console.dispose();
  }

  // ----- helpers

  #picture(number: number, file: string = FILE.interface): Picture | null {
    const id = number > 0 ? this.#d.picture(file, number) : null;
    return id === null ? null : this.#pictures.get(id);
  }

  #write(p: Painter, font: TextFont, text: string, x: number, baseline: number, colour: number, width = 1024): number {
    const shown = cutText(text, font, width);
    p.text(font, shown, x, baseline, colour);
    return font.width(shown);
  }

  #centre(p: Painter, text: string, middle: number, baseline: number, colour: number): void {
    this.#write(p, this.#font, text, middle - (this.#font.width(text) >> 1), baseline, colour);
  }

  #right(button: number): void { if (button === 2) this.controller.run('back'); }

  /** Click BIOS II and 4 share the header, the font and the list. */
  get #old(): boolean { return this.#d.generation !== 5; }

  #title(index: number): string { return plainText(this.controller.tabs[index]?.title ?? '').trim(); }

  // ----- header

  #header(p: Painter): void {
    const d = this.#d;
    const hw = this.#ctx.hardware.get();
    p.picture(this.#picture(d.header), 0, 0);
    if (this.#old) { this.#header4(p); return; }
    d.info.forEach((line, i) => this.#infoLine(p, line, i));

    const now = new Date(hw.clockMs);
    const clock = `${two(now.getUTCHours())}:${two(now.getUTCMinutes())}`;
    let x: number = this.#m.clock.x;
    for (const ch of clock) {
      const pic = this.#picture(ch === ':' ? 11 : Number(ch) + 1, FILE.clock);
      p.picture(pic, x, this.#m.clock.y);
      x += pic?.width ?? 0;
    }
    const clockRect = { x: this.#m.clock.x, y: this.#m.clock.y, width: x - this.#m.clock.x, height: 19 };
    p.mask(clockRect);
    p.region({ id: 'clock', role: 'text', rect: clockRect, label: clock, origin: { tag: 'simulated' } });

    const at = this.#m.speed[d.header] ?? this.#m.speed[3]!;
    const speed = (id: string, text: string, unit: number, y: number): void => {
      let left = at.x;
      for (const ch of text) {
        const pic = this.#picture(ch === '.' ? 11 : Number(ch) + 1, FILE.speed);
        p.picture(pic, left, y);
        left += pic?.width ?? 0;
      }
      const sign = this.#picture(unit, FILE.speed);
      p.picture(sign, left, y);
      const rect = { x: at.x, y, width: left + (sign?.width ?? 0) - at.x, height: 19 };
      p.mask(rect);
      p.region({ id, role: 'text', rect, label: text, origin: { tag: 'simulated' } });
    };
    speed('cpu-speed', (hw.cpu.currentRatio * hw.cpu.bclkMHz / 1000).toFixed(2), 12, at.cpu);
    speed('ddr-speed', String(Math.round(hw.memory.speedMTs)), 13, at.ddr);

    const wide = d.main.some((w) => w.rect.width === 234 && w.kind === 1);
    for (const w of d.main) this.#part(p, w, wide);
    this.#boot(p);
  }

  /** Click BIOS 4: board name in letter pictures, clock and temperatures in drawn digits. */
  #header4(p: Painter): void {
    const hw = this.#ctx.hardware.get();
    const id = this.#ctx.identity;
    const { clock, cpu, system, name, ghost } = DIGITS4;
    const board = (id.board.value || hw.board.model).replace(/\s*\(.*$/, '').toUpperCase();
    let x: number = name.x;
    // Click BIOS II has the name in the page picture.
    for (const ch of this.#d.generation === 2 ? '' : board) {
      const n = ch === '-' ? 1 : /\d/.test(ch) ? 2 + Number(ch) : /[A-Z]/.test(ch) ? 12 + ch.charCodeAt(0) - 65 : 0;
      const pic = this.#picture(n, FILE.letters);
      p.picture(pic, x, name.y);
      x += pic?.width ?? name.space;
    }
    p.region({ id: 'board-name', role: 'text', rect: { x: name.x, y: name.y, width: x - name.x, height: 21 }, label: board, origin: id.board.origin });

    const now = new Date(hw.clockMs);
    const time = `${two(now.getUTCHours())}${two(now.getUTCMinutes())}`;
    [...time].forEach((ch, i) => this.#digit(p, Number(ch), clock.at[i]!, clock, WHITE, ghost));
    for (const y of clock.colon.y) p.rect({ x: clock.colon.x, y, width: 5, height: 6 }, WHITE);
    const clockRect = { x: clock.at[0], y: clock.y, width: 203, height: clock.height };
    p.mask(clockRect);
    p.region({ id: 'clock', role: 'text', rect: clockRect, label: `${time.slice(0, 2)}:${time.slice(2)}`, origin: { tag: 'simulated' } });

    for (const [key, d, colour, value] of [['cpu', cpu, WHITE, hw.temperatures['cpu']], ['board', system, 0xffe0c4c4, hw.temperatures['board']]] as const) {
      const text = String(Math.round(value ?? 0)).padStart(3).slice(-3);
      [...text].forEach((ch, i) => this.#digit(p, ch === ' ' ? null : Number(ch), d.at[i]!, d, colour, ghost));
      DEGREE.forEach((line, dy) => { for (const run of line.matchAll(/#+/g)) p.rect({ x: d.unit.x + run.index, y: d.unit.y + dy, width: run[0].length, height: 1 }, colour); });
      const rect = { x: d.at[0], y: d.y, width: d.at[2] + d.width - d.at[0], height: d.height };
      p.mask(rect);
      p.region({ id: `temperature:${key}`, role: 'text', rect, label: `${text.trim()} ℃`, origin: { tag: 'simulated' } });
    }
    this.#d.info.forEach((line, i) => this.#infoLine4(p, line, i));
    for (const w of this.#d.main) this.#part(p, w, false);
    this.#boot(p);
  }

  /** null: only the outline of a digit that is off. The clock shows it behind its digits too. */
  #digit(p: Painter, n: number | null, x: number, at: { y: number; width: number; height: number; line: number; colon?: unknown }, lit: number, ghost: number): void {
    const { y, width: w, height: h, line: t } = at;
    const half = h >> 1;
    const on = n === null ? '0000000' : SEGMENTS[n]!;
    const edge = (top: number, colour: number, up: boolean): void => {
      // The corners are cut by two pixels, then one.
      for (let k = 0; k < t; k++) {
        const cut = t < 5 ? (k === 0 ? 1 : 0) : Math.max(0, 2 - k);
        p.rect({ x: x + cut, y: up ? top + k : top + t - 1 - k, width: w - 2 * cut, height: 1 }, colour);
      }
    };
    if (n === null || at.colon) {
      const own = (i: number): boolean => on[i] === '1';
      if (!own(0)) edge(y, ghost, true);
      if (!own(6)) edge(y + h - t, ghost, false);
      for (const [i, left, top] of [[1, x, y + t], [2, x + w - t, y + t], [4, x, y + half], [5, x + w - t, y + half]] as const) {
        if (!own(i)) p.rect({ x: left, y: top, width: t, height: i < 3 ? half - t : h - half - t }, ghost);
      }
    }
    if (n === null) return;
    if (on[0] === '1') edge(y, lit, true);
    if (on[6] === '1') edge(y + h - t, lit, false);
    const middle = y + half - (t >> 1);
    if (on[3] === '1') p.rect({ x, y: middle, width: w, height: t }, lit);
    if (on[1] === '1') p.rect({ x, y: y + 2, width: t, height: half - 1 }, lit);
    if (on[2] === '1') p.rect({ x: x + w - t, y: y + 2, width: t, height: half - 1 }, lit);
    if (on[4] === '1') p.rect({ x, y: y + half, width: t, height: h - half - 2 }, lit);
    if (on[5] === '1') p.rect({ x: x + w - t, y: y + half, width: t, height: h - half - 2 }, lit);
  }

  #infoLine4(p: Painter, line: Design['info'][number], i: number): void {
    const english = this.#texts.english(line.text) ?? '';
    const shown = this.#texts.get(line.text) ?? english;
    const hw = this.#ctx.hardware.get();
    const id = this.#ctx.identity;
    const fill4 = (text: string, ...values: (string | number)[]): string => text.replace(/%\w/g, () => String(values.shift() ?? ''));
    let text: string;
    let origin: SceneRegion['origin'] = { tag: 'simulated' };
    if (/^Current CPU/i.test(english)) {
      const { currentRatio: ratio, bclkMHz: clock } = hw.cpu;
      const mhz = Math.round(ratio * clock / 10);
      const own = this.#texts.search(/^Current CPU Frequency .*\(%d x %d\.%d%d MHz\)/)[0] ?? (clock % 1 >= 0.25 ? this.#texts.search(/^Current CPU Frequency .*\(%d x %d\.5 MHz\)/i)[0] : undefined);
      const cents = Math.round(clock * 100);
      text = fill4((own === undefined ? undefined : this.#texts.get(own)) ?? shown, Math.floor(mhz / 100), Math.floor(mhz / 10) % 10, mhz % 10, ratio, Math.floor(cents / 100), Math.floor(cents / 10) % 10, cents % 10);
    } else if (/^Current DRAM/.test(english)) text = fill4(shown, Math.round(hw.memory.speedMTs));
    else if (/^Memory Size/.test(english)) text = fill4(shown, hw.memory.slots.reduce((n, s) => n + (s.populated ? s.capacityMB : 0), 0));
    else if (/^Version/.test(english)) {
      const number = /MS-(\w{4})/.exec(id.board.value ?? '')?.[1];
      text = fill4(shown, `${number ? `E${number}IMS ` : ''}${id.biosVersion.value || hw.board.biosVersion}`);
      origin = INFERRED.version;
    } else if (line.x > 500) text = hw.cpu.model;
    else {
      const now = new Date(hw.clockMs);
      text = `${DAYS[now.getUTCDay()]} ${String(now.getUTCMonth() + 1).padStart(2)} / ${two(now.getUTCDate())} / ${now.getUTCFullYear()}`;
    }
    const width = this.#write(p, this.#font, text, line.x, line.y + this.#m.info, WHITE, line.width);
    const rect = { x: line.x, y: line.y, width, height: this.#m.line };
    if (origin.tag === 'simulated') p.mask(rect);
    p.region({ id: `info:${i}`, role: 'text', rect, label: text, origin });
  }

  #part(p: Painter, w: Part, wide: boolean): void {
    const { rect, index } = w;
    if (w.kind === 2 || w.pictures[0] === 0 || isTile(rect)) return;
    // The wide buttons belong to the page behind Utilities, which is not drawn.
    if (rect.width === 406) return;
    // The round XMP switch belongs to the first header.
    if (this.#d.header === 3 && rect.width === 90) return;
    const { memory } = this.#ctx.hardware.get();
    const name = this.#nameOf(w);
    const id = `button:${index}`;
    let state: State = p.hovered(id) ? 1 : 0;
    if (w.kind === 1 || name === 'Standard mode') state = 3;
    const profile = /^Memory profile (\d)$/.exec(name);
    if (profile) {
      const n = Number(profile[1]) - 1;
      const set = this.#extras.switchState(MEMORY_PROFILE);
      const active = set === null ? memory.activeProfile !== null && memory.profiles[n]?.id === memory.activeProfile : set === n + 1;
      if (active) state = 3; else if (!memory.profiles[n]) state = 2;
    }
    p.picture(this.#picture(w.pictures[state] || w.pictures[0]!) , rect.x, rect.y);
    if (rect.width === 60) {
      // The first two letters of the language, beside the globe.
      const code = this.#ctx.session.language.slice(0, 2);
      this.#write(p, this.#font, `${code.slice(0, 1).toUpperCase()}${code.slice(1)}`, rect.x + 26, rect.y + 19, this.#d.colours.accent);
    }
    if (rect.width === 229) this.#centre(p, this.ezMode ? this.#texts.find('Advanced (F7)') ?? 'Advanced (F7)' : this.#texts.find('EZ Mode (F7)') ?? 'EZ Mode (F7)', rect.x + 114, rect.y + 19, state === 0 ? this.#d.colours.accent : WHITE);
    if (wide && rect.width === 234) return;
    p.region({ id, role: 'button', rect, label: name, origin: name === 'Standard mode' ? INFERRED.mode : w.origin }, {
      cursor: 'pointer',
      click: (b) => { if (b !== 0) this.#right(b); else if (index === 0) this.controller.confirmExit(); else if (!this.#press(name)) this.#ctx.request(notDrawn(name)); },
    });
  }

  #press(name: string): boolean {
    const x = this.#extras;
    const profile = /^Memory profile (\d)$/.exec(name);
    if (profile) return x.flip(MEMORY_PROFILE, Number(profile[1]));
    if (name === 'EZ Mode') { this.#toggleEz(); return true; }
    if (name === 'Search') { this.controller.showSearch(); return true; }
    if (name === 'Help') return this.controller.run('help');
    if (name === 'Language') { x.chooseLanguage(this.#texts.find('Language') ?? 'Language'); return true; }
    if (name === 'Favorites') return this.#key('F3');
    if (name === 'Game Boost') return x.flip(/^(?:cpu )?game boost$/i);
    if (name === 'OC Genie') return x.flip(/^oc genie/i);
    return false;
  }

  #nameOf(w: Part): string {
    const { width, height, x } = w.rect;
    if (w.index === 0) return 'Exit';
    if (width === 60 || width === 87) return 'Language';
    if (width === 70) return 'OC Genie';
    if (width === 103) return x < 400 ? 'ECO mode' : x < 500 ? 'Standard mode' : 'OC Genie II mode';
    if (width === 34) return w.index === 2 ? 'Search' : 'Favorites';
    if (width === 229) return 'EZ Mode';
    if (width === 120) return 'Game Boost';
    if (width === 116) return x < 50 ? 'CPU' : `Memory profile ${x < 200 ? 1 : 2}`;
    if (width === 24) return `Memory profile ${x < 250 ? 1 : 2}`;
    if (width === 36 && height === 36) {
      // Two rows: the module's own profiles, then the user's.
      const row = this.#d.main.filter((o) => o.rect.width === 36).map((o) => o.rect).sort((a, b) => a.y - b.y || a.x - b.x);
      return `Memory profile ${row.findIndex((r) => r.x === x && r.y === w.rect.y) + 1}`;
    }
    return width === 19 ? 'Help' : 'Memory profile';
  }

  #infoLine(p: Painter, line: Design['info'][number], i: number): void {
    const english = this.#texts.english(line.text) ?? '';
    const shown = this.#texts.get(line.text) ?? english;
    const hw = this.#ctx.hardware.get();
    const id = this.#ctx.identity;
    const degrees = (s: string): string => `${Math.round(hw.temperatures[s] ?? 0)}℃`;
    const volts = (s: string): string => (hw.voltages[s] === undefined ? '' : `${hw.voltages[s]!.toFixed(3)}V`);
    const now = new Date(hw.clockMs);
    let value: string;
    let simulated = true;
    if (/^MB:/.test(english)) { value = id.board.value || hw.board.model; simulated = false; }
    else if (/^CPU:/.test(english)) value = hw.cpu.model;
    else if (/^Memory Size/.test(english)) value = String(hw.memory.slots.reduce((n, s) => n + (s.populated ? s.capacityMB : 0), 0));
    else if (/^BIOS Ver/.test(english)) { value = id.biosVersion.value || hw.board.biosVersion; simulated = false; }
    else if (/^BIOS Build/.test(english)) { value = americanDate(id.biosDate.value || hw.board.biosDate); simulated = false; }
    else if (/^VCore/.test(english)) value = volts('vcore');
    else if (/^DDR Voltage/.test(english)) value = volts('dram');
    else if (/^CPU .*Temp/.test(english)) value = degrees('cpu');
    else if (/Temp/.test(english)) value = degrees('board');
    else if (/^BIOS Mode/.test(english)) value = ` ${this.#biosMode()}`;
    else if (line.y < 47) value = '';
    else return;
    const x = line.x;
    const baseline = line.y + 12;
    // printf texts: the label is grey, what is filled in is white.
    const cut = shown.search(/%/);
    const label = cut < 0 ? shown : shown.slice(0, cut);
    const after = cut < 0 ? value : `${value}${shown.slice(cut).replace(/^%\w+/, '')}`;
    let text = `${label}${after}`;
    if (line.y < 47) {
      text = `${DAYS[now.getUTCDay()]}  ${now.getUTCDate()} ${MONTHS[now.getUTCMonth()]}, ${now.getUTCFullYear()}`;
      this.#write(p, this.#font, text, x, baseline, WHITE);
    } else if (/^BIOS Mode/.test(english)) {
      // Both modes are named; the one in use is white.
      const used = this.#biosMode();
      let at = x + this.#write(p, this.#font, `${label.trimEnd()} `, x, baseline, GREY.info);
      for (const part of ['CSM', '/', 'UEFI']) at += this.#write(p, this.#font, part, at, baseline, part === used ? WHITE : GREY.info);
      text = `${label.trimEnd()} CSM/UEFI`;
    } else {
      const left = x + this.#write(p, this.#font, label, x, baseline, GREY.info);
      this.#write(p, this.#font, after, left, baseline, WHITE, Math.max(line.width, 1015 - left));
    }
    const rect = { x, y: line.y, width: this.#font.width(text), height: this.#m.line };
    if (simulated) p.mask(rect);
    p.region({ id: `info:${i}`, role: 'text', rect, label: text, origin: simulated ? { tag: 'simulated' } : line.origin });
  }

  #biosMode(): 'CSM' | 'UEFI' { return this.#bootNames().some((n) => /UEFI/i.test(n)) || this.#bootNames().length === 0 ? 'UEFI' : 'CSM'; }

  #bootNames(): string[] {
    const hit = this.#ctx.session.search('Boot Option #1').find((h) => h.row.kind === 'oneOf' && /^Boot Option #1$/i.test(h.row.prompt.trim()) && h.row.visible);
    if (!hit) {
      // Click BIOS 4: rows made at run time below this heading (bindings/src/boot.ts).
      const fixed = this.#ctx.session.search('FIXED BOOT ORDER').find((h) => h.row.kind === 'subtitle' && h.row.visible);
      return fixed ? this.#ctx.session.page(fixed.ref).rows.filter((r) => /^Boot Option #\d+$/.test(r.prompt)).map((r) => plainText(r.valueText).trim()).slice(0, 13) : [];
    }
    return this.#ctx.session.page(hit.ref).rows.filter((r) => r.visible && r.kind === 'oneOf' && /^Boot Option #\d+$/i.test(r.prompt.trim()))
      .map((r) => plainText(r.valueText).trim()).filter((t) => !/^disabled/i.test(t)).slice(0, 13);
  }

  #boot(p: Painter): void {
    const places = this.#d.main.filter((w) => (w.rect.width === 40 || w.rect.width === 36) && w.rect.height === 41);
    const names = this.#bootNames().slice(0, places.length);
    const few = names.length <= 7 && this.#d.generation === 5;
    const shift = few && this.#d.header !== 3 ? this.#m.boot.wide : 0;
    const icon = (n: number): Picture | null => this.#pictures.get(`${ICONS}:${n}`);
    const arrow = this.#old ? 0x40ffffff : this.#d.colours.arrow;
    names.forEach((name, i) => {
      const place = places[i]!;
      const x = few ? places[0]!.rect.x + shift + i * this.#m.boot.step : place.rect.x;
      const y = place.rect.y;
      // Click BIOS 4 writes the drive behind the name: "Hard Disk:WDC WD10".
      const [type = '', drive] = name.split(':');
      const [, number, usb] = BOOT_ICONS.find(([test]) => test.test(type)) ?? [null, 15, false];
      const lit = (this.#old ? drive !== undefined : number === 5 && !usb && this.#ctx.hardware.get().storage.length > 0) ? 1 : 0;
      const uefi = /UEFI/i.test(name);
      p.picture(icon(number + lit), x, y);
      if (usb || uefi) p.picture(icon((usb && uefi ? 21 : uefi ? 19 : 17) + lit), x, y);
      if ((few || this.#old) && i < names.length - 1) for (let k = 0; k < 3; k++) {
        p.rect({ x: x + 41 + k, y: y + 18 + k, width: 1, height: 1 }, arrow);
        p.rect({ x: x + 41 + k, y: y + 22 - k, width: 1, height: 1 }, arrow);
      }
      p.region({ id: `boot:${i}`, role: 'button', rect: { ...place.rect, x }, label: name, origin: INFERRED.boot }, {
        // The icons are moved to change the order.
        press: () => { this.#held = i; },
        drag: (left) => {
          const to = names.findIndex((_n, k) => { const at = few ? places[0]!.rect.x + shift + k * this.#m.boot.step : places[k]!.rect.x; return left >= at && left < at + 41; });
          if (this.#held < 0 || to < 0 || to === this.#held) return;
          this.#extras.finder.moveBoot(this.#held, to);
          this.#held = to;
          this.controller.refresh();
        },
        click: (b) => this.#right(b), cursor: 'pointer',
      });
    });
  }

  // ----- tiles

  /** Menu behind a tile, or -1. The last tile differs by board: its picture tells which, and a menu of that name may exist. */
  #menuOf(tile: number): number {
    const tabs = this.controller.tabs.map((_t, i) => this.#title(i));
    const test = this.#d.generation === 2 ? TILE_MENUS2[tile] : TILE_MENUS[tile];
    if (test) return this.controller.tabs.findIndex((t) => test.test(this.#texts.toEnglish(t.title).trim()) || test.test(plainText(t.title).trim()));
    return tile === 5 && this.#d.generation !== 2 ? tabs.findIndex((t) => /^(beta runner|security)$/i.test(t)) : -1;
  }

  #tileName(tile: number): string {
    const menu = this.#menuOf(tile);
    if (this.#d.generation === 2) return TILE_NAMES2[tile] ?? '';
    return TILE_NAMES[tile] || (menu >= 0 ? this.#title(menu) : 'Board Explorer');
  }

  #showTile(tile: number): void {
    const menu = this.#menuOf(tile);
    this.tile = tile;
    if (menu >= 0 && menu !== this.controller.tabBar.index) this.controller.selectTab(menu);
  }

  #openTile(tile: number): void {
    if (this.#menuOf(tile) < 0) { if (!this.#openWindow(this.#tileName(tile))) this.#ctx.request(notDrawn(this.#tileName(tile))); return; }
    this.tile = tile;
    this.home = false;
    this.controller.selectTab(this.#menuOf(tile));
  }

  #moveTile(by: number): void {
    const count = this.#tiles.length;
    for (let i = 1; i <= count; i++) {
      const next = (((this.tile + by * i) % count) + count) % count;
      if (this.#menuOf(next) < 0 && !this.home) continue;
      this.#showTile(next);
      break;
    }
    this.#ctx.requestRedraw();
  }

  #tileColumn(p: Painter): void {
    this.#tiles.forEach((w, i) => {
      if (!this.home && w.rect.x > 512) return;
      const id = this.#menuOf(i) >= 0 ? `tab:${this.#menuOf(i)}` : `tile:${i}`;
      const active = this.tile === i && !this.home;
      const lit = active || (this.home && this.#marked && this.tile === i) || p.hovered(id);
      p.picture(this.#picture(w.pictures[lit ? 1 : 0]!), w.rect.x, w.rect.y);
      p.region({ id, role: 'tab', rect: w.rect, label: this.#tileName(i), origin: w.origin, focused: active }, { click: (b) => { if (b === 0) this.#openTile(i); else this.#right(b); }, cursor: 'pointer' });
    });
  }

  #board(p: Painter): void {
    // The first boards of Click BIOS 4 (Z87) keep it among the other pictures.
    const pic = this.#picture(1, FILE.board) ?? (this.#old ? this.#picture(3) : null);
    p.picture(pic, this.#m.board.x, this.#m.board.y);
    p.region({ id: 'board', role: 'picture', rect: { ...this.#m.board, width: pic?.width ?? 0, height: pic?.height ?? 0 }, label: '', origin: INFERRED.home }, { click: (b) => this.#right(b) });
  }

  // ----- page

  #path(p: Painter): void {
    const c = this.controller;
    if (this.#m.page) p.rect(this.#m.page, PAGE4);
    const place = this.#m.path;
    const names = [this.#title(c.tabBar.index), ...(c.depth > 0 ? [plainText(c.page?.title ?? '').trim()] : [])].filter((n) => n !== '');
    const text = names.join(c.depth > 1 ? '\\...\\' : '\\');
    if (place) {
      const width = this.#write(p, this.#font, text, place.x, place.baseline, GREY.title, 460);
      p.region({ id: 'path', role: 'text', rect: { x: place.x, y: place.baseline - this.#m.ascent, width, height: this.#m.line }, label: text });
    }
    for (const w of this.#d.bar) {
      if (w.kind === 2 || w.pictures[0] === 0) continue;
      const back = w.rect.width < 40;
      const id = back ? 'back' : w.rect.width < 60 ? 'help-key' : 'hot-key';
      p.picture(this.#picture(w.pictures[p.hovered(id) ? 1 : 0]!), w.rect.x, w.rect.y);
      p.region({ id, role: 'button', rect: w.rect, label: back ? 'Back' : id === 'help-key' ? 'Help' : 'Hot Key', origin: w.origin }, {
        click: (b) => { if (b !== 0 || back) this.controller.run('back'); else this.controller.run('help'); }, cursor: 'pointer',
      });
    }
  }

  #lines(row: PageRow): string[] {
    if (isBlank(row)) return [''];
    const text = fill(plainText(row.prompt)).replace(/\s+$/, '');
    const { list } = this.#m;
    const plain = row.kind === 'subtitle' || row.kind === 'ref' || (row.kind === 'text' && row.valueText.trim() === '');
    if (text === '') return [''];
    return wrapText(text, row.kind === 'subtitle' ? this.#wide : this.#font, (plain ? list.end : list.value - 8) - list.x).map((l) => l.text);
  }

  #list(p: Painter): void {
    const c = this.controller;
    const { list } = this.#m;
    const area = { x: list.x - 14, y: list.top, width: list.end - list.x + 14, height: list.rows * this.#m.line };
    p.region({ id: 'menu', role: 'region', rect: area, label: plainText(c.page?.title ?? ''), origin: this.#d.origin }, {
      wheel: (delta) => { c.list.scrollBy(Math.sign(delta) * 3); }, click: (b) => this.#right(b),
    });
    for (const { index, top } of c.list.visible()) {
      const row = c.rows[index];
      if (row && !isBlank(row) && top >= 0 && top < list.rows) this.#row(p, row, index, area.y + top * this.#m.line);
    }
    this.#scrollBar(p);
  }

  #row(p: Painter, row: PageRow, index: number, top: number): void {
    const c = this.controller;
    const { list } = this.#m;
    const { colours } = this.#d;
    const lines = this.#lines(row);
    const height = lines.length * this.#m.line;
    const focused = index === c.list.index && row.selectable;
    const rect = { x: list.x, y: top, width: list.end - list.x, height };
    p.region({ id: `row:${row.key}`, role: 'row', rect, label: lines.join(' ').trim(), rowKey: row.key, origin: row.origin, focused }, {
      click: (button) => {
        if (button !== 0) { this.#right(button); return; }
        if (!row.selectable) return;
        c.focus(index);
        if (this.#clicks.hit(row.key)) c.activate(row);
      },
    });
    const bottom = top + height - 1;
    if (row.kind === 'subtitle') {
      lines.forEach((l, i) => this.#write(p, this.#wide, l, list.x, top + this.#m.ascent - (this.#old ? 0 : 2) + i * this.#m.line, this.#old ? GREY.dim : GREY.title));
      return;
    }
    const dim = row.grayed || !row.visible || !row.selectable;
    // Click BIOS 4 marks date and time by yellow text instead of the bar.
    const dated = this.#old && (row.kind === 'date' || row.kind === 'time');
    const colour = dim ? GREY.dim : focused && dated ? YELLOW : WHITE;
    if (row.selectable) {
      if (focused && !dated) p.rect({ x: list.x, y: top + 1, width: rect.width, height: height - 3 }, colours.bar);
      if (!dated) p.rect({ x: list.x, y: bottom, width: rect.width, height: 1 }, GREY.line);
    }
    if (row.kind === 'ref') this.#arrow(p, list.x - 12, top + 5, colours.accent);
    lines.forEach((l, i) => this.#write(p, this.#font, l, list.x, top + this.#m.ascent + i * this.#m.line, colour, list.end - list.x));
    if (row.kind === 'ref' || row.kind === 'action' || row.kind === 'resetButton') return;

    const o = c.overlay;
    const typed = o?.kind === 'number' && o.row.key === row.key ? o.input.text : null;
    const auto = this.#isAuto(row);
    const shown = typed ?? (auto ? this.#texts.find('Auto') ?? 'Auto' : this.#value(row));
    if (shown === '' && typed === null) return;
    // Click BIOS 4: 19 letters between brackets, with dots when cut; 19 without brackets, simply cut.
    const old = this.#old;
    const room = list.end - list.value;
    const text = this.#bracket(row) && typed === null ? `[${dated ? shown : cutText(shown, this.#font, old ? 152 : room - 34)}]`
      : old ? shown.slice(0, Math.floor(this.#m.plain / 8)) : cutText(shown, this.#font, room);
    const at = dated ? this.#m.dates : list.value;
    this.#write(p, this.#font, text, at, top + this.#m.ascent, dated ? WHITE : colour, room);
    if (dated && focused && typed === null) this.#datePart(p, shown, at + this.#font.width('['), top + this.#m.ascent);
    if (typed !== null) p.rect({ x: list.value + this.#font.width(typed) + 1, y: top + 3, width: 1, height: 13 }, WHITE);
    const box = { x: at, y: top, width: Math.max(20, this.#font.width(text)), height: this.#m.line };
    if (row.valueOrigin.tag === 'simulated' || row.kind === 'date' || row.kind === 'time') p.mask(box);
    p.region({ id: `value:${row.key}`, role: 'value', rect: box, label: shown, rowKey: row.key, origin: auto ? INFERRED.auto : row.valueOrigin }, {
      click: (b) => { if (b !== 0) this.#right(b); else if (row.selectable) { c.focus(index); c.activate(row); } }, cursor: 'pointer',
    });
  }

  /** The part of the date or time that the keys change, in yellow. */
  #datePart(p: Painter, shown: string, x: number, baseline: number): void {
    const { dateTime } = this.controller;
    if (!dateTime) return;
    const head = /^[A-Z][a-z]+ /.exec(shown)?.[0].length ?? 0;
    const n = dateTime.field;
    const from = head + n * 3;
    const text = shown.slice(from, n === 2 ? undefined : from + 2);
    this.#write(p, this.#font, text, x + this.#font.width(shown.slice(0, from)), baseline, YELLOW);
  }

  #arrow(p: Painter, x: number, y: number, colour: number): void {
    for (let k = 0; k < 5; k++) {
      p.rect({ x: x + k, y: y + k, width: 1, height: 1 }, colour);
      p.rect({ x: x + k, y: y + 8 - k, width: 1, height: 1 }, colour);
      const soft = ((colour & 0xffffff) | 0x70000000) >>> 0;
      p.rect({ x: x + k + 1, y: y + k, width: 1, height: 1 }, soft);
      if (k < 4) p.rect({ x: x + k + 1, y: y + 8 - k, width: 1, height: 1 }, soft);
    }
  }

  #bracket(row: PageRow): boolean { return row.kind === 'oneOf' || row.kind === 'checkbox' || row.kind === 'orderedList' || row.kind === 'date' || row.kind === 'time'; }

  /** Numbers of the overclocking menu show "Auto" for 0. */
  #isAuto(row: PageRow): boolean {
    return row.kind === 'numeric' && row.value === 0 && row.valueText.trim().replace(/^0+$/, '') === '' && this.#menuOf(1) === this.controller.tabBar.index;
  }

  #value(row: PageRow): string { return rowValue(row, this.controller, this.#texts, this.#old); }

  #scrollBar(p: Painter): void {
    const { list } = this.controller;
    const s = this.#m.scroll;
    const view = list.options.viewport;
    const total = list.total();
    if (total <= view) return;
    if (s.well) p.rect(s.well, 0xff000000);
    p.rect({ x: s.x + s.width + 1, y: s.from, width: 1, height: s.to - s.from }, 0xff1c1c1c);
    p.gradient({ x: s.x, y: s.start, width: s.width, height: s.length }, [{ at: 0, argb: 0xff040404 }, { at: 1, argb: 0xff0a0a0a }], 'right');
    const track = { start: s.start, length: s.length };
    const thumb = scrollThumb(track, total, view, list.scroll, 20);
    p.gradient({ x: s.x, y: thumb.start, width: s.width, height: thumb.length }, [{ at: 0, argb: 0xff303030 }, { at: 0.5, argb: 0xff222222 }, { at: 1, argb: 0xff0f0f0f }]);
    const middle = thumb.start + (thumb.length >> 1);
    for (const y of [middle - 3, middle, middle + 3]) p.rect({ x: s.x + 3, y, width: s.width - 6, height: 1 }, 0xff474747);
    for (const [i, y] of [[0, s.top], [1, s.bottom]] as const) {
      for (let k = 0; k < 4; k++) p.rect({ x: s.x + 6 - k, y: i === 0 ? y - 2 + k : y + 2 - k, width: 1 + 2 * k, height: 1 }, 0xff3c3c3c);
      p.region({ id: `scroll:${i}`, role: 'button', rect: { x: s.x, y: y - 8, width: s.width, height: 16 }, label: i === 0 ? 'Up' : 'Down', origin: this.#d.origin }, { press: () => { list.scrollBy(i === 0 ? -1 : 1); }, cursor: 'pointer' });
    }
    p.region({ id: 'scroll-bar', role: 'region', rect: { x: s.x, y: s.start, width: s.width, height: s.length }, label: 'Scroll bar', origin: this.#d.origin }, {
      drag: (_x, y) => { list.scrollTo(scrollFromThumb(track, thumb.length, total, view, y - (thumb.length >> 1))); },
    });
  }

  #scrollHelp(by: number): void { this.#helpAt = { ...this.#helpAt, line: Math.max(0, this.#helpAt.line + by) }; this.#ctx.requestRedraw(); }

  #help(p: Painter): void {
    const { help, panel, legend } = this.#m;
    const row = this.controller.focused;
    p.picture(this.#picture(this.#d.help.panel), panel.x, panel.y);
    const { tabs } = this.#d.help;
    if (tabs) this.#m.tabs.forEach((t, i) => {
      const id = i === 0 ? 'help-tab' : 'info-tab';
      const pic = this.#picture(tabs[i]! + (i === 0 ? 2 : p.hovered(id) ? 1 : 0));
      p.picture(pic, t.x, t.y);
      p.region({ id, role: 'button', rect: { x: t.x, y: t.y, width: pic?.width ?? 0, height: pic?.height ?? 0 }, label: i === 0 ? 'Help' : 'Info', origin: this.#d.origin }, {
        click: (b) => { if (b !== 0) this.#right(b); else if (i === 1) this.#ctx.request(notDrawn('Info')); }, cursor: 'pointer',
      });
    });
    const key = row?.key ?? '';
    const text = fill(plainText(row?.help ?? '')).trimEnd();
    const lines = wrapText(text, this.#wide, help.width);
    if (this.#helpAt.key !== key) this.#helpAt = { key, line: 0 };
    const most = Math.max(0, lines.length - help.rows);
    const first = this.#helpAt.line = Math.min(this.#helpAt.line, most);
    lines.slice(first, first + help.rows).forEach((l, i) => this.#write(p, this.#wide, l.text, help.x, help.baseline + i * this.#m.line, GREY.help));
    p.region({ id: 'help', role: 'help', rect: { x: help.x, y: help.baseline - this.#m.ascent, width: help.width, height: help.rows * this.#m.line }, label: text, origin: row?.origin ?? this.#d.origin }, {
      wheel: (delta) => this.#scrollHelp(Math.sign(delta)), click: (b) => this.#right(b),
    });
    // The overclocking menu has a list of its own on its first page.
    const jump = this.controller.depth === 0 && this.#menuOf(1) === this.controller.tabBar.index;
    const own = (jump ? this.#texts.search(/^↑↓: Move\s+→←: Group Jump/)[0] : undefined) ?? this.#texts.search(/^↑↓→←: Move\s+Enter: Select\s+\+\/-: Value/)[0];
    (own === undefined ? '' : this.#texts.get(own) ?? '').split(/\r?\n/).slice(0, 5).forEach((line, i) => {
      const y = legend.baseline + i * this.#m.line;
      this.#write(p, this.#wide, line, legend.x, y, WHITE, 185);
      p.region({ id: `legend:${i}`, role: 'text', rect: { x: legend.x, y: y - this.#m.ascent, width: this.#wide.width(line), height: this.#m.line }, label: line, origin: this.#d.origin });
    });
  }

  // ----- windows

  #theme(): ConstructorParameters<typeof Dialogs>[0] {
    const { accent, bar } = this.#d.colours;
    return {
      font: this.#font, baseline: this.#m.ascent, line: this.#m.line, measure: (t) => this.#font.width(t),
      back: 0xff161616, text: WHITE, frame: 0xff4a4a4a, accent, grayed: GREY.dim, selected: bar, selectedText: WHITE,
      editText: WHITE, editFill: 0xff303030, item: 20, scale: 1024 / 1920, origin: INFERRED.dialog,
      window: { side: 24, header: 36, bottom: 20, draw: (p, r, title) => this.#window(p, r, title) },
    };
  }

  #window(p: Painter, r: Rect, title: string): void {
    p.gradient(r, [{ at: 0, argb: 0xff242424 }, { at: 0.15, argb: 0xff101010 }, { at: 1, argb: 0xff0c0c0c }]);
    p.frame(r, 0xff3e3e3e);
    this.#centre(p, title, r.x + (r.width >> 1), r.y + 33, WHITE);
    const x = { x: r.x + r.width - 29, y: r.y + 21, width: 14, height: 14 };
    p.rect(x, 0xff141414);
    p.frame(x, 0xff4a4a4a);
    p.line(x.x + 4, x.y + 4, x.x + 10, x.y + 10, 0xff9a9a9a);
    p.line(x.x + 9, x.y + 4, x.x + 3, x.y + 10, 0xff9a9a9a);
    p.region({ id: 'close', role: 'button', rect: x, label: 'Close', origin: INFERRED.dialog }, { click: () => this.controller.cancel(), cursor: 'pointer' });
  }

  /** Title, then a grey field with the options; the chosen one is orange. */
  #options(p: Painter, o: Extract<SetupOverlay, { kind: 'options' }>): void {
    const c = this.controller;
    const { list, options } = o.popup;
    const title = plainText(o.row.prompt).trim();
    const texts = options.map((x) => plainText(x.text).trim());
    const rows = Math.min(list.options.viewport, Math.max(1, list.total()));
    const width = Math.min(800, Math.max(321, this.#font.width(title) + 110, ...texts.map((t) => this.#font.width(t) + 76)));
    const height = Math.max(5, rows) * 20 + 131;
    const r = { x: (1024 - width) >> 1, y: (812 - height) >> 1, width, height };
    p.modal();
    p.region({ id: 'outside', role: 'region', rect: { x: 0, y: 0, ...this.#ctx.size } }, { click: (b) => { if (b === 2) c.cancel(); } });
    p.region({ id: 'dialog', role: 'dialog', rect: r, label: title, origin: INFERRED.dialog });
    this.#window(p, r, title);
    const box = { x: r.x + 14, y: r.y + 63, width: r.width - 26, height: height - 78 };
    p.rect(box, 0xff808080);
    p.region({ id: 'entries', role: 'region', rect: box }, { wheel: (d) => { list.scrollBy(Math.sign(d)); } });
    for (const { index, top } of list.visible()) {
      const y = box.y + 17 + top * 20;
      const focused = index === list.index;
      this.#write(p, this.#font, texts[index] ?? '', box.x + 19, y + this.#m.ascent + 1, options[index]?.grayed ? 0xff5a5a5a : focused ? 0xffe8953c : WHITE, box.width - 38);
      p.region({ id: `option:${index}`, role: 'value', rect: { x: box.x, y, width: box.width, height: 20 }, label: texts[index] ?? '', focused, origin: INFERRED.dialog }, {
        click: (b) => { if (b !== 0) c.cancel(); else { list.select(index); if (list.index === index) c.commit(); } }, cursor: 'pointer',
      });
    }
    if (list.total() > rows) {
      const thumb = scrollThumb({ start: box.y + 4, length: box.height - 8 }, list.total(), rows, list.scroll, 20);
      p.rect({ x: box.x + box.width - 10, y: thumb.start, width: 6, height: thumb.length }, 0xff303030);
    }
  }
}

const americanDate = (text: string): string => text.replace(/^(\d{4})-(\d\d)-(\d\d)$/, '$2/$3/$1');
/** The texts are printf templates: "100%%" is shown as "100%". */
const fill = (text: string): string => text.replaceAll('%%', '%');
