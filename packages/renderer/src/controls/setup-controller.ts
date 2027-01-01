import type { ChangeEntry, DefaultsKind, FormRef, HostRequest, KeyInput, PageRow, PageView, QuestionValue, SetupSession, TabInfo } from '@aptio/contracts';
import { HelpPanel, MessageDialog, OptionPopup, OrderedListEditor, PasswordDialog, SaveDialog, SearchPanel, TabBar } from './dialogs.ts';
import { DateTimeInput, NumericInput, TextInput } from './inputs.ts';
import { ListModel } from './list.ts';
import { plainText } from '../markup.ts';

export type SetupCommand =
  | 'up' | 'down' | 'page-up' | 'page-down' | 'home' | 'end'
  | 'tab-previous' | 'tab-next' | 'select' | 'back' | 'exit' | 'next-field'
  | 'increase' | 'decrease' | 'help' | 'search'
  | 'previous-values' | 'optimized-defaults' | 'failsafe-defaults' | 'user-defaults'
  | 'save-exit' | 'save-reset' | 'discard-exit' | 'screenshot';

/** Key names as in KeyInput.key, with 'shift+', 'ctrl+' or 'alt+' in front, in that order. */
export type SetupKeyMap = Record<string, SetupCommand>;

export type SetupOverlay =
  /** `pick` takes the choice when the list does not belong to a setting. */
  | { kind: 'options'; row: PageRow; popup: OptionPopup; pick?: (value: QuestionValue) => void }
  | { kind: 'clock'; title: string; date: DateTimeInput; time: DateTimeInput; part: 'date' | 'time'; done: (ms: number) => void }
  | { kind: 'number'; row: PageRow; input: NumericInput }
  | { kind: 'text'; row: PageRow; input: TextInput; error: string | null; pick?: (value: QuestionValue) => void }
  | { kind: 'password'; row: PageRow; dialog: PasswordDialog }
  | { kind: 'ordered'; row: PageRow; editor: OrderedListEditor }
  | { kind: 'message'; dialog: MessageDialog; done: (choice: string | null) => void }
  | { kind: 'save'; dialog: SaveDialog; then: 'exit' | 'reset' | 'stay' }
  | { kind: 'help'; panel: HelpPanel }
  | { kind: 'search'; panel: SearchPanel<{ ref: FormRef; row: PageRow; path: string[] }> };

/** Wording of the dialogs. Packs pass the firmware's own strings when they find them. */
export interface SetupTexts {
  yes: string; no: string; ok: string; cancel: string;
  saveExitTitle: string; saveExitText: string;
  saveResetTitle: string; saveResetText: string;
  saveTitle: string; saveText: string;
  exitTitle: string; exitText: string;
  discardTitle: string; discardText: string;
  previousTitle: string; previousText: string;
  optimizedTitle: string; optimizedText: string;
  failsafeTitle: string; failsafeText: string;
  userTitle: string; userText: string;
  saveUserTitle: string; saveUserText: string;
  invalidTitle: string; invalidText: string;
  /** After a number was set to the nearest limit. */
  adjustedText: string;
  warningTitle: string;
  helpTitle: string; helpText: string;
}

export const DEFAULT_TEXTS: SetupTexts = {
  yes: 'Yes', no: 'No', ok: 'Ok', cancel: 'Cancel',
  saveExitTitle: 'Save & Exit Setup', saveExitText: 'Save configuration and exit?',
  saveResetTitle: 'Save & reset', saveResetText: 'Save configuration and reset?',
  saveTitle: 'Save Setup Values', saveText: 'Save configuration?',
  exitTitle: 'Exit Without Saving', exitText: 'Quit without saving?',
  discardTitle: 'Load Previous Values', discardText: 'Load Previous Values?',
  previousTitle: 'Load Previous Values', previousText: 'Load Previous Values?',
  optimizedTitle: 'Load Optimized Defaults', optimizedText: 'Load Optimized Defaults?',
  failsafeTitle: 'Load Failsafe Defaults', failsafeText: 'Load Failsafe Defaults?',
  userTitle: 'Restore User Defaults', userText: 'Restore User Defaults?',
  saveUserTitle: 'Save Values as User Defaults', saveUserText: 'Save configuration?',
  invalidTitle: 'WARNING', invalidText: 'Invalid Input Range', adjustedText: 'Invalid input, auto adjusted!',
  warningTitle: 'Warning',
  helpTitle: 'General Help', helpText: '',
};

export interface SetupControllerOptions {
  keyMap: SetupKeyMap;
  /** Visible height of the row area, in rows or, with `rowHeight`, in pixels. */
  viewport: number;
  rowHeight?: (row: PageRow) => number;
  /** Entries shown at once in option popups, change lists and search results. */
  popupViewport?: number;
  texts?: Partial<SetupTexts>;
  /** Down on the last row goes to the first one. */
  wrap?: boolean;
  /** Menus the vendor's setup leaves out of its tab bar. */
  tabFilter?: (tabs: TabInfo[]) => TabInfo[];
  /** Tabs can be changed from inside a submenu. Default false. */
  tabsInSubmenu?: boolean;
  /** Digits typed on a number row start editing. Default true. */
  typeToEdit?: boolean;
  focusButton?: 'yes' | 'no';
  /** Pack-specific commands and rows. Return true when handled. */
  onCommand?: (command: SetupCommand, c: SetupController) => boolean;
  onActivate?: (row: PageRow, c: SetupController) => boolean;
  /** Rows that the setup itself adds to a page, such as those of "My Favorites". */
  pageFilter?: (page: PageView) => PageView;
  onSaved?: (changes: ChangeEntry[]) => void;
}

export interface ControllerContext {
  session: SetupSession;
  requestRedraw(): void;
  request(req: HostRequest): void;
}

interface Level { ref: FormRef; focusKey: string | null; scroll: number }

/**
 * Behaviour of a setup utility without its look: tabs, submenu stack, row focus, editors,
 * dialogs. A pack draws `page`, `list` and `overlay` and calls the methods from its regions.
 */
export class SetupController {
  readonly session: SetupSession;
  readonly tabBar = new TabBar();
  readonly list: ListModel;
  readonly options: SetupControllerOptions;
  readonly texts: SetupTexts;
  tabs: TabInfo[] = [];
  page: PageView | null = null;
  /** Rows shown in the current view mode, in order. */
  rows: PageRow[] = [];
  overlay: SetupOverlay | null = null;
  /** Field editor of the focused date or time row. */
  dateTime: DateTimeInput | null = null;
  readonly #ctx: ControllerContext;
  #stack: Level[] = [];
  readonly #unsubscribe: () => void;

  constructor(ctx: ControllerContext, options: SetupControllerOptions) {
    this.#ctx = ctx;
    this.session = ctx.session;
    this.options = options;
    this.texts = { ...DEFAULT_TEXTS, ...options.texts };
    this.list = new ListModel({
      viewport: options.viewport,
      wrap: options.wrap ?? false,
      selectable: (i) => this.rows[i]?.selectable ?? false,
      ...(options.rowHeight ? { height: (i: number) => { const r = this.rows[i]; return r ? options.rowHeight!(r) : 0; } } : {}),
    });
    this.selectTab(0);
    this.#unsubscribe = this.session.subscribe(() => { this.refresh(); ctx.requestRedraw(); });
  }

  dispose(): void { this.#unsubscribe(); }

  // ----- what to draw

  get focused(): PageRow | null { return this.rows[this.list.index] ?? null; }
  /** 0 on a tab's own page, 1 and more in submenus. */
  get depth(): number { return Math.max(0, this.#stack.length - 1); }
  /** Titles from the tab's own page down to the open one. */
  get trail(): string[] { return this.#stack.map((s) => this.session.page(s.ref).title); }
  get ref(): FormRef | null { return this.#stack.at(-1)?.ref ?? null; }

  /** Reads the page again: values, visibility and run-time rows can change at any time. */
  refresh(): void {
    this.tabs = this.#readTabs();
    this.tabBar.setCount(this.tabs.length);
    const level = this.#stack.at(-1);
    if (!level) {
      if (this.tabs.length > 0) this.selectTab(this.tabBar.index);
      return;
    }
    const old = this.list.index;
    const inView = this.list.focusVisible();
    const key = this.focused?.key ?? level.focusKey;
    this.#read(level.ref);
    const at = key === null ? -1 : this.rows.findIndex((r) => r.key === key);
    this.list.setCount(this.rows.length, at >= 0 ? at : Math.max(0, old), inView);
    this.#syncDateTime();
  }

  #read(ref: FormRef): void {
    const page = this.session.page(ref);
    this.page = this.options.pageFilter?.(page) ?? page;
    this.rows = this.page.rows.filter((r) => r.visible || this.session.viewMode === 'show-hidden');
  }

  // ----- navigation

  #readTabs(): TabInfo[] {
    const tabs = this.session.tabs();
    return this.options.tabFilter?.(tabs) ?? tabs;
  }

  selectTab(index: number): boolean {
    this.tabs = this.#readTabs();
    this.tabBar.setCount(this.tabs.length);
    const tab = this.tabs[index];
    if (!tab) return false;
    this.tabBar.index = index;
    this.overlay = null;
    this.#stack = [{ ref: { formSetId: tab.formSetId, formId: tab.formId }, focusKey: null, scroll: 0 }];
    this.#open();
    return true;
  }

  /** Opens a page above the current one. */
  open(ref: FormRef, focusKey: string | null = null): void {
    this.#remember();
    this.#stack.push({ ref, focusKey, scroll: 0 });
    this.#open();
  }

  /** One page up. False on a tab's own page. */
  back(): boolean {
    if (this.#stack.length < 2) return false;
    this.#stack.pop();
    this.#open();
    return true;
  }

  /** Jumps to a row anywhere, for search and favourites. */
  goTo(ref: FormRef, rowKey: string): void {
    this.overlay = null;
    const tab = this.tabs.findIndex((t) => t.formSetId === ref.formSetId && t.formId === ref.formId);
    if (tab >= 0) {
      this.selectTab(tab);
      const i = this.rows.findIndex((r) => r.key === rowKey);
      if (i >= 0) this.focus(i);
    } else {
      this.#remember();
      this.#stack = this.#stack.slice(0, 1);
      this.#stack.push({ ref, focusKey: rowKey, scroll: 0 });
      this.#open();
    }
    this.#ctx.requestRedraw();
  }

  focus(index: number): boolean {
    const changed = this.list.select(index);
    if (changed) this.#syncDateTime();
    return changed;
  }

  #open(): void {
    const level = this.#stack.at(-1);
    if (!level) return;
    this.dateTime = null;
    this.#read(level.ref);
    this.list.scroll = level.scroll;
    // A page opens at its top even when the first selectable row lies further down (seen on a real board).
    this.list.setCount(this.rows.length, Math.max(0, level.focusKey === null ? 0 : this.rows.findIndex((r) => r.key === level.focusKey)), level.focusKey !== null);
    this.#syncDateTime();
    this.#ctx.requestRedraw();
  }

  #remember(): void {
    const level = this.#stack.at(-1);
    if (level) { level.focusKey = this.focused?.key ?? null; level.scroll = this.list.scroll; }
  }

  #syncDateTime(): void {
    const row = this.focused;
    if ((row?.kind !== 'date' && row?.kind !== 'time') || !Array.isArray(row.value) || row.grayed) {
      this.dateTime = null;
      return;
    }
    const old = this.dateTime;
    if (old && old.kind === row.kind && this.#dateTimeKey === row.key) {
      if (old.typed === '') old.parts = [...row.value];
    } else {
      this.dateTime = new DateTimeInput(row.kind, row.value);
      this.#dateTimeKey = row.key;
    }
  }
  #dateTimeKey = '';

  // ----- keyboard

  key(k: KeyInput): boolean {
    const used = this.overlay ? this.#overlayKey(k) : this.#pageKey(k);
    if (used) this.#ctx.requestRedraw();
    return used;
  }

  #pageKey(k: KeyInput): boolean {
    const row = this.focused;
    if (this.dateTime && row) {
      const r = this.dateTime.key(k);
      if (r === 'commit') this.#set(row.key, [...this.dateTime.parts]);
      if (r !== 'none') return true;
    }
    const command = this.options.keyMap[keyName(k)];
    if (command) return this.run(command);
    if ((this.options.typeToEdit ?? true) && row?.kind === 'numeric' && this.canEdit(row) && !row.entry?.options && !k.ctrl && !k.alt && (row.entry ? /^[0-9a-z.]$/i : /^[0-9a-f]$/i).test(k.key)) {
      const input = this.#numeric(row);
      if (input.key(k) === 'changed') {
        this.overlay = { kind: 'number', row, input };
        return true;
      }
    }
    return false;
  }

  /** Runs a command as if its key was pressed. */
  run(command: SetupCommand): boolean {
    if (this.options.onCommand?.(command, this)) return true;
    const row = this.focused;
    const t = this.texts;
    switch (command) {
      case 'up': this.list.move(-1); break;
      case 'down': this.list.move(1); break;
      case 'page-up': this.list.page(-1); break;
      case 'page-down': this.list.page(1); break;
      case 'home': this.list.home(); break;
      case 'end': this.list.end(); break;
      case 'tab-previous':
      case 'tab-next':
        if (this.depth > 0 && !this.options.tabsInSubmenu) return true;
        if (this.tabBar.move(command === 'tab-next' ? 1 : -1)) this.selectTab(this.tabBar.index);
        break;
      case 'select':
        if (this.dateTime) this.dateTime.nextField();
        else if (row) this.activate(row);
        break;
      case 'next-field':
        if (this.dateTime) this.dateTime.nextField();
        else this.list.move(1);
        break;
      case 'back': if (!this.back()) this.confirmExit(); break;
      case 'exit':
      case 'discard-exit': this.confirmExit(); break;
      case 'increase':
      case 'decrease': if (row) this.step(row, command === 'increase' ? 1 : -1); break;
      case 'help': this.showHelp(t.helpTitle, t.helpText); break;
      case 'search': this.showSearch(); break;
      case 'previous-values': this.confirmDefaults('previous'); break;
      case 'optimized-defaults': this.confirmDefaults('optimized'); break;
      case 'failsafe-defaults': this.confirmDefaults('failsafe'); break;
      case 'user-defaults': this.confirmDefaults('user'); break;
      case 'save-exit': this.confirmSave('exit'); break;
      case 'save-reset': this.confirmSave('reset'); break;
      case 'screenshot': this.#ctx.request({ type: 'screenshot' }); break;
    }
    this.#syncDateTime();
    this.#ctx.requestRedraw();
    return true;
  }

  #overlayKey(k: KeyInput): boolean {
    const o = this.overlay!;
    if (o.kind === 'clock') { this.#clockKey(o, k); return true; }
    const control = o.kind === 'options' || o.kind === 'ordered' ? (o.kind === 'options' ? o.popup : o.editor)
      : o.kind === 'number' || o.kind === 'text' ? o.input
        : o.kind === 'help' || o.kind === 'search' ? o.panel : o.dialog;
    const r = control.key(k);
    if (r === 'commit') this.commit();
    else if (r === 'cancel') this.cancel();
    else if (r === 'none' && o.kind === 'number' && (k.key === '+' || k.key === '-')) {
      if (o.input.entry?.type) this.commit();
      this.overlay = null;
      this.step(o.row, k.key === '+' ? 1 : -1);
    } else if (r === 'none' && o.kind === 'number') {
      // Leaving the field with a cursor key takes the typed number.
      const command = this.options.keyMap[keyName(k)];
      if (command === 'up' || command === 'down' || command === 'next-field') {
        this.commit();
        if (!this.overlay) this.run(command);
        return true;
      }
    }
    // An open dialog takes every key, but leaves the browser's own shortcuts alone.
    return r !== 'none' || !(k.ctrl || k.alt || /^F\d+$/.test(k.key)) || k.key in this.options.keyMap;
  }

  // ----- editing

  canEdit(row: PageRow): boolean {
    return row.selectable && !row.grayed && !(row.question?.flags.readOnly ?? false);
  }

  /**
   * A reference to the page it stands on: a button whose work is done by firmware code, such as
   * "Save Changes and Exit".
   */
  opensNothing(row: PageRow): boolean {
    const here = this.ref;
    return row.kind === 'ref' && row.button === true || row.kind === 'ref' && row.target !== undefined && row.target.formId === here?.formId && row.target.formSetId === here.formSetId;
  }

  /** Enter, or a click on the row: opens the submenu, the editor or the dialog. */
  activate(row: PageRow): void {
    if (this.options.onActivate?.(row, this)) return;
    const viewport = this.options.popupViewport ?? 12;
    if (row.kind === 'ref') {
      if (row.grayed) return;
      if (row.target && !this.opensNothing(row)) this.open(row.target);
      else this.#action(row);
      return;
    }
    if (!this.canEdit(row)) return;
    switch (row.kind) {
      case 'checkbox':
        if (row.options && row.options.length > 0) this.overlay = { kind: 'options', row, popup: new OptionPopup(row.options, row.value, viewport) };
        else this.#set(row.key, !(row.value === true || row.value === 1));
        break;
      case 'oneOf':
        if (row.options && row.options.length > 0) this.overlay = { kind: 'options', row, popup: new OptionPopup(row.options, row.value, viewport) };
        break;
      case 'numeric':
        if (row.entry?.options) this.overlay = { kind: 'options', row, popup: new OptionPopup(row.entry.options, row.value, viewport) };
        else this.overlay = { kind: 'number', row, input: this.#numeric(row) };
        break;
      case 'orderedList': {
        const items = (Array.isArray(row.value) ? row.value : [])
          .map((value) => ({ value, text: row.options?.find((o) => o.value === value)?.text ?? String(value) }));
        if (items.length > 0) this.overlay = { kind: 'ordered', row, editor: new OrderedListEditor(items, viewport) };
        break;
      }
      case 'string':
        this.overlay = {
          kind: 'text', row, error: null,
          // "Auto" stands for no number, so typed digits take its place.
          input: new TextInput({ value: typeof row.value === 'string' && !(row.numeric && row.value === 'Auto') ? row.value : '', minLength: row.question?.minLength ?? 0, maxLength: Math.min(255, row.question?.maxLength || 40) }),
        };
        break;
      case 'password':
        this.overlay = { kind: 'password', row, dialog: new PasswordDialog(row.question?.minLength ?? 0, Math.min(64, row.question?.maxLength || 20)) };
        break;
      case 'action':
      case 'resetButton':
      case 'text': this.#action(row); break;
      default: break;
    }
    this.#ctx.requestRedraw();
  }

  #numeric(row: PageRow): NumericInput {
    const range = row.range ?? { min: 0, max: Number.MAX_SAFE_INTEGER, step: 0 };
    const value = typeof row.value === 'number' || typeof row.value === 'string' ? row.value : 0;
    return new NumericInput(value, { ...range, radix: row.question?.radix ?? 'dec' }, row.entry ?? null);
  }

  step(row: PageRow, direction: 1 | -1): void {
    if (!this.canEdit(row)) return;
    if (this.dateTime && row.key === this.focused?.key) this.#set(row.key, this.dateTime.step(direction));
    else if (row.kind === 'oneOf' || row.kind === 'numeric' || row.kind === 'checkbox' || (row.kind === 'string' && row.numeric)) {
      const r = this.session.step(row.key, direction);
      if (!r.ok) this.refuse(r.reason);
      else if (r.warning) this.warn(r.warning);
    }
  }

  /** The same as Enter in the open editor or dialog. */
  commit(): void {
    const o = this.overlay;
    if (!o) return;
    switch (o.kind) {
      case 'options': {
        const pick = o.popup.choice;
        this.overlay = null;
        if (pick && o.pick) o.pick(pick.value);
        else if (pick) this.#set(o.row.key, pick.value);
        break;
      }
      case 'number': {
        const v = o.input.value();
        this.overlay = null;
        if (v !== null) this.#set(o.row.key, v);
        else if (o.input.error === 'range' && o.row.range?.outside === 'nearest') {
          this.#set(o.row.key, o.input.clamped());
          if (!this.overlay) this.message({ title: '', text: this.texts.adjustedText, buttons: [{ id: 'ok', label: this.texts.ok }] });
        } else if (!o.input.entry?.type) this.refuse(this.texts.invalidText);
        break;
      }
      case 'text':
        if (!o.input.longEnough()) { o.error = 'too-short'; break; }
        this.overlay = null;
        if (o.pick) o.pick(o.input.value); else this.#set(o.row.key, o.input.value);
        break;
      case 'password': this.overlay = null; break;
      case 'ordered': this.overlay = null; this.#set(o.row.key, o.editor.value()); break;
      case 'message': this.overlay = null; o.done(o.dialog.choice); break;
      case 'save': {
        this.overlay = null;
        if (o.dialog.choice !== 'yes') break;
        const changes = this.session.changes();
        const r = this.session.save();
        if (r.ok) this.options.onSaved?.(changes);
        if (!r.ok) this.refuse(r.reason);
        else if (o.then !== 'stay') this.#ctx.request({ type: o.then, saved: true });
        break;
      }
      case 'clock': {
        for (const part of [o.date, o.time]) if (part.typed !== '') { part.nextField(); part.nextField(-1); }
        const [y = 0, m = 1, d = 1] = o.date.parts;
        const [h, min, s] = o.time.parts;
        this.overlay = null;
        o.done(Date.UTC(y, m - 1, d, h, min, s));
        break;
      }
      case 'help': this.overlay = null; break;
      case 'search': {
        const hit = o.panel.choice;
        if (hit) this.goTo(hit.ref, hit.row.key);
        break;
      }
    }
    this.#ctx.requestRedraw();
  }

  /** The same as Esc in the open editor or dialog. */
  cancel(): void {
    const o = this.overlay;
    this.overlay = null;
    if (o?.kind === 'message') o.done(o.dialog.cancelId);
    this.#ctx.requestRedraw();
  }

  #set(key: string, value: QuestionValue): void {
    const r = this.session.setValue(key, value);
    if (!r.ok) this.refuse(r.reason);
    else if (r.warning) this.warn(r.warning);
    this.refresh();
  }

  // ----- dialogs

  message(o: ConstructorParameters<typeof MessageDialog>[0], done: (choice: string | null) => void = () => {}): void {
    this.overlay = { kind: 'message', dialog: new MessageDialog(o), done };
    this.#ctx.requestRedraw();
  }

  refuse(reason: string): void {
    this.message({ title: this.texts.invalidTitle, text: reason, buttons: [{ id: 'ok', label: this.texts.ok }] });
  }

  /** Text of a WarningIf: the value was accepted. */
  warn(text: string): void {
    this.message({ title: this.texts.warningTitle, text, buttons: [{ id: 'ok', label: this.texts.ok }] });
  }

  #yesNo(): { buttons: { id: string; label: string; hotkey: string }[]; focus: string; cancelId: string } {
    return {
      buttons: [{ id: 'yes', label: this.texts.yes, hotkey: 'y' }, { id: 'no', label: this.texts.no, hotkey: 'n' }],
      focus: this.options.focusButton ?? 'yes', cancelId: 'no',
    };
  }

  ask(title: string, text: string, yes: () => void): void {
    this.message({ title, text, ...this.#yesNo() }, (c) => { if (c === 'yes') yes(); });
  }

  confirmDefaults(kind: DefaultsKind): void {
    const t = this.texts;
    const [title, text] = kind === 'previous' ? [t.previousTitle, t.previousText]
      : kind === 'optimized' ? [t.optimizedTitle, t.optimizedText]
        : kind === 'failsafe' ? [t.failsafeTitle, t.failsafeText] : [t.userTitle, t.userText];
    this.ask(title, text, () => { this.session.loadDefaults(kind); this.refresh(); });
  }

  confirmSave(then: 'exit' | 'reset' | 'stay'): void {
    const t = this.texts;
    const [title, text] = then === 'exit' ? [t.saveExitTitle, t.saveExitText] : then === 'reset' ? [t.saveResetTitle, t.saveResetText] : [t.saveTitle, t.saveText];
    const changes: ChangeEntry[] = this.session.changes();
    this.overlay = { kind: 'save', then, dialog: new SaveDialog({ title, text, changes, viewport: this.options.popupViewport ?? 12, ...this.#yesNo() }) };
    this.#ctx.requestRedraw();
  }

  /** `then` 'reset' for boards that restart when setup is left. */
  confirmExit(then: 'exit' | 'reset' = 'exit'): void {
    this.ask(this.texts.exitTitle, this.texts.exitText, () => {
      this.session.discard();
      this.#ctx.request({ type: then, saved: false });
    });
  }

  showHelp(title: string, text: string): void {
    this.overlay = { kind: 'help', panel: new HelpPanel(title, text, this.options.popupViewport ?? 12) };
    this.#ctx.requestRedraw();
  }

  /** A list whose choice is not the value of a setting, such as the languages of the setup. */
  choose(title: string, options: ConstructorParameters<typeof OptionPopup>[0], value: QuestionValue | null, pick: (value: QuestionValue) => void): void {
    this.overlay = { kind: 'options', row: { ...looseRow(title), value: value ?? '', options }, popup: new OptionPopup(options, value, this.options.popupViewport ?? 12), pick };
    this.#ctx.requestRedraw();
  }

  askText(title: string, value: string, maxLength: number, pick: (value: QuestionValue) => void): void {
    this.overlay = { kind: 'text', row: { ...looseRow(title), kind: 'string', value }, error: null, input: new TextInput({ value, minLength: 1, maxLength }), pick };
    this.#ctx.requestRedraw();
  }

  showClock(title: string, ms: number, done: (ms: number) => void): void {
    const now = new Date(ms);
    this.overlay = {
      kind: 'clock', title, part: 'date', done,
      date: new DateTimeInput('date', [now.getUTCFullYear(), now.getUTCMonth() + 1, now.getUTCDate()]),
      time: new DateTimeInput('time', [now.getUTCHours(), now.getUTCMinutes(), now.getUTCSeconds()]),
    };
    this.#ctx.requestRedraw();
  }

  #clockKey(o: Extract<SetupOverlay, { kind: 'clock' }>, k: KeyInput): void {
    const field = o[o.part];
    const move = (by: 1 | -1): void => {
      const last = field.field === (by > 0 ? 2 : 0);
      field.nextField(by);
      if (!last) return;
      o.part = o.part === 'date' ? 'time' : 'date';
      o[o.part].field = by > 0 ? 0 : 2;
    };
    if (k.key === 'Escape') this.cancel();
    else if (k.key === 'Enter') this.commit();
    else if (k.key === 'ArrowRight' || (k.key === 'Tab' && !k.shift)) move(1);
    else if (k.key === 'ArrowLeft' || k.key === 'Tab') move(-1);
    else if (k.key === 'ArrowUp' || k.key === '+') field.step(1);
    else if (k.key === 'ArrowDown' || k.key === '-') field.step(-1);
    else if (field.key(k) === 'commit') move(1);
  }

  showSearch(): void {
    const find = (text: string): { item: { ref: FormRef; row: PageRow; path: string[] }; label: string }[] =>
      this.session.search(text).slice(0, 500).map((item) => ({ item, label: item.row.prompt }));
    this.overlay = { kind: 'search', panel: new SearchPanel(find, this.options.popupViewport ?? 12) };
    this.#ctx.requestRedraw();
  }

  // ----- rows that act

  /**
   * Handlers of action rows are firmware code and are not run. The usual rows of the exit page are
   * recognised by their English text; everything else is reported as not simulated.
   */
  #action(row: PageRow): void {
    const name = plainText(this.englishPrompt(row) ?? row.prompt).trim();
    const t = this.texts;
    const known = ACTIONS.find(([re]) => re.test(name))?.[1];
    switch (known) {
      case 'save-exit': this.confirmSave('exit'); break;
      case 'save-reset': this.confirmSave('reset'); break;
      case 'save': this.confirmSave('stay'); break;
      case 'discard-exit': this.confirmExit('exit'); break;
      case 'discard-reset': this.confirmExit('reset'); break;
      case 'discard': this.ask(t.discardTitle, t.discardText, () => { this.session.discard(); this.refresh(); }); break;
      case 'optimized': this.confirmDefaults('optimized'); break;
      case 'failsafe': this.confirmDefaults('failsafe'); break;
      case 'user': this.confirmDefaults('user'); break;
      case 'save-user': this.ask(t.saveUserTitle, t.saveUserText, () => this.session.saveUserDefaults()); break;
      // A submenu that is missing in the file does nothing.
      default: if (row.button) this.#ctx.request({ type: 'blocked-function', name, reason: 'not-drawn' });
        else if (row.kind !== 'text' && !(row.kind === 'ref' && !row.target)) this.#ctx.request({ type: 'blocked-function', name });
    }
  }

  englishPrompt(row: PageRow): string | null {
    const id = row.question?.promptId;
    const ref = this.ref;
    if (id === undefined || !ref) return null;
    const { model } = this.session;
    const table = model.formSets.find((f) => f.id === ref.formSetId)?.stringTableId;
    const languages = model.stringTables.find((s) => s.id === table)?.languages;
    if (!languages) return null;
    const english = Object.keys(languages).find((l) => /^en(?:-|$)|^eng/i.test(l));
    return english ? (languages[english]?.[id] ?? null) : null;
  }
}

/** A window of the setup itself, that is not about a setting. */
const looseRow = (title: string): PageRow => ({
  key: `list:${title}`, kind: 'oneOf', prompt: title, help: '', valueText: '', value: '', visible: true, hiddenReasons: [], grayed: false, uncertain: false, changed: false,
  selectable: true, origin: { tag: 'simulated' }, valueOrigin: { tag: 'simulated' },
});

/** Order matters: the first match wins. */
const ACTIONS: [RegExp, 'save-exit' | 'save-reset' | 'save' | 'discard-exit' | 'discard-reset' | 'discard' | 'optimized' | 'failsafe' | 'user' | 'save-user'][] = [
  [/^save (?:changes|configuration)? ?(?:and|&) ?reset/i, 'save-reset'],
  [/^save (?:changes|configuration)? ?(?:and|&) ?(?:exit|quit)/i, 'save-exit'],
  [/^discard (?:changes)? ?(?:and|&) ?reset/i, 'discard-reset'],
  [/^(?:discard (?:changes)? ?(?:and|&) ?exit|exit without saving)/i, 'discard-exit'],
  [/^save as user defaults/i, 'save-user'],
  [/^restore user defaults/i, 'user'],
  [/^(?:restore defaults|(?:load|restore) (?:optimi[sz]ed|optimal|setup) defaults)/i, 'optimized'],
  [/^load fail-?safe defaults/i, 'failsafe'],
  [/^save changes$/i, 'save'],
  [/^discard changes$/i, 'discard'],
];

export function keyName(k: KeyInput): string {
  const special = k.key.length > 1;
  return `${k.shift && special ? 'shift+' : ''}${k.ctrl ? 'ctrl+' : ''}${k.alt ? 'alt+' : ''}${k.key}`;
}
