import type { HostRequest, KeyInput, PackContext, PackView, PageRow, PointerInput, Rect, SceneRegion, TabInfo } from '@aptio/contracts';
import type { Painter, Picture } from '@aptio/renderer';
import { BitmapFont, DoubleClick, PictureCache, Scene, SetupController, cutText, formatNumber, plainText, scrollFromThumb, scrollThumb, wrapText } from '@aptio/renderer';
import type { TseStrings } from '../ami-text/strings.ts';
import { readTseStrings } from '../ami-text/strings.ts';
import { setupFont } from '../ami-text/view.ts';
import { Dialogs } from '../shared/dialogs.ts';
import { SetupExtras } from '../shared/extras.ts';
import type { NumberSpot, Panel } from './profile.ts';
import { COLOUR, EXTRAS, HOME, INFERRED, KEY_MAP, LINE, NUMBERED, PICTURE, TEXT, panelOf, pictureFiles } from './profile.ts';

const AMITSE = 'B1DA0ADF';
const DAYS = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
const two = (n: unknown): string => String(Number(n ?? 0)).padStart(2, '0');
const notDrawn = (what: string): HostRequest => ({ type: 'blocked-function', name: what, reason: 'not-drawn' });

interface Tab { form: number; x: number; y: number; width: number; height: number; open: string; rest: string; hover: string }

/** EVGA's setup: AMI's graphical one with EVGA's pictures, tab table and status panel (docs/pack-evga.md). */
export class EvgaView implements PackView {
  readonly #ctx: PackContext;
  readonly #scene: Scene;
  readonly #font: BitmapFont;
  readonly #pictures: PictureCache;
  readonly #files: ReadonlyMap<string, string>;
  readonly #panel: Panel;
  readonly #tabs: Tab[];
  readonly #dialogs: Dialogs;
  readonly #extras: SetupExtras;
  readonly #clicks = new DoubleClick();
  readonly #unsubscribe: () => void;
  readonly controller: SetupController;
  #strings: TseStrings;
  #language: string;
  /** Chosen button of the start screen, or null in the setup. */
  #home: number | null = null;
  #menu = false;
  #timer: ReturnType<typeof setTimeout> | null = null;

  constructor(ctx: PackContext) {
    this.#ctx = ctx;
    this.#scene = new Scene(ctx.canvasKit, ctx.requestRedraw);
    this.#font = new BitmapFont(ctx.canvasKit, setupFont(ctx));
    // Pure red marks what is not drawn.
    this.#pictures = new PictureCache(ctx.canvasKit, ctx.resources, { bmpKey: 0xff0000, pngKey: 0xff0000 });
    this.#files = pictureFiles(ctx.resources);
    this.#panel = panelOf(this.#files);
    this.#tabs = readTabs(ctx);
    this.#language = ctx.session.language;
    this.#strings = readTseStrings(ctx.session.model, this.#language);
    this.#extras = new SetupExtras(ctx, () => this.controller);
    this.controller = new SetupController(ctx, {
      keyMap: KEY_MAP,
      viewport: this.#panel.list.height,
      tabFilter: (tabs) => {
        // The forms stand in another order in the file (Z590 Dark: Memory last), the arrow keys follow the screen.
        const shown = tabs.filter((t) => this.#tab(t)).sort((a, b) => this.#tab(a)!.x - this.#tab(b)!.x);
        return shown.length ? shown : tabs;
      },
      rowHeight: (row) => this.#height(row),
      popupViewport: 14,
      texts: this.#strings.texts,
      pageFilter: this.#extras.pageFilter,
      onActivate: this.#extras.activate,
    });
    this.#dialogs = new Dialogs({
      font: this.#font, baseline: this.#font.ascent, line: TEXT, measure: (t) => this.#font.width(t),
      back: COLOUR.window, text: COLOUR.white, frame: COLOUR.frame, accent: COLOUR.heading, grayed: COLOUR.grayed,
      selected: COLOUR.focusBar, selectedText: COLOUR.white, editText: COLOUR.white, editFill: COLOUR.black,
      item: LINE, scale: 1024 / 1920, origin: INFERRED.dialog,
      window: { side: 16, header: 34, bottom: 14, draw: (p, r, title) => { this.#window(p, r); this.#centre(p, title, { ...r, y: r.y + 6, height: LINE }, COLOUR.heading); } },
      button: (p, r, label, focused) => {
        p.picture(this.#number(focused ? NUMBERED.buttonFocus : NUMBERED.button), r.x, r.y, { width: r.width, height: r.height });
        this.#centre(p, label, r, COLOUR.buttonText);
      },
    }, ctx.size);
    if (this.#files.has('0008-0000') && this.#extras.switchState(/^skip home$/i) !== 1) this.#home = 0;
    this.#unsubscribe = ctx.hardware.subscribe(ctx.requestRedraw);
  }

  // ----- PackView

  draw(canvas: unknown, timeMs: number): void {
    if (this.#ctx.session.language !== this.#language) {
      this.#language = this.#ctx.session.language;
      this.#strings = readTseStrings(this.#ctx.session.model, this.#language);
      Object.assign(this.controller.texts, this.#strings.texts);
    }
    this.#scene.frame(canvas, timeMs, (p) => {
      p.clear(COLOUR.black);
      if (this.#home !== null) this.#homeScreen(p, timeMs);
      else {
        p.picture(this.#picture(PICTURE.background), 0, 0);
        p.region({ id: 'screen', role: 'picture', rect: { x: 0, y: 0, ...this.#ctx.size } }, { click: (b) => this.#right(b) });
        this.#status(p);
        this.#tabBar(p);
        this.#list(p);
        this.#help(p);
        this.#extrasButton(p);
      }
      if (this.controller.overlay) this.#dialogs.draw(p, this.controller.overlay, this.controller);
    });
  }

  pointer(input: PointerInput): void { this.#scene.pointer(input); }

  key(input: KeyInput): boolean {
    const c = this.controller;
    if (c.overlay) return c.key(input);
    if (this.#menu && input.key === 'Escape') { this.#menu = false; this.#ctx.requestRedraw(); return true; }
    if (input.key === 'F7' || input.key === 'F8') {
      const save = input.key === 'F7';
      this.#extras.profiles(save ? 'save' : 'load', save ? 'Save Profile' : 'Load Profile', null);
      return true;
    }
    if (this.#home === null) return c.key(input);
    const at = this.#home;
    // Order: top left, top right, bottom left, bottom right.
    const to = { ArrowLeft: at & 2, ArrowRight: at | 1, ArrowUp: at & 1, ArrowDown: at | 2 }[input.key];
    if (to !== undefined) this.#home = to;
    else if (input.key === 'Enter') this.#choose(HOME.buttons[at]!.id);
    else if (input.key === 'Escape') this.#setup();
    else return c.key(input);
    this.#ctx.requestRedraw();
    return true;
  }

  regions(): SceneRegion[] { return this.#scene.regions(); }
  masks(): Rect[] { return this.#scene.masks(); }
  cursor(): 'default' | 'pointer' | 'text' | 'none' { return this.#scene.cursor(); }

  dispose(): void {
    if (this.#timer !== null) clearTimeout(this.#timer);
    this.#unsubscribe();
    this.controller.dispose();
    this.#scene.dispose();
    this.#pictures.dispose();
    this.#font.dispose();
  }

  // ----- helpers

  #picture(file: string): Picture | null {
    const id = this.#files.get(file);
    return id === undefined ? null : this.#pictures.get(id);
  }

  #number(file: string): Picture | null { return this.#picture(file); }

  /** `top` is the upper edge of the 19 lines of a character. */
  #write(p: Painter, text: string, x: number, top: number, colour: number, width = 1024): void {
    p.text(this.#font, cutText(text, this.#font, width), x, top + this.#font.ascent, colour);
  }

  #centre(p: Painter, text: string, r: Rect, colour: number): void {
    const shown = cutText(text, this.#font, r.width);
    this.#write(p, shown, r.x + ((r.width - this.#font.width(shown)) >> 1), r.y + ((r.height - TEXT) >> 1), colour);
  }

  #tab(tab: Pick<TabInfo, 'formId'>): Tab | undefined { return this.#tabs.find((t) => t.form === tab.formId); }

  /** A text of the setup browser in the chosen language, found by its English wording. */
  #text(english: RegExp): string | null {
    for (const table of this.#ctx.session.model.stringTables) {
      if (!table.moduleId.toUpperCase().startsWith(AMITSE)) continue;
      const name = Object.keys(table.languages).find((l) => /^en/i.test(l));
      for (const [id, text] of Object.entries((name ? table.languages[name] : undefined) ?? {})) {
        if (english.test(text)) return table.languages[this.#language]?.[Number(id)] || text;
      }
    }
    return null;
  }

  /** The rounded window, stretched between its corners. */
  #window(p: Painter, r: Rect): void {
    const w = this.#number(NUMBERED.window);
    if (!w) { p.rect(r, COLOUR.window); p.frame(r, COLOUR.frame); return; }
    const c = Math.min(w.width >> 1, w.height >> 1, 10);
    const cut = (from: number, size: number, length: number): [number, number, number, number][] => [[0, c, from, c], [c, size - 2 * c, from + c, length - 2 * c], [size - c, c, from + length - c, c]];
    for (const [sy, sh, y, h] of cut(r.y, w.height, r.height)) {
      for (const [sx, sw, x, width] of cut(r.x, w.width, r.width)) p.picture(w, x, y, { src: { x: sx, y: sy, width: sw, height: sh }, width, height: h });
    }
  }

  // ----- status panel

  #digits(p: Painter, id: string, s: NumberSpot, value: number, simulated = true): void {
    const text = value.toFixed(s.decimals ?? 0).padStart(s.whole + (s.decimals ? s.decimals + 1 : 0));
    const width = this.#number(`${s.set}0`)?.width ?? 0;
    let x = s.x;
    for (const ch of text) {
      const picture = ch === '.' ? this.#number(`${s.set}D`) ?? this.#number(`${s.set}A`) : ch === ' ' ? null : this.#number(`${s.set}${ch}`);
      p.picture(picture, x, s.y);
      x += picture?.width ?? width;
    }
    const rect = { x: s.x, y: s.y, width: x - s.x, height: this.#number(`${s.set}0`)?.height ?? 0 };
    p.region({ id, role: 'text', rect, label: text.trim(), ...(simulated ? { origin: { tag: 'simulated' } as const } : {}) });
    if (simulated) p.mask(rect);
  }

  #status(p: Painter): void {
    const hw = this.#ctx.hardware.get();
    const { numbers: n, cores, hyperThreading, memory, pcie, version } = this.#panel;
    const { cpu } = hw;
    const filled = hw.memory.slots.filter((s) => s.populated);
    const values: Record<keyof Panel['numbers'], number> = {
      ratio: cpu.currentRatio, bclk: cpu.bclkMHz, clock: (cpu.currentRatio * cpu.bclkMHz) / 1000, vcore: hw.voltages.vcore ?? 0, dram: hw.voltages.dram ?? 0,
      size: filled.reduce((sum, s) => sum + s.capacityMB, 0) / 1024, speed: hw.memory.speedMTs, cpuTemp: hw.temperatures.cpu ?? 0, vrmTemp: hw.temperatures.vrm ?? 0,
    };
    for (const [name, spot] of Object.entries(n) as [keyof Panel['numbers'], NumberSpot][]) this.#digits(p, `status:${name}`, spot, values[name]);
    // Two small digits, a single one in the middle; on the older panel one picture each up to 19.
    if (this.#files.has(NUMBERED.extras)) {
      let x = cores.x + (cpu.cores < 10 ? 3 : 0);
      for (const ch of String(cpu.cores)) { const d = this.#number(`0002-001${ch}`); p.picture(d, x, cores.y); x += d?.width ?? 0; }
    } else if (cpu.cores < 20) p.picture(this.#number(cpu.cores < 10 ? `0002-001${cpu.cores}` : `0002-006${cpu.cores - 10}`), cores.x, cores.y);
    if (cpu.threads > cpu.cores) p.picture(this.#number(NUMBERED.hyperThreading), hyperThreading.x, hyperThreading.y);
    hw.memory.slots.slice(0, memory.x.length).forEach((slot, i) => {
      if (!slot.populated) return;
      const { marker } = memory;
      if (marker) p.picture(this.#number(NUMBERED.slotMarker), marker.x[i]!, marker.y);
      const size = Math.max(0, Math.min(5, Math.round(Math.log2(Math.max(1, slot.capacityMB / 1024))) + 1));
      p.picture(this.#number(`0002-003${size}`), memory.x[i]!, memory.y);
    });
    // The simulated system holds one graphics card, in the first slot.
    p.picture(this.#number('0002-0045'), pcie.lanes.x, pcie.lanes.y);
    const generation = this.#number(/^(?:Z[5-9]|X6)\d\d/i.test(hw.board.chipset) ? '0002-004A' : '0002-0049') ?? this.#number('0002-0049');
    p.picture(generation, pcie.generation.x, pcie.generation.y);
    const v = /(\d+)\.(\d{2})/.exec(hw.board.biosVersion);
    if (v) this.#digits(p, 'status:version', version, Number(`${v[1]}.${v[2]}`), false);
  }

  // ----- tabs

  #tabBar(p: Painter): void {
    const c = this.controller;
    c.tabs.forEach((tab, i) => {
      const t = this.#tab(tab);
      if (!t) return;
      const id = `tab:${i}`;
      const active = i === c.tabBar.index;
      p.picture(this.#picture(active ? t.open : p.hovered(id) ? t.hover : t.rest), t.x, t.y);
      p.region({ id, role: 'tab', rect: { x: t.x, y: t.y, width: t.width, height: t.height }, label: plainText(tab.title).trim(), origin: tab.origin, focused: active }, {
        click: (b) => { if (b === 0) c.selectTab(i); else this.#right(b); }, cursor: 'pointer',
      });
    });
  }

  // ----- help

  #help(p: Painter): void {
    const h = this.#panel.help;
    const keys = (this.#text(/^F1\s*: General Help\r?\n/) ?? '').split(/\r?\n/).filter((l) => l !== '');
    const keyTop = h.bottom - keys.length * LINE;
    const text = plainText(this.controller.focused?.help ?? '').replaceAll('\r', '').trimEnd();
    wrapText(text, this.#font, h.width).slice(0, Math.trunc((keyTop - h.y) / LINE)).forEach((l, i) => this.#write(p, l.text, h.x, h.y + i * LINE, COLOUR.white));
    keys.forEach((l, i) => this.#write(p, l, h.x, keyTop + i * LINE, COLOUR.white, h.width + 8));
    p.region({ id: 'help', role: 'help', rect: { x: h.x, y: h.y, width: h.width, height: h.bottom - h.y }, label: text }, { click: (b) => this.#right(b) });
  }

  // ----- item list

  #height(row: PageRow): number { return LINE * (row.kind === 'subtitle' || row.kind === 'text' ? Math.max(1, plainText(row.prompt).split('\n').length) : 1); }

  #list(p: Painter): void {
    const c = this.controller;
    const { list, field, scroll } = this.#panel;
    const area = { x: list.x, y: list.y, width: field.x + field.width - list.x, height: list.height };
    p.region({ id: 'menu', role: 'region', rect: { ...area, width: scroll.x + 20 - list.x }, label: plainText(c.page?.title ?? '') }, {
      wheel: (d) => { c.list.scrollBy(Math.sign(d) * 3 * LINE); }, click: (b) => this.#right(b),
    });
    p.clip({ ...area, width: Math.max(area.width, 560) }, () => {
      for (const { index, top } of c.list.visible()) {
        const row = c.rows[index];
        if (row) this.#row(p, row, index, list.y + top);
      }
    });
    if (c.list.total() > list.height) this.#scrollBar(p);
  }

  #row(p: Painter, row: PageRow, index: number, top: number): void {
    const c = this.controller;
    const { list, field } = this.#panel;
    const link = row.kind === 'ref' || row.kind === 'action' || row.kind === 'resetButton';
    const plain = row.kind === 'text' || row.kind === 'subtitle';
    const heading = row.kind === 'subtitle' && plainText(row.prompt).trim() !== '';
    const focused = index === c.list.index && row.selectable;
    const width = field.x - list.x;
    const act = {
      click: (b: number): void => {
        if (b !== 0) { this.#right(b); return; }
        if (!row.selectable) return;
        c.focus(index);
        if (link || this.#clicks.hit(row.key)) c.activate(row);
      },
    };
    if (heading) p.picture(this.#number(NUMBERED.heading), list.x, top);
    else if (link) p.picture(this.#number(row.grayed ? NUMBERED.linkDisabled : focused || p.hovered(`row:${row.key}`) ? NUMBERED.linkFocus : NUMBERED.link), list.x, top + 1);
    else if (focused) p.rect({ x: list.x, y: top, width, height: LINE }, COLOUR.focusBar);
    const height = this.#height(row);
    p.region({ id: `row:${row.key}`, role: 'row', rect: { x: list.x, y: top, width: field.x + field.width - list.x, height }, label: plainText(row.prompt).trim(), rowKey: row.key, origin: row.origin, focused }, act);
    const value = this.#value(row);
    const room = (plain && value === '' ? field.x + field.width - list.x : width) - 3;
    plainText(row.prompt).split('\n').forEach((line, i) => this.#write(p, line, list.x + 3, top + 1 + i * LINE, heading ? COLOUR.heading : row.grayed && !plain ? COLOUR.grayed : COLOUR.white, room));
    if (link) return;
    const box = { x: field.x, y: top, width: field.width, height: LINE };
    if (plain || row.kind === 'date' || row.kind === 'time') {
      if (value === '') return;
      this.#write(p, value, field.x + 2, top + 1, row.grayed && !plain ? COLOUR.grayed : COLOUR.white, field.width);
      const rect = { ...box, width: Math.min(field.width, this.#font.width(value) + 2) };
      p.region({ id: `value:${row.key}`, role: 'value', rect, label: value, rowKey: row.key, origin: row.valueOrigin }, act);
      if (row.valueOrigin.tag === 'simulated' || !plain) p.mask(rect);
      return;
    }
    this.#field(p, row, focused, value, box);
  }

  #field(p: Painter, row: PageRow, focused: boolean, value: string, r: Rect): void {
    const c = this.controller;
    const open = (b: number): void => { if (b === 0 && row.selectable) { c.focus(c.rows.indexOf(row)); c.activate(row); } else this.#right(b); };
    const id = `value:${row.key}`;
    if (row.kind === 'checkbox') {
      const on = row.value === true;
      const over = p.hovered(id);
      const own = row.grayed ? this.#number(on ? NUMBERED.onDisabled : NUMBERED.offDisabled) : this.#picture(on ? (over ? PICTURE.onHover : PICTURE.on) : over ? PICTURE.offHover : PICTURE.off);
      const rect = { x: r.x + 1, y: r.y + ((LINE - (own?.height ?? 21)) >> 1), width: own?.width ?? 55, height: own?.height ?? 21 };
      p.picture(own, rect.x, rect.y);
      p.region({ id, role: 'value', rect, label: value, rowKey: row.key, origin: row.valueOrigin }, { click: open, cursor: 'pointer' });
      return;
    }
    const o = c.overlay;
    const entry = o?.kind === 'number' && o.row.key === row.key ? o.input.text : null;
    const shown = entry ?? value;
    p.rect(r, COLOUR.black);
    p.frame(r, row.grayed ? COLOUR.frameDisabled : focused ? COLOUR.frameFocus : COLOUR.frame);
    const number = row.kind === 'numeric';
    const plus = number ? this.#number(row.grayed ? NUMBERED.plusOff : NUMBERED.plus) : null;
    const minus = number ? this.#number(row.grayed ? NUMBERED.minusOff : NUMBERED.minus) : null;
    const arrow = row.kind === 'oneOf' ? this.#picture(row.grayed ? PICTURE.openDisabled : PICTURE.open) : null;
    const side = number ? 39 : (arrow?.width ?? 0) + 2;
    this.#write(p, shown, r.x + 13, r.y + 1, row.grayed ? COLOUR.grayed : COLOUR.white, r.width - 15 - side);
    if (entry !== null) p.rect({ x: r.x + 13 + this.#font.width(shown), y: r.y + 3, width: 1, height: LINE - 6 }, COLOUR.white);
    p.region({ id, role: 'value', rect: r, label: shown, rowKey: row.key, origin: row.valueOrigin }, { click: open, cursor: 'pointer' });
    p.picture(arrow, r.x + r.width - 1 - (arrow?.width ?? 0), r.y + 1);
    [plus, minus].forEach((picture, i) => {
      if (!picture) return;
      const rect = { x: r.x + r.width - 38 + i * 18, y: r.y + 1, width: 18, height: 20 };
      p.picture(picture, rect.x, rect.y, { src: { x: 0, y: 0, width: 18, height: 20 } });
      p.region({ id: `${i ? 'minus' : 'plus'}:${row.key}`, role: 'button', rect, label: i ? '-' : '+', rowKey: row.key }, {
        click: (b) => { if (b !== 0 || !row.selectable) return; c.focus(c.rows.indexOf(row)); c.run(i ? 'decrease' : 'increase'); }, cursor: 'pointer',
      });
    });
  }

  #value(row: PageRow): string {
    const v = row.value;
    const c = this.controller;
    if ((row.kind === 'date' || row.kind === 'time') && Array.isArray(v) && v.length >= 3) {
      const parts = row.key === c.focused?.key && c.dateTime ? c.dateTime.parts : v;
      if (row.kind === 'time') return `${two(parts[0])}:${two(parts[1])}:${two(parts[2])}`;
      const day = new Date(Date.UTC(Number(parts[0]), Number(parts[1]) - 1, Number(parts[2]))).getUTCDay();
      return `${this.#strings.weekdays[day] ?? DAYS[day]} ${two(parts[1])}/${two(parts[2])}/${String(parts[0]).padStart(4, '0')}`;
    }
    if (row.kind === 'checkbox' && typeof v === 'boolean') return v ? this.#strings.enabled : this.#strings.disabled;
    if (row.kind === 'numeric' && row.valueText === '' && typeof v === 'number') return formatNumber(v, row.question?.radix ?? 'dec');
    if (row.kind === 'orderedList' && Array.isArray(v)) return v.map((x) => row.options?.find((o) => o.value === x)?.text ?? String(x)).join(', ');
    return plainText(row.valueText).replaceAll('\n', ' ');
  }

  #scrollBar(p: Painter): void {
    const { list } = this.controller;
    const { list: area, scroll } = this.#panel;
    const up = this.#picture(p.pressed('scroll-up') ? PICTURE.upPressed : PICTURE.up);
    const down = this.#picture(p.pressed('scroll-down') ? PICTURE.downPressed : PICTURE.down);
    const end = up?.height ?? 24;
    const bar = { x: scroll.x, y: area.y + end, width: 20, height: area.height - 2 * end };
    p.picture(up, scroll.x, area.y);
    p.picture(down, scroll.x, area.y + area.height - end);
    /** Ends of 10 lines stay as they are; the thumb also keeps the grip in its middle. */
    const stretch = (picture: Picture | null, r: Rect, grip: number): void => {
      if (!picture) return;
      const cap = 10;
      const piece = (sy: number, sh: number, y: number, h: number): void => { if (h > 0) p.picture(picture, r.x, y, { src: { x: 0, y: sy, width: picture.width, height: sh }, width: picture.width, height: h }); };
      const middle = r.y + ((r.height - grip) >> 1);
      piece(0, cap, r.y, cap);
      piece(cap, 1, r.y + cap, middle - r.y - cap);
      if (grip) piece((picture.height - grip) >> 1, grip, middle, grip);
      piece(cap, 1, middle + grip, r.y + r.height - cap - middle - grip);
      piece(picture.height - cap, cap, r.y + r.height - cap, cap);
    };
    stretch(this.#number(NUMBERED.track), bar, 0);
    const track = { start: bar.y, length: bar.height };
    const thumb = scrollThumb(track, list.total(), area.height, list.scroll, 86);
    stretch(this.#number(p.hovered('scroll-bar') ? NUMBERED.thumbHover : NUMBERED.thumb), { ...bar, y: thumb.start, height: thumb.length }, 60);
    p.region({ id: 'scroll-bar', role: 'region', rect: bar, label: 'Scroll bar' }, {
      drag: (_x, y) => { list.scrollTo(scrollFromThumb(track, thumb.length, list.total(), area.height, y - (thumb.length >> 1))); },
    });
    p.region({ id: 'scroll-up', role: 'button', rect: { x: scroll.x, y: area.y, width: 20, height: end }, label: 'Up' }, { click: () => { list.scrollBy(-LINE); } });
    p.region({ id: 'scroll-down', role: 'button', rect: { x: scroll.x, y: area.y + area.height - end, width: 20, height: end }, label: 'Down' }, { click: () => { list.scrollBy(LINE); } });
  }

  // ----- start screen and EXTRAS

  #homeScreen(p: Painter, timeMs: number): void {
    p.picture(this.#picture(PICTURE.home), 0, 0);
    p.region({ id: 'screen', role: 'picture', rect: { x: 0, y: 0, ...this.#ctx.size } });
    const { logo, buttons } = HOME;
    const frame = (Math.trunc(timeMs / logo.ms) % logo.frames) + 1;
    p.picture(this.#number(`0009-${String(frame).padStart(4, '0')}`), logo.x, logo.y);
    buttons.forEach((b, i) => {
      const own = this.#number(`${b.group}${p.pressed(`home:${b.id}`) ? 2 : i === this.#home ? 1 : 0}`);
      if (!own) return;
      p.picture(own, b.x, b.y);
      p.region({ id: `home:${b.id}`, role: 'button', rect: { x: b.x, y: b.y, width: own.width, height: own.height }, label: b.name, focused: i === this.#home }, {
        enter: () => { if (this.#home !== null) this.#home = i; }, click: (button) => { if (button === 0) this.#choose(b.id); }, cursor: 'pointer',
      });
    });
    this.#timer ??= setTimeout(() => { this.#timer = null; if (this.#home !== null) this.#ctx.requestRedraw(); }, logo.ms);
  }

  #setup(): void { this.#home = null; this.#ctx.requestRedraw(); }

  #choose(id: string): void {
    if (id === 'setup') this.#setup();
    else this.#ctx.request(notDrawn(HOME.buttons.find((b) => b.id === id)!.name));
  }

  #extrasButton(p: Painter): void {
    const own = this.#number(this.#menu || p.hovered('extras') ? NUMBERED.extrasOpen : NUMBERED.extras);
    if (!own) return;
    p.picture(own, EXTRAS.x, EXTRAS.y);
    if (this.#menu) p.region({ id: 'extras-outside', role: 'region', rect: { x: 0, y: 0, ...this.#ctx.size } }, { click: () => { this.#menu = false; this.#ctx.requestRedraw(); } });
    p.region({ id: 'extras', role: 'button', rect: { x: EXTRAS.x, y: EXTRAS.y, width: own.width, height: own.height }, label: 'Extras' }, {
      click: () => { this.#menu = !this.#menu; this.#ctx.requestRedraw(); }, cursor: 'pointer',
    });
    if (!this.#menu) return;
    const { menu, entries } = EXTRAS;
    const back = this.#number(NUMBERED.extrasMenu);
    p.picture(back, menu.x, menu.y);
    entries.forEach((name, i) => {
      const id = `extras:${i}`;
      const text = this.#number(`0007-00${p.hovered(id) ? 1 : 0}${i}`);
      const rect = { x: menu.x + 9, y: menu.y + 10 + i * 21, width: text?.width ?? 121, height: text?.height ?? 16 };
      p.picture(text, rect.x, rect.y);
      p.region({ id, role: 'button', rect, label: name }, { click: () => { this.#menu = false; this.#extra(name); }, cursor: 'pointer' });
    });
  }

  #extra(name: string): void {
    if (name === 'Home') this.#home = 0;
    else if (name === 'OC Profiles') this.#extras.profiles('load', 'Load Profile', null);
    else this.#ctx.request(notDrawn(name));
    this.#ctx.requestRedraw();
  }

  #right(button: number): void { if (button === 2) this.controller.run('back'); }
}

function readTabs(ctx: PackContext): Tab[] {
  const page = ctx.resources.layouts?.find((l) => l.role === 'gtse-tabs');
  return (page?.nodes ?? []).map((node) => {
    const n = (name: string): number => Number(node.styles.find((s) => s.name === name)?.value ?? 0);
    const file = (name: string): string => String(node.styles.find((s) => s.name === name)?.value ?? '').slice(0, 8);
    return { form: n('form'), x: n('x'), y: n('y'), width: n('width'), height: n('height'), open: file('picture.open'), rest: file('picture'), hover: file('picture.hover') };
  });
}
