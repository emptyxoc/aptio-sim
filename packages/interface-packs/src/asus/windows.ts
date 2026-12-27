import type { FormRef, LayoutPage, Origin, PageRow, Rect } from '@aptio/contracts';
import type { Painter } from '@aptio/renderer';
import { plainText } from '@aptio/renderer';
import { BoardWindow } from '../gigabyte-windows/window.ts';
import type { DropDown } from '../gigabyte-windows/window.ts';
import type { Favourite, SetupMemory } from '../shared/memory.ts';
import { favouriteRows, findByName, reachablePages, sameRow, toggleFavourite } from '../shared/memory.ts';
import type { ProgramList } from '../shared/program-list.ts';
import type { SettingFinder } from '../shared/settings.ts';
import type { Style, Widget } from './interpreter/index.ts';
import { P, measure, walk } from './interpreter/index.ts';
import { colourCode } from './sheets.ts';
import { PART, StoredWindow, pageWith, paintDropList } from './stored-window.ts';
import type { WindowKit } from './stored-window.ts';

const WHITE = 0xffffffff;
const YELLOW = 0xffffff00;
const two = (n: number): string => String(n).padStart(2, '0');
const letters = (key: string): boolean => [...key].length === 1;

/** The lines that windows of this family draw by code. */
function separators(all: Widget[]): void {
  for (const w of all) if (w.widgetClass === PART.line) w.paint = (p, r) => p.rect({ x: r.x, y: r.y + 5, width: r.width, height: 1 }, w.style.num(P.colour) ?? 0xff777777);
}

// ----- windows with a list and "Cancel"

/** "Boot Menu" and "Last modified": a list in a stored window. */
export class ListWindow extends StoredWindow {
  readonly #texts: () => string[];
  readonly #pick: ((i: number) => void) | null;
  protected override readonly label: string;
  protected override readonly origin: Origin;

  constructor(kit: WindowKit, page: LayoutPage, label: string, texts: () => string[], pick: ((i: number) => void) | null, origin: Origin) {
    super(kit, page);
    this.label = label;
    this.#texts = texts;
    this.#pick = pick;
    this.origin = origin;
  }

  protected fill(p: Painter, all: Widget[]): void {
    separators(all);
    const list = all.find((w) => w.widgetClass === PART.entries);
    if (list) this.entries(list, this.#texts(), 'entry', this.#pick, 1);
    for (const w of all) if (w.kind === 'button') this.button(p, w, 'cancel', 2, () => this.back());
  }
}

export function bootMenu(kit: WindowKit, find: SettingFinder, leave: () => void): ListWindow | null {
  const page = pageWith(kit.sheets, 'Boot Menu', 'Cancel');
  return page ? new ListWindow(kit, page, 'Boot Menu', () => find.bootDevices(), leave, { tag: 'simulated' }) : null;
}

export function lastModified(kit: WindowKit, memory: SetupMemory): ListWindow | null {
  const page = pageWith(kit.sheets, /^last modified/i, 'Cancel');
  return page ? new ListWindow(kit, page, 'Last modified', () => memory.lastSaved.map((x) => `${plainText(x.prompt).trim()}  [${x.from}]->[${x.to}]`), null, { tag: 'inferred', rule: 'change-line-format' }) : null;
}

// ----- language

/** The list under the language button. */
export class LanguageList extends BoardWindow {
  readonly #kit: WindowKit;
  readonly #style: Style;

  constructor(kit: WindowKit, at: Rect, options: { value: string; text: string }[]) {
    super({ set() {}, close: () => kit.close(), redraw: () => { if (!this.drop) kit.close(); kit.redraw(); } });
    this.#kit = kit;
    this.#style = kit.sheets.row(0x1000a);
    const { session } = kit.list();
    this.open('language', at, options, session.language, (v) => { session.language = String(v); });
  }

  protected paint(): void {}
  protected paintDrop(p: Painter, d: DropDown): void { paintDropList(p, d, this.#style, this.#kit.tools, this.#kit.size, (i, r) => { this.entry(p, d, i, r); }); }
}

// ----- date and time

export function dateWindow(kit: WindowKit): DateWindow | null {
  const page = pageWith(kit.sheets, 'Month', 'Year', 'Minute');
  return page ? new DateWindow(kit, page) : null;
}

/** Newer files call the day "Day". */
const fieldOf = (caption: string): number => FIELDS.findIndex(([n]) => n === (/^day$/i.test(caption) ? 'Date' : caption));

const FIELDS = [['Month', 1, 12], ['Date', 1, 31], ['Year', 1998, 2099], ['Hour', 0, 23], ['Minute', 0, 59], ['Second', 0, 59]] as const;

export class DateWindow extends StoredWindow {
  readonly #values: number[];
  #typed = '';
  #typedIn = '';
  protected override readonly label = 'System Date & Time setting';

  constructor(kit: WindowKit, page: LayoutPage) {
    super(kit, page);
    const d = new Date(kit.hardware().clockMs);
    this.#values = [d.getUTCMonth() + 1, d.getUTCDate(), d.getUTCFullYear(), d.getUTCHours(), d.getUTCMinutes(), d.getUTCSeconds()];
  }

  #at(): number { return FIELDS.findIndex(([n]) => `date:${n}` === this.focus); }

  #commit(): void {
    const i = FIELDS.findIndex(([n]) => `date:${n}` === this.#typedIn);
    const f = FIELDS[i];
    if (f && this.#typed !== '') this.#values[i] = Math.max(f[1], Math.min(f[2], Number(this.#typed)));
    this.#typed = '';
  }

  protected override own(key: string): boolean {
    const i = this.#at();
    if (i >= 0 && /^\d$/.test(key)) {
      if (this.#typedIn !== this.focus) this.#commit();
      this.#typedIn = this.focus;
      this.#typed = (this.#typed + key).slice(-(i === 2 ? 4 : 2));
      return true;
    }
    if (key === 'Backspace' && i >= 0) { this.#typed = this.#typed.slice(0, -1); return true; }
    this.#commit();
    return false;
  }

  #save(): void {
    this.#commit();
    const [month, day, year, h, m, s] = this.#values as [number, number, number, number, number, number];
    const last = new Date(Date.UTC(year, month, 0)).getUTCDate();
    this.kit.setClock(Date.UTC(year, month - 1, Math.min(day, last), h, m, s));
    this.kit.close();
  }

  protected fill(p: Painter, all: Widget[]): void {
    separators(all);
    // The fields stand below their captions, which are stored in the same panel at the same x.
    const captions = all.filter((w) => w.kind === 'label');
    for (const group of all.filter((w) => w.kind === 'panel')) {
      const edits = group.children.filter((w) => w.widgetClass === PART.edit);
      for (const w of edits) {
        const caption = captions.find((l) => group.children.includes(l) && Math.abs(l.style.px(P.x) - w.style.px(P.x)) < 6 && fieldOf(this.english(l)) >= 0);
        const i = caption ? fieldOf(this.english(caption)) : -1;
        const f = FIELDS[i];
        if (!f) continue;
        const id = `date:${f[0]}`;
        const typing = this.#typedIn === id && this.#typed !== '';
        const text = typing ? this.#typed : i === 2 ? String(this.#values[i]) : two(this.#values[i]!);
        const state = this.state(p, id);
        w.paint = (q, r) => this.kit.rows.field(q, r, w.style, { text, state, caret: typing });
        this.later(i / 10, w, (rect) => ({ id, rect, label: `${f[0]}: ${text}`, role: 'value', press: () => this.#commit(), step: (d) => { this.#commit(); this.#values[i] = this.#values[i]! + d > f[2] ? f[1] : this.#values[i]! + d < f[1] ? f[2] : this.#values[i]! + d; } }));
      }
    }
    // The panel of the buttons has no stored place. It belongs at the lower edge of the dark band.
    const band = all.filter((w) => w.kind === 'picture' && w.style.has(P.background)).at(-1)?.style;
    const bar = all.find((w) => w.kind === 'panel' && w.children.some((c) => c.kind === 'button'));
    if (bar && band && !bar.style.has(P.y)) bar.set = { ...bar.set, y: band.px(P.y) + band.px(P.height) - Math.round(1.7 * (bar.children[0]?.style.px(P.height) ?? 35)) };
    for (const w of all) if (w.kind === 'button') { const save = /^(save|ok|yes)$/i.test(this.english(w)); this.button(p, w, save ? 'save' : 'cancel', save ? 2 : 3, () => (save ? this.#save() : this.back())); }
  }
}

// ----- search

export function searchWindow(kit: WindowKit): SearchWindow | null {
  const page = pageWith(kit.sheets, 'Search', 'OK', /^exit/i);
  // The page of the B850-I Neo has styles that do not fit its widgets as they are read now.
  return page?.nodes.some((n) => (Number(n.widgetClass) & 0x3fff) === PART.edit) ? new SearchWindow(kit, page) : null;
}

/** The style of this field stores no colours: the toolkit's own ones, read off tpu-04. Without the focus: not seen yet. */
const FIELD = { focus: { border: 0xff2cc3c8, fill: 0xff555658 }, normal: { border: 0xff777777, fill: 0xff555658 } } as const;

export class SearchWindow extends StoredWindow {
  #text = '';
  #found: { ref: FormRef; row: PageRow; path: string[] }[] = [];
  #typing: { key: string; text: string } | null = null;
  protected override readonly label = 'Search';

  #search(): void {
    const words = this.#text.trim().toLowerCase();
    // Only what stands in a menu now: the forms also hold templates and hidden rows.
    this.#found = words === '' ? [] : reachablePages(this.kit.list()).flatMap(({ ref, page }) => page.rows
      .filter((row) => row.visible && row.kind !== 'text' && row.kind !== 'subtitle' && this.kit.list().english(ref, row).toLowerCase().includes(words))
      .map((row) => ({ ref, row, path: page.breadcrumb }))).slice(0, 300);
    this.#typing = null;
  }

  #row(f: { ref: FormRef; row: PageRow }): PageRow { return this.kit.list().session.page(f.ref).rows.find((r) => r.key === f.row.key) ?? f.row; }

  #take(): void {
    const t = this.#typing;
    this.#typing = null;
    const f = t && this.#found.find((x) => x.row.key === t.key);
    if (!f || !t) return;
    const row = this.#row(f);
    const value = row.kind === 'string' ? t.text : row.entry ? row.entry.parse(t.text) : /^\d+$/.test(t.text) || row.question?.radix === 'hex' ? parseInt(t.text, row.question?.radix === 'hex' ? 16 : 10) : null;
    if (value !== null && value !== undefined && !Number.isNaN(value)) this.actions.set(row, value);
  }

  protected override own(key: string): boolean {
    if (this.focus === 'text') {
      if (key === 'Backspace') this.#text = this.#text.slice(0, -1);
      else if (key === 'Enter') this.#search();
      else if (letters(key) && this.#text.length < 40) this.#text += key;
      else return false;
      return true;
    }
    const t = this.#typing;
    if (t) {
      if (key === 'Backspace') t.text = t.text.slice(0, -1);
      else if (letters(key) && t.text.length < 40) t.text += key;
      else { this.#take(); return key === 'Enter'; }
      return true;
    }
    const f = /^found:(\d+)$/.exec(this.focus);
    const row = f && this.#found[Number(f[1])] && this.#row(this.#found[Number(f[1])]!);
    if (row && (row.kind === 'numeric' || row.kind === 'string') && !row.grayed && !row.entry?.options && letters(key) && (row.kind === 'string' || /[0-9a-f.]/i.test(key))) {
      this.#typing = { key: row.key, text: key };
      return true;
    }
    return false;
  }

  protected fill(p: Painter, all: Widget[]): void {
    separators(all);
    const edit = all.find((w) => w.widgetClass === PART.edit);
    if (edit) {
      const state = this.state(p, 'text');
      edit.paint = (q, r) => this.kit.rows.field(q, r, edit.style, { text: this.#text, state, caret: this.focus === 'text', ...(edit.style.has(P.fieldBorder) ? {} : { boxed: this.focus === 'text' ? FIELD.focus : FIELD.normal }) });
      this.later(0, edit, (rect) => ({ id: 'text', rect, label: this.#text, role: 'value', press: () => {} }));
    }
    for (const w of all) {
      if (w.kind !== 'button') continue;
      const ok = /^ok$/i.test(this.english(w));
      this.button(p, w, ok ? 'ok' : 'exit', ok ? 1 : 2, () => (ok ? this.#search() : this.back()));
    }
    const note = all.find((w) => w.kind === 'label' && /^PATH/i.test(this.english(w)));
    const at = Number(/^found:(\d+)$/.exec(this.focus)?.[1] ?? -1);
    const here = this.#found[at];
    if (note) note.text = `${note.text!.replace(/N\/A\s*$/i, '')}${here ? here.path.map(plainText).join('\\') : 'N/A'}`;
    const list = all.findLast((w) => w.widgetClass === PART.list);
    if (list) this.#list(p, list, at);
  }

  #list(p: Painter, list: Widget, at: number): void {
    const { layout } = this.kit.tools;
    const gap = 3;
    const width = list.style.px(P.width);
    let y = 0;
    const tops: number[] = [];
    list.kind = 'panel';
    list.children = this.#found.map((f, i) => {
      const row = this.#row(f);
      const id = `found:${i}`;
      const typed = this.#typing?.key === row.key ? { text: this.#typing.text, caret: true } : {};
      const w = this.kit.rows.build(row, this.state(p, id), typed);
      const { height } = measure(w, width, layout);
      w.set = { ...w.set, x: 0, y };
      tops.push(y);
      y += height + gap;
      return w;
    });
    tops.push(y);
    const view = list.style.px(P.height);
    const s = this.scrollOf('found', view, y, at >= 0 && at < this.#found.length ? { top: tops[at]!, height: tops[at + 1]! - tops[at]! } : null);
    list.scroll = s.top;
    const wheel = (d: number): void => s.by(Math.sign(d) * 60);
    list.region = { id: 'found-list', role: 'region', label: '' };
    list.handlers = { wheel };
    this.#found.forEach((f, i) => this.later(3 + i / 10000, list, (r) => {
      const row = this.#row(f);
      const id = `found:${i}`;
      const top = Math.max(r.y, r.y + tops[i]! - s.top);
      const height = Math.max(0, Math.min(r.y + r.height, r.y + tops[i + 1]! - gap - s.top) - top);
      const rect = { x: r.x, y: top, width: height > 0 ? r.width : 0, height };
      // The field at the right end, where the list of a setting opens.
      const field = list.children[i]?.children.at(-1);
      const at = field ? { x: r.x + Math.max(0, Math.min(r.width, 760) - field.style.px(P.width)), y: rect.y + Math.round((height - field.style.px(P.height)) / 2), width: field.style.px(P.width), height: field.style.px(P.height) } : rect;
      const placed = this.#fieldRect(list, i) ?? at;
      const press = (): void => {
        this.#typing = null;
        if (row.grayed) return;
        if (row.kind === 'ref') { this.kit.goTo(row.target ?? f.ref, ''); return; }
        if (row.options?.length || row.entry?.options) this.open(id, placed, (row.options ?? row.entry!.options!) as never, row.value, (v) => this.actions.set(row, v));
        else if (row.kind === 'checkbox') this.actions.set(row, !(row.value === true || row.value === 1));
        else if (row.kind === 'numeric' || row.kind === 'string') this.#typing = { key: row.key, text: '' };
      };
      return { id, rect, label: plainText(row.prompt), role: 'row', rowKey: row.key, press, wheel, ...(row.kind === 'ref' || row.grayed ? {} : { step: (d: 1 | -1) => { this.kit.list().session.step(row.key, d); } }) };
    }));
  }

  #fieldRect(list: Widget, i: number): Rect | null {
    const walk = (x: (typeof this.placed)[number]): (typeof this.placed)[number] | null => {
      if (x.widget === list) return x;
      for (const c of x.children) { const f = walk(c); if (f) return f; }
      return null;
    };
    for (const x of this.placed) { const f = walk(x)?.children[i]?.children.at(-1); if (f) return f.rect; }
    return null;
  }
}

// ----- quick note

export function noteWindow(kit: WindowKit, memory: SetupMemory): NoteWindow | null {
  const page = pageWith(kit.sheets, 'Quick Note', /^clear all$/i);
  return page ? new NoteWindow(kit, page, memory) : null;
}

export class NoteWindow extends StoredWindow {
  readonly #memory: SetupMemory;
  #text: string;
  protected override readonly label = 'Quick Note';

  constructor(kit: WindowKit, page: LayoutPage, memory: SetupMemory) {
    super(kit, page);
    this.#memory = memory;
    this.#text = memory.note;
    this.focus = 'note';
  }

  protected override own(key: string): boolean {
    if (this.focus !== 'note') return false;
    if (key === 'Backspace') this.#text = this.#text.slice(0, -1);
    else if (key === 'Enter') this.#text += '\n';
    else if (letters(key) && this.#text.length < 1000) this.#text += key;
    else return false;
    return true;
  }

  protected fill(p: Painter, all: Widget[]): void {
    separators(all);
    const note = all.find((w) => w.widgetClass === PART.note);
    if (note) {
      const s = note.style;
      const colour = s.state(P.colour, 'normal') ?? WHITE;
      note.paint = (q, r) => {
        const font = this.kit.tools.assets.font(s);
        const inner = { x: r.x + s.px(P.contentX), y: r.y + s.px(P.contentY), width: r.width - 2 * s.px(P.contentX), height: r.height - 2 * s.px(P.contentY) };
        if (font) q.clip(r, () => { q.textBlock(font, `${this.#text}${this.focus === 'note' ? '_' : ''}`, inner, colour); });
      };
      this.later(0, note, (rect) => ({ id: 'note', rect, label: this.#text, role: 'text', press: () => {} }));
    }
    for (const w of all) {
      if (w.kind !== 'button') continue;
      const name = this.english(w);
      if (/^clear/i.test(name)) this.button(p, w, 'clear', 1, () => { this.#text = ''; });
      else if (/^save/i.test(name)) this.button(p, w, 'save', 2, () => { this.#memory.note = this.#text; this.kit.close(); });
      else {
        // The picture of a cross with the name "Exit" that does not fit.
        if (w.style.px(P.width) < 40) w.text = '';
        this.button(p, w, 'close', 3, () => this.back());
      }
    }
  }
}

// ----- favourites

const DEFAULT_ORIGIN: Origin = { tag: 'inferred', rule: 'asus-default-favourites' };
/** What the tab "My Favorites" shows on a new board: hwj-11 (Maximus XI) and tpu pages of the Z890 HERO. The file has no readable list. */
const DEFAULTS = {
  hybrid: [/^performance preferences$/i, /^performance core ratio$/i, /^dram frequency$/i, /^digi\+ vrm$/i, /^actual vrm core input voltage$/i, /^memory controller voltage$/i, /^dram vdd voltage$/i, /^dram vddq voltage$/i, /^onboard devices configuration$/i, /^pci express configuration$/i, /^tpm device selection$/i, /^q-?fan configuration$/i],
  older: [/^cpu core ratio( \(multiplier\))?$/i, /^(dram|memory) frequency$/i, /^(cpu core\/cache voltage|cpu core voltage|vddcr cpu voltage|cpu vcore voltage)( override| mode)?$/i, /^dram voltage$/i, /^(pch storage configuration|sata configuration)$/i, /^onboard devices configuration$/i],
  /** No picture of a new AM5 board at hand: the same kind of settings under their names there. */
  am5: [/^ai overclock tuner$/i, /^(cpu core ratio|memory frequency)$/i, /^cpu soc voltage$/i, /^dram vdd voltage$/i, /^dram vddq voltage$/i, /^sata configuration$/i, /^onboard devices configuration$/i],
};

export function defaultFavourites(list: ProgramList): Favourite[] {
  const hybrid = findByName(list, DEFAULTS.hybrid);
  const older = findByName(list, DEFAULTS.older);
  const found = hybrid.length >= 8 ? hybrid : older.length >= 4 ? older : findByName(list, DEFAULTS.am5);
  return found.map((f) => ({ ...f, origin: DEFAULT_ORIGIN }));
}

export function favouritesWindow(kit: WindowKit, memory: SetupMemory): FavouritesWindow | null {
  const page = pageWith(kit.sheets, 'Setup Tree Map', /^my favorite & shortcut$/i, /^exit/i);
  return page ? new FavouritesWindow(kit, page, memory) : null;
}

interface Leaf { ref: FormRef; row: PageRow; depth: number; menu: string | null }

const PIC = { open: 0x257, closed: 0x258, leaf: 0x259, add: 0x25a, addHover: 0x25b, remove: 0x25c, removeHover: 0x25d } as const;

export class FavouritesWindow extends StoredWindow {
  readonly #memory: SetupMemory;
  readonly #open = new Set<string>();
  readonly #part: { tab: Style; tree: Style; own: Style };
  #tab = 0;
  protected override readonly label = 'My Favorite';

  constructor(kit: WindowKit, page: LayoutPage, memory: SetupMemory) {
    super(kit, page);
    this.#memory = memory;
    const root = page.nodes[0]?.styleId ?? 0;
    const near = kit.sheets.templates.flatMap((t) => t.all().filter((s) => s.id >>> 8 === root >>> 8));
    const empty = kit.sheets.row(0);
    this.#part = { tree: near.find((s) => s.has(PIC.add)) ?? empty, own: near.find((s) => s.has(PIC.remove)) ?? empty, tab: near.find((s) => s.has(0x400) && !s.has(PIC.remove)) ?? empty };
    this.focus = 'tab:0';
  }

  #tabs(): { title: string; ref: FormRef }[] {
    const list = this.kit.list();
    return list.tabs.filter((t) => !isFavouritesTitle(list.englishTitle(t))).map((t) => ({ title: plainText(t.title).trim(), ref: { formSetId: t.formSetId, formId: t.formId } }));
  }

  #leaves(): Leaf[] {
    const { session } = this.kit.list();
    const out: Leaf[] = [];
    const seen = new Set<string>();
    const visit = (ref: FormRef, depth: number): void => {
      if (depth > 8 || out.length > 3000) return;
      for (const row of session.page(ref).rows) {
        if (!row.visible || row.kind === 'text' || row.kind === 'subtitle' || plainText(row.prompt).trim() === '') continue;
        const to = row.kind === 'ref' ? row.target : undefined;
        const menu = to ? `${to.formSetId}|${to.formId}` : null;
        out.push({ ref, row, depth, menu });
        if (to && menu && this.#open.has(menu) && !seen.has(menu)) { seen.add(menu); visit(to, depth + 1); }
      }
    };
    const tab = this.#tabs()[this.#tab];
    if (tab) visit(tab.ref, 0);
    return out;
  }

  #expandAll(): void {
    if (this.#open.size > 0) { this.#open.clear(); return; }
    for (const { ref, depth } of reachablePages(this.kit.list())) if (depth > 0) this.#open.add(`${ref.formSetId}|${ref.formId}`);
  }

  protected fill(p: Painter, all: Widget[]): void {
    const { assets, layout } = this.kit.tools;
    const pic = (s: Style, n: number): ReturnType<typeof assets.picture> => assets.picture(s.px(n), s.guid(P.picturePack));
    const height = (s: Style): number => s.px(P.height) || layout.lineStep(layout.fontSize(s)) + 5;
    const down = (s: Style, h: number): number => Math.round((h - layout.fontHeight(layout.fontSize(s))) / 2);
    // Two titles; the second one has no stored place and belongs above the right-hand panel.
    const titles = all.filter((w) => w.kind === 'label' && !w.style.has(P.x));
    const panels = all.filter((w) => w.kind === 'panel' && w.style.px(P.height) > 200 && w.style.px(P.x) > 0 && w.children.every((c) => c.kind === 'panel')).sort((a, b) => a.style.px(P.x) - b.style.px(P.x));
    const outer = panels.filter((w) => w.style.px(P.y) > 20);
    const [left, middle, right] = outer;
    const first = all.find((w) => /^Setup Tree Map$/i.test(this.english(w)));
    for (const w of titles) if (right && first) w.set = { ...w.set, x: right.style.px(P.x), y: first.style.px(P.y) };

    const tabs = this.#tabs();
    const tabList = left?.children[0] ?? left;
    if (tabList) {
      const s = this.#part.tab;
      this.lines(tabList, {
        prefix: 'tab', count: tabs.length, height: height(s), order: 1, label: (i) => tabs[i]!.title, press: (i) => { this.#tab = i; },
        paint: (q, i, r, state) => {
          if (i === this.#tab) q.rect(r, s.num(0x400) ?? 0x80ff0037);
          this.text(q, s, tabs[i]!.title, r.x + 6, r.y + down(s, r.height), (i === this.#tab ? WHITE : s.state(P.colour, state)) ?? WHITE, r.width - 10);
        },
      });
    }
    const leaves = this.#leaves();
    if (middle) {
      const s = this.#part.tree;
      this.lines(middle, {
        prefix: 'tree', count: leaves.length, height: height(s), order: 2, label: (i) => plainText(leaves[i]!.row.prompt).trim(),
        press: (i) => {
          const l = leaves[i]!;
          if (l.menu) { if (!this.#open.delete(l.menu)) this.#open.add(l.menu); } else toggleFavourite(this.#memory, { ref: l.ref, key: l.row.key });
        },
        step: (i) => { const l = leaves[i]!; toggleFavourite(this.#memory, { ref: l.ref, key: l.row.key }); },
        paint: (q, i, r, state) => {
          const l = leaves[i]!;
          const x = r.x + 8 + 16 * l.depth;
          const chosen = this.#memory.favourites.some((f) => sameRow(f, { ref: l.ref, key: l.row.key }));
          const mark = l.menu ? pic(s, this.#open.has(l.menu) ? PIC.open : PIC.closed) : chosen ? pic(s, PIC.leaf) : null;
          const hot = state !== 'normal';
          if (hot) q.rect(r, 0x33ffffff);
          if (mark) q.picture(mark, l.menu ? x : x + 9 - Math.round(mark.width / 2) - 6, r.y + Math.round((r.height - mark.height) / 2));
          this.text(q, s, plainText(l.row.prompt).trim(), x + 14, r.y + down(s, r.height), s.num(P.colour) ?? WHITE, r.width - 14 * l.depth - 60);
          const add = pic(s, hot ? PIC.addHover : PIC.add);
          if (add && !chosen) q.picture(add, r.x + r.width - 24, r.y + Math.round((r.height - add.height) / 2));
        },
      });
    }
    const own = right?.children[0] ?? right;
    const { session } = this.kit.list();
    const mine = this.#memory.favourites;
    const names = mine.map((f) => plainText(session.page(f.ref).rows.find((r) => r.key === f.key)?.prompt ?? '').trim());
    if (own) {
      const s = this.#part.own;
      this.lines(own, {
        prefix: 'own', count: mine.length, height: height(s), order: 3, label: (i) => names[i]!, press: (i) => { mine.splice(i, 1); },
        paint: (q, i, r, state) => {
          const back = s.state(P.background, state);
          if (back) q.rect(r, back);
          this.text(q, s, names[i]!, r.x + 8, r.y + down(s, r.height), s.num(P.colour) ?? WHITE, r.width - 40);
          const x = pic(s, state === 'normal' ? PIC.remove : PIC.removeHover);
          if (x) q.picture(x, r.x + r.width - 24, r.y + Math.round((r.height - x.height) / 2));
        },
      });
    }
    let icons = 0;
    for (const w of all) {
      if (w.kind !== 'button') continue;
      const name = this.english(w);
      if (/^recover/i.test(name)) this.button(p, w, 'recover', 5, () => { this.#memory.favourites = defaultFavourites(this.kit.list()); });
      else if (/^delete/i.test(name)) this.button(p, w, 'delete', 6, () => { this.#memory.favourites = []; });
      else if (/^exit/i.test(name)) this.button(p, w, 'exit', 7, () => this.back());
      else {
        // Without texts: one page up, one page down, expand all.
        const n = icons++;
        const id = ['page-up', 'page-down', 'expand'][n] ?? `button-${n}`;
        this.button(p, w, id, 4 + n / 10, () => (n === 2 ? this.#expandAll() : this.scrollOf('tree', 0, 0, null) && this.#page(n === 0 ? -1 : 1, leaves.length)));
      }
    }
  }

  /** The stored help: Delete takes an entry out, F4 opens its page. */
  protected override own(key: string): boolean {
    const mine = this.#memory.favourites;
    const own = Number(/^own:(\d+)$/.exec(this.focus)?.[1] ?? -1);
    if (key === 'Delete' && mine[own]) { mine.splice(own, 1); return true; }
    if (key !== 'F4') return false;
    const l = this.#leaves()[Number(/^tree:(\d+)$/.exec(this.focus)?.[1] ?? -1)];
    const f = mine[own] ?? (l && { ref: l.ref, key: l.row.key });
    if (f) this.kit.goTo(f.ref, f.key);
    return true;
  }

  #page(by: number, count: number): void {
    const at = Number(/^tree:(\d+)$/.exec(this.#last)?.[1] ?? 0);
    this.#last = `tree:${Math.max(0, Math.min(count - 1, at + by * 20))}`;
    this.focus = this.#last;
  }
  #last = 'tree:0';
}

export const isFavouritesTitle = (title: string): boolean => /^my favou?rites?$/i.test(plainText(title).trim());

/** The rows of the tab "My Favorites", whose own form is empty. */
export function favouritePage(list: ProgramList, memory: SetupMemory): PageRow[] { return favouriteRows(list.session, memory); }

// ----- AI Overclocking Guide

export function guideWindow(kit: WindowKit, enable: () => void): GuideWindow | null {
  const page = pageWith(kit.sheets, /^AI Overclocking Guide$/i, 'Introduction', 'Next');
  return page ? new GuideWindow(kit, page, enable) : null;
}

export class GuideWindow extends StoredWindow {
  readonly #enable: () => void;
  #chapter = 0;
  protected override readonly label = 'AI Overclocking Guide';

  constructor(kit: WindowKit, page: LayoutPage, enable: () => void) {
    super(kit, page);
    this.#enable = enable;
    this.focus = 'next';
  }

  protected fill(p: Painter, all: Widget[]): void {
    separators(all);
    const panels = all.filter((w) => w.kind === 'panel' && w.children.some((c) => c.kind === 'button' && /^(next|previous|cancel)$/i.test(this.english(c))));
    const inside = new Set([...walk(panels)]);
    const menu = all.filter((w) => w.kind === 'button' && !inside.has(w));
    const marks = all.filter((w) => w.kind === 'picture' && !inside.has(w) && w.style.has(P.picture) && w.style.px(P.width) < 30 && w.style.px(P.height) < 30);
    const column = all.find((w) => w.kind === 'panel' && w.children[0] === menu[0]);
    marks.forEach((w, i) => {
      if (i !== this.#chapter) this.hide(w);
      // Older files keep them outside the screen; the place is that of hwj-04.
      else if (w.style.px(P.x) < 0 && column) w.set = { ...w.set, x: column.style.px(P.x) + menu[i]!.style.px(P.x) - 10, y: column.style.px(P.y) + w.style.px(P.y) };
    });
    menu.forEach((w, i) => this.button(p, w, `chapter:${i}`, i / 10, () => { this.#chapter = i; }));
    panels.forEach((panel, i) => {
      if (i !== this.#chapter) { this.hide(panel); return; }
      for (const w of panel.children) {
        if (w.kind === 'label') this.#coloured(w);
        if (w.kind === 'panel') this.#scrolled(w);
        if (w.kind !== 'button') continue;
        const name = this.english(w);
        if (/^next$/i.test(name)) this.button(p, w, 'next', 2, () => { this.#chapter = Math.min(panels.length - 1, i + 1); if (i + 2 >= panels.length) this.focus = 'enable'; });
        else if (/^previous$/i.test(name)) this.button(p, w, 'previous', 1, () => { this.#chapter = Math.max(0, i - 1); });
        else if (/^enable/i.test(name)) this.button(p, w, 'enable', 3, () => { this.#enable(); this.kit.close(); });
        else this.button(p, w, 'cancel', 4, () => this.back());
      }
    });
  }

  /** Newer files put the text into a panel that scrolls. */
  #scrolled(w: Widget): void {
    const text = w.children.find((c) => c.kind === 'label');
    if (!text) return;
    const total = text.style.px(P.y) + measure(text, w.style.px(P.width), this.kit.tools.layout).height;
    const view = w.style.px(P.height);
    const id = `text-${this.#chapter}`;
    const s = this.scrollOf(id, view, total, null);
    this.#scroll = s;
    w.scroll = s.top;
    w.region = { id, role: 'region', label: '' };
    w.handlers = { wheel: (d) => s.by(Math.sign(d) * 50) };
    if (total > view) w.paint = (p, r) => p.rect({ x: r.x + r.width - 10, y: r.y + Math.round((s.top * view) / total), width: 3, height: Math.round((view * view) / total) }, WHITE);
    this.#coloured(text);
  }
  #scroll: { by(delta: number): void } | null = null;

  protected override own(key: string): boolean {
    if (!this.#scroll || (key !== 'PageDown' && key !== 'PageUp')) return false;
    this.#scroll.by(key === 'PageDown' ? 300 : -300);
    return true;
  }

  /** Text with colour codes between its words. */
  #coloured(w: Widget): void {
    const text = w.text ?? '';
    if (!/\[\d*;\d+;m/.test(text)) return;
    // The text keeps its room, but is drawn piece by piece.
    w.text = colourCode(text).text.replace(/[^\s]/g, (c) => c);
    w.set = { ...w.set, height: measure(w, w.style.px(P.width), this.kit.tools.layout).height };
    w.kind = 'control';
    w.region = { id: 'guide-text', role: 'text', label: colourCode(text).text };
    const { assets, layout, rules } = this.kit.tools;
    w.paint = (p, r) => {
      const font = assets.font(w.style);
      if (!font) return;
      const size = layout.fontSize(w.style);
      const width = w.style.px(P.width);
      let x = 0;
      let y = 0;
      let colour = WHITE;
      for (const piece of text.split(/((?:\\x1b|\u001b)\[\d*;\d+;m|\r?\n|[ ]+)/)) {
        const code = /\[\d*;(\d+);m$/.exec(piece)?.[1];
        if (code) { colour = code === '33' || code === '44' ? YELLOW : WHITE; continue; }
        if (/\n/.test(piece)) { x = 0; y += layout.lineStep(size); continue; }
        const wide = font.width(piece);
        if (piece.trim() !== '' && x + wide > width) { x = 0; y += layout.lineStep(size); }
        if (piece.trim() !== '') p.text(font, piece, r.x + x, r.y + y + rules.ascent(size), colour);
        x += wide;
      }
    };
  }
}

// ----- tools with drives: Secure Erase, EZ Flash, User Profile

export function eraseWindow(kit: WindowKit): StoredWindow | null {
  const page = pageWith(kit.sheets, /^SSD Secure Erase$/i, 'Exit');
  return page ? new EraseWindow(kit, page) : null;
}

class EraseWindow extends StoredWindow {
  protected override readonly label = 'SSD Secure Erase';

  protected fill(p: Painter, all: Widget[]): void {
    separators(all);
    const clock = all.find((w) => w.widgetClass === PART.clock);
    if (clock) clock.paint = (q, r) => this.kit.clock(q, r, clock.style, false);
    for (const w of all) if (w.kind === 'button') this.button(p, w, `button:${w.widgetId}`, 9, () => this.back());
    const column = (re: RegExp): Widget | undefined => all.find((w) => w.kind === 'label' && re.test(this.english(w)));
    const heads = [column(/^port/i), column(/^ssd name/i), column(/^status/i), column(/^total/i)];
    const table = all.filter((w) => w.kind === 'panel' && w.children.length === 0).sort((a, b) => b.style.px(P.width) * b.style.px(P.height) - a.style.px(P.width) * a.style.px(P.height))[0];
    if (!table || heads.some((h) => !h)) return;
    const drives = this.kit.hardware().storage.filter((d) => /ssd|nvme/i.test(`${d.kind} ${d.model}`) && d.kind !== 'usb');
    const x0 = heads[0]!.style.px(P.x);
    const s = heads[0]!.style;
    this.lines(table, {
      prefix: 'drive', count: drives.length, height: this.kit.tools.layout.lineStep(this.kit.tools.layout.fontSize(s)) + 8, order: 1,
      label: (i) => drives[i]!.model, press: (i) => this.kit.missing(`Secure Erase of ${drives[i]!.model}`),
      paint: (q, i, r, state) => {
        const d = drives[i]!;
        const colour = state === 'normal' ? WHITE : 0xffff0037;
        [d.port, d.model, 'Ready', `${d.capacityGB.toFixed(1)} GB`].forEach((t, n) => this.text(q, s, t, r.x + heads[n]!.style.px(P.x) - x0 + 2, r.y + 4, colour));
      },
    });
  }
}

export function flashWindow(kit: WindowKit, title: RegExp, about: { model: string; version: string; date: string }): StoredWindow | null {
  const page = pageWith(kit.sheets, title, /^drive/i, /^folder/i, 'Exit');
  return page ? new FlashWindow(kit, page, about) : null;
}

/** EZ Flash and the profile page: drives on the left, files on the right. The simulated drives hold no files. */
class FlashWindow extends StoredWindow {
  readonly #about: { model: string; version: string; date: string };
  protected override readonly label = 'Files';

  constructor(kit: WindowKit, page: LayoutPage, about: { model: string; version: string; date: string }) {
    super(kit, page);
    this.#about = about;
  }

  protected fill(p: Painter, all: Widget[]): void {
    separators(all);
    const clock = all.find((w) => w.widgetClass === PART.clock);
    if (clock) clock.paint = (q, r) => this.kit.clock(q, r, clock.style, false);
    for (const w of all) {
      if (w.kind === 'button') this.button(p, w, `button:${w.widgetId}`, 9, /^exit/i.test(this.english(w)) ? () => this.back() : () => this.kit.missing(this.english(w) || 'This button'));
      if (w.kind !== 'label') continue;
      const name = this.english(w);
      const value = /^model\s*:/i.test(name) ? this.#about.model : /^version\s*:/i.test(name) ? this.#about.version : /^date\s*:/i.test(name) ? this.#about.date : null;
      if (value !== null) w.text = `${plainText(w.text ?? '').trim()} ${value}`;
    }
    const lists = all.filter((w) => (w.kind === 'panel' || w.widgetClass === PART.entries) && w.children.length === 0 && w.style.px(P.height) > 150).sort((a, b) => a.style.px(P.x) - b.style.px(P.x) || a.style.px(P.width) - b.style.px(P.width));
    const label = all.find((w) => w.kind === 'label' && /^drive/i.test(this.english(w)));
    const drives = this.kit.hardware().storage.filter((d) => d.kind !== 'optical');
    if (lists[0] && label) {
      const s = label.style;
      this.lines(lists[0], {
        prefix: 'drive', count: drives.length, height: 22, order: 1, label: (i) => drives[i]!.model, press: () => {},
        paint: (q, i, r, state) => { if (state !== 'normal') q.rect(r, 0x80ff0037); this.text(q, s, `fs${i}:\\   ${drives[i]!.model}`, r.x + 6, r.y + 2, WHITE, r.width - 12); },
      });
    }
  }
}
