import type { HostRequest, KeyInput, Origin, PackContext, PackView, PageRow, PointerInput, Rect } from '@aptio/contracts';
import type { FontLibrary, Painter, Picture, SetupTexts } from '@aptio/renderer';
import { BitmapFont, DoubleClick, PictureCache, Scene, SetupController, consoleFontData, cutText, formatNumber, plainText, scrollFromThumb, scrollThumb, wrapText } from '@aptio/renderer';
import type { TseStrings } from '../ami-text/strings.ts';
import { readTseStrings } from '../ami-text/strings.ts';
import type { WindowActions } from '../gigabyte-windows/window.ts';
import { HiddenSettings } from '../msi-click5/fans.ts';
import { Dialogs } from '../shared/dialogs.ts';
import { SetupExtras } from '../shared/extras.ts';
import type { AsrockTarget } from './easy.ts';
import { AsrockEasy } from './easy.ts';
import type { RowFont } from './profile.ts';
import { COLOUR, INFERRED, inPictureOrder, KEY_MAP, NOT_DRAWN, Style, isSeparator, openFonts, splitHelp, textParts } from './profile.ts';

const AMITSE = 'B1DA0ADF-4F77-4070-A88E-BFFE1C60529A';
/** AMI's stock "Chipset" form set. */
const CHIPSET = 'ADFE34C8-9AE1-4F8F-BE13-CF96A2CB2C5B';
const DAYS = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
const two = (n: number | undefined): string => String(n ?? 0).padStart(2, '0');
const notDrawn = (what: string): HostRequest => ({ type: 'blocked-function', name: what, reason: 'not-drawn' });
interface Usable { style: Style; font: RowFont; small: RowFont; library: FontLibrary; sized(size: number): RowFont | null }

/** Advanced Mode of ASRock's setup, placed by the style table in AMITSE (docs/pack-asrock.md). */
export class AsrockView implements PackView {
  readonly #ctx: PackContext;
  readonly #scene: Scene;
  readonly #use: Usable | null;
  readonly #pictures: PictureCache;
  readonly #byModule: ReadonlyMap<string, string>;
  readonly #dialogs: Dialogs | null;
  readonly #plain: BitmapFont;
  readonly #clicks = new DoubleClick();
  /** Plain and grayed text; dark on boards with a light page. */
  readonly #ink: number;
  readonly #dim: number;
  readonly #unsubscribe: () => void;
  readonly controller: SetupController;
  readonly #extras: SetupExtras;
  readonly #easy: AsrockEasy | null;
  easyMode = false;
  #strings: TseStrings;
  #language: string;
  /** Lines the help text is moved up, for the row it belongs to. */
  #helpAt = { key: '', line: 0 };

  constructor(ctx: PackContext) {
    this.#ctx = ctx;
    this.#scene = new Scene(ctx.canvasKit, ctx.requestRedraw);
    this.#plain = new BitmapFont(ctx.canvasKit, consoleFontData());
    this.#pictures = new PictureCache(ctx.canvasKit, ctx.resources);
    this.#byModule = new Map(ctx.resources.pictures.flatMap((p) => (p.origin.moduleGuid ? [[p.origin.moduleGuid, p.id] as const] : [])));
    const style = Style.read(ctx.resources, ctx.size);
    this.#ink = style?.number('colour.text', COLOUR.text) ?? COLOUR.text;
    this.#dim = style?.number('colour.grayed', COLOUR.grayed) ?? COLOUR.grayed;
    const open = style ? openFonts(ctx.canvasKit, ctx.resources, style.measured.font, style.measured.small) : null;
    this.#use = style && open ? { style, ...open } : null;
    this.#dialogs = this.#use ? new Dialogs(this.#theme(this.#use), ctx.size) : null;
    this.#language = ctx.session.language;
    this.#strings = readTseStrings(ctx.session.model, this.#language);
    this.#extras = new SetupExtras(ctx, () => this.controller);
    this.controller = new SetupController(ctx, {
      pageFilter: this.#extras.pageFilter, onActivate: this.#extras.activate,
      keyMap: KEY_MAP,
      viewport: style ? style.number('list.height') - 2 * style.measured.listTop : 700,
      // The style table has pictures for eight tabs; the ninth menu, "Chipset" (Z97), is not among the board's tabs.
      tabFilter: (tabs) => inPictureOrder(tabs.length > 8 ? tabs.filter((t) => !t.formSetId.includes(CHIPSET)) : tabs),
      rowHeight: (row) => this.#height(row),
      popupViewport: 14,
      texts: this.#strings.texts,
    });
    this.#easy = this.#use && this.#text(/^Easy Mode\(F6\)$/) ? this.#makeEasy(this.#use) : null;
    this.#unsubscribe = ctx.hardware.subscribe(ctx.requestRedraw);
  }

  #makeEasy(u: Usable): AsrockEasy {
    const ctx = this.#ctx;
    const settings = new HiddenSettings(ctx.session);
    const focus = this.#focus(u.style);
    const actions: WindowActions = {
      set: (row, value) => {
        const r = ctx.session.setValue(row.key, value as never);
        if (!r.ok) this.controller.refuse(r.reason);
        else if (r.warning) this.controller.warn(r.warning);
        this.controller.refresh();
      },
      close: () => this.controller.confirmExit(),
      redraw: () => ctx.requestRedraw(),
    };
    const named = (re: RegExp): boolean => ctx.session.model.formSets.some((set) => {
      const languages = ctx.session.model.stringTables.find((t) => t.id === set.stringTableId)?.languages ?? {};
      const en = languages[Object.keys(languages).find((l) => /^en/i.test(l)) ?? ''] ?? {};
      return set.forms.some((f) => f.items.some((i) => i.kind === 'ref' && re.test(plainText(en[i.promptId] ?? '').trim())));
    });
    const tools = ([['instant', /^instant flash$/i, 'Instant Flash'], ['internet', /^internet flash/i, 'Internet Flash'], ['tuning', /^fan-tastic/i, 'FAN-Tastic Tuning']] as const)
      .filter(([, re]) => named(re)).map(([target, , label]) => ({ target, label }));
    // Boards before the 200 series have a page of their own for this mode, with the maker's name on it.
    const own = ctx.size.width === 1024 && !this.#named('D5BF') ? this.#named('67F7') : null;
    return new AsrockEasy({
      session: ctx.session, hardware: ctx.hardware, size: ctx.size, settings, tools,
      board: ctx.identity.board.value ?? '-', version: ctx.identity.biosVersion.value ?? '-',
      font: (n) => { const f = u.sized(n); return f && { font: f.font, baseline: f.baseline, line: f.line, measure: (t) => f.font.width(t) }; },
      lift: (n) => Math.round(n * 0.875),
      later: this.#text(/^Power setting/) !== null, named: (name) => this.#named(name), heading: focus.text, bar: focus.bar,
      background: (p) => {
        p.picture(own ?? this.#picture(u.style, 'background'), 0, 0);
        const logo = own ? null : this.#picture(u.style, 'logo');
        if (logo) p.picture(logo, u.style.measured.logo.x, u.style.measured.logo.y);
      },
      go: (target) => this.#go(target),
    }, actions);
  }

  #go(target: AsrockTarget): void {
    const leave = (re: RegExp): void => { if (this.#extras.openNamed(re) || this.#extras.goToRow(re)) this.easyMode = false; };
    switch (target) {
      case 'help': this.controller.run('help'); break;
      case 'defaults': this.controller.run('optimized-defaults'); break;
      case 'save': this.controller.run('save-exit'); break;
      case 'discard': this.controller.run('previous-values'); break;
      case 'language': this.#extras.chooseLanguage('System Language'); break;
      case 'advanced': this.easyMode = false; break;
      case 'instant': leave(/^instant flash$/i); break;
      case 'internet': leave(/^internet flash/i); break;
      case 'tuning': leave(/^fan-tastic/i); break;
    }
    this.#ctx.requestRedraw();
  }

  #toEasy(): void {
    if (!this.#easy) { this.#ctx.request(notDrawn('Easy Mode')); return; }
    this.easyMode = !this.easyMode;
    this.#ctx.requestRedraw();
  }

  // ----- PackView

  draw(canvas: unknown, timeMs: number): void {
    if (this.#ctx.session.language !== this.#language) {
      this.#language = this.#ctx.session.language;
      this.#strings = readTseStrings(this.#ctx.session.model, this.#language);
      Object.assign(this.controller.texts, this.#strings.texts satisfies Partial<SetupTexts>);
    }
    this.#scene.frame(canvas, timeMs, (p) => {
      p.clear(0xff000000);
      const u = this.#use;
      if (!u) {
        p.text(this.#plain, 'The page layout could not be read from this file.', 20, 40, 0xffffffff);
        p.region({ id: 'no-layout', role: 'region', rect: { x: 0, y: 0, ...this.#ctx.size }, label: 'No page layout in the file' });
        return;
      }
      if (this.easyMode && this.#easy) this.#easy.draw(p, timeMs);
      else {
        this.#frame(p, u);
        this.#tabs(p, u);
        this.#crumb(p, u);
        this.#list(p, u);
        this.#help(p, u);
      }
      if (this.controller.overlay) this.#dialogs?.draw(p, this.controller.overlay, this.controller);
    });
  }

  pointer(input: PointerInput): void { this.#scene.pointer(input); }

  key(input: KeyInput): boolean {
    if (!this.controller.overlay && !input.ctrl && !input.alt && !input.shift) {
      // "Press F5 to add/remove your favorite items."
      if (input.key === 'F6' && this.#easy) { this.#toEasy(); return true; }
      if (this.easyMode && this.#easy && !/^F\d+$/.test(input.key)) return this.#easy.key(input) || true;
      if (input.key === 'F5') { if (!this.easyMode) this.#extras.toggleFavourite(); return true; }
      const other = NOT_DRAWN[input.key];
      if (other !== undefined) { this.#ctx.request(notDrawn(other)); return true; }
      if (input.key === 'F4' && this.#text(/^Search\(F4\)$/)) { this.controller.run('search'); return true; }
    }
    return this.controller.key(input);
  }

  regions(): ReturnType<Scene['regions']> { return this.#scene.regions(); }
  masks(): Rect[] { return this.#scene.masks(); }
  cursor(): 'default' | 'pointer' | 'text' | 'none' { return this.#scene.cursor(); }

  dispose(): void {
    this.#unsubscribe();
    this.controller.dispose();
    this.#scene.dispose();
    this.#plain.dispose();
    this.#pictures.dispose();
    this.#use?.library.dispose();
  }

  // ----- helpers

  #theme({ style, font }: Usable): ConstructorParameters<typeof Dialogs>[0] {
    return {
      font: font.font, baseline: font.baseline + 3, line: font.line, measure: (t) => font.font.width(t),
      back: 0xff101010, text: COLOUR.text, frame: 0xff808080, accent: this.#focus(style).text, grayed: COLOUR.grayed,
      selected: this.#focus(style).bar, selectedText: this.#focus(style).text, editText: COLOUR.text, editFill: COLOUR.reading,
      item: style.number('row.highlightHeight'), scale: this.#ctx.size.width / 1920, origin: INFERRED.dialog,
    };
  }

  #focus(s: Style): { bar: number; text: number } {
    return { bar: s.number('colour.focusBar', COLOUR.focusBar), text: s.number('colour.focusText', COLOUR.focusText) };
  }

  #picture(s: Style, name: string): Picture | null {
    const id = this.#byModule.get(s.guid(name) ?? '');
    return id === undefined ? null : this.#pictures.get(id);
  }

  /** A text of the setup browser in the chosen language, found by its English wording. */
  #text(english: RegExp): { text: string; origin: Origin } | null {
    for (const table of this.#ctx.session.model.stringTables) {
      if (!table.moduleId.toUpperCase().startsWith(AMITSE)) continue;
      const name = Object.keys(table.languages).find((l) => /^en/i.test(l));
      for (const [id, text] of Object.entries((name ? table.languages[name] : undefined) ?? {})) {
        if (english.test(text)) return { text: table.languages[this.#language]?.[Number(id)] || text, origin: table.origin };
      }
    }
    return null;
  }

  /** Writes a line with its top at `top`, cut to `width`. */
  #write(p: Painter, f: RowFont, text: string, x: number, top: number, width: number, colour: number): void {
    p.text(f.font, cutText(text, f.font, width), x, top + f.baseline, colour);
  }
  #centre(p: Painter, f: RowFont, text: string, r: Rect, colour: number, down = 0): void {
    const shown = cutText(text, f.font, r.width - 8);
    p.text(f.font, shown, r.x + Math.trunc((r.width - f.font.width(shown)) / 2), r.y + Math.trunc((r.height - f.size) / 2) + f.baseline + down, colour);
  }

  // ----- fixed parts

  #frame(p: Painter, u: Usable): void {
    const { style: s, font: f } = u;
    const { size } = this.#ctx;
    const m = s.measured;
    p.picture(this.#picture(s, 'background'), 0, 0);
    p.region({ id: 'screen', role: 'picture', rect: { x: 0, y: 0, ...size }, origin: s.origin }, { click: (button) => this.#right(button) });
    const footer = this.#picture(s, 'footer');
    if (footer) p.picture(footer, 0, size.height - footer.height);
    for (const [name, at] of [['logo', m.logo], ['logo.mode', m.mode]] as const) {
      const logo = this.#picture(s, name);
      if (!logo) continue;
      p.picture(logo, at.x, at.y);
      p.region({ id: name, role: 'picture', rect: { ...at, width: logo.width, height: logo.height }, origin: s.origin });
    }
    const button = (id: string, picture: string, rect: Rect, label: string, origin: Origin, run: () => void): void => {
      const drawn = this.#picture(s, p.hovered(id) ? `${picture}.focus` : picture);
      if (drawn) p.picture(drawn, rect.x, rect.y, { width: rect.width, height: rect.height });
      this.#centre(p, f, label, rect, COLOUR.button);
      p.region({ id, role: 'button', rect, label, origin }, { click: (b) => { if (b === 0) run(); }, cursor: 'pointer' });
    };
    const language = this.#text(/^English$/);
    if (language) button('language', 'language', s.rect('language'), language.text, language.origin, () => this.#extras.chooseLanguage('System Language'));
    const now = new Date(this.#ctx.hardware.get().clockMs);
    const day = this.#strings.weekdays[now.getUTCDay()] ?? DAYS[now.getUTCDay()];
    const date = `${day} ${two(now.getUTCMonth() + 1)}/${two(now.getUTCDate())}/${now.getUTCFullYear()}, ${two(now.getUTCHours())}:${two(now.getUTCMinutes())}:${two(now.getUTCSeconds())}`;
    button('clock', 'date', s.rect('date'), date, { tag: 'simulated' }, () => this.#extras.setClock('Date & Time'));
    p.mask(s.rect('date'));

    if (this.#pictureButtons(p, u)) return;
    // Words from the image, places from the manual's screens.
    const plain = (id: string, find: RegExp, rect: Rect, colour: number, run: () => void): void => {
      const text = this.#text(find);
      if (!text) return;
      p.gradient(rect, id === 'easy-mode' ? [{ at: 0, argb: 0xff4a5055 }, { at: 1, argb: 0xff14181c }] : [{ at: 0, argb: 0xc0101418 }, { at: 1, argb: 0xc0101418 }]);
      p.frame(rect, id === 'easy-mode' ? 0xff5a6266 : 0xff808080);
      this.#centre(p, id === 'search' ? f : u.small, text.text, rect, colour);
      p.region({ id, role: 'button', rect, label: text.text, origin: INFERRED.button }, { click: (b) => { if (b === 0) run(); }, cursor: 'pointer' });
    };
    plain('easy-mode', /^Easy Mode\(F6\)$/, m.easyMode, 0xffb4b4b4, () => this.#toEasy());
    if (this.#text(/^Search\(F4\)$/)) plain('search', /^Search\(F4\)$/, m.search, COLOUR.button, () => this.controller.run('search'));
    else if (s.number('tabs.y') + s.number('tabs.height') <= m.favorite.y) plain('favorite', /^My Favorite$/, m.favorite, 0xffb4b4b4, () => this.#favorite());
  }

  #favorite(): void { if (!this.#extras.openFavourites()) this.#ctx.request(notDrawn('My Favorite')); }

  /** A picture by the first eight digits of its name. */
  #named(name: string): Picture | null {
    for (const [guid, id] of this.#byModule) if (guid.startsWith(name)) return this.#pictures.get(id);
    return null;
  }

  #hanging(s: Style): boolean { return this.#named(s.buttons.favorite)?.width === s.buttons.hanging.width; }

  /** False when the board has its buttons where MEASURED says. */
  #pictureButtons(p: Painter, { style: s, small }: Usable): boolean {
    const n = s.buttons;
    const favorite = this.#named(n.favorite);
    const easy = this.#text(/^Easy Mode\(F6\)$/) ? this.#named(n.easy) : null;
    if (!favorite) return false;
    const draw = (id: string, picture: Picture, hover: string, find: RegExp, x: number, y: number, colour: number, dx: number, dy: number): void => {
      const text = this.#text(find);
      if (!text) return;
      const rect = { x, y, width: picture.width, height: picture.height };
      p.picture(p.hovered(id) ? this.#named(hover) ?? picture : picture, x, y);
      this.#centre(p, small, text.text, { ...rect, x: x + dx }, colour, dy);
      p.region({ id, role: 'button', rect, label: text.text, origin: INFERRED.button }, { click: (b) => { if (b !== 0) return; if (id === 'favorite') this.#favorite(); else this.#toEasy(); }, cursor: 'pointer' });
    };
    if (this.#hanging(s)) {
      const h = n.hanging;
      const colour = s.number('colour.focusText', COLOUR.focusText) === COLOUR.focusText ? COLOUR.button : 0xff000000;
      const x = easy ? h.favorite : h.alone;
      p.picture(this.#named(n.star), x + h.star, h.y);
      draw('favorite', favorite, n.favoriteHover, /^My Favorite$/, x, h.y, colour, 0, -3);
      if (easy) draw('easy-mode', easy, n.easyHover, /^Easy Mode\(F6\)$/, h.easy, h.y, colour, 0, -3);
      return true;
    }
    const r = n.row;
    const core = /^5\.(\d+)/.exec(this.#ctx.identity.coreVersion.value ?? '');
    if (favorite.width !== r.width || !easy || !core || Number(core[1]) > 13) return false;
    // The buttons without a slanted end are higher and stand a little further left.
    const right = r.right - (favorite.height > (r.width === 295 ? 48 : 40) ? 14 : 0);
    const star = this.#named(n.star);
    const y = Math.max(r.y, s.number('tabs.y') + s.number('tabs.height') + 6);
    draw('easy-mode', easy, n.easyHover, /^Easy Mode\(F6\)$/, right - easy.width, y, COLOUR.field, 0, 0);
    draw('favorite', favorite, n.favoriteHover, /^My Favorite$/, right - easy.width - favorite.width, y, COLOUR.field, star ? star.width >> 1 : 0, 0);
    p.picture(star, right - easy.width - favorite.width + r.starX, y + r.starY);
    return true;
  }

  #tabs(p: Painter, { style: s, font: f }: Usable): void {
    const down = s.number('tabs.y') >= 60 ? s.buttons.hanging.text - 3 : -3;
    const c = this.controller;
    const bar = s.rect('tabs');
    let { x } = bar;
    c.tabs.forEach((tab, i) => {
      const id = `tab:${i}`;
      const active = i === c.tabBar.index;
      const state = active ? '.active' : p.hovered(id) ? '.hover' : '';
      const back = this.#picture(s, `tab:${i}${state}`);
      const width = back?.width ?? Math.trunc(bar.width / Math.max(1, c.tabs.length));
      const r = { x, y: bar.y, width, height: bar.height };
      if (back) p.picture(back, r.x, r.y);
      const hover = s.number('colour.tabHover', this.#focus(s).text);
      const colour = active ? s.number('colour.tabActive', hover) : state ? hover : s.number('colour.tabText', this.#ink);
      const title = plainText(tab.title).trim();
      const icon = this.#picture(s, `tabIcon:${i}${state}`);
      const used = f.font.width(title) + (icon ? icon.width + 3 : 0);
      let at = r.x + Math.trunc((width - used) / 2);
      if (icon) {
        p.picture(icon, at, r.y + Math.trunc((bar.height - icon.height) / 2) + down);
        at += icon.width + 3;
      }
      this.#write(p, f, title, at, r.y + Math.trunc((bar.height - f.size) / 2) + down, width, colour);
      p.region({ id, role: 'tab', rect: r, label: title, origin: tab.origin, focused: active }, {
        click: (button) => { if (button === 0) c.selectTab(i); else this.#right(button); }, cursor: 'pointer',
      });
      x += width;
    });
  }

  #crumb(p: Painter, { style: s, font: f }: Usable): void {
    const c = this.controller;
    if (c.depth === 0) return;
    const m = s.measured;
    const left = s.number('list.x') + s.number('list.inset');
    const arrow = this.#picture(s, p.hovered('back') ? 'back.focus' : 'back');
    const at = { x: left + (this.#ctx.size.width === 1024 ? 0 : 16), y: m.crumbY };
    const rect = { ...at, width: arrow?.width ?? 0, height: arrow?.height ?? 0 };
    if (arrow) {
      p.picture(arrow, at.x, at.y);
      p.region({ id: 'back', role: 'button', rect, label: 'Back', origin: s.origin }, { click: () => c.run('back'), cursor: 'pointer' });
    }
    const path = [plainText(c.tabs[c.tabBar.index]?.title ?? '').trim(), plainText(c.page?.title ?? '').trim()].filter((t) => t !== '').join('\\');
    const room = m.favorite.x - at.x - m.crumbText - 20;
    this.#write(p, f, path, at.x + m.crumbText, at.y + Math.trunc((rect.height - f.size) / 2), room, this.#ink);
    p.region({ id: 'path', role: 'text', rect: { x: at.x + m.crumbText, y: at.y, width: room, height: Math.max(rect.height, f.size) }, label: path });
  }

  #help(p: Painter, { style: s, font: f }: Usable): void {
    const rect = s.rect('help');
    p.picture(this.#picture(s, 'help'), s.number('help.pictureX', rect.x), s.number('help.pictureY', rect.y));
    const title = this.#text(/^Description$/);
    if (title) this.#write(p, f, title.text, s.number('help.textX'), s.number('help.titleY') + 3, rect.width, this.#ink);
    const { text } = splitHelp(this.controller.focused?.help ?? '');
    const x = s.number('qr.textX');
    const top = s.number('help.textY');
    // On Z890 the code stands beside the text, without a line of its own.
    const beside = s.number('qr.textY') <= top;
    const last = beside ? rect.y + rect.height : s.number('qr.textY');
    const wide = s.number(beside ? 'qr.textWidth' : 'help.textWidth');
    const key = this.controller.focused?.key ?? '';
    if (this.#helpAt.key !== key) this.#helpAt = { key, line: 0 };
    const view = Math.max(1, Math.trunc((last - top) / f.line));
    const bar = s.measured.scrollBar.width;
    let lines = wrapText(plainText(text).trimEnd(), f.font, wide);
    const scrolls = lines.length > view;
    if (scrolls) lines = wrapText(plainText(text).trimEnd(), f.font, wide - bar - 8);
    const most = Math.max(0, lines.length - view);
    const first = Math.min(this.#helpAt.line, most);
    lines.slice(first, first + view).forEach((l, i) => p.text(f.font, l.text, x, top + i * f.line + 3 + f.baseline, this.#ink));
    p.region({ id: 'help', role: 'help', rect, label: plainText(text), origin: s.origin }, {
      click: (button) => this.#right(button), wheel: (d) => { this.#helpAt = { key, line: Math.max(0, Math.min(most, first + Math.sign(d))) }; },
    });
    if (scrolls) this.#bar(p, s, { x: x + wide - bar, y: top, width: bar, height: view * f.line }, lines.length, view, first);
    const qr = this.#text(/^Get details via QR code$/);
    if (!qr) return;
    if (!beside) wrapText(qr.text, f.font, s.number('qr.textWidth')).forEach((l, i) => p.text(f.font, l.text, x, last + i * f.line + 3 + f.baseline, this.#ink));
    // The code itself is made by the setup from an address; an outline marks its place.
    const side = 78;
    const at = { x: s.number('qr.x'), y: s.number('qr.y'), width: side, height: side };
    p.frame(at, this.#dim);
    p.region({ id: 'qr', role: 'picture', rect: at, label: 'QR code: not built yet', origin: INFERRED.qr });
  }

  // ----- item list

  #height(row: PageRow): number {
    const s = this.#use?.style;
    if (!s) return 20;
    const plain = s.measured.font + s.measured.line + s.number('row.textGap');
    // An item without a name does not take a place, a blank text line does.
    if (row.kind === 'ref' && plainText(row.prompt).trim() === '') return 0;
    return row.kind === 'subtitle' ? plain : plain + s.number('row.gap');
  }

  #list(p: Painter, u: Usable): void {
    const { style: s } = u;
    const c = this.controller;
    const area = s.rect('list');
    p.region({ id: 'menu', role: 'region', rect: area, label: plainText(c.page?.title ?? ''), origin: s.origin }, {
      wheel: (delta) => { c.list.scrollBy(Math.sign(delta) * 3 * this.#rowStep(s)); }, click: (button) => this.#right(button),
    });
    const top = area.y + s.measured.listTop;
    const view = c.list.options.viewport;
    p.clip({ x: area.x, y: top, width: area.width, height: view }, () => {
      for (const { index, top: at } of c.list.visible()) {
        const row = c.rows[index];
        if (row) this.#row(p, u, row, index, top + at);
      }
    });
    if (c.list.total() > view) this.#scrollBar(p, s, area);
  }

  #rowStep(s: Style): number { return s.measured.font + s.measured.line + s.number('row.textGap'); }

  #row(p: Painter, u: Usable, row: PageRow, index: number, top: number): void {
    const { style: s, font: f } = u;
    const c = this.controller;
    const height = this.#height(row);
    if (height === 0) return;
    const list = s.number('list.x');
    const x = list + s.number('row.textX');
    const bar = { width: s.number('row.highlightWidth'), height: s.number('row.highlightHeight') };
    const field = { x: x + bar.width + s.number('row.fieldGap'), width: s.number('row.fieldWidth') };
    if (isSeparator(row)) {
      p.line(x, top + s.measured.separator, field.x + field.width, top + s.measured.separator, 0xff8c969b);
      p.region({ id: `row:${row.key}`, role: 'row', rect: { x, y: top, width: field.x + field.width - x, height }, label: '', rowKey: row.key, origin: row.origin });
      return;
    }
    const password = row.kind === 'password';
    const link = row.kind === 'ref' || row.kind === 'action' || row.kind === 'resetButton' || password;
    const plain = row.kind === 'text' || row.kind === 'subtitle';
    const box = { x, y: top + (link || plain ? 0 : Math.trunc((height - bar.height) / 2)), width: bar.width + (link || plain ? 0 : 2), height: bar.height };
    const focused = index === c.list.index && row.selectable;
    const focus = this.#focus(s);
    const act = {
      click: (button: number): void => {
        if (button !== 0) { this.#right(button); return; }
        if (!row.selectable) return;
        c.focus(index);
        if (this.#clicks.hit(row.key)) c.activate(row);
      },
    };
    if (focused) p.rect(box, focus.bar);
    const colour = row.grayed || !row.visible ? this.#dim : focused ? focus.text : this.#ink;
    if (!plain) {
      const marker = this.#picture(s, 'marker');
      if (marker) p.picture(marker, list + s.measured.markerX, top + Math.trunc((height - marker.height) / 2));
    }
    const rect = { x, y: top, width: field.x + field.width - x, height };
    p.region({ id: `row:${row.key}`, role: 'row', rect, label: plainText(row.prompt).trim(), rowKey: row.key, origin: row.origin, focused }, act);
    const textTop = box.y + Math.trunc((bar.height - f.size) / 2);
    let from = plain ? x : x + 2;
    if (link) {
      const icon = password ? null : this.#picture(s, this.#iconOf(s, row));
      if (icon) p.picture(icon, x + s.measured.submenuX, box.y + Math.trunc((bar.height - icon.height) / 2));
      if (!password) from = x + s.measured.submenuText;
    }
    const value = this.#value(row);
    this.#parts(p, u, row.prompt, { from, end: x + box.width, top: textTop, box, boxed: !plain && !link, colour });
    if (link || (plain && value === '')) return;
    if (plain) {
      // Rows of two texts: the second starts at column 222, that of the "Target" rows at 184 (manual's screens).
      const own = textParts(row.valueText)[0]?.colour ?? null;
      const at = this.#column(s, f, own === null ? 222 : 184);
      this.#write(p, f, value, at, textTop, list + s.number('list.width') - at, own !== null && colour === this.#ink ? own : colour);
      p.region({ id: `value:${row.key}`, role: 'value', rect: { x: at, y: top, width: f.font.width(value), height }, label: value, rowKey: row.key, origin: row.valueOrigin }, act);
      if (row.valueOrigin.tag === 'simulated') p.mask({ x: at, y: top, width: f.font.width(value), height });
      return;
    }
    this.#field(p, u, row, focused, value, { x: field.x, y: top, width: field.width, height }, act);
  }

  #column(s: Style, f: RowFont, n: number): number { return Math.trunc((n * f.size) / Math.max(1, s.number('text.unit', 8))); }

  /** An item's name. A value in use stands in it at its own column, on a dark box (`ESC {p200#`). */
  #parts(p: Painter, { style: s, font: f }: Usable, text: string, o: { from: number; end: number; top: number; box: Rect; boxed: boolean; colour: number }): void {
    let at = o.from;
    for (const part of textParts(text.replaceAll('\n', ' '))) {
      const colour = part.colour !== null && o.colour === this.#ink ? part.colour : o.colour;
      if (part.x === null) {
        this.#write(p, f, part.text, at, o.top, Math.max(0, o.end - at + (o.boxed ? 0 : 200)), colour);
        at += f.font.width(part.text);
        continue;
      }
      const x = this.#column(s, f, part.x);
      const r = { x, y: o.box.y, width: Math.max(0, o.end - x), height: o.box.height };
      if (o.boxed && part.colour !== null) {
        if (o.colour !== this.#focus(s).text) p.rect(r, COLOUR.reading);
        this.#centre(p, f, part.text.trim(), r, COLOUR.text);
      } else this.#write(p, f, part.text, x, o.top, r.width + 200, colour);
      at = x + f.font.width(part.text);
    }
  }

  #iconOf(s: Style, row: PageRow): string {
    const wanted = splitHelp(row.help).icon;
    return (wanted ? s.rowIcon(wanted) : null) ?? (row.kind !== 'ref' ? 'icon.tool' : this.controller.depth === 0 && this.controller.tabBar.index === this.controller.tabs.length - 1 && this.controller.opensNothing(row) && !/shell/i.test(row.prompt) ? 'icon.exit' : 'icon.submenu');
  }

  #field(p: Painter, { style: s, font: f }: Usable, row: PageRow, focused: boolean, value: string, r: Rect, act: { click(button: number): void }): void {
    const c = this.controller;
    const o = c.overlay;
    const typed = o?.kind === 'number' && o.row.key === row.key ? o.input.text : null;
    // Fields one types in are lighter than fields with a list, and their text sits lower.
    const input = row.kind === 'numeric' || row.kind === 'string' || row.kind === 'password';
    const picture = this.#picture(s, input ? 'field.edit' : focused ? 'field.focus' : 'field');
    const rect = { x: r.x, y: r.y + Math.trunc((r.height - (picture?.height ?? r.height)) / 2), width: picture?.width ?? r.width, height: picture?.height ?? r.height };
    if (picture) p.picture(picture, rect.x, rect.y);
    const colour = row.grayed ? this.#dim : focused ? this.#focus(s).text : COLOUR.field;
    const shown = typed ?? value;
    if (typed !== null) {
      p.rect({ x: rect.x + rect.height / 4, y: rect.y + 5, width: rect.width - rect.height / 2, height: rect.height - 10 }, COLOUR.reading);
      const x = rect.x + Math.round(f.size / 2) + 4;
      p.text(f.font, shown, x, rect.y + Math.trunc((rect.height - f.size) / 2) + f.baseline + 2, colour);
      p.rect({ x: x + f.font.width(shown), y: rect.y + 8, width: 1, height: rect.height - 14 }, COLOUR.text);
    } else this.#centre(p, f, shown, rect, colour, input ? 2 : 0);
    p.region({ id: `value:${row.key}`, role: 'value', rect, label: shown, rowKey: row.key, origin: row.valueOrigin }, {
      click: (button) => { if (button === 0 && row.selectable) { c.focus(c.rows.indexOf(row)); c.activate(row); } else act.click(button); }, cursor: 'pointer',
    });
    if (row.kind === 'date' || row.kind === 'time') p.mask(rect);
  }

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

  #scrollBar(p: Painter, s: Style, area: Rect): void {
    const { list } = this.controller;
    const m = s.measured.scrollBar;
    const x = area.x + s.number('row.textX') + s.number('row.highlightWidth') + s.number('row.fieldGap') + s.number('row.fieldWidth') + m.gap;
    const r = { x, y: area.y + m.top, width: m.width, height: area.height - m.top - m.bottom };
    const view = list.options.viewport;
    const { track, thumb } = this.#bar(p, s, r, list.total(), view, list.scroll);
    p.region({ id: 'scroll-bar', role: 'region', rect: r, label: 'Scroll bar: its look is not read from the file', origin: INFERRED.scrollBar }, {
      press: (_button, _x, y) => { if (y < track.start) list.scrollBy(-this.#rowStep(s)); else if (y >= track.start + track.length) list.scrollBy(this.#rowStep(s)); },
      drag: (_x, y) => { list.scrollTo(scrollFromThumb(track, thumb.length, list.total(), view, y - (thumb.length >> 1))); },
    });
  }

  #bar(p: Painter, s: Style, r: Rect, total: number, view: number, scroll: number): { track: { start: number; length: number }; thumb: { start: number; length: number } } {
    const m = s.measured.scrollBar;
    p.rect(r, 0xb0101820);
    const arrow = (y: number, up: boolean): void => {
      p.rect({ x: r.x + 1, y, width: m.width - 2, height: m.arrow }, 0xff3c3c3c);
      const cx = r.x + (m.width >> 1);
      for (let i = 0; i < 4; i++) p.rect({ x: cx - (up ? i : 3 - i) - 1, y: y + (m.arrow >> 1) - 2 + i, width: 2 * (up ? i : 3 - i) + 2, height: 1 }, this.#ink);
    };
    arrow(r.y, true);
    arrow(r.y + r.height - m.arrow, false);
    const track = { start: r.y + m.arrow, length: r.height - 2 * m.arrow };
    const thumb = scrollThumb(track, total, view, scroll, 24);
    p.rect({ x: r.x + 2, y: thumb.start, width: m.width - 4, height: thumb.length }, 0xffa8a8a8);
    return { track, thumb };
  }

  #right(button: number): void { if (button === 2) this.controller.run('back'); }
}
