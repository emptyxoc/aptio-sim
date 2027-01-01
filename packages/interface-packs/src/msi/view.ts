import type { KeyInput, LayoutPage, PackContext, PackView, PageRow, PointerInput, Rect } from '@aptio/contracts';
import type { Painter, Picture, SetupOverlay } from '@aptio/renderer';
import { Scene, SetupController, cutText, scrollThumb } from '@aptio/renderer';
import type { LayoutRules, PaintTools, Placed, Style, Widget, WidgetState } from '../asus/interpreter/index.ts';
import { Assets, M, P, StyleSheet, arrange, buildTree, make, measure, paintAll, placedWalk, walk } from '../asus/interpreter/index.ts';
import { Style as StyleClass } from '../asus/interpreter/index.ts';
import { isBlank, valueText } from '../asus/rows.ts';
import { ProgramTexts } from '../asus/sheets.ts';
import type { InfoField } from './info.ts';
import { fillInfo, infoFields } from './info.ts';
import { SetupExtras } from '../shared/extras.ts';
import { memoryOf } from '../shared/memory.ts';
import { MsiWindows } from './windows.ts';
import type { WindowName } from './windows.ts';
import { ASSUMED, HEADER_MENUS, ICON_BUTTONS, KEY_MAP, NOT_DRAWN, ROOT, ROW, TAB_STYLES, WIDGET, kindOf, layoutRules, paintRules } from './profile.ts';

const two = (n: number): string => String(n).padStart(2, '0');
const DAYS = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
const PACK = /^004D5349-([0-9A-F])([0-9A-F])00-0000-/;

/** Icons of the boot devices, in the picture group 18. The first word that fits counts. */
const BOOT_ICONS: [RegExp, number][] = [
  [/USB.*(CD|DVD)/i, 0x0e], [/USB.*floppy/i, 0x10], [/USB.*hard/i, 0x12], [/USB/i, 0x14], [/CD|DVD/i, 0x08], [/network|PXE|LAN/i, 0x0c], [/hard|NVMe|SSD/i, 0x0a],
];

interface Page { root: Widget; all: Widget[]; at: Map<number, Widget>; info: InfoField[] }

/** Click BIOS X: Advanced and EZ Mode, drawn from the widget trees in the image. */
export class MsiView implements PackView {
  readonly #ctx: PackContext;
  readonly #scene: Scene;
  readonly #assets: Assets;
  readonly #tools: PaintTools;
  readonly #texts: ProgramTexts;
  readonly #templates: StyleSheet[];
  readonly #rowSheet: StyleSheet | null;
  readonly #layouts: readonly LayoutPage[];
  readonly #advanced: Page | null;
  readonly #ez: Page | null;
  readonly #group: string;
  readonly #heights = new WeakMap<PageRow, number>();
  readonly #unsubscribe: () => void;
  readonly controller: SetupController;
  readonly #extras: SetupExtras;
  readonly #windows: MsiWindows;
  mode: 'advanced' | 'ez' = 'advanced';
  /** The keyboard is in the menu column, not in the list. */
  inMenu = true;
  #windowScroll = 0;

  constructor(ctx: PackContext) {
    this.#ctx = ctx;
    const found = ctx.resources.pictures.map((p) => PACK.exec(p.origin.moduleGuid ?? '')).filter((m) => m !== null);
    const big = found.find((m) => m[1] === '2') ?? found[0];
    const sizeCode = Number.parseInt(big?.[1] ?? '2', 16);
    const series = Number.parseInt(big?.[2] ?? '1', 16);
    this.#group = `004D5349-${big?.[1] ?? '2'}${big?.[2] ?? '1'}18-0000-55AA-55AA55AA55AA`;
    const rules = paintRules(sizeCode, series);
    this.#scene = new Scene(ctx.canvasKit, ctx.requestRedraw);
    this.#assets = new Assets(ctx.canvasKit, ctx.resources, rules);
    const layout: LayoutRules = { ...layoutRules, font: (s) => this.#assets.font(s), pictureSize: (w) => this.#assets.of(w.style, 'normal') ?? null };
    this.#tools = { assets: this.#assets, layout, rules };
    this.#texts = new ProgramTexts(ctx.session.model, () => ctx.session.language);
    this.#layouts = ctx.resources.layouts ?? [];
    this.#templates = this.#layouts.filter((p) => p.role === 'templates').map((p) => new StyleSheet(p, 'm'));
    this.#advanced = this.#page(this.#layouts.find((p) => p.role === 'advanced'), ROOT.advanced);
    this.#ez = this.#page(this.#layouts.find((p) => p.role === 'ez'), ROOT.ez);
    // Several lists hold row styles. The one for this page has rows as wide as the list.
    const width = this.#advanced?.at.get(WIDGET.list)?.style.px(P.width);
    this.#rowSheet = this.#templates.find((t) => t.get(ROW.row)?.px(P.width) === width) ?? this.#templates.find((t) => t.get(ROW.row)) ?? null;
    this.#extras = new SetupExtras(ctx, () => this.controller);
    this.controller = new SetupController(ctx, {
      onSaved: (changes) => { memoryOf(ctx.session).lastSaved = changes; },
      pageFilter: this.#extras.pageFilter, onActivate: this.#extras.activate,
      keyMap: KEY_MAP, viewport: this.#advanced?.at.get(WIDGET.list)?.style.px(P.height) || 667,
      rowHeight: (row) => this.#rowHeight(row), popupViewport: ASSUMED.popupVisible,
      texts: this.#programTexts(),
      onCommand: (command) => (command === 'tab-next' || command === 'tab-previous') && this.#moveTab(command === 'tab-next' ? 1 : -1),
    });
    this.#windows = new MsiWindows({
      ctx, tools: this.#tools, texts: this.#texts, extras: this.#extras, layouts: this.#layouts, controller: () => this.controller,
      tree: (l) => this.#tree(l), style: (id) => this.#style(id), check: (on) => this.#checkPicture(on),
      row: (r, focused) => this.#build(r, focused ? 'focus' : 'normal'),
    });
    const first = this.controller.tabs.findIndex((t) => !this.#inHeader(t.title));
    if (first > 0) this.controller.selectTab(first);
    this.#unsubscribe = ctx.hardware.subscribe(ctx.requestRedraw);
  }

  // ----- PackView

  draw(canvas: unknown, timeMs: number): void {
    this.#scene.frame(canvas, timeMs, (p) => {
      p.clear(0xff000000);
      const page = this.mode === 'ez' ? this.#ez : this.#advanced;
      if (this.#windows.name) {
        this.#windows.draw(p, timeMs);
        this.#overlay(p, null);
        return;
      }
      if (!page || !this.#rowSheet) { this.#noLayout(p); return; }
      this.#fillCommon(p, page);
      if (this.mode === 'advanced') this.#fillAdvanced(p, page);
      const placed = arrange(page.root, 0, 0, this.#ctx.size.width, this.#tools.layout);
      paintAll(p, [placed], this.#tools);
      if (this.mode === 'advanced') {
        const list = this.#find(placed, 'menu');
        if (list) this.#scrollBar(p, list);
      }
      this.#overlay(p, placed);
    });
  }

  #overlay(p: Painter, placed: Placed | null): void {
    this.#popup(p, placed);
    const o = this.controller.overlay;
    if (!o) this.#windowScroll = 0;
    // A page shows the text being typed in the row itself.
    if (o && o.kind !== 'options' && ((o.kind !== 'number' && o.kind !== 'text') || !placed)) this.#dialog(p, o);
  }

  pointer(input: PointerInput): void { this.#scene.pointer(input); }

  key(input: KeyInput): boolean {
    const c = this.controller;
    if (c.overlay?.kind === 'help' && /^Arrow(Up|Down)$/.test(input.key)) {
      this.#windowScroll = Math.max(0, this.#windowScroll + (input.key === 'ArrowDown' ? 24 : -24));
      this.#ctx.requestRedraw();
      return true;
    }
    if (this.#windows.name && !c.overlay && !input.ctrl && !input.alt) return this.#windows.key(input) || c.key(input);
    if (!c.overlay && input.key === 'F7' && this.#ez) { this.#setMode(this.mode === 'ez' ? 'advanced' : 'ez'); return true; }
    if (!c.overlay && !input.ctrl && !input.alt && this.#key(input.key)) return true;
    const other = c.overlay || input.ctrl || input.alt ? undefined : NOT_DRAWN[input.key];
    if (other !== undefined) { this.#blocked(other); return true; }
    // EZ Mode has no list; only the function keys work there.
    if (this.mode === 'ez' && !c.overlay && !/^(F\d+|Escape)$/.test(input.key)) return false;
    if (this.mode === 'advanced' && !c.overlay && this.#menuKey(input.key)) { this.#ctx.requestRedraw(); return true; }
    const before = c.list.index;
    const used = c.key(input);
    for (let i = 0; i < c.rows.length && !c.overlay && c.focused && isBlank(c.focused); i++) {
      const at = c.list.index;
      c.run(at < before ? 'up' : 'down');
      if (c.list.index === at) break;
    }
    return used;
  }

  #key(key: string): boolean {
    const x = this.#extras;
    const page = (done: boolean): boolean => { if (done) this.#setMode('advanced'); return done; };
    switch (key) {
      case 'F2': return this.mode === 'advanced' && (this.#store() || x.toggleFavourite(this.#texts.find('Favorites Assistant') ?? 'Favorites Assistant'));
      case 'F3': return this.#windows.open('favorites') || page(x.openFavourites());
      case 'F4': return this.#windows.open('cpu') || page(x.openNamed(/^cpu specifications?$/i));
      case 'F5': return this.#windows.open('memory') || page(x.openNamed(/^memory-z$/i));
      case 'F8': return this.#windows.open('profile', 'load') || page(x.goToRow(/^oc profile load from usb$/i));
      case 'F9': return this.#windows.open('profile', 'save') || page(x.goToRow(/^oc profile save to usb$/i));
      case 'F11': return x.bootMenu(this.#texts.find('Please select boot device:') ?? 'Please select boot device:');
      default: return false;
    }
  }

  /** False when the image has no window for favourites. */
  #store(): boolean {
    const c = this.controller;
    if (!this.#windows.has('favorites')) return false;
    const row = c.focused;
    if (!this.inMenu && row?.selectable && c.ref && row.kind !== 'text' && row.kind !== 'subtitle') this.#windows.store(row, c.ref);
    return true;
  }

  regions(): ReturnType<Scene['regions']> { return this.#scene.regions(); }
  masks(): Rect[] { return this.#scene.masks(); }
  cursor(): 'default' | 'pointer' | 'text' | 'none' { return this.#scene.cursor(); }

  dispose(): void {
    this.#unsubscribe();
    this.controller.dispose();
    this.#scene.dispose();
    this.#assets.dispose();
  }

  // ----- reading

  #page(layout: LayoutPage | undefined, rootStyle: number): Page | null {
    if (!layout) return null;
    const root = this.#tree(layout).find((w) => w.style.id === rootStyle);
    if (!root) return null;
    const all = [...walk([root])];
    return { root, all, at: new Map(all.map((w) => [w.widgetId, w])), info: infoFields([root], this.#texts) };
  }

  #tree(layout: LayoutPage): Widget[] {
    const roots = buildTree(layout, { numbering: 'm', kindOf, text: (n) => (n.stringId ? this.#texts.get(n.stringId) : null) });
    // Elements without a style get one at run time, and pictures without a number are filled then.
    const waits = (w: Widget): boolean => !w.style.has(P.x) && !w.style.has(P.width) || (w.kind === 'picture' && /^0000-55AA/.test((w.style.guid(P.pictureFile) ?? '').slice(14)))
      // Bubbles next to the pointer and the note over the end of the list: no height until they are shown.
      || (w.kind === 'label' && (w.style.num(P.height) === 0 || (w.style.has(P.background) && w.style.flag(P.autoWidth))));
    for (const w of walk(roots)) {
      w.children = w.children.filter((c) => !waits(c));
      // Table heads: children that share one place stand side by side.
      if (w.kind === 'label' && w.style.flag(M.oneLine) && w.style.num(P.align) === null) w.set = { width: 480 };
      if (w.widgetClass === 0x7d4 && w.children.length > 1 && w.children.every((c) => c.style.px(P.x) === 0)) w.kind = 'row';
    }
    return roots;
  }

  #style(id: number): Style {
    return this.#rowSheet?.get(id) ?? this.#templates.map((t) => t.get(id)).find((s) => s) ?? new StyleClass([], id, 'm');
  }

  #programTexts(): SetupControllerTexts {
    const t = (english: string): string => this.#texts.find(english) ?? english;
    return {
      yes: t('Yes'), no: t('No'), ok: t('Ok'), cancel: t('Cancel'),
      saveResetTitle: t('Save Changes and Reboot'), saveResetText: t('Save configuration and reset?'),
      saveExitText: t('Save configuration and exit?'), saveText: t('Save configuration?'), exitText: t('Quit without saving?'),
      discardText: t('Load Previous Values?'), previousText: t('Load Previous Values?'), optimizedText: t('Load Optimized Defaults?'),
      invalidTitle: t('WARNING'), invalidText: t('Invalid Input Range'), helpTitle: t('General Help'),
      helpText: this.#texts.get(this.#texts.search(/F1\s*:\s*General Help[^]*F10\s*:/)[0] ?? -1) ?? '',
    };
  }

  // ----- behaviour

  #inHeader(title: string): boolean { return HEADER_MENUS[this.#englishTitle(title)] !== undefined; }
  #englishTitle(title: string): string { return title.trim(); }

  #setMode(mode: 'advanced' | 'ez'): void { this.mode = mode; this.#ctx.requestRedraw(); }

  /**
   * The screen itself says "Tab: Next Group". Left and right go between the column and the list, because
   * the column stands left of it (inferred, not seen on a board).
   */
  #menuKey(key: string): boolean {
    if (!this.inMenu) {
      if (key !== 'Tab' && key !== 'ArrowLeft') return false;
      this.inMenu = true;
      return true;
    }
    if (key === 'ArrowUp' || key === 'ArrowDown') { while (this.controller.depth > 0) this.controller.back(); return this.#moveTab(key === 'ArrowDown' ? 1 : -1); }
    if (key === 'Tab' || key === 'ArrowRight' || key === 'Enter') { this.inMenu = false; return true; }
    return key === 'ArrowLeft';
  }

  #moveTab(by: number): boolean {
    const c = this.controller;
    if (c.depth > 0) return true;
    for (let i = c.tabBar.index + by; i >= 0 && i < c.tabs.length; i += by) if (!this.#inHeader(c.tabs[i]!.title)) { c.selectTab(i); break; }
    this.#ctx.requestRedraw();
    return true;
  }

  #blocked(name: string): void { this.#ctx.request({ type: 'blocked-function', name, reason: 'not-drawn' }); }

  #press(w: Widget): void {
    const window = WINDOW_BUTTONS[w.widgetId];
    if (window && this.#windows.open(window)) return;
    const text = this.#texts.toEnglish(w.text ?? '');
    const menu = Object.entries(HEADER_MENUS).find(([, id]) => id === w.widgetId)?.[0];
    const tab = menu === undefined ? -1 : this.controller.tabs.findIndex((t) => t.title.trim() === menu);
    if (tab >= 0) { this.controller.selectTab(tab); this.#setMode('advanced'); return; }
    if (text.startsWith('Advanced')) this.#setMode('advanced');
    else if (text.startsWith('EZ Mode')) this.#setMode('ez');
    else if (text.startsWith('Help')) this.controller.run('help');
    else if (ICON_BUTTONS[w.widgetId] === 'Screenshot') this.controller.run('screenshot');
    else if (ICON_BUTTONS[w.widgetId] === 'Exit') this.controller.run('exit');
    else if (ICON_BUTTONS[w.widgetId] === 'Search') this.controller.run('search');
    else if (ICON_BUTTONS[w.widgetId] === 'Favorites' && this.#key('F3')) return;
    else this.#blocked(ICON_BUTTONS[w.widgetId] ?? (text || 'This button'));
  }

  // ----- drawing

  #noLayout(p: Painter): void {
    const font = this.#assets.fontAt(null, 20);
    const text = 'The layout data of this file has a form that is not supported yet.';
    if (font) p.text(font, text, 20, 40, 0xffffffff);
    p.region({ id: 'no-layout', rect: { x: 0, y: 0, ...this.#ctx.size }, role: 'region', label: text });
  }

  #fillCommon(p: Painter, page: Page): void {
    fillInfo(page.info, this.#ctx.hardware.get(), this.#ctx.identity, page === this.#ez);
    for (const w of page.all) {
      // The language list in the header is closed to a round globe.
      if (w.widgetId === WIDGET.language) {
        w.kind = 'unknown';
        w.region = { id: 'button:language', role: 'button', label: 'Language' };
        w.handlers = { click: () => this.#extras.chooseLanguage('Language'), cursor: 'pointer' };
        w.paint = (q, r) => { const pic = this.#assets.file(w.style.guid(M.iconFile) ?? ''); if (pic) q.picture(pic, r.x, r.y); };
      }
      if (w.kind !== 'button') continue;
      const id = `button:${w.widgetId.toString(16)}:${w.style.id.toString(16)}`;
      w.region = { id, role: 'button', label: w.text?.trim() || (ICON_BUTTONS[w.widgetId] ?? '') };
      w.handlers = { click: () => this.#press(w), cursor: 'pointer' };
      const over = w.style.guid(M.overlayHover);
      w.paint = (q, r) => { const pic = over && p.hovered(id) ? this.#assets.file(over) : null; if (pic) q.picture(pic, r.x, r.y, { width: r.width, height: r.height }); };
    }
    // 0x74009 prints "%02d:%02d  %S %S %02d, %04d": time, day, month, date and year.
    const clock = page.at.get(WIDGET.clock);
    if (clock) {
      const now = new Date(this.#ctx.hardware.get().clockMs);
      const t = (s: string): string => this.#texts.find(s) ?? s;
      clock.text = `${two(now.getUTCHours())}:${two(now.getUTCMinutes())}  ${t(DAYS[now.getUTCDay()]!)} ${t(MONTHS[now.getUTCMonth()]!)} ${two(now.getUTCDate())}, ${now.getUTCFullYear()}`;
      clock.region = { id: 'clock', role: 'button', label: clock.text, origin: { tag: 'simulated' } };
      const old = clock.paint;
      clock.paint = (q, r) => { old?.(q, r); q.mask(r); };
    }
    this.#fillBoot(page);
  }

  /** One icon per boot option in its order. Which icon stands for which device was read from the pictures. */
  #fillBoot(page: Page): void {
    const bar = page.at.get(WIDGET.bootIcons);
    if (!bar) return;
    const names = this.#bootNames();
    const arrows = page.at.get(WIDGET.bootLine);
    if (arrows) arrows.children = arrows.children.slice(0, Math.max(0, names.length - 1));
    bar.children = names.map((name, i) => {
      const icon = BOOT_ICONS.find(([test]) => test.test(name))?.[1] ?? 0x01;
      return make('panel', new StyleClass([
        { style: 0, property: P.width, name: 'width', value: 52, raw: new Uint8Array() }, { style: 0, property: P.height, name: 'height', value: 52, raw: new Uint8Array() },
      ], 0, 'm'), {
        region: { id: `boot:${i}`, role: 'button', label: name, origin: { tag: 'inferred', rule: 'boot-icon-by-name' } },
        paint: (p, r) => { const pic = this.#assets.picture(icon, this.#group); if (pic) p.picture(pic, r.x, r.y); },
      });
    });
  }

  #bootNames(): string[] {
    const tab = this.controller.tabs.find((t) => t.title.trim() === 'Boot');
    if (!tab) return [];
    return this.#ctx.session.page({ formSetId: tab.formSetId, formId: tab.formId }).rows
      .filter((r) => r.visible && r.kind === 'oneOf' && /^Boot Option #\d+/i.test(r.prompt)).map((r) => r.valueText).filter((t) => !/^disabled/i.test(t.trim())).slice(0, 13);
  }

  #fillAdvanced(p: Painter, page: Page): void {
    const c = this.controller;
    const tabs = page.at.get(WIDGET.tabs);
    if (tabs) {
      // An opaque picture covers the menus. 0x8BCAB and 0x70CA0 slide it away while the pointer or the focus is in the column.
      const cover = page.at.get(WIDGET.tabPicture);
      const open = this.inMenu || p.hovered('menu-column') || c.tabs.some((_t, i) => p.hovered(`tab:${i}`));
      tabs.children = open || !cover ? c.tabs.flatMap((tab, i) => (this.#inHeader(tab.title) ? [] : [this.#tab(p, tab.title, i)])) : [];
      if (cover) {
        const list = page.root.children;
        const at = list.indexOf(cover);
        if (at >= 0) list.splice(at, 1);
        if (!open) list.push(cover);
        const s = cover.style;
        const size = this.#assets.of(s, 'normal');
        p.region({ id: 'menu-column', role: 'region', rect: { x: s.px(P.x), y: s.px(P.y), width: s.px(P.width) || (size?.width ?? 0), height: s.px(P.height) || (size?.height ?? 0) } }, {});
      }
    }
    const path = page.at.get(WIDGET.pathText);
    if (path) {
      path.text = (c.page?.breadcrumb ?? []).map((t) => t.trim()).join('\\');
      path.region = { id: 'breadcrumb', role: 'button', label: path.text };
      path.handlers = { click: () => { if (c.depth > 0) { c.back(); this.#ctx.requestRedraw(); } }, cursor: 'pointer' };
    }
    const help = page.at.get(WIDGET.help);
    if (help) {
      help.text = this.inMenu ? '' : c.focused?.help ?? '';
      help.region = { id: 'help', role: 'help', label: help.text };
      const box = page.all.find((w) => w.children.includes(help));
      if (box) box.scroll = 0;
    }
    const list = page.at.get(WIDGET.list);
    if (list) {
      list.scroll = c.list.scroll;
      list.region = { id: 'menu', role: 'region', label: c.page?.title ?? '' };
      list.handlers = { wheel: (d) => c.list.scrollBy(Math.sign(d) * 54) };
      list.children = c.rows.flatMap((row, i) => (isBlank(row) ? [] : [this.#row(p, row, i)]));
    }
  }

  #tab(p: Painter, title: string, i: number): Widget {
    const c = this.controller;
    const known = TAB_STYLES[this.#englishTitle(title)];
    const s = this.#style(known ?? TAB_STYLES['Advanced']!);
    const id = `tab:${i}`;
    const current = i === c.tabBar.index;
    return make('panel', s, {
      state: current ? 'normal' : p.hovered(id) ? 'hover' : 'normal',
      region: { id, role: 'tab', label: title, focused: current, origin: { tag: 'inferred', rule: 'menu-icon-by-name' } },
      handlers: { click: () => c.selectTab(i), cursor: 'pointer' },
      paint: (q, r) => {
        const active = current ? s.num(M.backgroundActive) : null;
        if (active !== null) q.rect(r, active);
        const icon = known === undefined ? null : this.#assets.file(s.guid(M.iconFile) ?? '');
        if (icon) q.picture(icon, r.x + s.px(M.iconX), r.y + s.px(M.iconY));
        const font = this.#assets.font(s);
        const size = s.px(P.fontSize);
        // 14B and 15A are the inner distances of the text.
        if (font) q.text(font, title.trim(), r.x + s.px(M.innerPad), r.y + s.px(M.innerPadY) + this.#tools.rules.ascent(size), s.num(P.colour) ?? 0xffffffff);
      },
    });
  }

  #rowHeight(row: PageRow): number {
    if (isBlank(row)) return 0;
    let h = this.#heights.get(row);
    if (h === undefined) {
      h = measure(this.#build(row, 'normal'), 1043, this.#tools.layout).height + (this.#advanced?.at.get(WIDGET.list)?.style.px(P.gapY) ?? 0);
      this.#heights.set(row, h);
    }
    return h;
  }

  #row(p: Painter, row: PageRow, i: number): Widget {
    const c = this.controller;
    const id = `row:${row.key}`;
    const valueId = `value:${row.key}`;
    const focused = i === c.list.index && row.selectable && !this.inMenu;
    const hovered = row.selectable && (p.hovered(id) || p.hovered(valueId));
    const state: WidgetState = focused ? (hovered ? 'focusHover' : 'focus') : hovered ? 'hover' : 'normal';
    const w = this.#build(row, state);
    const press = (): void => { this.inMenu = false; if (c.overlay) c.cancel(); c.focus(i); if (row.kind === 'checkbox' && c.canEdit(row)) c.step(row, 1); else c.activate(row); };
    w.region = { id, role: 'row', label: row.prompt, rowKey: row.key, origin: row.origin, focused };
    if (row.selectable) w.handlers = { click: () => { if (row.kind === 'ref' || row.kind === 'action' || row.kind === 'resetButton') press(); else { this.inMenu = false; c.focus(i); } }, cursor: 'pointer' };
    const control = w.children.find((x) => x.kind === 'control');
    if (control && row.selectable) {
      control.region = { id: valueId, role: 'value', label: row.valueText, rowKey: row.key, origin: row.valueOrigin };
      control.handlers = { click: press, cursor: 'pointer' };
    }
    return w;
  }

  #build(row: PageRow, state: WidgetState): Widget {
    const part: WidgetState = row.grayed ? 'disabled' : state;
    const label = (id: number, text = row.prompt): Widget => make('label', this.#style(id), { text, state: part });
    const line = (...children: Widget[]): Widget => make('panel', this.#style(ROW.row), { state, children });
    switch (row.kind) {
      case 'subtitle': {
        const w = label(ROW.heading);
        // An empty line keeps the height its style stores.
        if (row.prompt.trim() === '') w.set = { height: w.style.px(P.height) };
        return line(w);
      }
      case 'text': return row.valueText === '' ? line(label(ROW.editLabel)) : line(label(ROW.prompt), label(ROW.value, row.valueText));
      case 'ref': case 'action': case 'resetButton':
        return line(...(row.kind === 'ref' ? [make('picture', this.#style(ROW.arrow), { state: part })] : []), label(ROW.link));
      case 'checkbox': return line(label(ROW.checkLabel), make('control', this.#style(ROW.check), { paint: (p, r) => this.#check(p, r, row, part) }));
      case 'date': case 'time': {
        const w = label(row.kind === 'date' ? ROW.date : ROW.time, valueText(row));
        w.kind = 'control';
        w.set = { height: 44 };
        w.paint = (p, r) => this.#dateTime(p, r, row, w.style, part);
        return line(label(ROW.editLabel), w);
      }
      case 'oneOf': case 'orderedList': return line(label(ROW.listLabel), make('control', this.#style(ROW.combo), { paint: (p, r) => this.#field(p, r, row, this.#style(ROW.combo), part, true) }));
      default: return line(label(ROW.editLabel), make('control', this.#style(ROW.edit), { paint: (p, r) => this.#field(p, r, row, this.#style(ROW.edit), part, false) }));
    }
  }

  #check(p: Painter, r: Rect, row: PageRow, state: WidgetState): void {
    const pic = this.#checkPicture(row.value === true || row.value === 1, r.width);
    if (pic) p.picture(pic, r.x, r.y);
    else p.frame(r, state === 'disabled' ? 0x4dffffff : 0xffffffff);
  }

  /** The style names no picture. The table rows of the image use these two for "on" and "off". */
  #checkPicture(on: boolean, width = this.#style(ROW.check).px(P.width)): Picture | null {
    const table = this.#templates.map((t) => t.all().find((s) => s.has(M.checkedFile) && s.has(M.uncheckedFile) && s.px(P.width) === width)).find((s) => s);
    return table ? this.#assets.file(table.guid(on ? M.checkedFile : M.uncheckedFile) ?? '') ?? null : null;
  }

  /** Three numbers in boxes; the box of the field that is being changed has the focus colour. */
  #dateTime(p: Painter, r: Rect, row: PageRow, s: Style, state: WidgetState): void {
    const font = this.#assets.font(s);
    if (!font) return;
    const edit = this.controller.dateTime && this.controller.focused?.key === row.key ? this.controller.dateTime : null;
    const colour = s.state(P.colour, state === 'focus' && !edit ? 'normal' : state) ?? 0xffffffff;
    const size = s.px(P.fontSize);
    p.text(font, valueText(row), r.x, r.y + s.px(P.contentY) + this.#tools.rules.ascent(size), colour);
  }

  #field(p: Painter, r: Rect, row: PageRow, s: Style, state: WidgetState, list: boolean): void {
    const o = this.controller.overlay;
    const edited = o && (o.kind === 'number' || o.kind === 'text') && o.row.key === row.key ? (o.kind === 'number' ? o.input.text : o.input.shown()) : null;
    const open = o?.kind === 'options' && o.row.key === row.key;
    const file = open ? s.guid(M.pictureActive) : null;
    const back = file ? this.#assets.file(file) : this.#assets.of(s, state === 'disabled' ? 'normal' : state);
    if (back) p.picture(back, r.x, r.y, { width: r.width, height: r.height });
    const { rules } = this.#tools;
    const size = s.px(P.fontSize);
    const font = this.#assets.font(s);
    if (!font) return;
    let right = r.x + r.width - s.px(P.contentX);
    if (list) {
      const arrow = this.#assets.file(s.guid(M.iconFile) ?? '');
      if (arrow) {
        right = r.x + r.width - 6 - arrow.width;
        p.picture(arrow, right, r.y + Math.floor((r.height - arrow.height) / 2));
      }
    }
    const x = r.x + s.px(P.contentX);
    const y = r.y + Math.round((r.height - size) / 2) + rules.ascent(size);
    const colour = s.state(P.colour, state === 'disabled' ? 'disabled' : 'normal') ?? 0xffffffff;
    const text = cutText(edited ?? valueText(row), font, right - x);
    const w = p.text(font, text, x, y, colour);
    if (edited !== null) p.rect({ x: x + w + 1, y: y - rules.ascent(size), width: 1, height: size }, colour);
  }

  #scrollBar(p: Painter, list: Placed): void {
    const c = this.controller;
    const s = list.widget.style;
    const total = c.list.total();
    const view = list.rect.height;
    const width = s.px(M.scrollWidth);
    if (total <= view || width === 0) return;
    const thumb = scrollThumb({ start: list.rect.y, length: view }, total, view, c.list.scroll, 30);
    const x = list.rect.x + list.rect.width - s.px(M.scrollMargin) - width;
    p.rect({ x, y: thumb.start, width, height: thumb.length }, s.num(M.scrollColour) ?? 0xff7e7e7e);
    p.region({ id: 'scroll-bar', role: 'region', rect: { x, y: list.rect.y, width, height: view }, origin: { tag: 'inferred', rule: 'scroll-bar-place' } }, {
      drag: (_x, y) => { c.list.scrollTo(Math.round(((y - list.rect.y - thumb.length / 2) / Math.max(1, view - thumb.length)) * (total - view))); },
    });
  }

  #popup(p: Painter, placed: Placed | null): void {
    const c = this.controller;
    const o = c.overlay;
    if (o?.kind !== 'options') return;
    const s = this.#style(ROW.combo);
    const font = this.#assets.font(s);
    if (!font) return;
    // A list that belongs to a header button opens below it; the others stand in the middle.
    const { width: wide, height: high } = this.#ctx.size;
    const globe = o.pick && placed && o.row.prompt === 'Language' ? this.#find(placed, 'button:language')?.rect : undefined;
    const room = Math.max(260, ...o.popup.options.map((x) => font.width(x.text) + 2 * s.px(M.innerPad) + 20));
    const field = o.pick ? { rect: globe ? { x: Math.min(globe.x, wide - 240), y: globe.y, width: 230, height: globe.height } : { x: (wide - room) >> 1, y: high >> 2, width: room, height: ASSUMED.popupItem } } : placed && this.#find(placed, `value:${o.row.key}`);
    if (!field) return;
    const h = ASSUMED.popupItem;
    const visible = o.popup.list.visible();
    const height = Math.min(o.popup.options.length, ASSUMED.popupVisible) * h + 2 * s.px(M.popupBorderWidth);
    const gap = s.px(M.popupGap);
    const below = field.rect.y + field.rect.height + gap;
    const y = below + height <= this.#ctx.size.height ? below : Math.max(0, field.rect.y - gap - height);
    const box = { x: field.rect.x, y, width: field.rect.width, height };
    const line = s.px(M.popupBorderWidth);
    p.modal();
    p.region({ id: 'popup-outside', role: 'region', rect: { x: 0, y: 0, ...this.#ctx.size } }, { click: () => c.cancel() });
    p.rect(box, s.num(M.popupBorder) ?? 0xffffffff);
    p.rect({ x: box.x + line, y: box.y + line, width: box.width - 2 * line, height: box.height - 2 * line }, s.num(P.background) ?? 0xff000000);
    p.region({ id: 'popup', role: 'dialog', rect: box, label: o.row.prompt, origin: { tag: 'inferred', rule: 'popup-item-height' } }, { wheel: (d) => { o.popup.list.scrollBy(Math.sign(d)); } });
    const size = s.px(P.fontSize);
    const textWidth = box.width - 2 * s.px(M.innerPad);
    for (const v of visible) {
      const option = o.popup.options[v.index]!;
      const r = { x: box.x + line, y: box.y + line + v.top * h, width: box.width - 2 * line, height: h };
      const id = `option:${v.index}`;
      const focused = v.index === o.popup.list.index;
      const lit = focused || p.hovered(id);
      const back = lit ? s.state(P.background, focused ? 'focus' : 'hover') : null;
      if (back !== null) p.rect(r, back);
      p.text(font, cutText(option.text, font, textWidth), box.x + s.px(M.innerPad), r.y + Math.round((h - size) / 2) + this.#tools.rules.ascent(size), s.num(lit ? M.popupColourFocus : M.popupColour) ?? 0xffffffff);
      p.region({ id, role: 'value', rect: r, label: option.text, focused }, { click: () => { o.popup.list.select(v.index); c.commit(); }, cursor: 'pointer' });
    }
    const total = o.popup.options.length;
    if (total > ASSUMED.popupVisible) {
      const track = { start: box.y + line, length: height - 2 * line };
      const thumb = scrollThumb(track, total, ASSUMED.popupVisible, o.popup.list.scroll, 20);
      const w = s.px(M.scrollWidth);
      p.rect({ x: box.x + box.width - w - 2, y: thumb.start, width: w, height: thumb.length }, s.num(M.scrollColour) ?? 0xff7e7e7e);
    }
  }

  /** The image has one small window with a title, a text and Ok and Cancel; all questions of this pack use it. */
  #dialog(p: Painter, o: SetupOverlay): void {
    const c = this.controller;
    let title = '';
    let text = '';
    let focus = 0;
    let buttons = 2;
    let press = (i: number): void => { if (i === 0) c.commit(); else c.cancel(); };
    if (o.kind === 'save' || o.kind === 'message') {
      const d = o.dialog;
      title = d.title;
      text = o.kind === 'save' ? [d.text, ...o.dialog.changes.map((x) => `${x.prompt.trim()}  [${x.from}] -> [${x.to}]`)].join('\n') : d.text;
      focus = d.index;
      buttons = o.kind === 'message' ? o.dialog.buttons.length : 2;
      press = (i) => { d.index = i; c.commit(); };
    } else if (o.kind === 'help') { title = o.panel.title; text = o.panel.text; buttons = 1; press = () => c.cancel(); }
    else if (o.kind === 'ordered') { title = o.row.prompt.trim(); text = o.editor.items.map((x, i) => `${i === o.editor.list.index ? '> ' : '   '}${x.text}`).join('\n'); }
    else if (o.kind === 'password') { title = o.row.prompt.trim(); text = `${this.#texts.find(o.dialog.stage === 'new' ? 'Create New Password' : 'Confirm New Password') ?? ''}\n\n${o.dialog.input.shown()}_`; }
    else if (o.kind === 'text' || o.kind === 'number') { title = o.row.prompt.trim(); text = `${o.kind === 'number' ? o.input.text : o.input.shown()}_`; }
    p.modal();
    p.region({ id: 'dialog-behind', role: 'region', rect: { x: 0, y: 0, ...this.#ctx.size } }, {});
    const root = this.#window();
    if (!root) return;
    const all = [...walk([root])];
    const labels = all.filter((w) => w.kind === 'label' && w.style.has(P.fontSize));
    const area = all.find((w) => w.kind === 'column');
    if (labels[0]) labels[0].text = title;
    const body = labels.find((w) => area?.children.includes(w));
    if (body && area) {
      body.text = text;
      // A longer text scrolls inside the window.
      const inner = measure(body, area.style.px(P.width), this.#tools.layout).height + body.style.px(P.y);
      const most = Math.max(0, inner - area.style.px(P.height));
      this.#windowScroll = Math.min(this.#windowScroll, most);
      area.scroll = this.#windowScroll;
      area.region = { id: 'dialog-text', role: 'region', label: text };
      area.handlers = { wheel: (d) => { this.#windowScroll = Math.max(0, Math.min(most, this.#windowScroll + Math.sign(d) * 24)); } };
    }
    const keys = all.filter((w) => w.kind === 'button').sort((a, b) => a.style.px(P.x) - b.style.px(P.x));
    const single = keys.length === 3 && buttons === 1 ? keys[1] : undefined;
    // The image keeps Ok on the right and Cancel on the left, and a third button in the middle for windows with one.
    const ok = single ?? keys.at(-1);
    const cancel = single ? undefined : keys[0];
    root.children = root.children.filter((w) => w.kind !== 'button' || w === ok || w === cancel);
    [ok, cancel].forEach((w, i) => {
      if (!w || (i === 1 && buttons === 1)) return;
      w.state = i === focus ? 'focus' : 'normal';
      w.region = { id: `dialog-button:${i}`, role: 'button', label: w.text ?? '', focused: i === focus };
      w.handlers = { click: () => press(i), cursor: 'pointer' };
    });
    root.region = { id: 'dialog', role: 'dialog', label: `${title}\n${text}` };
    paintAll(p, [arrange(root, 0, 0, this.#ctx.size.width, this.#tools.layout)], this.#tools);
  }

  /** The message window: a title, a scrolling text and the buttons Ok, Ok and Cancel. */
  #window(): Widget | null {
    for (const page of this.#layouts) {
      if (page.role === 'templates') continue;
      for (const root of this.#tree(page)) {
        const buttons = root.children.filter((w) => w.kind === 'button');
        const area = root.children.find((w) => w.kind === 'column');
        if (buttons.length < 3 || !area || root.children.length > 14 || !area.children.some((w) => w.kind === 'label')) continue;
        // The black layer that hides the page belongs to the windows shown during start-up. Later nodes repeat the buttons for other windows.
        root.children = root.children.filter((w) => !(w.kind === 'picture' && w.style.num(P.background) === 0xff000000 && !w.style.has(M.opacity)));
        const seen = new Set<number>();
        root.children = root.children.filter((w) => { if (w.kind !== 'button') return true; const x = w.style.px(P.x); if (seen.has(x)) return false; seen.add(x); return true; });
        return root;
      }
    }
    return null;
  }

  #find(placed: Placed, regionId: string): Placed | null {
    for (const x of placedWalk([placed])) if (x.widget.region?.id === regionId) return x;
    return null;
  }
}

/** The image names its buttons in the order of their numbers: M-Flash, Favorites, BIOS Log, MSI Performance Preset, Smart Button, Profile, Hardware Monitor. */
const WINDOW_BUTTONS: Record<number, WindowName> = { 0x500016: 'monitor', 0x500015: 'profile', 0x500012: 'log', 0x500011: 'favorites', 0x500010: 'flash' };

type SetupControllerTexts = NonNullable<ConstructorParameters<typeof SetupController>[1]['texts']>;
