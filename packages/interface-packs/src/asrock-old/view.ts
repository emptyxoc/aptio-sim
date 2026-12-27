import type { HostRequest, KeyInput, PackContext, PackView, PageRow, PointerInput, Rect, SceneRegion } from '@aptio/contracts';
import type { Painter, Picture } from '@aptio/renderer';
import { BitmapFont, DoubleClick, PictureCache, Scene, SetupController, cutText, formatNumber, plainText, scrollFromThumb, scrollThumb, wrapText } from '@aptio/renderer';
import type { TseStrings } from '../ami-text/strings.ts';
import { readTseStrings } from '../ami-text/strings.ts';
import { setupFont } from '../ami-text/view.ts';
import { KEY_MAP, inPictureOrder, splitHelp, textParts } from '../asrock/profile.ts';
import { Dialogs } from '../shared/dialogs.ts';
import { SetupExtras } from '../shared/extras.ts';
import type { Metrics } from './profile.ts';
import { COLOUR, INFERRED, LIST, PICTURE, TABS, metrics } from './profile.ts';

const AMITSE = 'B1DA0ADF';
const DAYS = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
const two = (n: unknown): string => String(Number(n ?? 0)).padStart(2, '0');
const notDrawn = (what: string): HostRequest => ({ type: 'blocked-function', name: what, reason: 'not-drawn' });

/** ASRock's setup of the DDR3 boards before the 90 series (docs/pack-asrock-old.md). */
export class AsrockOldView implements PackView {
  readonly #ctx: PackContext;
  readonly #scene: Scene;
  readonly #font: BitmapFont;
  readonly #pictures: PictureCache;
  readonly #files: ReadonlyMap<string, string>;
  readonly #m: Metrics;
  readonly #dialogs: Dialogs;
  readonly #clicks = new DoubleClick();
  readonly #unsubscribe: () => void;
  readonly controller: SetupController;
  #strings: TseStrings;
  #language: string;

  constructor(ctx: PackContext) {
    this.#ctx = ctx;
    this.#scene = new Scene(ctx.canvasKit, ctx.requestRedraw);
    this.#font = new BitmapFont(ctx.canvasKit, setupFont(ctx));
    // The bitmaps of the A75 boards mark what is not drawn with FEFEFE.
    this.#pictures = new PictureCache(ctx.canvasKit, ctx.resources, { bmpKey: 0xfefefe });
    this.#files = new Map(ctx.resources.pictures.flatMap((p) => (p.origin.moduleGuid ? [[p.origin.moduleGuid.slice(0, 8), p.id] as const] : [])));
    this.#language = ctx.session.language;
    this.#strings = readTseStrings(ctx.session.model, this.#language);
    this.controller = new SetupController(ctx, {
      keyMap: KEY_MAP,
      viewport: LIST.bottom - LIST.top,
      // Menus without a picture ("Chipset" with AMI's own pages, an empty "Tool") are not on the bar.
      tabFilter: (tabs) => {
        const shown = tabs.filter((t) => this.#tab(this.#english(t)) !== null);
        return inPictureOrder(shown.length ? shown : tabs);
      },
      rowHeight: (row) => this.#height(row),
      popupViewport: 14,
      texts: this.#strings.texts,
    });
    this.#m = metrics(ctx.resources, this.#picture(TABS[0]!.pictures[0])?.width ?? 117, this.controller.tabs.length);
    this.#dialogs = new Dialogs({
      font: this.#font, baseline: this.#font.ascent, line: LIST.line, measure: (t) => this.#font.width(t),
      back: this.#m.blue ? 0xff0a2c5c : 0xff1e1c1c, text: COLOUR.white, frame: 0xff808080, accent: COLOUR.focusText, grayed: COLOUR.grayed,
      selected: this.#m.focusBar, selectedText: COLOUR.focusText, editText: COLOUR.white, editFill: 0xff3c3c3c,
      item: LIST.bar.height, scale: 1024 / 1920, origin: INFERRED.dialog,
    }, ctx.size);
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
      p.clear(0xff000000);
      p.picture(this.#picture(PICTURE.background), 0, 0);
      p.region({ id: 'screen', role: 'picture', rect: { x: 0, y: 0, ...this.#ctx.size } }, { click: (b) => this.#right(b) });
      this.#tabs(p);
      this.#path(p);
      this.#list(p);
      this.#help(p);
      this.#footer(p);
      if (this.controller.overlay) this.#dialogs.draw(p, this.controller.overlay, this.controller);
    });
  }

  pointer(input: PointerInput): void { this.#scene.pointer(input); }

  key(input: KeyInput): boolean {
    const c = this.controller;
    const before = c.list.index;
    const used = c.key(input);
    // Links without a name are filled at start-up and do not appear.
    for (let i = 0; i < c.rows.length && !c.overlay && c.focused && this.#hidden(c.focused); i++) {
      const at = c.list.index;
      c.run(at < before ? 'up' : 'down');
      if (c.list.index === at) break;
    }
    return used;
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

  #picture(file: string): Picture | null {
    const id = this.#files.get(file);
    return id === undefined ? null : this.#pictures.get(id);
  }

  /** `top` is the upper edge of the 19 lines of a character. */
  #write(p: Painter, text: string, x: number, top: number, colour: number, width = 1024): void {
    p.text(this.#font, cutText(text, this.#font, width), x, top + this.#font.ascent, colour);
  }

  #centre(p: Painter, text: string, r: Rect, colour: number): void {
    const shown = cutText(text, this.#font, r.width);
    this.#write(p, shown, r.x + ((r.width - this.#font.width(shown)) >> 1), r.y + ((r.height - LIST.line) >> 1), colour);
  }

  #english(tab: { formSetId: string; formId: number; title: string }): string {
    const { model } = this.#ctx.session;
    const set = model.formSets.find((f) => f.id === tab.formSetId);
    const table = model.stringTables.find((t) => t.id === set?.stringTableId);
    const language = Object.keys(table?.languages ?? {}).find((l) => /^en(-|$)/i.test(l));
    const id = set?.forms.find((f) => f.formId === tab.formId)?.titleId;
    return ((language && id !== undefined ? table?.languages[language]?.[id] : undefined) ?? tab.title).trim();
  }

  #tab(name: string): [string, string, string] | null {
    const own = TABS.find((t) => t.name.test(name));
    return own && this.#files.has(own.pictures[0]) ? own.pictures : null;
  }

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

  // ----- fixed parts

  #tabs(p: Painter): void {
    const c = this.controller;
    const m = this.#m.tabs;
    const strip = this.#picture(PICTURE.strip);
    if (strip) p.picture(strip, (1024 - strip.width) >> 1, m.stripTop);
    let x = this.#m.blue ? ((1024 - c.tabs.length * m.step) >> 1) + 10 : 42;
    c.tabs.forEach((tab, i) => {
      const id = `tab:${i}`;
      const active = i === c.tabBar.index;
      p.picture(this.#picture(this.#tab(this.#english(tab))?.[active ? 2 : p.hovered(id) ? 1 : 0] ?? ''), x, m.top);
      const title = plainText(tab.title).trim();
      this.#centre(p, title, { x, y: m.labelTop, width: m.label, height: LIST.line }, COLOUR.white);
      p.region({ id, role: 'tab', rect: { x, y: m.top, width: m.label, height: m.labelTop + LIST.line - m.top }, label: title, origin: tab.origin, focused: active }, {
        click: (b) => { if (b === 0) c.selectTab(i); else this.#right(b); }, cursor: 'pointer',
      });
      x += m.step;
    });
  }

  #path(p: Painter): void {
    const c = this.controller;
    if (c.depth === 0) return;
    const { x, y } = this.#m.back;
    const arrow = this.#picture(p.hovered('back') ? PICTURE.backHover : PICTURE.back);
    const height = arrow?.height ?? 22;
    if (arrow) {
      p.picture(arrow, x, y);
      p.region({ id: 'back', role: 'button', rect: { x, y, width: arrow.width, height }, label: 'Back' }, { click: () => c.run('back'), cursor: 'pointer' });
    }
    const path = [plainText(c.tabs[c.tabBar.index]?.title ?? '').trim(), plainText(c.page?.title ?? '').trim()].filter((t) => t !== '').join('\\');
    const at = x + (arrow?.width ?? 0) + (this.#m.blue ? 16 : 13);
    this.#write(p, path, at, y + ((height - LIST.line) >> 1), COLOUR.white, 620);
    p.region({ id: 'path', role: 'text', rect: { x: at, y, width: 620, height }, label: path });
  }

  #help(p: Painter): void {
    const m = this.#m.help;
    const panel = this.#picture(PICTURE.help);
    p.picture(panel, m.x, m.y);
    const rect = { x: m.x, y: m.y, width: panel?.width ?? 300, height: panel?.height ?? 470 };
    this.#centre(p, this.#text(/^Description$/) ?? '', { x: m.x, y: m.titleTop, width: rect.width, height: LIST.line }, COLOUR.white);
    const text = plainText(splitHelp(this.controller.focused?.help ?? '').text).trimEnd();
    const qr = this.#picture(PICTURE.qr);
    const room = (qr ? this.#m.qr.y : rect.y + rect.height) - m.textTop - 8;
    wrapText(text, this.#font, rect.x + rect.width - m.textX - 8).slice(0, Math.trunc(room / LIST.line))
      .forEach((l, i) => this.#write(p, l.text, m.textX, m.textTop + i * LIST.line, m.colour));
    p.region({ id: 'help', role: 'help', rect, label: text }, { click: (b) => this.#right(b) });
    if (!qr) return;
    p.picture(qr, this.#m.qr.x, this.#m.qr.y);
    this.#write(p, this.#text(/^Get details via QR code$/) ?? '', this.#m.qr.x - 206, this.#m.qr.y, m.colour, 200);
    p.region({ id: 'qr', role: 'picture', rect: { ...this.#m.qr, width: qr.width, height: qr.height }, label: 'QR code' });
  }

  #footer(p: Painter): void {
    p.picture(this.#picture(PICTURE.motto), 42, 731);
    const own = this.#picture(PICTURE.clock);
    const box = own ?? this.#picture(PICTURE.clockQ);
    const rect = { x: 715, y: own || !box ? 734 : 731, width: box?.width ?? 294, height: box?.height ?? 29 };
    p.picture(box, rect.x, rect.y);
    const now = new Date(this.#ctx.hardware.get().clockMs);
    const day = this.#strings.weekdays[now.getUTCDay()] ?? DAYS[now.getUTCDay()];
    const date = `${day} ${two(now.getUTCMonth() + 1)}/${two(now.getUTCDate())}/${now.getUTCFullYear()}, ${two(now.getUTCHours())}:${two(now.getUTCMinutes())}:${two(now.getUTCSeconds())}`;
    this.#centre(p, date, rect, COLOUR.white);
    p.region({ id: 'clock', role: 'text', rect, label: date, origin: { tag: 'simulated' } });
    p.mask(rect);
    const language = this.#picture(p.hovered('language') ? PICTURE.languageHover : PICTURE.language);
    if (!language) return;
    const at = this.#m.sound;
    const sound = this.#picture(PICTURE.sound);
    if (at && sound) {
      p.picture(this.#picture(PICTURE.language), at.x, at.y);
      p.picture(sound, at.x + ((language.width - sound.width) >> 1), at.y + ((language.height - sound.height) >> 1));
      p.region({ id: 'sound', role: 'button', rect: { ...at, width: language.width, height: language.height }, label: 'Sound' }, { click: () => this.#ctx.request(notDrawn('Sound')), cursor: 'pointer' });
    }
    const wide = language.width > 80;
    const r = { x: wide ? 607 : 656, y: wide ? 731 : 734, width: language.width, height: language.height };
    p.picture(language, r.x, r.y);
    this.#centre(p, wide ? this.#text(/^English$/) ?? 'English' : this.#language.slice(0, 2).toUpperCase(), r, COLOUR.white);
    p.region({ id: 'language', role: 'button', rect: r, label: 'Language' }, { click: () => new SetupExtras(this.#ctx, () => this.controller).chooseLanguage('System Language'), cursor: 'pointer' });
  }

  // ----- item list

  #hidden(row: PageRow): boolean { return (row.kind === 'ref' || row.kind === 'action') && plainText(row.prompt).trim() === ''; }

  #height(row: PageRow): number {
    if (this.#hidden(row)) return 0;
    return row.kind === 'subtitle' || row.kind === 'text' ? LIST.line * Math.max(1, plainText(row.prompt).split('\n').length) : LIST.item;
  }

  #list(p: Painter): void {
    const c = this.controller;
    const view = c.list.options.viewport;
    const area = { x: 0, y: LIST.top, width: 700, height: view };
    p.region({ id: 'menu', role: 'region', rect: area, label: plainText(c.page?.title ?? '') }, {
      wheel: (d) => { c.list.scrollBy(Math.sign(d) * 3 * LIST.item); }, click: (b) => this.#right(b),
    });
    p.clip(area, () => {
      for (const { index, top } of c.list.visible()) {
        const row = c.rows[index];
        if (row && !this.#hidden(row)) this.#row(p, row, index, LIST.top + top);
      }
    });
    if (c.list.total() > view) this.#scrollBar(p, view);
  }

  #row(p: Painter, row: PageRow, index: number, top: number): void {
    const c = this.controller;
    const { x, bar } = LIST;
    const plain = row.kind === 'text' || row.kind === 'subtitle';
    const link = row.kind === 'ref' || row.kind === 'action' || row.kind === 'resetButton';
    const focused = index === c.list.index && row.selectable;
    const colour = row.grayed && !plain ? COLOUR.grayed : focused ? COLOUR.focusText : COLOUR.white;
    const act = {
      click: (b: number): void => {
        if (b !== 0) { this.#right(b); return; }
        if (!row.selectable) return;
        c.focus(index);
        if (this.#clicks.hit(row.key)) c.activate(row);
      },
    };
    const height = this.#height(row);
    if (focused) p.rect({ x, y: top, ...bar }, this.#m.focusBar);
    p.region({ id: `row:${row.key}`, role: 'row', rect: { x, y: top, width: LIST.field.x + LIST.field.width - x, height }, label: plainText(row.prompt).trim(), rowKey: row.key, origin: row.origin, focused }, act);
    const y = plain ? top : top + ((bar.height - LIST.line) >> 1);
    let from = x;
    if (link) {
      const exit = c.depth === 0 && c.tabBar.index === c.tabs.length - 1 && !/shell/i.test(row.prompt);
      const icon = this.#picture(exit ? PICTURE.exit : row.kind === 'ref' && !c.opensNothing(row) ? PICTURE.folder : PICTURE.tool);
      p.picture(icon, x + 4, top + ((bar.height - (icon?.height ?? 0)) >> 1));
      from = x + 8 + (icon?.width ?? 28);
    }
    row.prompt.split('\n').forEach((line, i) => {
      let at = from;
      for (const part of textParts(line)) {
        if (part.x !== null) at = x + part.x * 2;
        this.#write(p, part.text, at, y + i * LIST.line, colour, (link || plain ? 690 : x + bar.width) - at);
        at += this.#font.width(part.text);
      }
    });
    if (link) return;
    const value = this.#value(row);
    if (!plain) { this.#field(p, row, focused, value, { ...LIST.field, y: top }); return; }
    if (value === '') return;
    this.#write(p, value, LIST.value, y, colour, 690 - LIST.value);
    const rect = { x: LIST.value, y: top, width: this.#font.width(value), height };
    p.region({ id: `value:${row.key}`, role: 'value', rect, label: value, rowKey: row.key, origin: row.valueOrigin }, act);
    if (row.valueOrigin.tag === 'simulated') p.mask(rect);
  }

  #field(p: Painter, row: PageRow, focused: boolean, value: string, r: Rect): void {
    const c = this.controller;
    const typed = row.kind === 'numeric' || row.kind === 'string' || row.kind === 'password' || row.kind === 'date' || row.kind === 'time';
    const box = this.#picture(typed ? PICTURE.edit : focused ? PICTURE.fieldFocus : PICTURE.field);
    p.picture(box, r.x, r.y, { width: r.width, height: r.height });
    const o = c.overlay;
    const entry = o?.kind === 'number' && o.row.key === row.key ? o.input.text : null;
    const shown = entry ?? value;
    if (typed) {
      const at = { x: r.x + 4, y: r.y + ((r.height - LIST.line) >> 1) };
      const width = Math.min(this.#font.width(shown), r.width - 8);
      if (focused) p.rect({ ...at, width: entry === null ? width : r.width - 8, height: LIST.line }, this.#m.focusBar);
      this.#write(p, shown, at.x, at.y, focused ? COLOUR.focusText : row.grayed ? COLOUR.grayed : box ? COLOUR.black : COLOUR.white, r.width - 8);
      if (entry !== null) p.rect({ x: at.x + width, y: at.y + 2, width: 1, height: LIST.line - 4 }, COLOUR.white);
    } else this.#centre(p, shown, r, row.grayed ? COLOUR.grayed : focused ? COLOUR.focusText : 0xffc8c8c8);
    const zero = row.kind === 'numeric' && value === 'Auto';
    p.region({ id: `value:${row.key}`, role: 'value', rect: r, label: shown, rowKey: row.key, origin: zero ? INFERRED.auto : row.valueOrigin }, {
      click: (b) => { if (b === 0 && row.selectable) { c.focus(c.rows.indexOf(row)); c.activate(row); } else this.#right(b); }, cursor: 'pointer',
    });
    if (row.kind === 'date' || row.kind === 'time') p.mask(r);
  }

  #value(row: PageRow): string {
    const v = row.value;
    const c = this.controller;
    if ((row.kind === 'date' || row.kind === 'time') && Array.isArray(v) && v.length >= 3) {
      const parts = row.key === c.focused?.key && c.dateTime ? c.dateTime.parts : v;
      return row.kind === 'date' ? `${two(parts[1])}/${two(parts[2])}/${String(parts[0]).padStart(4, '0')}` : `${two(parts[0])}:${two(parts[1])}:${two(parts[2])}`;
    }
    if (row.kind === 'checkbox' && typeof v === 'boolean') return v ? this.#strings.enabled : this.#strings.disabled;
    // The manuals show "Auto" where the number stored is 0.
    if (row.kind === 'numeric' && v === 0) return 'Auto';
    if (row.kind === 'numeric' && row.valueText === '' && typeof v === 'number') return formatNumber(v, row.question?.radix ?? 'dec');
    if (row.kind === 'orderedList' && Array.isArray(v)) return v.map((x) => row.options?.find((o) => o.value === x)?.text ?? String(x)).join(', ');
    return plainText(row.valueText).replaceAll('\n', ' ');
  }

  #scrollBar(p: Painter, view: number): void {
    const { list } = this.controller;
    const s = LIST.scroll;
    const [frame, back, bar] = this.#m.blue ? [0xffb4b4b4, 0xffd0cccb, 0xffa0c2d0] as const : [COLOUR.scrollFrame, COLOUR.scrollTrack, COLOUR.scrollThumb] as const;
    p.rect(s, frame);
    p.rect({ x: s.x + 1, y: s.y, width: s.width - 2, height: s.height }, back);
    const track = { start: s.y + 17, length: s.height - 34 };
    const thumb = scrollThumb(track, list.total(), view, list.scroll, 20);
    p.rect({ x: s.x + 1, y: thumb.start, width: s.width - 2, height: thumb.length }, bar);
    const arrow = (picture: Picture | null, y: number, up: boolean): void => {
      if (picture) { p.picture(picture, s.x, y); return; }
      p.rect({ x: s.x, y, width: s.width, height: 17 }, 0xff64595a);
      for (let i = 0; i < 4; i++) p.rect({ x: s.x + 8 - (up ? i : 3 - i), y: y + 7 + i, width: 2 * (up ? i : 3 - i) + 1, height: 1 }, COLOUR.white);
    };
    arrow(this.#picture(PICTURE.up), s.y, true);
    arrow(this.#picture(PICTURE.down), s.y + s.height - 17, false);
    p.region({ id: 'scroll-bar', role: 'region', rect: s, label: 'Scroll bar', origin: INFERRED.scroll }, {
      press: (_b, _x, y) => { if (y < track.start) list.scrollBy(-LIST.item); else if (y >= track.start + track.length) list.scrollBy(LIST.item); },
      drag: (_x, y) => { list.scrollTo(scrollFromThumb(track, thumb.length, list.total(), view, y - (thumb.length >> 1))); },
    });
  }

  #right(button: number): void { if (button === 2) this.controller.run('back'); }
}
