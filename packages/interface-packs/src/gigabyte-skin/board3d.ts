import type { HardwareStore, LayoutNode, LayoutPage, Origin, PageRow, PictureRef, PointerInput, Rect, SetupSession } from '@aptio/contracts';
import type { Painter, Picture, PictureCache } from '@aptio/renderer';
import { plainText, wrapText } from '@aptio/renderer';
import type { Face } from '../gigabyte-windows/drawn.ts';
import { DrawnWindow } from '../gigabyte-windows/drawn.ts';
import { choiceText, choicesOf, findText } from '../gigabyte-windows/model.ts';
import type { DropDown, WindowActions } from '../gigabyte-windows/window.ts';
import type { SettingFinder } from '../shared/settings.ts';

/**
 * "3D BIOS" of Gigabyte boards of 2012. What each part of the board opens is a table in the Setup driver
 * (interface-assets, gigabyte/board3d.ts); pictures and letters are a file of their own. Places were found by laying
 * the pictures over two screenshots of a Z77X-UD5H: they match to the pixel.
 */
export const BOARD3D_PICTURES = '6B389ACF-5B9A-445C-BFE7-35D608C4CE56';
const PLACES: Origin = { tag: 'inferred', rule: 'gigabyte-3d-places-from-pictures' };
const NOT_SEEN: Origin = { tag: 'inferred', rule: 'gigabyte-3d-window-without-reference' };
const SIMULATED: Origin = { tag: 'simulated' };

const WHITE = 0xffffffff;
const BLACK = 0xff000000;
const HINT = 0xff8ceaf2;
const TAB_TEXT = 0xff78d2eb;
const at = (x: number, y: number, width: number, height: number): Rect => ({ x, y, width, height });
const two = (n: number): string => String(n).padStart(2, '0');

export interface Board3dKit {
  session: SetupSession;
  hardware: HardwareStore;
  pictures: PictureCache;
  /** Picture numbers of the file. */
  own: ReadonlyMap<number, PictureRef>;
  table: LayoutPage;
  face(size: number): Face | null;
  finder: SettingFinder;
  /** The value in use now that the setup prints beside a setting. */
  current(name: string): string | null;
  go(target: 'advanced' | 'language' | 'defaults' | 'exit'): void;
}

/** Colour of a part in the hit maps, and its number in the table of the Setup driver. Which is which follows from the part drawn there. */
const PARTS: readonly { rgb: readonly [number, number, number]; number: number }[] = [
  { rgb: [255, 0, 0], number: 2 },
  { rgb: [255, 255, 0], number: 3 },
  { rgb: [0, 38, 255], number: 4 },
  { rgb: [255, 0, 255], number: 5 },
  { rgb: [75, 255, 0], number: 6 },
  { rgb: [255, 105, 0], number: 7 },
];

interface Icon { id: string; picture: number; x: number; y: number; label: string; help?: string }
const ICONS: readonly Icon[] = [
  { id: 'advanced', picture: 0x11b, x: 56, y: 622, label: 'Advanced' },
  { id: 'boot', picture: 0x11d, x: 171, y: 622, label: 'Boot', help: 'Select the device boot order' },
  { id: 'language', picture: 0x121, x: 341, y: 622, label: 'Language' },
  { id: 'fans', picture: 0x11f, x: 466, y: 624, label: 'Fan Control', help: 'Controlling CPU/Power Fan' },
  { id: 'time', picture: 0x127, x: 594, y: 624, label: 'Time', help: 'Show/Hide Clock' },
  { id: 'defaults', picture: 0x123, x: 722, y: 622, label: 'Load Defaults' },
  { id: 'exit', picture: 0x125, x: 842, y: 622, label: 'Save & Exit' },
];

/** Letters of the side panel: a picture and its mask each, in this order. */
const LETTERS = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789:,\u00b0\u03a9./-+%';
const FIRST_LETTER = 0x57;

const WINDOW = at(-21, 77, 799, 559);
const LIST = { x: 39, now: 282, field: 362, y: 157, pitch: 29, width: 96, wide: 192, slider: 466, sliderEnd: 684 } as const;

interface Row { node: LayoutNode; row: PageRow | null }

export class Board3dPage extends DrawnWindow {
  readonly #k: Board3dKit;
  readonly #nodes: readonly LayoutNode[];
  /** The board seen from the front or from the back. */
  #side: 0 | 1 = 0;
  #over = 0;
  #pointer: { x: number; y: number } | null = null;
  #page: { part: number; tab: number } | 'boot' | null = null;
  #panel = false;
  #clock = false;
  #typed: { key: string; text: string } | null = null;
  #dragged: { from: number; x: number } | null = null;
  readonly #maps = new Map<number, Uint8Array | null>();

  constructor(kit: Board3dKit, actions: WindowActions) {
    super(actions);
    this.#k = kit;
    this.#nodes = kit.table.nodes;
    this.focus = '3d:part:2';
  }

  protected face(size: number): Face | null { return this.#k.face(size === 18 ? 16 : size); }

  // ----- pictures

  #picture(n: number): Picture | null { const ref = this.#k.own.get(n); return ref ? this.#k.pictures.get(ref.id) : null; }

  /** A picture with the grey mask that follows it in the file. */
  #masked(n: number, mask = n + 1): Picture | null {
    const { own, pictures } = this.#k;
    const [a, b] = [own.get(n), own.get(mask)];
    if (!a || !b) return this.#picture(n);
    return pictures.derive(`${a.id}/mask`, a.id, (rgba) => {
      const m = pictures.pixels(b.id);
      if (m && m.rgba.length === rgba.length) for (let i = 0; i < rgba.length; i += 4) rgba[i + 3] = m.rgba[i]!;
    });
  }

  /** The frame of a hint: magenta is empty, the dark middle lets the board through. */
  #hintFrame(): Picture | null {
    const ref = this.#k.own.get(0xf);
    return ref ? this.#k.pictures.derive(`${ref.id}/hint`, ref.id, (rgba) => {
      for (let i = 0; i < rgba.length; i += 4) {
        const [r, g, b] = [rgba[i]!, rgba[i + 1]!, rgba[i + 2]!];
        rgba[i + 3] = r > 200 && g < 60 && b > 200 ? 0 : Math.max(r, g, b) > 110 ? 255 : 210;
      }
    }) : null;
  }

  #map(): Uint8Array | null {
    let map = this.#maps.get(this.#side);
    if (map === undefined) {
      const ref = this.#k.own.get(0xb + this.#side);
      const pixels = ref ? this.#k.pictures.pixels(ref.id) : null;
      this.#maps.set(this.#side, map = pixels && pixels.width === 1024 && pixels.height === 768 ? pixels.rgba : null);
    }
    return map;
  }

  #partAt(x: number, y: number): number {
    const map = this.#map();
    if (!map || x < 0 || y < 0 || x >= 1024 || y >= 768) return 0;
    const i = (Math.trunc(y) * 1024 + Math.trunc(x)) * 4;
    return partOf(map, i);
  }

  /** The bright drawing of one part, cut out of the picture with all of them. */
  #bright(part: number): Picture | null {
    const ref = this.#k.own.get(0xd + this.#side);
    const map = this.#map();
    if (!ref || !map) return null;
    return this.#k.pictures.derive(`${ref.id}/part${part}`, ref.id, (rgba) => {
      if (rgba.length !== map.length) return;
      for (let y = 0, i = 0; y < 768; y++) {
        for (let x = 0; x < 1024; x++, i += 4) {
          // The outline stands up to six pixels outside the coloured shape.
          if (partOf(map, i) === part) continue;
          const light = Math.max(rgba[i]!, rgba[i + 1]!, rgba[i + 2]!);
          if (light < 40 || !near(map, x, y, part)) { rgba[i + 3] = 0; continue; }
          // It fades into black there; over the board it has to fade out.
          const alpha = Math.min(255, light * 1.15);
          for (let k = 0; k < 3; k++) rgba[i + k] = Math.min(255, (rgba[i + k]! * 255) / alpha);
          rgba[i + 3] = alpha;
        }
      }
    });
  }

  // ----- texts

  #text(id: number): string {
    const { model, language } = this.#k.session;
    const guid = this.#k.table.origin.moduleGuid ?? '';
    const own = model.stringTables.find((t) => t.moduleId.startsWith(guid))?.languages;
    if (!own || id === 0) return '';
    const en = own[Object.keys(own).find((l) => /^en/i.test(l)) ?? ''];
    return plainText(own[language]?.[id] || en?.[id] || '').trim();
  }

  /** A text of the program; `start` for the long ones, which begin like this. */
  #word(english: string, start = false): string { return findText(this.#k.session, new RegExp(`^${english.replace(/[.*+?^$()[\]\\|{}/]/g, '\\$&')}${start ? '' : '\\s*$'}`))?.text.trim() ?? english; }

  // ----- the board

  /** The pointer moves over shapes, not over rectangles. */
  move(e: PointerInput): void {
    if (e.type === 'leave') this.#over = 0;
    else if (this.#page === null) {
      this.#pointer = { x: e.x, y: e.y };
      const part = e.y < 610 ? this.#partAt(e.x, e.y) : 0;
      if (part === 0 && this.#over === 0) return;
      this.#over = part;
    }
    this.actions.redraw();
  }

  protected override back(): void {
    this.#typed = null;
    if (this.#page !== null) { this.#page = null; this.focus = '3d:part:2'; }
    else if (this.#panel) this.#panel = false;
    else this.#k.go('exit');
  }

  #open(part: number): void {
    if (this.#tabs(part).length === 0) return;
    this.#page = { part, tab: 0 };
    this.#over = 0;
    this.focus = '3d:tab:0';
  }

  #tabs(part: number): LayoutNode[] {
    const own = this.#nodes.find((n) => n.widgetClass === 'part' && n.widgetId === part);
    return own ? this.#nodes.filter((n) => n.parentIndex === own.index) : [];
  }

  protected paint(p: Painter): void {
    const k = this.#k;
    p.picture(this.#picture(0x9 + this.#side), 0, 0);
    p.picture(this.#picture(0x4a), 36, 26);
    this.#corner(p);
    // The parts for the keyboard; the pointer uses the layer above them.
    const free = this.#page === null;
    let shown = free ? this.#over : 0;
    if (free) {
      for (const { number } of PARTS) {
        const box = this.#box(number);
        if (!box) continue;
        const label = this.#text(this.#nodes.find((n) => n.widgetClass === 'part' && n.widgetId === number)?.stringId ?? 0).split(/\r?\n/)[0] ?? '';
        const focused = this.control(p, { id: `3d:part:${number}`, rect: box, label, press: () => this.#open(number), origin: k.table.origin });
        if (focused && shown === 0 && !p.hovered('3d')) shown = number;
      }
    }
    const open = this.#page !== null && this.#page !== 'boot' ? this.#page.part : 0;
    if (shown || open) p.picture(this.#bright(shown || open), 0, 0);
    p.region({ id: '3d', role: 'region', rect: at(0, 146, 1024, 622), label: '3D BIOS', origin: k.table.origin }, {
      click: (b, x, y) => {
        if (b === 2) this.back();
        else if (b === 0 && this.#page === null) { const part = this.#partAt(x ?? 0, y ?? 0); if (part) this.#open(part); }
        this.actions.redraw();
      },
      ...(free && this.#over ? { cursor: 'pointer' as const } : {}),
    });
    p.picture(this.#masked(0x10), 0, 507);
    const turn = at(924, 541, 64, 58);
    if (free) {
      const focused = this.control(p, { id: '3d:turn', rect: turn, label: 'Rotate', press: () => { this.#side = this.#side ? 0 : 1; this.#over = 0; }, origin: PLACES });
      p.picture(this.#picture((this.#side ? 0x2e : 0x2c) + (focused || p.hovered('3d:turn') ? 1 : 0)), turn.x, turn.y);
    } else p.picture(this.#picture(this.#side ? 0x2e : 0x2c), turn.x, turn.y);
    this.right(p, this.#word('The above photos are reference only'), 1008, 623, TAB_TEXT, 12);

    if (this.#clock) this.#time(p);
    const lit = this.#icons(p);
    if (this.#page === 'boot') this.#boot(p);
    else if (this.#page) this.#settings(p, this.#page);
    if (this.#panel) this.#status(p);
    if (lit?.help && free && !this.#panel) this.#hint(p, lit.x + 64, lit.y - 130, this.#word(lit.help, true));
    else if (shown) {
      const box = this.#box(shown);
      const text = this.#text(this.#nodes.find((n) => n.widgetClass === 'part' && n.widgetId === shown)?.stringId ?? 0);
      const from = this.#over && this.#pointer ? this.#pointer : box && { x: box.x + (box.width >> 1), y: box.y + (box.height >> 1) };
      if (from) this.#hint(p, from.x, Math.min(470, from.y + 57), text);
    }
  }

  #boxes = new Map<number, Rect | null>();
  #box(part: number): Rect | null {
    const key = this.#side * 16 + part;
    let box = this.#boxes.get(key);
    if (box !== undefined) return box;
    const map = this.#map();
    let [x0, y0, x1, y1] = [1024, 768, -1, -1];
    for (let y = 0, i = 0; map && y < 768; y++) for (let x = 0; x < 1024; x++, i += 4) {
      if (partOf(map, i) !== part) continue;
      x0 = Math.min(x0, x); x1 = Math.max(x1, x); y0 = Math.min(y0, y); y1 = y;
    }
    this.#boxes.set(key, box = x1 < 0 ? null : at(x0, y0, x1 - x0 + 1, y1 - y0 + 1));
    return box;
  }

  #hint(p: Painter, centre: number, top: number, text: string): void {
    const lines = text.split(/\r?\n/).map((l) => l.trim());
    const wide = Math.max(this.face(16)?.measure(lines[0] ?? '') ?? 0, ...lines.slice(1).map((l) => this.face(14)?.measure(l) ?? 0));
    const r = at(0, top, wide + 49, 76 + 20 * lines.length);
    r.x = Math.max(4, Math.min(1020 - r.width, centre - (r.width >> 1)));
    const frame = this.#hintFrame();
    if (frame) p.ninePatch(frame, r, { left: 60, top: 44, right: 40, bottom: 44 });
    lines.forEach((l, i) => this.write(p, l, r.x + 24, r.y + (i === 0 ? 38 : 42 + 20 * i), HINT, i === 0 ? 16 : 14));
    p.region({ id: '3d:hint', role: 'help', rect: r, label: text, origin: this.#k.table.origin });
  }

  #icons(p: Painter): Icon | null {
    let lit: Icon | null = null;
    for (const icon of ICONS) {
      const pic = this.#masked(icon.picture);
      const width = pic?.width ?? 128;
      p.picture(pic, icon.x, icon.y);
      const label = this.#word(icon.label);
      this.centre(p, label, at(icon.x, 750, width, 16), WHITE);
      const id = `3d:${icon.id}`;
      const focused = this.control(p, { id, rect: at(icon.x, 640, width, 128), label, press: () => this.#press(icon.id), origin: PLACES });
      if (p.hovered(id) || (focused && this.#page === null && !p.hovered('3d'))) lit = icon;
    }
    return lit;
  }

  #press(id: string): void {
    switch (id) {
      case 'boot': this.#page = this.#page === 'boot' ? null : 'boot'; this.focus = this.#page ? '3d:drive:0' : '3d:boot'; break;
      case 'time': this.#clock = !this.#clock; break;
      case 'fans': this.#open(10); break;
      default: this.#k.go(id as 'advanced');
    }
  }

  // ----- readings

  #digits(p: Painter, value: number, y: number): void {
    const text = value.toFixed(2).padStart(7, ' ');
    let x = 860;
    for (const c of text) {
      if (c === '.') { p.picture(this.#picture(0x44), x, y + 17); x += 9; continue; }
      p.picture(this.#picture((c.charCodeAt(0) << 8) | 0x2e), x, y);
      x += 19;
    }
    p.picture(this.#picture(0x45), 983, y + 7);
  }

  #corner(p: Painter): void {
    const { cpu, memory } = this.#k.hardware.get();
    p.picture(this.#picture(0x48), 770, 0);
    this.#digits(p, cpu.currentRatio * cpu.bclkMHz, 28);
    this.#digits(p, cpu.bclkMHz, 56);
    this.#digits(p, memory.speedMTs, 108);
    const rect = at(780, 20, 236, 126);
    p.mask(rect);
    this.control(p, { id: '3d:status', rect, label: this.#word('Display Current CPU and Memory Status'), press: () => { this.#panel = !this.#panel; }, origin: SIMULATED });
  }

  #time(p: Painter): void {
    const d = new Date(this.#k.hardware.get().clockMs);
    let x = 398;
    for (const c of `${two(d.getUTCHours())}:${two(d.getUTCMinutes())}:${two(d.getUTCSeconds())}`) {
      const pic = this.#picture((c.charCodeAt(0) << 8) | 0x20);
      p.picture(pic, x, 24);
      x += pic?.width ?? 29;
    }
    const rect = at(398, 24, x - 398, 40);
    p.region({ id: '3d:clock', role: 'text', rect, label: d.toISOString().slice(11, 19), origin: NOT_SEEN });
    p.mask(rect);
  }

  #letters(p: Painter, text: string, x: number, y: number): void {
    for (const c of text) {
      const i = LETTERS.indexOf(c);
      if (i < 0) { x += 8; continue; }
      const pic = this.#masked(FIRST_LETTER + 2 * i);
      p.picture(pic, x, y);
      x += pic?.width ?? 11;
    }
  }

  #status(p: Painter): void {
    const h = this.#k.hardware.get();
    const panel = this.#masked(0x4d);
    const r = at(754, 0, 254, 662);
    if (panel) p.ninePatch(panel, r, { left: 30, top: 30, right: 30, bottom: 30 });
    const line = (y: number): void => { p.picture(this.#picture(0x4f), 770, y); };
    const row = (text: string, y: number, icon?: number, first?: number): void => {
      if (first !== undefined) p.picture(this.#masked(first), 773, y - 7);
      if (icon !== undefined) p.picture(this.#masked(icon), 809, y - 7);
      this.#letters(p, text, 853, y);
      p.region({ id: `3d:reading:${y}`, role: 'text', rect: at(809, y - 6, 190, 32), label: text, origin: SIMULATED });
    };
    const [heat, volt, fan, clock, module, pair] = [0xf1, 0xe5, 0xed, 0xf5, 0x10d, 0x111];
    const degrees = (c: number | undefined): string => `${(c ?? 0).toFixed(1)}\u00b0C`;
    const timings = [h.memory.timings.cl, h.memory.timings.rcd, h.memory.timings.rp, h.memory.timings.ras].join('-');
    const [first, ...others] = h.cooling;
    p.picture(this.#masked(0x4b), 758, 4);
    row(`${(h.cpu.currentRatio * h.cpu.bclkMHz).toFixed(2)}MHz`, 11);
    row(`${h.cpu.currentRatio}x${h.cpu.bclkMHz.toFixed(2)}MHz`, 47);
    row(degrees(h.temperatures['cpu']), 83, heat);
    row(`${(h.voltages['vcore'] ?? 0).toFixed(3)}V`, 119, volt);
    row(`${Math.round(first?.rpm ?? 0)}RPM`, 155, fan);
    line(184);
    p.picture(this.#masked(0x51), 758, 189);
    row(`${h.memory.speedMTs.toFixed(2)}MHz`, 196);
    row(`${h.memory.slots.reduce((n, s) => n + (s.populated ? s.capacityMB : 0), 0)}MB`, 232);
    row(`${(h.voltages['dram'] ?? 0).toFixed(3)}V`, 268, volt, pair);
    row(timings, 304, clock, module);
    row(timings, 340, clock, module);
    line(369);
    p.picture(this.#masked(0x53), 758, 374);
    row(degrees(h.temperatures['chipset']), 453, heat);
    row(degrees(h.temperatures['board']), 489, heat);
    others.slice(0, 4).forEach((f, i) => row(`${Math.round(f.connected ? f.rpm : 0)}RPM`, 525 + 36 * i, fan));
    p.mask(r);
    this.control(p, { id: '3d:panel', rect: at(754, 0, 254, 662), label: this.#word('Display Current CPU and Memory Status'), press: () => { this.#panel = false; }, origin: PLACES });
  }

  // ----- windows

  #frame(p: Painter): void {
    const pic = this.#masked(0x16);
    if (pic) p.ninePatch(pic, WINDOW, { left: 60, top: 40, right: 60, bottom: 40 });
    p.region({ id: '3d:window', role: 'dialog', rect: at(0, WINDOW.y, WINDOW.x + WINDOW.width, WINDOW.height), label: '', origin: PLACES }, { click: (b) => { if (b === 2) { this.back(); this.actions.redraw(); } } });
    const close = at(670, 85, 48, 22);
    this.control(p, { id: '3d:close', rect: close, label: 'X', press: () => this.back(), origin: PLACES });
    const pic2 = this.#picture(0x18);
    if (pic2) p.picture(pic2, close.x, close.y, { src: at(0, p.hovered('3d:close') ? 44 : 22, 48, 22) });
  }

  /** Three pieces of a picture that holds its states one above the other. */
  #strip(p: Painter, n: number, r: Rect, state: number, edge: number): void {
    const pic = this.#picture(n);
    if (!pic) return;
    const [w, y] = [pic.width, state * r.height];
    p.picture(pic, r.x, r.y, { src: at(0, y, edge, r.height) });
    p.picture(pic, r.x + edge, r.y, { src: at(edge, y, w - 2 * edge, r.height), width: r.width - 2 * edge, height: r.height });
    p.picture(pic, r.x + r.width - edge, r.y, { src: at(w - edge, y, edge, r.height) });
  }

  #settings(p: Painter, page: { part: number; tab: number }): void {
    this.#frame(p);
    const tabs = this.#tabs(page.part);
    let x = LIST.x;
    tabs.forEach((tab, i) => {
      const title = this.#text(tab.stringId ?? 0);
      const r = at(x, 117, (this.face(16)?.measure(title) ?? 80) + 60, 31);
      const id = `3d:tab:${i}`;
      const focused = this.control(p, { id, rect: r, label: title, role: 'tab', press: () => { page.tab = i; this.#typed = null; }, origin: tab.origin });
      this.#strip(p, 0x14, r, i === page.tab ? 1 : focused || p.hovered(id) ? 3 : 0, 20);
      this.centre(p, title, at(r.x, r.y + 1, r.width, r.height), i === page.tab ? WHITE : TAB_TEXT);
      x += r.width;
    });
    p.picture(this.#picture(0x19), LIST.x, 149, { width: 679 });
    p.picture(this.#picture(0x19), LIST.x, 505, { width: 679 });
    const tab = tabs[page.tab];
    if (!tab) return;
    let help = '';
    this.#rows(tab).forEach((r, i) => { help = this.#row(p, r, LIST.y + LIST.pitch * i) ?? help; });
    const face = this.face(14);
    const lines = face ? help.split(/\r?\n/).flatMap((l) => wrapText(l, face.font as never, 670).map((x2) => x2.text)) : [];
    lines.slice(0, 5).forEach((l, i) => this.write(p, l, LIST.x, 515 + 20 * i, HINT, 14));
    p.region({ id: '3d:help', role: 'help', rect: at(LIST.x, 511, 679, 105), label: help, origin: tab.origin });
  }

  #found = new Map<number, { formSetId: string; formId: number; key: string } | null>();

  /** The question of the menus that holds the same bytes, by its name first. */
  #rows(tab: LayoutNode): Row[] {
    const { session } = this.#k;
    return this.#nodes.filter((n) => n.parentIndex === tab.index).map((node) => {
      let place = this.#found.get(node.index);
      if (place === undefined) this.#found.set(node.index, place = this.#find(node));
      const row = place ? session.page({ formSetId: place.formSetId, formId: place.formId }).rows.find((r) => r.key === place.key) ?? null : null;
      return { node, row };
    });
  }

  /** A row without a handler for keys only shows a value. */
  #find(node: LayoutNode): { formSetId: string; formId: number; key: string } | null {
    const { session } = this.#k;
    const { model } = session;
    const offset = Number(node.styles.find((s) => s.name === 'offset')?.value ?? -1);
    const size = Number(node.styles.find((s) => s.name === 'size')?.value ?? 0);
    if (size === 0 || Number(node.styles.find((s) => s.name === 'press')?.value ?? 0) === 0) return null;
    const setups = new Set(model.varStores.filter((v) => /^setup$/i.test(v.name ?? '')).map((v) => v.id));
    const root = model.rootMenu[0]?.formSetId;
    const hits = model.formSets.filter((s) => s.id === root || s.stringTableId === model.formSets.find((x) => x.id === root)?.stringTableId).flatMap((s) => s.forms.flatMap((f) => f.items.flatMap((i) => {
      const at2 = 'storage' in i ? i.storage : undefined;
      return at2 && at2.offset === offset && setups.has(at2.varStoreId) ? [{ set: s.id, form: f.formId, prompt: i.promptId }] : [];
    })));
    for (const hit of [...hits.filter((h) => h.prompt === node.stringId), ...hits]) {
      const rows = session.page({ formSetId: hit.set, formId: hit.form }).rows.filter((r) => r.question?.promptId === hit.prompt && r.question?.storage?.offset === offset);
      const row = rows.find((r) => r.visible) ?? rows[0];
      if (row) return { formSetId: hit.set, formId: hit.form, key: row.key };
    }
    return null;
  }

  /** Answers with the help text when the row has the focus. */
  #row(p: Painter, { node, row }: Row, y: number): string | null {
    const name = this.#text(node.stringId ?? 0).replace(/\s{2,}/g, ' ');
    if (name === '') return null;
    this.write(p, name, LIST.x, y + 3);
    const now = this.#k.current(name);
    const size = Number(node.styles.find((s) => s.name === 'size')?.value ?? 0);
    p.region({ id: `3d:name:${node.index}`, role: 'row', rect: at(LIST.x, y, 320, 21), label: name, origin: node.origin, ...(row ? { rowKey: row.key } : {}) });
    if (!row) {
      if (now) this.write(p, now, size ? LIST.field : LIST.now, y + 3);
      return null;
    }
    if (now) this.write(p, now, LIST.now, y + 3);
    const slider = row.kind === 'numeric' && row.range !== undefined;
    const r = at(LIST.field, y, slider ? LIST.width : LIST.wide, 21);
    const id = `3d:value:${node.index}`;
    const options = row.kind === 'checkbox' ? [{ value: false, text: this.#word('Disabled') }, { value: true, text: this.#word('Enabled') }] : choicesOf(row);
    const typing = this.#typed?.key === row.key;
    const text = typing ? `${this.#typed!.text}_` : row.kind === 'checkbox' ? options[row.value === true || row.value === 1 ? 1 : 0]!.text : choiceText(row);
    const step = (by: 1 | -1): void => {
      this.#typed = null;
      if (typeof row.value === 'number' && row.entry && !row.entry.options) { this.actions.set(row, row.entry.next(row.value, by)); return; }
      const next = options[options.findIndex((o) => o.value === row.value) + by];
      if (next) this.actions.set(row, next.value);
      else if (options.length === 0 && typeof row.value === 'number' && row.range) this.actions.set(row, Math.max(row.range.min, Math.min(row.range.max, row.value + by * Math.max(1, row.range.step))));
    };
    const focused = this.control(p, {
      id, rect: r, label: text, role: 'value', rowKey: row.key, origin: node.origin,
      press: () => { if (row.grayed) return; if (typing) this.#commit(row); else if (options.length) this.open(id, r, options, row.value, (v) => this.actions.set(row, v)); },
      ...(row.grayed ? {} : { step }),
    });
    const lit = focused || p.hovered(id);
    this.#strip(p, 0x35, r, row.grayed ? 0 : lit ? 2 : 1, 8);
    this.centre(p, text, { ...r, y: r.y + 1 }, row.grayed ? 0xff9a9a9a : BLACK);
    if (slider) this.#slider(p, node, row, y, step);
    return lit ? this.#text(Number(node.styles.find((s) => s.name === 'help')?.value ?? 0)) || plainText(row.help) : null;
  }

  /** The button in the middle while the setting is on Auto. */
  #slider(p: Painter, node: LayoutNode, row: PageRow, y: number, step: (by: 1 | -1) => void): void {
    const names = row.entry?.options;
    const at0 = names ? names.findIndex((o) => o.value === row.value) : Number(row.value) - row.range!.min;
    const most = names ? names.length - 1 : row.range!.max - row.range!.min;
    const auto = row.grayed || /^auto$/i.test(choiceText(row));
    const [from, to] = [LIST.slider + 18, LIST.sliderEnd];
    const room = to - from - 39;
    const thumb = from + Math.round(room * (auto ? 0.4 : most > 0 ? Math.max(0, Math.min(1, at0 / most)) : 0));
    const bar = (n: number, x: number, width: number): void => { if (width > 0) p.picture(this.#picture(n), x, y + 5, { src: at(4, 0, 1, 8), width, height: 8 }); };
    if (auto) bar(0x37, from, to - from);
    else { bar(0x12, from, thumb - from + 10); bar(0x13, thumb + 10, to - thumb - 10); }
    p.picture(this.#picture(auto ? 0x34 : 0x15), auto ? thumb - 4 : thumb, y + 1);
    p.region({ id: `3d:bar:${node.index}`, role: 'value', rect: at(from, y, to - from, 18), label: 'slider', rowKey: row.key, origin: PLACES }, {
      cursor: 'pointer',
      drag: (x) => {
        if (row.grayed || most <= 0) return;
        const part = Math.max(0, Math.min(1, (x - from - 19) / room));
        const raw = row.range!.min + Math.round((part * most) / Math.max(1, row.range!.step)) * Math.max(1, row.range!.step);
        const value = names ? names[Math.round(part * most)]?.value : row.entry?.parse(row.entry.edit(raw)) ?? raw;
        if (value !== undefined) this.actions.set(row, value);
        this.actions.redraw();
      },
    });
    for (const [n, x, by] of [[0x30, LIST.slider, -1], [0x32, LIST.sliderEnd, 1]] as const) {
      const id = `3d:step:${node.index}:${by}`;
      p.picture(this.#picture(n), x, y, { src: at(0, auto ? 0 : p.pressed(id) ? 54 : p.hovered(id) ? 36 : 18, 18, 18) });
      p.region({ id, role: 'button', rect: at(x, y, 18, 18), label: by < 0 ? '-' : '+', rowKey: row.key, origin: PLACES }, { cursor: 'pointer', click: (b) => { if (b === 0 && !row.grayed) { step(by); this.actions.redraw(); } } });
    }
  }

  #commit(row: PageRow): void {
    const text = this.#typed?.text ?? '';
    this.#typed = null;
    const value = row.entry ? row.entry.parse(text) : Number.parseInt(text, 10);
    if (value !== null && Number.isFinite(value)) this.actions.set(row, value);
  }

  /** Numbers can be typed on the field that has the focus. */
  protected override own(key: string): boolean {
    if (this.#page === null || this.#page === 'boot') return false;
    const n = /^3d:value:(\d+)$/.exec(this.focus)?.[1];
    const tab = this.#tabs(this.#page.part)[this.#page.tab];
    const row = n && tab ? this.#rows(tab).find((r) => r.node.index === Number(n))?.row : null;
    if (!row || row.kind !== 'numeric' || row.grayed) return false;
    if (/^[\d.]$/.test(key)) { this.#typed = { key: row.key, text: ((this.#typed?.key === row.key ? this.#typed.text : '') + key).slice(0, 10) }; return true; }
    if (!this.#typed) return false;
    if (key === 'Backspace') { this.#typed.text = this.#typed.text.slice(0, -1); return true; }
    if (key === 'Enter') { this.#commit(row); return true; }
    this.#typed = null;
    return false;
  }

  /** Drives can be dragged into another order; the look of this window was not seen. */
  #boot(p: Painter): void {
    this.#frame(p);
    const k = this.#k;
    this.#word('Select the device boot order', true).split(/\r?\n/).forEach((l, i) => this.write(p, l.trim(), LIST.x, 120 + 20 * i, HINT));
    const order = k.finder.bootOrder();
    const { storage } = k.hardware.get();
    if (order.length === 0) { this.write(p, this.#word('No Bootable Device Found'), LIST.x, 200); return; }
    const pitch = Math.min(150, Math.trunc(660 / order.length));
    const icon = (text: string): number => {
      const drive = storage.find((d) => text.includes(d.model) || (d.bootLabel !== undefined && text.includes(d.bootLabel)));
      if (/network|lan|pxe/i.test(text)) return 0x131;
      return drive?.kind === 'optical' ? 0x129 : drive?.kind === 'usb' ? 0x133 : 0x12f;
    };
    const move = (from: number, to: number): void => {
      if (to < 0 || to >= order.length || to === from) return;
      k.finder.moveBoot(from, to);
      this.focus = `3d:drive:${to}`;
    };
    order.forEach(({ text }, i) => {
      const x = LIST.x + pitch * i;
      const id = `3d:drive:${i}`;
      const focused = this.control(p, {
        id, rect: at(x, 200, Math.min(128, pitch), 128), label: text, press: () => {}, step: (by) => move(i, i + by), origin: NOT_SEEN,
        drag: (px) => { this.#dragged ??= { from: i, x: px }; this.#dragged.x = px; },
        release: () => {
          const g = this.#dragged;
          this.#dragged = null;
          if (g) move(g.from, Math.max(0, Math.min(order.length - 1, Math.floor((g.x - LIST.x) / pitch))));
        },
      });
      p.picture(this.#masked(icon(text)), this.#dragged?.from === i ? this.#dragged.x - 64 : x, 200);
      const face = this.face(14);
      const lines = face ? wrapText(text, face.font as never, Math.max(60, pitch - 14)).map((l) => l.text).slice(0, 4) : [text];
      lines.forEach((l, n) => this.centre(p, l, at(x, 340 + 18 * n, Math.min(128, pitch), 14), focused || p.hovered(id) ? HINT : WHITE, 14));
    });
  }

  protected paintDrop(p: Painter, d: DropDown): void {
    const { list, options } = d.popup;
    const count = Math.min(list.options.viewport, options.length);
    const step = 21;
    const height = count * step + 2;
    const below = d.rect.y + d.rect.height;
    const box = at(d.rect.x, below + height > 760 ? Math.max(4, d.rect.y - height) : below, Math.max(LIST.wide, d.rect.width), height);
    p.rect(box, 0xf0001020);
    p.frame(box, 0xff2a9fe0);
    p.region({ id: '3d:list', role: 'dialog', rect: box, label: '', origin: NOT_SEEN });
    for (const { index, top } of list.visible()) {
      const r = at(box.x + 1, box.y + 1 + top * step, box.width - 2, step);
      const focused = this.entry(p, d, index, r);
      if (focused) this.#strip(p, 0x35, r, 1, 8);
      this.centre(p, options[index]?.text ?? '', r, focused ? BLACK : WHITE);
    }
  }
}

function partOf(map: Uint8Array, i: number): number {
  for (const { rgb, number } of PARTS) if (Math.abs(map[i]! - rgb[0]) + Math.abs(map[i + 1]! - rgb[1]) + Math.abs(map[i + 2]! - rgb[2]) < 60) return number;
  return 0;
}

function near(map: Uint8Array, x: number, y: number, part: number): boolean {
  if (partOf(map, (y * 1024 + x) * 4) === part) return true;
  for (const [dx, dy] of [[-3, 0], [3, 0], [0, -3], [0, 3], [-2, -2], [2, -2], [-2, 2], [2, 2], [-6, 0], [6, 0], [0, -6], [0, 6], [-4, -4], [4, -4], [-4, 4], [4, 4]] as const) {
    const [px, py] = [x + dx, y + dy];
    if (px >= 0 && py >= 0 && px < 1024 && py < 768 && partOf(map, (py * 1024 + px) * 4) === part) return true;
  }
  return false;
}
