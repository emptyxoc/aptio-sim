import { fillVersion } from '../ami-text/strings.ts';
import type { HostRequest, InterfaceResources, KeyInput, Origin, PackContext, PackView, PageRow, PointerInput, Rect, SceneRegion } from '@aptio/contracts';
import type { Painter, Picture } from '@aptio/renderer';
import { BitmapFont, DoubleClick, PictureCache, Scene, SetupController, cutText, plainText, scrollFromThumb, scrollThumb, wrapText } from '@aptio/renderer';
import { setupFont } from '../ami-text/view.ts';
import { isBlank } from '../asus/rows.ts';
import { ProgramTexts } from '../asus/sheets.ts';
import { KEY_MAP, NOT_DRAWN } from '../msi/profile.ts';
import { Dialogs } from '../shared/dialogs.ts';
import { SetupExtras } from '../shared/extras.ts';
import { programTexts, rowValue } from './texts.ts';

/** Written by interface-assets/src/msi/gse.ts. */
const LAYOUT = 'msi-gse';
const PALETTE = 'msi-gse-colours';
const CELL = { width: 8, height: 19 };

interface GsePart { rect: Rect; pictures: (string | null)[]; origin: Origin }
export interface GseDesign {
  background: string | null;
  /** The first part is the close button, the others are the tabs. */
  close: GsePart;
  tabs: GsePart[];
  back: GsePart | null;
  /** Text windows in pixels: list, help, keys, version line. */
  list: Rect; help: Rect; keys: Rect; version: Rect;
  colours: { text: number; selected: number; grayed: number; window: number };
  origin: Origin;
}

/** The attributes stand in AMITSE as colour numbers: F on 7, chosen F on 1, disabled 8. 7 is the page's own picture. */
const COLOUR = { text: 15, selected: 1, grayed: 8, window: 3 } as const;
/** Numbers in AMITSE's code (1.JB): label at 3C1D6h, title at 4000Fh with its colour at 3FF25h, scroll bar at 3B50Eh. */
const CODE = { label: 61, title: { x: 60, y: 185, width: 580, colour: 0xffa6a5aa }, scroll: { x: 703, y: 213, width: 10, height: 494 } } as const;
/**
 * Pages behind the tabs. B450 Tomahawk 1.JB compares form numbers in code at 3BE25h: 11367, 11368, 10004, 10005, 11370, 11369,
 * 11371, which are these pages. The numbers differ by board. The program has two pages named Advanced, Boot and Security; the later ones are used.
 */
const TAB_NAMES = [/^system status$/i, /^advanced$/i, /^overclocking$/i, /^m-flash$/i, /^security$/i, /^boot$/i, /^save & exit$/i] as const;
const OVERCLOCKING = 2;
const ORIGIN = {
  auto: { tag: 'inferred', rule: 'click5-zero-is-auto' },
  window: { tag: 'inferred', rule: 'gse-window-look' },
} as const satisfies Record<string, Origin>;

export function readGseDesign(resources: InterfaceResources): GseDesign | null {
  const all = resources.geometry.filter((g) => g.widget === LAYOUT && typeof g.property === 'string');
  if (all.length === 0) return null;
  const values = new Map(all.map((g) => [g.property as string, g]));
  const number = (name: string): number => values.get(name)?.value ?? 0;
  const file = (guid: string | undefined): string | null => (guid ? resources.pictures.find((p) => p.origin.moduleGuid === guid)?.id ?? null : null);
  const named = (head: string): string | undefined => all.find((g) => (g.property as string).startsWith(head))?.property.toString().slice(head.length);
  const part = (name: string): GsePart | null => {
    const first = values.get(`${name}:x`);
    if (!first) return null;
    return {
      rect: { x: first.value, y: number(`${name}:y`), width: number(`${name}:w`), height: number(`${name}:h`) },
      pictures: [0, 1, 2, 3].map((k) => file(named(`${name}:p${k}:`))), origin: first.origin,
    };
  };
  const top = (768 - number('grid:rows') * CELL.height) >> 1;
  const cells = (n: number): Rect => ({
    x: number(`window${n}:left`) * CELL.width, y: top + number(`window${n}:top`) * CELL.height, width: number(`window${n}:w`) * CELL.width, height: number(`window${n}:h`) * CELL.height,
  });
  const parts: GsePart[] = [];
  for (let i = 0; i < 64; i++) { const p = part(String(i)); if (!p) break; parts.push(p); }
  const [close, ...tabs] = parts;
  const list = cells(0);
  if (!close || tabs.length < 4 || list.width === 0) return null;
  const colour = (n: number, other: number): number => resources.colours.find((c) => c.widget === PALETTE && c.property === n)?.argb ?? other;
  return {
    background: file(named('background:')), close, tabs, back: part('back'),
    list, help: cells(2), keys: cells(3), version: cells(5), origin: values.get('window0:w')!.origin,
    colours: { text: colour(COLOUR.text, 0xffffffff), selected: colour(COLOUR.selected, 0xff2097ff), grayed: colour(COLOUR.grayed, 0xffa9a9a9), window: colour(COLOUR.window, 0xff5a5f64) },
  };
}

const notDrawn = (what: string): HostRequest => ({ type: 'blocked-function', name: what, reason: 'not-drawn' });

/** The simple Click BIOS: icon tabs above a framed page of 8x19 text (docs/pack-msi-click5.md). */
export class GseView implements PackView {
  readonly #ctx: PackContext;
  readonly #d: GseDesign;
  readonly #scene: Scene;
  readonly #font: BitmapFont;
  readonly #pictures: PictureCache;
  readonly #texts: ProgramTexts;
  readonly #dialogs: Dialogs;
  readonly #clicks = new DoubleClick();
  readonly #unsubscribe: () => void;
  readonly #value: number;
  /** Page of each tab in the controller's list, -1 when this image has none. */
  readonly #pages: number[];
  readonly controller: SetupController;
  readonly #extras: SetupExtras;
  #helpAt = { key: '', line: 0 };

  constructor(ctx: PackContext, design: GseDesign) {
    this.#ctx = ctx;
    this.#d = design;
    this.#scene = new Scene(ctx.canvasKit, ctx.requestRedraw);
    this.#font = new BitmapFont(ctx.canvasKit, setupFont(ctx));
    this.#pictures = new PictureCache(ctx.canvasKit, ctx.resources);
    this.#texts = new ProgramTexts(ctx.session.model, () => ctx.session.language);
    const { list, colours } = design;
    // Not found in the image: AMI's own text screen puts values one cell past the middle of the list.
    this.#value = list.x + ((list.width / CELL.width >> 1) + 1) * CELL.width;
    this.#dialogs = new Dialogs({
      font: this.#font, baseline: this.#font.ascent, line: CELL.height, measure: (t) => this.#font.width(t),
      back: colours.window, text: colours.text, frame: colours.text, accent: colours.text, grayed: colours.grayed, selected: colours.selected, selectedText: colours.text,
      editText: colours.text, editFill: 0xff000000, item: CELL.height, scale: 1024 / 1920, origin: ORIGIN.window,
    }, ctx.size);
    this.#extras = new SetupExtras(ctx, () => this.controller);
    this.controller = new SetupController(ctx, {
      pageFilter: this.#extras.pageFilter, onActivate: this.#extras.activate,
      keyMap: KEY_MAP, viewport: Math.floor(list.height / CELL.height), rowHeight: (row) => this.#lines(row).length, popupViewport: 20, texts: programTexts(this.#texts),
      onCommand: (command, c) => {
        if (command !== 'tab-next' && command !== 'tab-previous') return false;
        if (c.depth === 0) this.#moveTab(command === 'tab-next' ? 1 : -1);
        return true;
      },
    });
    const names = this.controller.tabs.map((t) => this.#texts.toEnglish(t.title).trim());
    const known = TAB_NAMES.map((test) => names.findLastIndex((n) => test.test(n)));
    this.#pages = design.tabs.map((_t, i) => (known.every((k) => k < 0) ? (i < this.controller.tabs.length ? i : -1) : known[i] ?? -1));
    const first = this.#pages.find((k) => k >= 0) ?? 0;
    if (first !== this.controller.tabBar.index) this.controller.selectTab(first);
    this.#unsubscribe = ctx.hardware.subscribe(ctx.requestRedraw);
  }

  // ----- PackView

  draw(canvas: unknown, timeMs: number): void {
    this.#scene.frame(canvas, timeMs, (p) => {
      p.clear(0xff000000);
      p.region({ id: 'screen', role: 'picture', rect: { x: 0, y: 0, ...this.#ctx.size }, origin: this.#d.origin }, { click: (b) => this.#right(b) });
      p.picture(this.#picture(this.#d.background), 0, 0);
      this.#header(p);
      this.#list(p);
      this.#help(p);
      const o = this.controller.overlay;
      if (o && o.kind !== 'number') this.#dialogs.draw(p, o, this.controller);
    });
  }

  pointer(input: PointerInput): void { this.#scene.pointer(input); }

  key(input: KeyInput): boolean {
    const c = this.controller;
    const plain = !input.ctrl && !input.alt && !c.overlay;
    if (plain && this.#key(input.key)) return true;
    const other = plain ? NOT_DRAWN[input.key] : undefined;
    if (other !== undefined) { this.#ctx.request(notDrawn(other)); return true; }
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
    const page = (done: boolean): boolean => {  return done; };
    switch (key) {
      case 'F2': return x.toggleFavourite(this.#texts.find('Favorites Assistant') ?? 'Favorites Assistant');
      case 'F3': return page(x.openFavourites());
      case 'F4': return page(x.openNamed(/^cpu specifications?$/i));
      case 'F5': return page(x.openNamed(/^memory-z$/i));
      case 'F8': return page(x.goToRow(/^oc profile load from usb$/i));
      case 'F9': return page(x.goToRow(/^oc profile save to usb$/i));
      case 'F11': return x.bootMenu(this.#texts.find('Please select boot device:') ?? 'Please select boot device:');
      default: return false;
    }
  }

  regions(): SceneRegion[] { return this.#scene.regions(); }
  masks(): Rect[] { return this.#scene.masks(); }
  cursor(): 'default' | 'pointer' | 'text' | 'none' { return this.#scene.cursor(); }

  dispose(): void {
    this.#unsubscribe();
    this.controller.dispose();
    this.#scene.dispose();
    this.#pictures.dispose();
    this.#font.dispose();
  }

  // ----- helpers

  #picture(id: string | null | undefined): Picture | null { return id ? this.#pictures.get(id) : null; }

  /** `top` is the first line of the text cell. */
  #write(p: Painter, text: string, x: number, top: number, colour: number, width = 1024): number {
    const shown = cutText(text, this.#font, width);
    p.text(this.#font, shown, x, top + this.#font.ascent, colour);
    return this.#font.width(shown);
  }

  #moveTab(by: number): void {
    const count = this.#pages.length;
    const at = this.#pages.indexOf(this.controller.tabBar.index);
    for (let i = 1; i < count; i++) {
      const next = this.#pages[(((at + by * i) % count) + count) % count]!;
      if (next >= 0) { this.controller.selectTab(next); return; }
    }
  }

  /** Numbers of the overclocking menu show "Auto" for 0. */
  #isAuto(row: PageRow): boolean {
    return row.kind === 'numeric' && row.value === 0 && this.controller.tabBar.index === this.#pages[OVERCLOCKING] && /^0*$/.test(row.valueText.trim());
  }

  #right(button: number): void { if (button === 2) this.controller.run('back'); }

  // ----- header

  #header(p: Painter): void {
    const { controller: c } = this;
    const { close, back, tabs, version, colours } = this.#d;
    const button = (id: string, part: GsePart, label: string, act: () => void): void => {
      p.picture(this.#picture(part.pictures[p.hovered(id) ? 1 : 0] ?? part.pictures[0]), part.rect.x, part.rect.y);
      p.region({ id, role: 'button', rect: part.rect, label, origin: part.origin }, { click: (b) => { if (b === 0) act(); else this.#right(b); }, cursor: 'pointer' });
    };
    tabs.forEach((tab, i) => {
      const at = this.#pages[i]!;
      const page = c.tabs[at];
      if (!page) return;
      const id = `tab:${at}`;
      const active = at === c.tabBar.index;
      p.picture(this.#picture(tab.pictures[active ? 3 : p.hovered(id) ? 1 : 0] ?? tab.pictures[0]), tab.rect.x, tab.rect.y);
      const title = plainText(page.title).trim();
      const room = Math.floor(tab.rect.width / CELL.width);
      // Two dots at the end of a name that does not fit.
      const shown = title.length > room ? `${title.slice(0, room - 2)}..` : title;
      this.#write(p, shown, tab.rect.x + ((tab.rect.width - this.#font.width(shown)) >> 1), tab.rect.y + CODE.label, 0xffffffff);
      p.region({ id, role: 'tab', rect: tab.rect, label: title, origin: tab.origin, focused: active }, { click: (b) => { if (b === 0) c.selectTab(at); else this.#right(b); }, cursor: 'pointer' });
    });
    button('close', close, 'Exit', () => c.confirmExit());
    if (back && c.depth > 0) button('back', back, 'Back', () => { c.run('back'); });

    const names = [plainText(c.tabs[c.tabBar.index]?.title ?? '').trim(), ...(c.depth > 0 ? [plainText(c.page?.title ?? '').trim()] : [])].filter((n) => n !== '');
    const path = names.join(c.depth > 1 ? '\\...\\' : '\\');
    const { title } = CODE;
    const width = this.#write(p, path, title.x, title.y, title.colour, title.width);
    p.region({ id: 'path', role: 'text', rect: { x: title.x, y: title.y, width, height: CELL.height }, label: path, origin: this.#d.origin });

    const line = this.#version();
    this.#write(p, line, version.x + ((version.width - this.#font.width(line)) >> 1), version.y, colours.text, version.width);
    p.region({ id: 'version', role: 'text', rect: version, label: line, origin: this.#d.origin });
  }

  /** "Ver. %x.%02x.%04x Copyright (C) %04x ...": from AMITSE's code, or else filled with the core version of the image. */
  #version(): string {
    const id = this.#texts.search(/^Ver(sion|\.) %x\.%02x\.%04x/)[0];
    const text = id === undefined ? '' : fillVersion(this.#texts.get(id) ?? '', this.#ctx.resources);
    if (!text.includes('%')) return text;
    const { coreVersion, buildTime } = this.#ctx.identity;
    const [major, minor] = /^(\d+)\.(\d+)/.exec(coreVersion.value ?? '')?.slice(1) ?? [];
    const year = /^\d{4}/.exec(buildTime.value ?? '')?.[0];
    if (major === undefined || minor === undefined || year === undefined) return '';
    const parts = [String(Number(major)), minor.padStart(2, '0'), null, year];
    // The build number is not known, so it is left out rather than guessed.
    return text.replace(/\.%04x/, '').replace(/%0?\d*x/g, () => { const v = parts.shift(); return v ?? parts.shift() ?? ''; });
  }

  // ----- page

  #lines(row: PageRow): string[] {
    if (isBlank(row)) return [''];
    const text = plainText(row.prompt).replaceAll('%%', '%').replace(/\s+$/, '');
    if (text === '') return [''];
    const { list } = this.#d;
    const alone = row.kind === 'subtitle' || row.kind === 'ref' || (row.kind === 'text' && row.valueText.trim() === '');
    return wrapText(text, this.#font, (alone ? list.x + list.width - 24 : this.#value - 8) - this.#prompt).map((l) => l.text);
  }

  get #prompt(): number { return this.#d.list.x + 2 * CELL.width; }

  #list(p: Painter): void {
    const { controller: c } = this;
    const { list } = this.#d;
    p.region({ id: 'menu', role: 'region', rect: list, label: plainText(c.page?.title ?? ''), origin: this.#d.origin }, {
      wheel: (delta) => { c.list.scrollBy(Math.sign(delta) * 3); }, click: (b) => this.#right(b),
    });
    p.clip(list, () => {
      for (const { index, top } of c.list.visible()) {
        const row = c.rows[index];
        if (row && !isBlank(row)) this.#row(p, row, index, list.y + top * CELL.height);
      }
    });
    this.#scrollBar(p);
  }

  #row(p: Painter, row: PageRow, index: number, top: number): void {
    const { controller: c } = this;
    const { list, colours } = this.#d;
    const lines = this.#lines(row);
    const focused = index === c.list.index && row.selectable;
    const right = CODE.scroll.x - 8;
    const rect = { x: list.x + CELL.width, y: top, width: right - list.x - CELL.width, height: lines.length * CELL.height };
    p.region({ id: `row:${row.key}`, role: 'row', rect, label: lines.join(' ').trim(), rowKey: row.key, origin: row.origin, focused }, {
      click: (button) => {
        if (button !== 0) { this.#right(button); return; }
        if (!row.selectable) return;
        c.focus(index);
        if (this.#clicks.hit(row.key)) c.activate(row);
      },
    });
    if (focused) p.rect(rect, colours.selected);
    const colour = row.grayed || !row.visible ? colours.grayed : colours.text;
    if (row.kind === 'ref') this.#write(p, '\u25ba', list.x, top, colour);
    lines.forEach((l, i) => this.#write(p, l, this.#prompt, top + i * CELL.height, colour, right - this.#prompt));
    if (row.kind === 'subtitle' || row.kind === 'ref' || row.kind === 'action' || row.kind === 'resetButton') return;

    const o = c.overlay;
    const typed = o?.kind === 'number' && o.row.key === row.key ? o.input.text : null;
    const auto = this.#isAuto(row);
    const shown = typed ?? (auto ? this.#texts.find('Auto') ?? 'Auto' : rowValue(row, c, this.#texts));
    if (shown === '' && typed === null) return;
    const room = right - this.#value;
    const brackets = row.kind === 'oneOf' || row.kind === 'checkbox' || row.kind === 'orderedList' || row.kind === 'date' || row.kind === 'time';
    const text = brackets ? `[${cutText(shown, this.#font, room - 16)}]` : cutText(shown, this.#font, room);
    this.#write(p, text, this.#value, top, colour, room);
    if (typed !== null) p.rect({ x: this.#value + this.#font.width(typed), y: top + 2, width: 1, height: 15 }, colours.text);
    const input = focused ? c.dateTime : null;
    if (input && typed === null) {
      // The part that the keys change is shown in reverse.
      const head = /^[A-Z][a-z]+ /.exec(shown)?.[0].length ?? 0;
      const from = head + input.field * 3;
      const part = shown.slice(from, input.field === 2 ? undefined : from + 2);
      const x = this.#value + this.#font.width(`[${shown.slice(0, from)}`);
      p.rect({ x, y: top, width: this.#font.width(part), height: CELL.height }, colours.text);
      this.#write(p, part, x, top, colours.selected);
    }
    const box = { x: this.#value, y: top, width: Math.max(CELL.width, this.#font.width(text)), height: CELL.height };
    if (row.valueOrigin.tag === 'simulated' || row.kind === 'date' || row.kind === 'time') p.mask(box);
    p.region({ id: `value:${row.key}`, role: 'value', rect: box, label: shown, rowKey: row.key, origin: auto ? ORIGIN.auto : row.valueOrigin }, {
      click: (b) => { if (b !== 0) this.#right(b); else if (row.selectable) { c.focus(index); c.activate(row); } }, cursor: 'pointer',
    });
  }

  #scrollBar(p: Painter): void {
    const { list } = this.controller;
    const bar = CODE.scroll;
    const view = list.options.viewport;
    const total = list.total();
    if (total <= view) return;
    const track = { start: bar.y, length: bar.height };
    const thumb = scrollThumb(track, total, view, list.scroll, 20);
    p.rect(bar, 0xff202020);
    p.rect({ x: bar.x, y: thumb.start, width: bar.width, height: thumb.length }, this.#d.colours.window);
    p.region({ id: 'scroll-bar', role: 'region', rect: bar, label: 'Scroll bar', origin: ORIGIN.window }, {
      drag: (_x, y) => { list.scrollTo(scrollFromThumb(track, thumb.length, total, view, y - (thumb.length >> 1))); },
    });
  }

  #help(p: Painter): void {
    const { help, keys, colours } = this.#d;
    const row = this.controller.focused;
    const text = plainText(row?.help ?? '').replaceAll('%%', '%').trimEnd();
    const lines = wrapText(text, this.#font, help.width);
    const rows = Math.floor(help.height / CELL.height);
    const key = row?.key ?? '';
    if (this.#helpAt.key !== key) this.#helpAt = { key, line: 0 };
    const first = this.#helpAt.line = Math.min(this.#helpAt.line, Math.max(0, lines.length - rows));
    lines.slice(first, first + rows).forEach((l, i) => this.#write(p, l.text, help.x, help.y + i * CELL.height, colours.text));
    p.region({ id: 'help', role: 'help', rect: help, label: text, origin: row?.origin ?? this.#d.origin }, {
      wheel: (delta) => { this.#helpAt = { key, line: Math.max(0, first + Math.sign(delta)) }; this.#ctx.requestRedraw(); }, click: (b) => this.#right(b),
    });
    const id = this.#texts.search(/^↑↓→←: Move\s+Enter: Select\s+\+\/-: Value/)[0];
    (id === undefined ? '' : this.#texts.get(id) ?? '').split(/\r?\n/).slice(0, Math.floor(keys.height / CELL.height)).forEach((line, i) => {
      const y = keys.y + i * CELL.height;
      const width = this.#write(p, line, keys.x, y, colours.text, keys.width);
      p.region({ id: `legend:${i}`, role: 'text', rect: { x: keys.x, y, width, height: CELL.height }, label: line, origin: this.#d.origin });
    });
  }
}
