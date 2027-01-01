import { fillUnknown, fillVersion } from '../ami-text/strings.ts';
import type { KeyInput, PackContext, PackView, PageRow, PageView, PointerInput, Rect, Size } from '@aptio/contracts';
import type { Painter, SetupTexts } from '@aptio/renderer';
import { Scene, SetupController, cutText, plainText, scrollThumb } from '@aptio/renderer';
import type { LayoutRules, PaintTools, Placed, Style, Widget, WidgetState } from './interpreter/index.ts';
import { Assets, P, arrange, box as drawBox, make, measure, paintAll, placedWalk } from './interpreter/index.ts';
import { AsusDialogs } from './dialogs.ts';
import { fillMonitorLines, monitorWidgets } from './monitor.ts';
import { KEY_MAP, MEASURED, NOT_DRAWN, ROW, layoutRules, paintRules } from './profile.ts';
import { QFanWindow, qfanPage } from './qfan.ts';
import type { BoardWindow } from '../gigabyte-windows/window.ts';
import { favouriteRows, memoryOf } from '../shared/memory.ts';
import type { SetupMemory } from '../shared/memory.ts';
import { languageChoices, programList } from '../shared/program-list.ts';
import type { ProgramList } from '../shared/program-list.ts';
import { SettingFinder } from '../shared/settings.ts';
import { EzMode, ezPage } from './ez.ts';
import type { WindowKit } from './stored-window.ts';
import { LanguageList, bootMenu, dateWindow, defaultFavourites, eraseWindow, favouritesWindow, flashWindow, guideWindow, isFavouritesTitle, lastModified, noteWindow, searchWindow } from './windows.ts';
import { tuningTexts } from './qfan-model.ts';
import { RowBuilder, isBlank } from './rows.ts';
import type { AdvancedPage, MonitorLines, MonitorStyles } from './sheets.ts';
import { ProgramTexts, Sheets, colourCode } from './sheets.ts';

const two = (n: number): string => String(n).padStart(2, '0');
const DAYS = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];

/** Takes out what begins between two heights. The tabs begin a few pixels above the pages that replace them (lan-12). */
function cutBand(x: Placed, band: { top: number; bottom: number }): void {
  x.children = x.children.filter((c) => c.rect.y < band.top - 20 || c.rect.y >= band.bottom);
  for (const c of x.children) cutBand(c, band);
}

/** Advanced Mode, drawn from the widget tree in the image. */
export class AsusView implements PackView {
  readonly #ctx: PackContext;
  readonly #scene: Scene;
  readonly #assets: Assets;
  readonly #tools: PaintTools;
  readonly #texts: ProgramTexts;
  readonly #sheets: Sheets;
  readonly #page: AdvancedPage | null;
  readonly #rows: RowBuilder;
  readonly #dialogs: AsusDialogs;
  readonly #monitorStyles: MonitorStyles | null;
  readonly #monitorLines: MonitorLines | null;
  readonly #crumbStyles: { label: Style; arrow: Style } | null;
  readonly #tabStyle: Style | null;
  readonly #heights = new WeakMap<PageRow, number>();
  readonly #unsubscribe: () => void;
  readonly controller: SetupController;
  /** The line with the way back has the focus. It is not a row of the form. */
  crumbFocus = false;
  #depth = 0;
  /** The Q-Fan page over the menu. */
  #qfan: QFanWindow | null = null;
  /** EZ Mode in place of the menu. */
  #ez: EzMode | null = null;
  /** A window over either of them. */
  #window: BoardWindow | null = null;
  readonly #finder = new SettingFinder(() => this.#list());
  #programs: ProgramList | null = null;

  constructor(ctx: PackContext) {
    this.#ctx = ctx;
    const { size } = ctx;
    this.#scene = new Scene(ctx.canvasKit, ctx.requestRedraw);
    this.#assets = new Assets(ctx.canvasKit, ctx.resources, paintRules);
    const layout: LayoutRules = {
      ...layoutRules,
      font: (s) => this.#assets.font(s),
      pictureSize: (w) => this.#assets.of(w.style, 'normal') ?? null,
    };
    this.#tools = { assets: this.#assets, layout, rules: paintRules };
    this.#texts = new ProgramTexts(ctx.session.model, () => ctx.session.language);
    this.#sheets = new Sheets(ctx.resources.layouts ?? [], this.#texts, size);
    this.#page = this.#sheets.advanced(size);
    this.#rows = new RowBuilder(this.#sheets, this.#tools);
    this.#tabStyle = this.#sheets.tabButton();
    this.#crumbStyles = this.#sheets.crumb();
    const title = this.#page?.monitor?.children[0]?.children[1]?.style;
    this.#monitorStyles = title ? this.#sheets.monitor(title) : null;
    this.#monitorLines = this.#page && !this.#monitorStyles ? this.#sheets.monitorLines(this.#page) : null;
    this.#dialogs = new AsusDialogs(this.#sheets, this.#tools, size);
    this.controller = new SetupController(ctx, {
      keyMap: KEY_MAP,
      viewport: this.#listStyle()?.px(P.height) || 456,
      rowHeight: (row) => this.#rowHeight(row),
      popupViewport: MEASURED.popup.visible,
      texts: this.#programTexts(),
      onCommand: (command) => this.#command(command),
      onActivate: (row) => row.kind === 'ref' && this.#tool(plainText(this.controller.englishPrompt(row) ?? row.prompt).trim()),
      pageFilter: (page) => this.#favourites(page),
      onSaved: (changes) => { this.#memory().lastSaved = changes; },
    });
    this.#unsubscribe = ctx.hardware.subscribe(ctx.requestRedraw);
  }

  // ----- PackView

  draw(canvas: unknown, timeMs: number): void {
    this.#followDepth();
    this.#scene.frame(canvas, timeMs, (p) => {
      p.clear(0xff000000);
      const over = (): void => {
        this.#window?.draw(p, timeMs);
        const o = this.controller.overlay;
        if (o && o.kind !== 'options' && o.kind !== 'number' && !(o.kind === 'text')) this.#dialogs.draw(p, o, this.controller);
      };
      if (this.#ez) { this.#ez.draw(p, timeMs); this.#qfan?.draw(p, timeMs); over(); return; }
      if (!this.#page?.panel || !this.#listStyle()) { this.#noLayout(p); return; }
      const placed = this.#fill(p, this.#page);
      if (this.#qfan) cutBand(placed, this.#qfan.band);
      paintAll(p, [placed], this.#tools);
      const list = this.#find(placed, 'menu');
      if (list) this.#scrollBar(p, list);
      this.#popup(p, placed);
      this.#qfan?.draw(p, timeMs);
      over();
    });
  }

  pointer(input: PointerInput): void { this.#scene.pointer(input); }

  key(input: KeyInput): boolean {
    const c = this.controller;
    if (this.#window && !c.overlay && input.key !== 'F12') { if (!input.ctrl && !input.alt) this.#window.key(input); return true; }
    if (this.#qfan && !c.overlay && input.key !== 'F12') { if (!input.ctrl && !input.alt) this.#qfan.key(input); return true; }
    if (input.key === 'F6' && !c.overlay && !input.ctrl && !input.alt && this.#openQFan()) return true;
    const other = c.overlay || input.ctrl || input.alt ? undefined : NOT_DRAWN[input.key];
    if (other !== undefined) {
      if (this.#openKey(input.key)) return true;
      // A key without a window and without a button does nothing on this board.
      if (!this.#sheets.pages.some((x) => (x.role === 'advanced' || x.role === 'ez') && x.nodes.some((n) => n.stringId !== undefined && (this.#texts.english(n.stringId) ?? '').includes(`(${input.key})`)))) return true;
      this.#ctx.request({ type: 'blocked-function', name: other, reason: 'not-drawn' });
      return true;
    }
    if (this.#ez && !c.overlay && !/^F(1|5|10|12)$/.test(input.key)) { if (!input.ctrl && !input.alt) this.#ez.key(input); return true; }
    // Text fields are edited by typing, without Enter first.
    const row = c.focused;
    if (!c.overlay && !this.crumbFocus && row?.kind === 'string' && [...input.key].length === 1 && !input.ctrl && !input.alt && input.key !== '+' && input.key !== '-' && c.canEdit(row)) {
      c.activate(row);
      const o = this.controller.overlay;
      if (o?.kind === 'text') { o.input.value = ''; o.input.caret = 0; }
    }
    const before = c.list.index;
    const used = c.key(input);
    for (let i = 0; i < c.rows.length && !c.overlay && c.focused && isBlank(c.focused); i++) {
      const at = c.list.index;
      c.run(at < before ? 'up' : 'down');
      if (c.list.index === at) break;
    }
    return used;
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

  // ----- behaviour

  #openQFan(): boolean {
    const page = qfanPage(this.#sheets);
    if (!page) return false;
    this.#qfan = new QFanWindow({
      session: this.#ctx.session, hardware: () => this.#ctx.hardware.get(), sheets: this.#sheets, tools: this.#tools, rows: this.#rows, size: this.#ctx.size,
      tune: () => { this.#tune(); },
      missing: (name) => this.#ctx.request({ type: 'blocked-function', name, reason: 'not-drawn' }),
      close: () => { this.#qfan = null; },
      redraw: () => this.#ctx.requestRedraw(),
    }, page);
    this.#ctx.requestRedraw();
    return true;
  }

  #list(): ProgramList {
    const { tabs } = this.controller;
    if (this.#programs?.tabs !== tabs) this.#programs = programList(this.#ctx.session, tabs);
    return this.#programs!;
  }

  #memory(): SetupMemory { return memoryOf(this.#ctx.session, () => defaultFavourites(this.#list())); }

  /** The form behind "My Favorites" is empty in the file: the setup adds the chosen rows. */
  #favourites(page: PageView): PageView {
    const c = this.controller as SetupController | undefined;
    const tab = c?.tabs.find((t) => t.formSetId === page.ref.formSetId && t.formId === page.ref.formId);
    if (!c || !tab || !isFavouritesTitle(this.#list().englishTitle(tab)) || page.rows.some((r) => r.visible && r.kind !== 'text' && r.kind !== 'subtitle')) return page;
    return { ...page, rows: [...page.rows, ...favouriteRows(this.#ctx.session, this.#memory())] };
  }

  #kit(): WindowKit {
    const { hardware } = this.#ctx;
    return {
      list: () => this.#list(), hardware: () => hardware.get(), sheets: this.#sheets, tools: this.#tools, rows: this.#rows, size: this.#ctx.size,
      run: (name) => this.#run(name),
      missing: (name) => this.#ctx.request({ type: 'blocked-function', name, reason: 'not-drawn' }),
      goTo: (ref, key) => { this.#window = null; this.#ez = null; this.controller.goTo(ref, key); this.#followDepth(); },
      setClock: (ms) => hardware.update((d) => { d.clockMs = ms; }),
      clock: (p, r, s, hot) => this.#clock(p, r, s, hot),
      close: () => { this.#window = null; this.controller.refresh(); },
      redraw: () => this.#ctx.requestRedraw(),
    };
  }

  #show(w: BoardWindow | null): boolean {
    if (!w) return false;
    this.#window = w;
    this.#ctx.requestRedraw();
    return true;
  }

  /** Windows behind the function keys. False when the file has no layout for one. */
  #openKey(key: string): boolean {
    const kit = this.#kit();
    switch (key) {
      case 'F3': return this.#show(favouritesWindow(kit, this.#memory()));
      case 'F7': {
        if (this.#ez) { this.#ez = null; this.controller.refresh(); this.#ctx.requestRedraw(); return true; }
        const page = ezPage(this.#sheets);
        if (page) this.#ez = new EzMode(kit, page, this.#finder, this.#ctx.identity.board.value ?? '');
        this.#ctx.requestRedraw();
        return page !== null;
      }
      case 'F8': return this.#show(bootMenu(kit, this.#finder, () => this.#ctx.request({ type: 'exit', saved: false })));
      case 'F9': return this.#show(this.#names(/^search(?! on)/i) ? searchWindow(kit) : noteWindow(kit, this.#memory()) ?? searchWindow(kit));
      case 'F11': return this.#names(/^ai oc/i) && this.#show(guideWindow(kit, () => this.#optimize()));
      default: return false;
    }
  }

  /** The page of Advanced Mode or EZ Mode has a button with this English name. */
  #names(name: RegExp): boolean {
    return this.#sheets.pages.some((x) => (x.role === 'advanced' || x.role === 'ez') && x.nodes.some((n) => n.stringId !== undefined && name.test(this.#texts.english(n.stringId) ?? '')));
  }

  /** "Enable AI" of the guide sets the core ratio to "AI Optimized". */
  #optimize(): void {
    const row = this.#finder.row(/^(cpu core ratio|performance core ratio)$/i);
    const ai = row?.options?.find((o) => /^AI Optimi[sz]ed$/i.test(o.text.trim()));
    if (row && ai) this.#ctx.session.setValue(row.key, ai.value);
  }

  /** Rows of the menu that open a tool. */
  #tool(name: string): boolean {
    const { identity } = this.#ctx;
    const about = { model: identity.board.value ?? '', version: identity.biosVersion.value ?? '', date: identity.biosDate.value ?? '' };
    if (/^q-?fan tuning$/i.test(name)) return this.#tune();
    if (/secure erase$/i.test(name)) return this.#show(eraseWindow(this.#kit()));
    if (/ez flash/i.test(name)) return this.#show(flashWindow(this.#kit(), /EZ Flash.*v\d/i, about));
    if (/profile from\/to usb/i.test(name)) return this.#show(flashWindow(this.#kit(), /ASUS User Profile allows/i, about));
    return false;
  }

  /** The question and the closing message are texts of the forms; the measuring in between needs real fans. */
  #tune(): boolean {
    const texts = tuningTexts(this.#ctx.session, this.#texts);
    if (!texts) return false;
    const c = this.controller;
    const buttons = [{ id: 'ok', label: c.texts.ok }, { id: 'cancel', label: c.texts.cancel }];
    c.message({ title: texts.title, text: texts.question, buttons, focus: 'ok', cancelId: 'cancel' }, (choice) => { if (choice === 'ok' && texts.result) c.message({ title: texts.title, text: texts.result, buttons: [{ id: 'ok', label: c.texts.ok }] }); });
    return true;
  }

  #programTexts(): Partial<SetupTexts> {
    const t = (english: string): string => this.#texts.find(english) ?? english;
    return {
      yes: t('Ok'), no: t('Cancel'), ok: t('Ok'), cancel: t('Cancel'),
      saveExitTitle: t('Save & Exit Setup'), saveExitText: t('Save configuration and exit?'),
      // The window of this image names itself: "Save & reset" or "Save Changes & Reset".
      saveResetTitle: this.#sheets.dialog('Save configuration and reset?')?.children.flatMap((w) => [w, ...w.children]).find((w) => w.kind === 'label')?.text ?? t('Save & reset'), saveResetText: t('Save configuration and reset?'),
      saveTitle: t('Save Setup Values'), saveText: t('Save configuration?'),
      exitTitle: t('Exit Without Saving'), exitText: t('Quit without saving?'),
      discardTitle: t('Load Previous Values'), discardText: t('Load Previous Values?'),
      previousTitle: t('Load Previous Values'), previousText: t('Load Previous Values?'),
      optimizedTitle: t('Load Optimized Defaults'), optimizedText: t('Load Optimized Defaults?'),
      failsafeTitle: t('Load Fail-Safe Defaults'), failsafeText: t('Load Fail-Safe Defaults?'),
      userTitle: t('Restore User Defaults'), userText: t('Restore User Defaults?'),
      invalidTitle: t('WARNING'), invalidText: t('Invalid Input Range'), helpTitle: t('General Help'), helpText: this.#helpText(),
    };
  }

  /** The image holds several lists of keys. The right one also names the tool behind F11 that has a button in the header. */
  #helpText(): string {
    const lists = this.#texts.search(/F1\s*:\s*General Help[^]*F10\s*:/);
    const tool = this.#page?.all.map((w) => /^(.*)\(F11\)$/.exec(w.text === undefined ? '' : this.#texts.toEnglish(w.text))?.[1]).find((x) => x);
    const best = lists.find((id) => tool !== undefined && this.#texts.english(id)!.includes(`F11: ${tool}`)) ?? lists.at(-1);
    return best === undefined ? '' : colourCode(this.#texts.get(best) ?? '').text;
  }
  /** The way back is the first line of every sub page and gets the focus when the page opens (hwj-41, hwj-52). */
  #followDepth(): void {
    const depth = this.controller.depth;
    if (depth > this.#depth) this.#focusCrumb();
    else if (depth < this.#depth) this.crumbFocus = false;
    this.#depth = depth;
  }

  #focusCrumb(): void {
    this.crumbFocus = true;
    this.controller.list.scrollTo(0);
  }

  #command(command: string): boolean {
    this.#followDepth();
    const c = this.controller;
    const first = c.rows.findIndex((r) => r.selectable);
    if (this.crumbFocus) {
      if (command === 'select') { this.#back(); return true; }
      if (command === 'down' || command === 'next-field' || command === 'page-down' || command === 'end') {
        if (first < 0) return false;
        this.crumbFocus = false;
        if (command === 'down' || command === 'next-field') { c.list.home(); return true; }
        return false;
      }
      return command === 'up' || command === 'home' || command === 'page-up' || command === 'increase' || command === 'decrease';
    }
    if (c.depth > 0 && (command === 'home' || (command === 'up' && c.list.index <= first))) {
      this.#focusCrumb();
      return true;
    }
    return false;
  }

  #back(): void {
    this.controller.back();
    this.#followDepth();
    this.#ctx.requestRedraw();
  }

  #run(name: string): void {
    if (name === 'Exit') { this.controller.confirmExit(); return; }
    if (name === 'Date and time' && this.#show(dateWindow(this.#kit()))) return;
    if (/^last modified/i.test(name) && this.#show(lastModified(this.#kit(), this.#memory()))) return;
    if (/^search$/i.test(name) && this.#openKey('F9')) return;
    if (/^ai oc guide$/i.test(name) && this.#openKey('F11')) return;
    const language = languageChoices(this.#ctx.session);
    const button = this.#scene.regions().find((r) => r.role === 'button' && this.#texts.toEnglish(plainText(r.label ?? '')) === name);
    if (/^english$/i.test(name) && language.length > 0 && button) { this.#show(new LanguageList(this.#kit(), button.rect, language)); return; }
    const key = name === 'Hot Keys' ? 'F1' : /\((F\d+)\)/.exec(name)?.[1];
    if (key) this.key({ key, shift: false, ctrl: false, alt: false });
    else this.#ctx.request({ type: 'blocked-function', name: name || 'This button', reason: 'not-drawn' });
  }

  // ----- drawing

  #noLayout(p: Painter): void {
    const font = this.#assets.fontAt(null, 16);
    const text = this.#page ? 'The layout data of this file has a form that is not supported yet.' : 'This file has no layout data for Advanced Mode.';
    if (font) p.text(font, text, 20, 40, 0xffffffff);
    p.region({ id: 'no-layout', rect: { x: 0, y: 0, ...this.#ctx.size }, role: 'region', label: this.#page ? 'Layout data not supported' : 'No layout data in the file' });
  }

  #listStyle(): Style | null {
    const width = this.#page?.panel?.style.px(P.width);
    return this.#sheets.rowStyle((s) => s.has(P.childGap) && s.px(P.width) === width) ?? this.#sheets.rowStyle((s) => s.has(P.childGap));
  }

  /** Puts everything that the setup code adds at run time into the stored tree. */
  #fill(p: Painter, page: AdvancedPage): Placed {
    const c = this.controller;
    for (const w of page.all) {
      if (w.kind === 'button') {
        const name = this.#texts.toEnglish(w.text ?? '');
        w.region = { id: `button:${w.widgetId}`, role: 'button', label: w.text ?? '' };
        w.handlers = { click: () => this.#run(name), cursor: 'pointer' };
      }
      if (w.kind === 'label' && w.text?.includes('%')) {
        w.text = fillUnknown(fillVersion(w.text, this.#ctx.resources));
        w.region = { id: 'version', role: 'value', label: w.text, origin: w.text.includes('?') ? { tag: 'inferred', rule: 'setup-version-not-read' } : { tag: 'extracted' } };
      }
    }
    if (page.clock) page.clock.paint = (q, r) => this.#clock(q, r, page.clock!.style);
    if (page.tabs && this.#tabStyle) {
      page.tabs.children = c.tabs.map((tab, i) => make('button', this.#tabStyle!, {
        text: colourCode(tab.title).text, origin: tab.origin,
        ...(i === c.tabBar.index ? { state: 'focus' as const } : {}),
        region: { id: `tab:${i}`, role: 'tab', label: tab.title, focused: i === c.tabBar.index },
        handlers: { click: () => { c.selectTab(i); this.#followDepth(); }, cursor: 'pointer' },
      }));
    }
    if (page.panel) page.panel.children = this.#menu(p, page.panel);
    if (page.help) {
      page.help.text = this.crumbFocus ? '' : colourCode(c.focused?.help ?? '').text;
      page.help.region = { id: 'help', role: 'help', label: page.help.text };
    }
    if (page.monitor && this.#monitorStyles) {
      page.monitor.children = [page.monitor.children[0]!, ...monitorWidgets(this.#ctx.hardware.get(), this.#texts, this.#monitorStyles)];
    }
    if (this.#monitorLines) fillMonitorLines(this.#ctx.hardware.get(), this.#texts, this.#monitorLines);
    return arrange(page.root, 0, 0, page.size.width, this.#tools.layout);
  }

  #menu(p: Painter, panel: Widget): Widget[] {
    const c = this.controller;
    const width = panel.style.px(P.width);
    const back = this.#sheets.rowStyle((s) => s.has(P.picture) && s.px(P.width) === width);
    const listStyle = this.#listStyle();
    if (!listStyle) return [];
    const list = make('column', listStyle, {
      scroll: c.list.scroll,
      region: { id: 'menu', role: 'region', label: c.page?.title ?? '' },
      handlers: { wheel: (d) => c.list.scrollBy(Math.sign(d) * 40) },
    });
    if (c.depth > 0) list.children.push(this.#crumb(p));
    c.rows.forEach((row, i) => { if (!isBlank(row)) list.children.push(this.#row(p, row, i)); });
    return back ? [make('picture', back), list] : [list];
  }

  #row(p: Painter, row: PageRow, i: number): Widget {
    const c = this.controller;
    const focused = i === c.list.index && !this.crumbFocus && row.selectable;
    const rowId = `row:${row.key}`;
    const valueId = `value:${row.key}`;
    const hovered = row.selectable && (p.hovered(rowId) || p.hovered(valueId));
    const state: WidgetState = focused ? (hovered ? 'focusHover' : 'focus') : hovered ? 'hover' : 'normal';
    const o = c.overlay;
    const edited = o && (o.kind === 'number' || o.kind === 'text') && o.row.key === row.key ? (o.kind === 'number' ? o.input.text : o.input.shown()) : null;
    const focus = (): void => { this.crumbFocus = false; c.focus(i); };
    const w = this.#rows.build(row, state, edited === null ? {} : { text: edited, caret: true }, row.selectable ? {
      region: { id: valueId, role: 'value', label: row.valueText, rowKey: row.key, origin: row.valueOrigin },
      handlers: { click: () => { focus(); this.#click(row); }, cursor: 'pointer' },
    } : {});
    w.region = { id: rowId, role: 'row', label: colourCode(row.prompt).text, rowKey: row.key, origin: row.origin, focused };
    if (row.selectable) w.handlers = { click: () => { focus(); if (row.kind === 'ref' || row.kind === 'action' || row.kind === 'resetButton') c.activate(row); } };
    return w;
  }

  #click(row: PageRow): void {
    const c = this.controller;
    if (c.overlay) c.cancel();
    // A click on a switch turns it over at once.
    if (row.kind === 'checkbox' && c.canEdit(row)) c.step(row, 1);
    else c.activate(row);
  }

  #crumb(p: Painter): Widget {
    const id = 'breadcrumb';
    const styles = this.#crumbStyles;
    const text = (this.controller.page?.breadcrumb ?? []).map((t) => colourCode(t).text.trim()).join('\\');
    const hover = p.hovered(id);
    const state: WidgetState = this.crumbFocus ? 'focus' : hover ? 'hover' : 'normal';
    return make('flow', this.#sheets.row(ROW.crumb), {
      state, set: { height: this.#crumbHeight() },
      region: { id, role: 'button', label: text, focused: this.crumbFocus },
      handlers: { click: () => this.#back(), cursor: 'pointer' },
      children: styles ? [make('picture', styles.arrow, { state: hover ? 'hover' : 'normal' }), make('label', styles.label, { text, state })] : [],
    });
  }

  #crumbHeight(): number {
    const s = this.#sheets.row(ROW.crumb);
    const arrow = this.#crumbStyles?.arrow.px(P.height) ?? 25;
    return 2 * s.px(P.paddingTop) + arrow + MEASURED.crumbExtra;
  }

  /** Height with the gap to the next row. The first row of a sub page also counts the line above it. */
  #rowHeight(row: PageRow): number {
    const gap = this.#listStyle()?.px(P.childGap) ?? 0;
    let h = isBlank(row) ? 0 : this.#heights.get(row);
    if (h === undefined) {
      h = measure(this.#rows.build(row, 'normal'), this.#page?.size.width ?? 1024, this.#tools.layout).height + gap;
      this.#heights.set(row, h);
    }
    const c = this.controller as SetupController | undefined;
    return h + (c && c.depth > 0 && c.rows[0] === row ? this.#crumbHeight() + gap : 0);
  }

  #scrollBar(p: Painter, list: Placed): void {
    const c = this.controller;
    const m = MEASURED.scrollBar;
    const total = c.list.total();
    const view = list.rect.height;
    if (total <= view) return;
    const track = { start: list.rect.y, length: view };
    const thumb = scrollThumb(track, total, view, c.list.scroll, 20);
    const x = list.rect.x - list.widget.style.px(P.x) + (this.#page?.panel?.style.px(P.width) ?? list.rect.width) - m.right;
    const rect = { x, y: thumb.start, width: m.width, height: thumb.length };
    p.rect(rect, m.colour);
    const room = Math.max(1, view - thumb.length);
    p.region({ id: 'scroll-bar', role: 'region', rect: { x: x - 5, y: list.rect.y, width: m.width + 10, height: view } }, {
      drag: (_x, y) => { c.list.scrollTo(Math.round(((y - list.rect.y - thumb.length / 2) / room) * (total - view))); },
    });
  }

  /** Open drop-down below its field, or above it when there is no room (hwj-16). */
  #popup(p: Painter, placed: Placed): void {
    const o = this.controller.overlay;
    if (o?.kind !== 'options') return;
    const field = this.#find(placed, `value:${o.row.key}`);
    if (!field) return;
    const m = MEASURED.popup;
    const inset = MEASURED.controlInset;
    const visible = o.popup.list.visible();
    const s = this.#sheets.row(ROW.combo);
    // 22 pixels were measured with 14 pixel text.
    const itemHeight = layoutRules.lineStep(s.px(P.fontSize) || 14) + m.itemExtra;
    const height = Math.min(o.popup.options.length, m.visible) * itemHeight + 2;
    const x = field.rect.x + inset;
    const width = field.rect.width - 2 * inset;
    const below = field.rect.y + field.rect.height - inset + m.gapY;
    const bottom = (this.#page?.size.height ?? 768) - 80;
    const y = below + height <= bottom ? below : Math.max(0, field.rect.y + inset - m.gapY - height);
    const box = { x, y, width, height };
    p.modal();
    p.region({ id: 'popup-outside', role: 'region', rect: { x: 0, y: 0, ...this.#ctx.size } }, { click: () => this.controller.cancel() });
    const textX = s.px(P.contentX) + s.px(P.innerPad) + m.textX - inset;
    drawBox(p, box, s.state(P.fieldBorder, 'normal') ?? 0xffffffff, s.state(P.fieldFill, 'focus') ?? 0xff000000);
    p.region({ id: 'popup', role: 'dialog', rect: box, label: colourCode(o.row.prompt).text }, { wheel: (d) => { o.popup.list.scrollBy(Math.sign(d)); } });
    const font = this.#assets.font(s);
    for (const v of visible) {
      const option = o.popup.options[v.index]!;
      const r = { x, y: y + v.top * itemHeight, width, height: itemHeight };
      const id = `option:${v.index}`;
      const focused = v.index === o.popup.list.index;
      const state: WidgetState = focused ? 'focus' : p.hovered(id) ? 'hover' : 'normal';
      const back = s.state(P.entryBackground, state);
      if (back) p.rect(r, back);
      if (font) p.text(font, cutText(option.text, font, width - 2 * textX, ''), x + textX, r.y + paintRules.ascent(s.px(P.fontSize)), s.state(P.entryColour, state) ?? 0xffffffff);
      p.region({ id, role: 'value', rect: r, label: option.text, focused }, { click: () => { o.popup.list.select(v.index); this.controller.commit(); }, cursor: 'pointer' });
    }
  }

  #clock(p: Painter, r: Rect, s: Style, hot?: boolean): void {
    const m = MEASURED.clock;
    const size = s.px(P.fontSize) || 16;
    // Measured with 16 pixel text in a 170 pixel box; other sizes are scaled and not compared yet.
    const kx = r.width / 170;
    const ky = size / 16;
    const now = new Date(this.#ctx.hardware.get().clockMs);
    // The large screen stores no size for it. Read off tpu-01 and tpu-04.
    const tall = r.width > 300 && !s.has(P.fontSize) ? m.tall : null;
    const [dateSize, timeSize] = tall ? [tall.date, tall.time] : [Math.round(size * m.dateSize), size * m.timeSize];
    const small = this.#assets.fontAt(s.guid(P.font), dateSize);
    const large = this.#assets.fontAt(s.guid(P.font), timeSize);
    const hover = hot ?? p.hovered('clock');
    const colour = s.state(P.colour, hover ? 'hover' : 'normal') ?? 0xffffffff;
    const day = DAYS[now.getUTCDay()]!;
    if (small && large) {
      const up = paintRules.ascent(dateSize);
      p.text(small, `${two(now.getUTCMonth() + 1)}/${two(now.getUTCDate())}/${now.getUTCFullYear()}`, r.x, r.y + (tall?.dateY ?? Math.round(m.dateY * ky)) + up, colour);
      p.text(small, this.#texts.find(day) ?? day, r.x, r.y + (tall?.dayY ?? Math.round(m.dayY * ky)) + up, colour);
      p.text(large, `${two(now.getUTCHours())}:${two(now.getUTCMinutes())}`, r.x + Math.round(m.timeX * kx), r.y + (tall?.timeY ?? Math.round(m.timeY * ky)) + paintRules.ascent(timeSize), colour);
    }
    const icon = this.#assets.icon(s, p.hovered('clock') ? 'hover' : 'normal');
    if (icon) p.picture(icon, r.x + r.width - icon.width, r.y);
    if (hot === undefined) p.region({ id: 'clock', role: 'button', label: 'Date and time', rect: r, origin: { tag: 'simulated' } }, { click: () => this.#run('Date and time'), cursor: 'pointer' });
    p.mask({ ...r, width: r.width });
  }

  #find(placed: Placed, regionId: string): Placed | null {
    for (const x of placedWalk([placed])) if (x.widget.region?.id === regionId) return x;
    return null;
  }
}
