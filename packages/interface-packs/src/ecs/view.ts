import type { KeyBarEntry, KeyInput, Origin, PackContext, PackView, PageRow, PointerInput, Rect, SceneRegion } from '@aptio/contracts';
import type { Painter, Picture } from '@aptio/renderer';
import { BitmapFont, DoubleClick, PictureCache, Scene, SetupController, cutText, formatNumber, plainText, scrollFromThumb, scrollThumb, wrapText } from '@aptio/renderer';
import type { TseStrings } from '../ami-text/strings.ts';
import { readTseStrings } from '../ami-text/strings.ts';
import { setupFont } from '../ami-text/view.ts';
import { Dialogs } from '../shared/dialogs.ts';

/** First part of the GUID of each picture file, in the order of AMITSE's list (5D470h in the Z77H2-A2X 1.1.01). */
const PICTURE = {
  background: 'EFCB2FDB', field: '7910DF5C', fieldFocus: '2F8C80C0', up: 'B1EC3DC3', down: '65C26C2F', thumb: '8A50DBD6', track: '02EEB56B',
  buttonFocus: '9D6F76BA', button: 'C695B977', arrow: '058A1D11', header: '4BAB9B05',
} as const;
/** At rest and open, for each tab. */
const TABS: { name: RegExp; pictures: [string, string] }[] = [
  { name: /^main$/i, pictures: ['1EC5681C', '701FCBF6'] }, { name: /^advanced$/i, pictures: ['B0F3DCBF', '7439A739'] },
  { name: /^chipset$/i, pictures: ['5760F4FA', '1542CE85'] }, { name: /^m\.?i\.?b/i, pictures: ['860C2047', '7FDF203A'] },
  { name: /^boot$/i, pictures: ['53F448A1', '480EA7D3'] }, { name: /^security$/i, pictures: ['6B738DF0', '31496264'] },
  { name: /exit$/i, pictures: ['C0C2513F', 'C6958F8F'] },
];
const LINE = 19;
/**
 * AMI's grid of 8x19 cells. The arrangement is that of photos of a Z77H2-A2X and a Z77H2-AX (800x600), widened to
 * the 1024x768 pictures of this version.
 */
const AT = {
  tabs: { x: 36, y: 38, width: 136, label: 38 }, list: { x: 20, y: 114, height: 627, bar: 398 }, field: { x: 430, width: 250 }, scroll: { x: 688, width: 16 },
  help: { x: 720, y: 114, width: 290, height: 640, separator: 310 },
} as const;
const COLOUR = {
  white: 0xffffffff, setting: 0xff40dc40, link: 0xffffff55, grayed: 0xff808080, bar: 0xff2e9b6e, black: 0xff000000, dialog: 0xff16232e,
} as const;
const LOOK: Origin = { tag: 'inferred', rule: 'ecs-look-from-photos-of-an-earlier-version' };
const DAYS = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
const two = (n: unknown): string => String(Number(n ?? 0)).padStart(2, '0');

/** ECS's setup on AMI's graphical browser (docs/pack-ecs.md). */
export class EcsView implements PackView {
  readonly #ctx: PackContext;
  readonly #scene: Scene;
  readonly #font: BitmapFont;
  readonly #pictures: PictureCache;
  readonly #files: ReadonlyMap<string, string>;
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
    this.#pictures = new PictureCache(ctx.canvasKit, ctx.resources);
    this.#files = new Map(ctx.resources.pictures.flatMap((p) => (p.origin.moduleGuid ? [[p.origin.moduleGuid.slice(0, 8), p.id] as const] : [])));
    this.#language = ctx.session.language;
    this.#strings = readTseStrings(ctx.session.model, this.#language);
    this.controller = new SetupController(ctx, {
      keyMap: this.#strings.keyMap,
      viewport: AT.list.height,
      rowHeight: (row) => LINE * this.#lines(row).length,
      popupViewport: 14,
      texts: { ...this.#strings.texts, helpText: this.#strings.helpText },
    });
    this.#dialogs = new Dialogs({
      font: this.#font, baseline: this.#font.ascent, line: LINE, measure: (t) => this.#font.width(t),
      back: COLOUR.dialog, text: COLOUR.white, frame: COLOUR.white, accent: COLOUR.link, grayed: COLOUR.grayed,
      selected: COLOUR.bar, selectedText: COLOUR.white, editText: COLOUR.white, editFill: COLOUR.black,
      item: LINE + 2, scale: 1024 / 1920, origin: LOOK,
      button: (p, r, label, focused) => {
        p.picture(this.#picture(focused ? PICTURE.buttonFocus : PICTURE.button), r.x, r.y, { width: r.width, height: r.height });
        this.#centre(p, label, r, focused ? COLOUR.white : COLOUR.black);
      },
    }, ctx.size);
    this.#unsubscribe = ctx.hardware.subscribe(ctx.requestRedraw);
  }

  draw(canvas: unknown, timeMs: number): void {
    if (this.#ctx.session.language !== this.#language) {
      this.#language = this.#ctx.session.language;
      this.#strings = readTseStrings(this.#ctx.session.model, this.#language);
      Object.assign(this.controller.texts, this.#strings.texts, { helpText: this.#strings.helpText });
    }
    this.#scene.frame(canvas, timeMs, (p) => {
      p.clear(COLOUR.black);
      p.picture(this.#picture(PICTURE.background), 0, 0);
      p.picture(this.#picture(PICTURE.header), 0, 0);
      p.region({ id: 'screen', role: 'picture', rect: { x: 0, y: 0, ...this.#ctx.size }, origin: LOOK }, { click: (b) => this.#right(b) });
      this.#tabs(p);
      this.#list(p);
      this.#help(p);
      if (this.controller.overlay) this.#dialogs.draw(p, this.controller.overlay, this.controller);
    });
  }

  pointer(input: PointerInput): void { this.#scene.pointer(input); }
  key(input: KeyInput): boolean { return this.controller.key(input); }
  keyBar(): KeyBarEntry[] { return this.#strings.legendKeys; }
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

  #picture(file: string): Picture | null {
    const id = this.#files.get(file);
    return id === undefined ? null : this.#pictures.get(id);
  }

  #write(p: Painter, text: string, x: number, top: number, colour: number, width = 1024): void {
    p.text(this.#font, cutText(text, this.#font, width), x, top + this.#font.ascent, colour);
  }

  #centre(p: Painter, text: string, r: Rect, colour: number): void {
    const shown = cutText(text, this.#font, r.width);
    this.#write(p, shown, r.x + ((r.width - this.#font.width(shown)) >> 1), r.y + ((r.height - LINE) >> 1), colour);
  }

  #english(formSetId: string, formId: number, title: string): string {
    const { model } = this.#ctx.session;
    const set = model.formSets.find((f) => f.id === formSetId);
    const table = model.stringTables.find((t) => t.id === set?.stringTableId);
    const language = Object.keys(table?.languages ?? {}).find((l) => /^en(-|$)/i.test(l));
    const id = set?.forms.find((f) => f.formId === formId)?.titleId;
    return ((language && id !== undefined ? table?.languages[language]?.[id] : undefined) ?? title).trim();
  }

  #tabs(p: Painter): void {
    const c = this.controller;
    const t = AT.tabs;
    c.tabs.forEach((tab, i) => {
      const x = t.x + i * t.width;
      const active = i === c.tabBar.index;
      const own = TABS.find((o) => o.name.test(this.#english(tab.formSetId, tab.formId, tab.title)));
      p.picture(this.#picture(own?.pictures[active ? 1 : 0] ?? ''), x, t.y);
      const title = plainText(tab.title).trim();
      this.#centre(p, title, { x, y: t.y + t.label, width: t.width, height: LINE }, active ? COLOUR.white : COLOUR.grayed);
      p.region({ id: `tab:${i}`, role: 'tab', rect: { x, y: t.y, width: t.width, height: 57 }, label: title, origin: tab.origin, focused: active }, {
        click: (b) => { if (b === 0) c.selectTab(i); else this.#right(b); }, cursor: 'pointer',
      });
    });
  }

  #help(p: Painter): void {
    const h = AT.help;
    p.frame(h, COLOUR.white);
    const text = plainText(this.controller.focused?.help ?? '').replaceAll('\r', '').trimEnd();
    wrapText(text, this.#font, h.width - 16).slice(0, Math.trunc((h.separator - 8) / LINE)).forEach((l, i) => this.#write(p, l.text, h.x + 8, h.y + 5 + i * LINE, COLOUR.white));
    p.rect({ x: h.x + 8, y: h.y + h.separator, width: h.width - 16, height: 1 }, COLOUR.white);
    const legend = this.#strings.mouseLegends[0]?.text ?? this.#strings.legend.join('\n');
    legend.split('\n').forEach((l, i) => this.#write(p, l, h.x + 8, h.y + h.separator + 10 + i * LINE, COLOUR.white, h.width - 12));
    p.region({ id: 'help', role: 'help', rect: h, label: text }, { click: (b) => this.#right(b) });
  }

  #lines(row: PageRow): string[] {
    const room = row.kind === 'subtitle' || row.kind === 'text' ? AT.field.x + AT.field.width - AT.list.x : AT.list.bar;
    return wrapText(plainText(row.prompt), this.#font, row.kind === 'text' && row.valueText !== '' ? AT.list.bar : room).map((l) => l.text);
  }

  #list(p: Painter): void {
    const c = this.controller;
    const { list, field, scroll } = AT;
    const area = { x: list.x, y: list.y, width: field.x + field.width - list.x, height: list.height };
    p.region({ id: 'menu', role: 'region', rect: area, label: plainText(c.page?.title ?? '') }, {
      wheel: (d) => { c.list.scrollBy(Math.sign(d) * 3 * LINE); }, click: (b) => this.#right(b),
    });
    p.clip(area, () => {
      for (const { index, top } of c.list.visible()) {
        const row = c.rows[index];
        if (row) this.#row(p, row, index, list.y + top);
      }
    });
    if (c.list.total() <= list.height) return;
    const bar = { x: scroll.x, y: list.y, width: scroll.width, height: list.height };
    p.tile(this.#picture(PICTURE.track), bar);
    p.picture(this.#picture(PICTURE.up), bar.x, bar.y);
    p.picture(this.#picture(PICTURE.down), bar.x, bar.y + bar.height - LINE);
    const track = { start: bar.y + LINE, length: bar.height - 2 * LINE };
    const thumb = scrollThumb(track, c.list.total(), list.height, c.list.scroll, LINE);
    p.picture(this.#picture(PICTURE.thumb), bar.x, thumb.start, { width: bar.width, height: thumb.length });
    p.region({ id: 'scroll-bar', role: 'region', rect: bar, label: 'Scroll bar', origin: LOOK }, {
      press: (_b, _x, y) => { if (y < track.start) c.list.scrollBy(-LINE); else if (y >= track.start + track.length) c.list.scrollBy(LINE); },
      drag: (_x, y) => { c.list.scrollTo(scrollFromThumb(track, thumb.length, c.list.total(), list.height, y - (thumb.length >> 1))); },
    });
  }

  #row(p: Painter, row: PageRow, index: number, top: number): void {
    const c = this.controller;
    const { list, field } = AT;
    const plain = row.kind === 'text' || row.kind === 'subtitle';
    const link = row.kind === 'ref' || row.kind === 'action' || row.kind === 'resetButton';
    const focused = index === c.list.index && row.selectable;
    const act = {
      click: (b: number): void => {
        if (b !== 0) { this.#right(b); return; }
        if (!row.selectable) return;
        c.focus(index);
        if (this.#clicks.hit(row.key)) c.activate(row);
      },
    };
    const lines = this.#lines(row);
    const height = LINE * lines.length;
    const icon = link ? this.#picture(PICTURE.arrow) : null;
    const from = list.x + (icon ? 24 : 0);
    if (focused) p.rect({ x: from, y: top, width: list.x + list.bar - from, height }, COLOUR.bar);
    p.picture(icon, list.x, top);
    p.region({ id: `row:${row.key}`, role: 'row', rect: { x: list.x, y: top, width: field.x + field.width - list.x, height }, label: plainText(row.prompt).trim(), rowKey: row.key, origin: row.origin, focused }, act);
    const colour = focused || plain ? COLOUR.white : row.grayed ? COLOUR.grayed : link ? COLOUR.link : COLOUR.setting;
    lines.forEach((l, i) => this.#write(p, l, from + 2, top + i * LINE, colour));
    if (link) return;
    const value = this.#value(row);
    if (plain && value === '') return;
    const o = c.overlay;
    const entry = o?.kind === 'number' && o.row.key === row.key ? o.input.text : null;
    const rect = { x: field.x, y: top, width: field.width, height: LINE };
    if (plain) this.#write(p, value, field.x, top, COLOUR.white, field.width);
    else {
      p.picture(this.#picture(focused ? PICTURE.fieldFocus : PICTURE.field), rect.x, rect.y + 1, { width: rect.width, height: LINE - 2 });
      this.#centre(p, entry ?? value, rect, focused ? COLOUR.white : row.grayed ? COLOUR.grayed : COLOUR.black);
    }
    p.region({ id: `value:${row.key}`, role: 'value', rect, label: entry ?? value, rowKey: row.key, origin: row.valueOrigin }, plain ? act : {
      click: (b) => { if (b === 0 && row.selectable) { c.focus(index); c.activate(row); } else this.#right(b); }, cursor: 'pointer',
    });
    if (row.valueOrigin.tag === 'simulated' || row.kind === 'date' || row.kind === 'time') p.mask(rect);
  }

  #value(row: PageRow): string {
    const v = row.value;
    const c = this.controller;
    if ((row.kind === 'date' || row.kind === 'time') && Array.isArray(v) && v.length >= 3) {
      const parts = row.key === c.focused?.key && c.dateTime ? c.dateTime.parts : v;
      if (row.kind === 'time') return parts.slice(0, 3).map(two).join(':');
      const day = new Date(Date.UTC(Number(parts[0]), Number(parts[1]) - 1, Number(parts[2]))).getUTCDay();
      return `${this.#strings.weekdays[day] ?? DAYS[day]} ${two(parts[1])}/${two(parts[2])}/${String(parts[0]).padStart(4, '0')}`;
    }
    if (row.kind === 'checkbox' && typeof v === 'boolean') return v ? this.#strings.enabled : this.#strings.disabled;
    if (row.kind === 'numeric' && row.valueText === '' && typeof v === 'number') return formatNumber(v, row.question?.radix ?? 'dec');
    return plainText(row.valueText).replaceAll('\n', ' ');
  }

  #right(button: number): void { if (button === 2) this.controller.run('back'); }
}
