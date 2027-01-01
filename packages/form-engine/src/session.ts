import type {
  ChangeEntry, DefaultsKind, Expr, ExprToken, FirmwareModel, Form, FormItem, FormRef, FormSet, HiddenReason, OptionValue,
  Origin, PageRow, PageView, Profile, ProfileImportReport, Question, QuestionValue, RuntimeRowProvider, SetResult,
  SetupSession, StringTable, TabInfo, TextEntry, Tri, ViewMode, Visibility,
} from '@aptio/contracts';
import { UNDEFINED, UNKNOWN, evaluate, evaluateCondition } from './expr.ts';
import type { ExprContext, ExprValue } from './expr.ts';
import { PASSWORD_MASK, formatValue, isPlaceholder } from './format.ts';
import { exportProfile, importProfile } from './profile.ts';
import type { ProfileHost } from './profile.ts';
import { Stores, bitsOf, displayed, fromRaw, holdsValue, toRaw } from './stores.ts';
import type { Layer, Place } from './stores.ts';

export interface SessionOptions {
  language?: string;
  variantId?: string;
  /** Clock of the virtual board, in milliseconds. For repeatable tests and captures. */
  now?: () => number;
}

export type SetOutcome = SetResult;

/** `set` is the item's own form set; `page` is the one that `form` belongs to, when the item stands on a page of another. */
export interface Entry { set: SetContext; form: Form; item: FormItem; page?: SetContext }
export interface QuestionEntry extends Entry { item: Question }

interface Status { reasons: HiddenReason[]; uncertain: boolean }
interface Path { titles: string[]; depth: number }
interface Link { set: SetContext; item: Question; to: string }
interface Placed { set: SetContext; item: FormItem; reason?: Origin }
interface SearchEntry { set: SetContext; form: Form; hay: Map<string, string> }

const formKey = (formSetId: string, formId: number): string => `${formSetId}|${formId}`;
const isInternal = (language: string): boolean => /^x-/i.test(language);
const isEnglish = (language: string): boolean => /^en(-|$|g$)/i.test(language);
const CLOCK = '~clock';
/** File GUID of AMI's Setup module. */
const AMI_SETUP = '899407D7-99FE-43D8-9A21-79EC328CAC21';
/** HII gives every string package its own printable name as string 1. */
const LANGUAGE_NAME = 1;
/** UEFI marks form sets meant for the platform setup utility with this class. */
const SETUP_CLASS = '93039971-8545-4B04-B45E-32EB8326040E';

function isQuestion(item: FormItem): item is Question {
  return item.kind !== 'subtitle' && item.kind !== 'text';
}

/** HII texts may hold width control characters that are never drawn. */
function clean(text: string): string {
  return /[\u0000\ufff0-\ufff2]/.test(text) ? text.replace(/[\u0000\ufff0-\ufff2]/g, '') : text;
}

/** One form set: the scope of question IDs, string IDs and variable stores. */
export class SetContext implements ExprContext {
  readonly formSet: FormSet;
  readonly forms = new Map<number, Form>();
  readonly questions = new Map<number, Question>();
  /** The variants this form set belongs to. Empty: all of them. */
  variantIds: readonly string[] = [];
  current: Question | null = null;
  private readonly session: Session;
  private readonly table: StringTable | null;
  /** The choice of the setup language: its real options are added at run time. */
  languageQuestion: Question | null = null;
  private chain: Record<number, string>[] = [];
  private english: Record<number, string>[] = [];

  constructor(session: Session, formSet: FormSet, table: StringTable | null) {
    this.session = session;
    this.formSet = formSet;
    this.table = table;
    for (const form of formSet.forms) {
      if (!this.forms.has(form.formId)) this.forms.set(form.formId, form);
      for (const item of form.items) {
        // ID 0 is not a question ID: reset buttons and links from a board's own menu tables carry it.
        if (isQuestion(item) && item.questionId !== 0 && !this.questions.has(item.questionId)) this.questions.set(item.questionId, item);
      }
    }
    this.english = this.order(null);
    this.chain = this.english;
  }

  private order(language: string | null): Record<number, string>[] {
    if (!this.table) return [];
    const all = Object.keys(this.table.languages);
    const shown = all.some((l) => !isInternal(l)) ? all.filter((l) => !isInternal(l)) : all;
    const same = (l: string): boolean => language !== null && l.toLowerCase() === language.toLowerCase();
    const names = [...shown.filter(same), ...shown.filter((l) => !same(l) && l === 'en-US'), ...shown.filter((l) => !same(l) && l !== 'en-US' && isEnglish(l))];
    for (const l of shown) if (!names.includes(l)) names.push(l);
    return names.map((l) => this.table!.languages[l]!);
  }

  /** Languages for people. Names starting with "x-" hold AMI's internal names. */
  languages(): string[] {
    return this.table ? Object.keys(this.table.languages).filter((l) => !isInternal(l)) : [];
  }

  languageName(language: string): string {
    return clean(this.table?.languages[language]?.[LANGUAGE_NAME] ?? '') || language;
  }

  setLanguage(language: string): void {
    this.chain = this.order(language);
  }

  text(id: number, english = false): string {
    if (!id) return '';
    for (const strings of english ? this.english : this.chain) {
      const s = strings[id];
      if (typeof s === 'string') return clean(s);
    }
    return '';
  }

  question(questionId: number, formSetGuid?: string): ExprValue {
    const scope = formSetGuid ? this.session.setByGuid(formSetGuid, this) : this;
    const q = scope?.questions.get(questionId);
    return q ? this.session.exprValue(q) : UNKNOWN;
  }

  self(): ExprValue {
    return this.current ? this.session.exprValue(this.current) : UNKNOWN;
  }

  string(stringId: number): string | null {
    for (const strings of this.chain) {
      const s = strings[stringId];
      if (typeof s === 'string') return s;
    }
    return null;
  }

  /** EDK II grants every permission when the board has no user manager, which AMI setups do not have. */
  security(): Tri {
    return true;
  }

  store(varStoreId: string, offset: number, valueType: number): ExprValue {
    return this.session.readStore(varStoreId, offset, valueType, this);
  }
}

export class Session implements SetupSession, ProfileHost {
  readonly model: FirmwareModel;
  readonly sets: SetContext[] = [];
  readonly stores: Stores;
  private readonly byKey = new Map<string, QuestionEntry>();
  /** Every place of a question that stands in several forms, as on Gigabyte boards since Z490. */
  private readonly repeats = new Map<string, QuestionEntry[]>();
  private readonly borrowed = new Map<Form, (Placed & { before: number })[]>();
  private readonly byId = new Map<string, SetContext>();
  private readonly byGuid = new Map<string, SetContext[]>();
  private readonly listeners = new Set<() => void>();
  private readonly now: () => number;
  private clockOffset = 0;
  /** Only the fact that a password was entered. The text itself is dropped at once. */
  private passwords = new Set<string>();
  private savedPasswords = new Set<string>();
  private readonly dynamic = new Map<string, PageRow>();
  private dynamicValues = new Map<string, QuestionValue>();
  private savedDynamic = new Map<string, QuestionValue>();
  /** DisableIf results of items and forms. */
  private disabled = new Map<FormItem | Form, Tri>();
  /** The variables that expressions read: defaults are calculated against the defaults themselves. */
  private readLayer: Layer = 'current';
  /** Questions with a default whose condition or value cannot be known. */
  private readonly uncertainDefaults = new Set<string>();
  private readonly calculated = new Set<string>();
  /** Items under the same conditions share their arrays, so one result serves them all during one pass. */
  private pass: Map<Expr, Tri> | null = null;
  private provider: RuntimeRowProvider | null = null;
  private unsubscribeProvider: (() => void) | null = null;

  private lang: string;
  private mode: ViewMode = 'as-shipped';
  private variant: string | null;
  /** Counts everything that can change what a page shows; caches are valid for one count. */
  private revision = 0;
  private pages = new Map<string, { revision: number; second: number; view: PageView }>();
  private links: Map<string, Link[]> | null = null;
  private tabCache: { revision: number; tabs: TabInfo[] } | null = null;
  private pathCache: { revision: number; visible: Map<string, Path>; all: Map<string, Path> } | null = null;
  private index: { language: string; entries: SearchEntry[] } | null = null;

  constructor(model: FirmwareModel, options: SessionOptions = {}) {
    this.model = model;
    this.now = options.now ?? Date.now;
    const tables = new Map(model.stringTables.map((t) => [t.id, t]));
    for (const formSet of model.formSets) {
      if (this.byId.has(formSet.id)) continue;
      const set = new SetContext(this, formSet, formSet.stringTableId === null ? null : tables.get(formSet.stringTableId) ?? null);
      set.variantIds = formSet.variantId ? [formSet.variantId] : model.variants.filter((v) => v.formSetIds.includes(formSet.id)).map((v) => v.id);
      this.sets.push(set);
      this.byId.set(formSet.id, set);
      const guid = formSet.guid.toUpperCase();
      const same = this.byGuid.get(guid);
      if (same) same.push(set);
      else this.byGuid.set(guid, [set]);
      for (const form of formSet.forms) {
        for (const item of form.items) {
          if (!isQuestion(item)) continue;
          const entry: QuestionEntry = { set, form, item };
          const first = this.byKey.get(item.key);
          if (!first) { this.byKey.set(item.key, entry); continue; }
          const all = this.repeats.get(item.key);
          if (all) all.push(entry);
          else this.repeats.set(item.key, [first, entry]);
        }
      }
    }
    this.placeBorrowed();
    this.stores = new Stores(model);
    this.variant = options.variantId ?? null;
    const languages = this.languages();
    this.lang = options.language ?? languages.find((l) => l === 'en-US') ?? languages.find(isEnglish) ?? languages[0] ?? 'en-US';
    for (const set of this.sets) set.setLanguage(this.lang);
    // Forms of the old Framework format store the choice in "Lang".
    for (const name of ['PlatformLang', 'Lang']) {
      const languageStores = new Set(model.varStores.filter((v) => v.name === name).map((v) => v.id));
      for (const { set, item } of this.byKey.values()) {
        if (item.kind === 'oneOf' && item.storage && languageStores.has(item.storage.varStoreId)) set.languageQuestion ??= item;
      }
    }
    this.languageToStores();
    this.resolveDefaults();
    this.stores.load('optimized');
    this.stores.commit();
    this.startSetup();
  }

  /** A board's own pages may show items of other form sets, such as AMD's, next to those of its Setup. */
  private placeBorrowed(): void {
    for (const page of this.sets) {
      for (const form of page.formSet.forms) {
        const wanted = new Map<string, Map<string, FormItem>>();
        for (const b of form.borrowed ?? []) {
          let items = wanted.get(b.formSetId);
          if (!items) {
            items = new Map(this.byId.get(b.formSetId)?.formSet.forms.flatMap((f) => f.items.map((i): [string, FormItem] => [i.key, i])));
            wanted.set(b.formSetId, items);
          }
          const set = this.byId.get(b.formSetId);
          const item = items.get(b.key);
          if (!set || !item) continue;
          const list = this.borrowed.get(form) ?? [];
          this.borrowed.set(form, list);
          list.push({ before: b.before, set, item, reason: b.origin });
          if (!isQuestion(item)) continue;
          const entry: QuestionEntry = { set, form, item, page };
          const all = this.repeats.get(item.key);
          if (all) all.push(entry);
          else this.repeats.set(item.key, [this.byKey.get(item.key)!, entry]);
        }
      }
    }
  }

  /** The items of a page in order, each with the form set that gives it its texts and conditions. */
  private *itemsOf(set: SetContext, form: Form): Iterable<Placed> {
    const extra = this.borrowed.get(form);
    if (!extra) { for (const item of form.items) yield { set, item }; return; }
    for (let i = 0; i <= form.items.length; i++) {
      for (const b of extra) if (b.before === i || (i === form.items.length && b.before > i)) yield b;
      if (i < form.items.length) yield { set, item: form.items[i]! };
    }
  }

  private places(entry: QuestionEntry): QuestionEntry[] {
    return this.repeats.get(entry.item.key) ?? [entry];
  }

  private isLanguage(set: SetContext, q: Question): boolean {
    return set.languageQuestion !== null && set.languageQuestion.key === q.key;
  }

  private resolveDefaults(asBefore = false): void {
    this.uncertainDefaults.clear();
    this.calculated.clear();
    for (const layer of ['optimized', 'failsafe'] as const) {
      this.readLayer = layer;
      this.stores.resolve(layer, (q) => this.computeDefault(q, layer === 'optimized' ? 'standard' : 'failsafe'), asBefore);
    }
    this.readLayer = 'current';
  }

  /** The first entry of the class whose conditions are not true. Without a failsafe entry the standard one counts. */
  private computeDefault(q: Question, cls: 'standard' | 'failsafe'): OptionValue | number[] | null {
    const set = this.byKey.get(q.key)?.set;
    const entries = q.defaults.computed ?? [];
    if (!set) return null;
    const own = entries.filter((e) => e.cls === cls);
    for (const entry of own.length > 0 ? own : entries.filter((e) => e.cls === 'standard')) {
      const off = this.anyOf(set, q, entry.suppressIf);
      if (off === true) continue;
      if (off === 'unknown') { this.uncertainDefaults.add(q.key); continue; }
      let value: OptionValue | number[] | null = entry.value ?? null;
      if (value === null && entry.expr) {
        set.current = q;
        const v = evaluate(entry.expr, set);
        if (v === UNKNOWN) { this.uncertainDefaults.add(q.key); continue; }
        if (typeof v === 'bigint') value = fromRaw(v);
        else if (typeof v === 'boolean' || typeof v === 'string') value = v;
      }
      if (value === null) continue;
      this.calculated.add(q.key);
      return value;
    }
    return null;
  }

  /** A language picked outside the screen is not an edit, so it goes into every layer. */
  private languageToStores(): void {
    for (const set of this.sets) {
      const at = set.languageQuestion ? set.languages().indexOf(this.lang) : -1;
      if (at < 0) continue;
      this.stores.setFixed(set.languageQuestion!, at, at);
      for (const layer of ['current', 'saved', 'optimized', 'failsafe'] as const) this.write(set.languageQuestion!, at, layer);
    }
  }

  private languageFromStores(): void {
    for (const set of this.sets) {
      if (!set.languageQuestion) continue;
      const language = set.languages()[Number(this.read(set.languageQuestion))];
      if (language === undefined) continue;
      if (language !== this.lang) {
        this.lang = language;
        for (const s of this.sets) s.setLanguage(language);
      }
      return;
    }
  }

  /** DisableIf is decided once, when setup starts. */
  private startSetup(): void {
    this.disabled = new Map();
    for (const set of this.sets) {
      for (const form of set.formSet.forms) {
        if (form.visibility?.disableIf.length) {
          const result = this.anyOf(set, null, form.visibility.disableIf);
          if (result !== false) this.disabled.set(form, result);
        }
        for (const item of form.items) {
          if (item.visibility.disableIf.length === 0) continue;
          const result = this.anyOf(set, item, item.visibility.disableIf);
          if (result !== false) this.disabled.set(item, result);
        }
      }
    }
  }

  /**
   * Bytes that drivers set before setup starts. Calculated defaults and DisableIf are therefore worked out
   * again, and settings that still have their calculated default follow it.
   */
  setMachineBytes(varStoreId: string, offset: number, bytes: Uint8Array): boolean {
    const result = this.stores.setMachine(varStoreId, offset, bytes);
    if (result !== 'written') return result === 'same';
    const text = (q: Question, layer: Layer): string => JSON.stringify(this.read(q, layer));
    const before = this.stores.computed.map((q) => text(q, 'optimized'));
    this.resolveDefaults(true);
    for (const [i, q] of this.stores.computed.entries()) {
      if (text(q, 'optimized') === before[i]) continue;
      for (const layer of ['current', 'saved'] as const) if (text(q, layer) === before[i]) this.write(q, this.read(q, 'optimized'), layer);
    }
    this.stores.applyMachine();
    this.languageFromStores();
    // Unsaved edits did not exist when setup started.
    this.readLayer = 'saved';
    this.startSetup();
    this.readLayer = 'current';
    this.changed();
    return true;
  }

  isMachine(q: Question): boolean {
    return holdsValue(q) && !this.isClock(q) && this.stores.isMachine(this.stores.place(q));
  }

  private changed(): void {
    this.revision++;
    for (const listener of [...this.listeners]) listener();
  }

  get language(): string { return this.lang; }
  set language(value: string) {
    if (value === this.lang) return;
    this.lang = value;
    for (const set of this.sets) set.setLanguage(value);
    this.languageToStores();
    this.changed();
  }

  get viewMode(): ViewMode { return this.mode; }
  set viewMode(value: ViewMode) {
    if (value === this.mode) return;
    this.mode = value;
    this.changed();
  }

  get variantId(): string | null { return this.variant; }
  set variantId(value: string | null) {
    if (value === this.variant) return;
    this.variant = value;
    this.links = null;
    this.changed();
  }

  languages(): string[] {
    const out = new Set<string>();
    for (const set of this.sets) for (const l of set.languages()) out.add(l);
    return [...out];
  }

  subscribe(listener: () => void): () => void {
    this.listeners.add(listener);
    return () => { this.listeners.delete(listener); };
  }

  setRuntimeProvider(provider: RuntimeRowProvider | null): void {
    this.unsubscribeProvider?.();
    this.provider = provider;
    this.dynamic.clear();
    this.unsubscribeProvider = provider ? provider.subscribe(() => this.changed()) : null;
    this.changed();
  }

  // ---- lookup -------------------------------------------------------------------------------

  private inactive(set: SetContext): boolean {
    return this.variant !== null && set.variantIds.length > 0 && !set.variantIds.includes(this.variant);
  }

  /** The list of tabs names one copy of the setup; an image with two shows the one of its processor. */
  private activeTwin(set: SetContext | undefined): SetContext | undefined {
    if (!set || !this.inactive(set)) return set;
    const moduleGuid = set.formSet.moduleId.split('#')[0];
    return this.byGuid.get(set.formSet.guid.toUpperCase())?.find((s) => !this.inactive(s) && s.formSet.moduleId.split('#')[0] === moduleGuid) ?? set;
  }

  /** Setup modules for several CPUs share a GUID: the active one comes first, then the caller's own module. */
  setByGuid(guid: string, from?: SetContext): SetContext | null {
    const all = this.byGuid.get(guid.toUpperCase());
    if (!all) return null;
    return all.find((s) => this.variant !== null && s.variantIds.includes(this.variant))
      ?? all.find((s) => !this.inactive(s) && s.formSet.moduleId === from?.formSet.moduleId)
      ?? all.find((s) => !this.inactive(s)) ?? all[0]!;
  }

  /**
   * Buttons of vendor code. AMI's setup writes them as links to the page they stand on; a vendor page that lists the
   * same button keeps the old target. "SPD Info" of Gigabyte then points at "Peripherals", which it never opens.
   * Two signs: the target page holds the same button pointing at itself, or the target is a page of AMI's own
   * top menu under another name. Links with question 0 are added by the vendor and are real.
   */
  private isButton(set: SetContext, q: Question): boolean {
    const have = this.buttons.get(q);
    if (have !== undefined) return have;
    let button = false;
    if (q.kind === 'ref' && q.target && !q.target.formSetGuid && q.questionId !== 0 && set.formSet.moduleId.toUpperCase().startsWith(AMI_SETUP)) {
      const to = set.forms.get(q.target.formId);
      const other = to !== undefined && q.promptId !== to.titleId && set.text(q.promptId).trim() !== set.text(to.titleId).trim();
      button = other && (this.topPages(set).has(to.formId)
        || to.items.some((i) => i.kind === 'ref' && i.promptId === q.promptId && i.target?.formId === to.formId && !i.target.formSetGuid));
    }
    this.buttons.set(q, button);
    return button;
  }

  /** Pages of AMI's own top menu: a form with nothing but links that carry the titles of their pages. */
  private topPages(set: SetContext): Set<number> {
    let pages = this.tops.get(set);
    if (pages) return pages;
    pages = new Set();
    for (const form of set.forms.values()) {
      const questions = form.items.filter(isQuestion);
      if (questions.length < 4 || questions.length > 14 || questions.some((q) => q.kind !== 'ref')) continue;
      const own = questions.filter((q) => q.target && !q.target.formSetGuid && set.forms.get(q.target.formId)?.titleId === q.promptId);
      if (own.length < 4) continue;
      for (const q of own) pages.add(q.target!.formId);
      break;
    }
    this.tops.set(set, pages);
    return pages;
  }

  private target(set: SetContext, q: Question): FormRef | null {
    if (!q.target || this.isButton(set, q)) return null;
    const scope = q.target.formSetGuid ? this.setByGuid(q.target.formSetGuid, set) : set;
    if (!scope) return null;
    // Form ID 0 together with a form set means that set's first form.
    const form = q.target.formId === 0 && q.target.formSetGuid ? scope.formSet.forms[0] : scope.forms.get(q.target.formId);
    return form ? { formSetId: scope.formSet.id, formId: form.formId } : null;
  }

  private linkMap(): Map<string, Link[]> {
    if (this.links) return this.links;
    const map = new Map<string, Link[]>();
    for (const set of this.sets) {
      for (const form of set.forms.values()) {
        const list: Link[] = [];
        for (const { set: own, item } of this.itemsOf(set, form)) {
          if (item.kind !== 'ref') continue;
          const to = this.target(own, item);
          if (to) list.push({ set: own, item, to: formKey(to.formSetId, to.formId) });
        }
        if (list.length > 0) map.set(formKey(set.formSet.id, form.formId), list);
      }
    }
    this.links = map;
    return map;
  }

  private formByKey(key: string): { set: SetContext; form: Form } | null {
    const cut = key.lastIndexOf('|');
    const set = this.byId.get(key.slice(0, cut));
    const form = set?.forms.get(Number(key.slice(cut + 1)));
    return set && form ? { set, form } : null;
  }

  private titleOf(set: SetContext, form: Form): string {
    return set.text(form.titleId) || set.text(set.formSet.titleId);
  }

  // ---- conditions ---------------------------------------------------------------------------

  private anyOf(set: SetContext, item: FormItem | null, conditions: Expr[]): Tri {
    let result: Tri = false;
    set.current = item && isQuestion(item) ? item : null;
    for (const c of conditions) {
      const r = this.condition(set, c);
      if (r === true) return true;
      if (r === 'unknown') result = 'unknown';
    }
    return result;
  }

  private condition(set: SetContext, c: Expr): Tri {
    if (!this.pass) return evaluateCondition(c, set);
    let r = this.pass.get(c);
    if (r === undefined) {
      r = evaluateCondition(c, set);
      // A condition that asks for "this question" has another answer for the next question.
      if (!c.some((t) => t.op === 'this')) this.pass.set(c, r);
    }
    return r;
  }

  /** Runs one read-only pass in which every shared condition is evaluated once. */
  private inOnePass<T>(work: () => T): T {
    const outer = this.pass;
    this.pass ??= new Map();
    try { return work(); } finally { this.pass = outer; }
  }

  private formStatus(set: SetContext, form: Form, explain: boolean): Status {
    return form.visibility ? this.judge(set, form, form.visibility, explain, 'this menu') : { reasons: [], uncertain: false };
  }

  private status(set: SetContext, item: FormItem, explain: boolean): Status {
    const status = this.judge(set, item, item.visibility, explain, 'this item');
    if (item.kind === 'ref') {
      const ref = this.target(set, item);
      const to = ref && this.byId.get(ref.formSetId);
      const form = to?.forms.get(ref!.formId);
      if (form?.visibility) {
        const behind = this.formStatus(to!, form, explain);
        for (const r of behind.reasons) status.reasons.push({ kind: r.kind, text: r.text && `The menu behind it: ${r.text}` });
        status.uncertain ||= behind.uncertain;
      }
      if (to && this.inactive(to)) status.reasons.push({ kind: 'other-variant', text: 'This menu belongs to another processor family.' });
    }
    if (this.inactive(set)) status.reasons.push({ kind: 'other-variant', text: 'This page belongs to another processor family.' });
    return status;
  }

  private judge(set: SetContext, item: FormItem | Form, v: Visibility, explain: boolean, what: string): Status {
    const reasons: HiddenReason[] = [];
    let uncertain = false;
    const add = (kind: HiddenReason['kind'], text: () => string): void => {
      reasons.push({ kind, text: explain ? text() : '' });
    };
    if (v.access && !v.access.shown) {
      add('access-level', () => `The firmware's setup data gives ${what} access level 0x${v.access!.raw.toString(16).toUpperCase().padStart(2, '0')}, which hides it.`);
    }
    for (const c of v.suppressIf) {
      set.current = 'kind' in item && isQuestion(item) ? item : null;
      const r = this.condition(set, c);
      if (r === true) add('suppressIf', () => `Hidden while: ${this.describe(set, c)}`);
      else if (r === 'unknown') uncertain = true;
    }
    if (v.disableIf.length > 0) {
      const off = this.disabled.get(item);
      if (off === true) add('disableIf', () => `Switched off when setup started: ${v.disableIf.map((c) => this.describe(set, c)).join(' or ')}`);
      else if (off === 'unknown') uncertain = true;
    }
    return { reasons, uncertain };
  }

  /** Readable form of a condition, for the overlay. */
  describe(set: SetContext, expr: Expr): string {
    const name = (id: number): string => {
      const q = set.questions.get(id);
      const prompt = q ? set.text(q.promptId).trim() : '';
      return prompt ? `"${prompt.slice(0, 60)}"` : `question 0x${id.toString(16).toUpperCase()}`;
    };
    const infix: Partial<Record<ExprToken['op'], string>> = {
      and: 'and', or: 'or', equal: '=', notEqual: '≠', greaterThan: '>', greaterEqual: '≥', lessThan: '<', lessEqual: '≤',
      add: '+', subtract: '-', multiply: '×', divide: '/', modulo: 'mod', shiftLeft: '<<', shiftRight: '>>', bitwiseAnd: '&', bitwiseOr: '|',
    };
    const stack: string[] = [];
    for (const t of expr.slice(0, 200)) {
      let out: string;
      switch (t.op) {
        case 'true': out = 'always'; break;
        case 'false': out = 'never'; break;
        case 'zero': out = '0'; break;
        case 'one': out = '1'; break;
        case 'uint': out = String(t.value); break;
        case 'eqIdVal': out = `${name(t.questionId)} = ${t.value}`; break;
        case 'eqIdId': out = `${name(t.questionId)} = ${name(t.otherId)}`; break;
        case 'eqIdValList': out = `${name(t.questionId)} is one of ${t.values.slice(0, 12).join(', ')}`; break;
        case 'questionRef1': out = name(t.questionId); break;
        case 'stringRef1': out = `"${set.text(t.stringId)}"`; break;
        case 'not': out = `not (${stack.pop() ?? '?'})`; break;
        default: {
          const sign = infix[t.op];
          if (sign) {
            const b = stack.pop() ?? '?';
            const a = stack.pop() ?? '?';
            out = expr.length > 3 && (sign === 'and' || sign === 'or') ? `(${a} ${sign} ${b})` : `${a} ${sign} ${b}`;
          } else {
            const uses = t.op === 'conditional' || t.op === 'mid' ? 3 : t.op === 'match' || t.op === 'catenate' ? 2 : 'dup get this security version ruleRef unknown'.includes(t.op) ? 0 : 1;
            out = `${t.op}(${stack.splice(Math.max(0, stack.length - uses)).join(', ')})`;
          }
        }
      }
      stack.push(out.length > 400 ? `${out.slice(0, 400)}...` : out);
    }
    return stack.join(' ');
  }

  // ---- values -------------------------------------------------------------------------------

  /** Date and time questions without a variable are the board's clock. */
  private isClock(q: Question): boolean {
    return (q.kind === 'date' || q.kind === 'time') && !q.storage;
  }

  private clock(q: Question): number[] {
    const d = new Date(this.now() + this.clockOffset);
    return q.kind === 'date' ? [d.getFullYear(), d.getMonth() + 1, d.getDate()] : [d.getHours(), d.getMinutes(), d.getSeconds()];
  }

  exprValue(q: Question): ExprValue {
    // Setups ask only whether a password question is 0, which means that none is set.
    if (q.kind === 'password') return this.passwords.has(q.key) ? 1n : 0n;
    if (!holdsValue(q)) return UNDEFINED;
    if (this.isClock(q)) {
      const c = this.clock(q);
      return q.kind === 'date' ? Uint8Array.of(c[0]! & 0xff, c[0]! >> 8, c[1]!, c[2]!) : Uint8Array.from(c);
    }
    const place = this.stores.place(q);
    const bytes = place.store[this.readLayer];
    switch (q.kind) {
      // Gigabyte declares counters as nameless checkboxes and compares them with numbers above 1 (Z77 to Z97).
      case 'checkbox': { const raw = this.stores.readRaw(place, bytes); return raw > 1n ? raw : raw !== 0n; }
      case 'string': return this.stores.readText(place, bytes);
      case 'orderedList': case 'date': case 'time': return this.stores.slice(place, this.readLayer);
      default: return this.stores.readRaw(place, bytes);
    }
  }

  readStore(varStoreId: string, offset: number, valueType: number, set: SetContext): ExprValue {
    const store = this.stores.storeById(varStoreId) ?? this.stores.storeById(`${set.formSet.id}/${varStoreId}`);
    // Value types 0 to 3 are 1 to 8 byte numbers, 4 is boolean; the rest needs lengths the opcode lacks.
    const width = valueType >= 0 && valueType <= 3 ? 1 << valueType : valueType === 4 ? 1 : 0;
    if (!store || width === 0 || offset < 0 || offset + width > store.current.length) return UNKNOWN;
    let v = 0n;
    for (let i = width - 1; i >= 0; i--) v = (v << 8n) | BigInt(store[this.readLayer][offset + i]!);
    return valueType === 4 ? v !== 0n : v;
  }

  read(q: Question, layer: Layer = 'current'): QuestionValue {
    if (!holdsValue(q)) return null;
    if (this.isClock(q)) return this.clock(q);
    const place = this.stores.place(q);
    const bytes = place.store[layer];
    switch (q.kind) {
      case 'checkbox': return this.stores.readRaw(place, bytes) !== 0n;
      case 'string': {
        const text = this.stores.readText(place, bytes);
        const own = text === '' ? this.textEntry(q) : null;
        return own ? own.text(this.storedNumber(own, place, bytes)) : text;
      }
      case 'orderedList': return this.stores.readList(place, bytes).filter((v) => v !== 0);
      case 'date': {
        const b = bytes.subarray(place.offset, place.offset + place.length);
        return [(b[0] ?? 0) | ((b[1] ?? 0) << 8), b[2] ?? 0, b[3] ?? 0];
      }
      case 'time': return this.stores.readList({ ...place, width: 1 }, bytes);
      default: return fromRaw(displayed(q, this.stores.readRaw(place, bytes)));
    }
  }

  /** Text fields that hold a number: the setup writes the text from the number next to it. */
  private textEntry(q: Question): TextEntry | null {
    const own = q.kind === 'string' ? this.provider?.textEntry?.(q.key) ?? null : null;
    return own && own.place + own.width <= this.stores.place(q).store.current.length ? own : null;
  }

  private storedNumber(own: TextEntry, place: Place, bytes: Uint8Array): number {
    return Number(this.stores.readRaw({ store: place.store, offset: own.place, length: own.width, width: own.width }, bytes));
  }

  private writeNumberText(q: Question, own: TextEntry, number: number): void {
    const { store } = this.stores.place(q);
    for (let i = 0; i < own.width; i++) store.current[own.place + i] = Math.floor(number / 256 ** i) % 256;
    // The file has no text, only the number. Going back to it is no change.
    const text = own.text(number);
    this.write(q, this.stores.readText(this.stores.place(q), store.saved) === '' && this.read(q, 'saved') === text ? '' : text);
  }

  getValue(key: string): QuestionValue {
    const entry = this.byKey.get(key);
    if (entry) return this.read(entry.item);
    if (this.dynamicValues.has(key)) return this.dynamicValues.get(key)!;
    return this.dynamic.get(key)?.value ?? null;
  }

  private optionText(set: SetContext, q: Question): (value: OptionValue) => string | null {
    return (value) => {
      const raw = toRaw(value);
      if (this.isLanguage(set, q)) {
        const language = set.languages()[Number(raw ?? -1n)];
        return language === undefined ? null : set.languageName(language);
      }
      const hit = q.options?.find((o) => {
        const r = toRaw(o.value);
        return r !== null && raw !== null && displayed(q, r) === displayed(q, raw);
      });
      return hit ? set.text(hit.textId) : null;
    };
  }

  textOf(entry: QuestionEntry, value: QuestionValue): string {
    return formatValue(entry.item, value, this.optionText(entry.set, entry.item));
  }

  /** Shown options. `selectable` leaves out those that are grayed out at the moment. */
  private legalOptions(set: SetContext, q: Question, selectable = false): NonNullable<PageRow['options']> {
    if (this.isLanguage(set, q)) return set.languages().map((l, i) => ({ value: i, text: set.languageName(l) }));
    const out: NonNullable<PageRow['options']> = [];
    for (const o of q.options ?? []) {
      if (o.suppressIf.length > 0 && this.anyOf(set, q, o.suppressIf) === true) continue;
      const grayed = o.grayOutIf !== undefined && this.anyOf(set, q, o.grayOutIf) === true;
      if (selectable && grayed) continue;
      const raw = toRaw(o.value);
      if (raw !== null) out.push({ value: fromRaw(displayed(q, raw)), text: set.text(o.textId), ...(grayed && { grayed }) });
    }
    return out;
  }

  /** Limits as the user sees them. Null when the form gives none, so the width is the only limit. */
  private limits(q: Question): { min: bigint; max: bigint; step: bigint } | null {
    const r = q.range;
    if (r?.exact) {
      const [min, max, step] = [toRaw(r.exact.min), toRaw(r.exact.max), toRaw(r.exact.step)];
      if (min !== null && max !== null && (min !== 0n || max !== 0n)) {
        const [a, b] = [displayed(q, min), displayed(q, max)];
        return b < a ? null : { min: a, max: b, step: step !== null && step > 0n ? step : 0n };
      }
    }
    if (!r || !Number.isFinite(r.min) || !Number.isFinite(r.max) || (r.min === 0 && r.max === 0)) return null;
    const min = displayed(q, BigInt(Math.trunc(r.min)));
    // A 64-bit maximum is rounded up when it is stored as a number.
    const max = r.max >= 2 ** 64 ? 0xffff_ffff_ffff_ffffn : displayed(q, BigInt(Math.trunc(r.max)));
    if (max < min) return null;
    return { min, max, step: Number.isFinite(r.step) && r.step > 0 ? BigInt(Math.trunc(r.step)) : 0n };
  }

  private widthLimits(q: Question): { min: bigint; max: bigint } {
    const bits = BigInt(Math.min(64, Math.max(1, bitsOf(q))));
    return q.radix === 'signed' ? { min: -(1n << (bits - 1n)), max: (1n << (bits - 1n)) - 1n } : { min: 0n, max: (1n << bits) - 1n };
  }

  /** Checks type and range. `strict` also refuses options that are hidden right now. */
  check(entry: QuestionEntry, value: QuestionValue, strict = true): string | null {
    const q = entry.item;
    switch (q.kind) {
      case 'checkbox': return typeof value === 'boolean' || value === 0 || value === 1 ? null : 'This setting is either on or off.';
      case 'oneOf': {
        const raw = value === null || Array.isArray(value) ? null : toRaw(value);
        if (raw === null) return 'This is not one of the options.';
        const match = (o: { value: OptionValue }): boolean => {
          const r = toRaw(o.value);
          return r !== null && displayed(q, r) === displayed(q, raw);
        };
        if (!this.isLanguage(entry.set, q) && !(q.options ?? []).some(match)) return 'This is not one of the options.';
        return !strict || this.legalOptions(entry.set, q, true).some(match) ? null : 'This option is not available at the moment.';
      }
      case 'numeric': {
        const raw = value === null || Array.isArray(value) || typeof value === 'boolean' ? null : toRaw(value);
        if (raw === null) return 'Enter a whole number.';
        const own = this.provider?.numberEntry?.(q.key);
        if (own) return own.valid(Number(raw)) ? null : 'The setup does not know this value.';
        const limits = this.limits(q);
        const { min, max } = limits ?? this.widthLimits(q);
        if (raw < min || raw > max) return `Enter a value from ${this.number(q, min)} to ${this.number(q, max)}.`;
        // A value between two steps is no error: most setups keep or lower it (NumberRules.grid).
        return null;
      }
      case 'orderedList': {
        if (!Array.isArray(value)) return 'Enter a list of options.';
        const place = this.stores.place(q);
        if (value.length * place.width > place.length) return 'The list has too many entries.';
        const allowed = new Set((q.options ?? []).map((o) => String(toRaw(o.value))));
        if (new Set(value).size !== value.length) return 'An option may appear only once.';
        return value.every((v) => Number.isInteger(v) && v !== 0 && allowed.has(String(v))) ? null : 'This is not one of the options.';
      }
      case 'string': case 'password': {
        if (typeof value !== 'string') return 'Enter a text.';
        if (value.length < (q.minLength ?? 0) && !(q.kind === 'password' && value === '')) return `Enter at least ${q.minLength} characters.`;
        if (q.maxLength && value.length > q.maxLength) return `Enter at most ${q.maxLength} characters.`;
        return q.kind === 'string' && value.length * 2 > this.stores.place(q).length ? 'The text is too long.' : null;
      }
      case 'date': {
        if (!Array.isArray(value) || value.length !== 3 || !value.every(Number.isInteger)) return 'Enter year, month and day.';
        const [y, m, d] = value as [number, number, number];
        // Year range of the UEFI time structure.
        if (y < 1900 || y > 9999 || m < 1 || m > 12 || d < 1 || d > new Date(y, m, 0).getDate()) return 'This date does not exist.';
        return null;
      }
      case 'time': {
        if (!Array.isArray(value) || value.length !== 3 || !value.every(Number.isInteger)) return 'Enter hours, minutes and seconds.';
        const [h, m, s] = value as [number, number, number];
        return h < 0 || h > 23 || m < 0 || m > 59 || s < 0 || s > 59 ? 'This time does not exist.' : null;
      }
      default: return 'This item has no value.';
    }
  }

  private number(q: Question, n: bigint): string {
    return formatValue({ ...q, kind: 'numeric' }, fromRaw(n), () => null);
  }

  write(q: Question, value: QuestionValue, layer: Layer = 'current'): void {
    if (value === null) return;
    const place = this.stores.place(q);
    this.stores.write(q, place, place.store[layer], value);
  }

  setValue(key: string, value: QuestionValue): SetOutcome { return this.set(key, value); }

  /** `number`: for text fields that hold one, taken as it is. */
  private set(key: string, value: QuestionValue, number?: number): SetOutcome {
    const entry = this.byKey.get(key);
    if (!entry) return this.setDynamic(key, value);
    const { set, item: q } = entry;
    if (q.flags.readOnly) return { ok: false, reason: 'This setting is read only.' };
    // The key does not say from which form the user came, so one place where the setting is open is enough.
    const grayed = (e: QuestionEntry): boolean => this.anyOf(e.set, e.item, e.item.visibility.grayOutIf) === true
      || (e.form.visibility !== undefined && this.anyOf(e.page ?? e.set, null, e.form.visibility.grayOutIf) === true);
    if (this.places(entry).every(grayed)) return { ok: false, reason: 'This setting is grayed out at the moment.' };
    const problem = this.check(entry, value);
    if (problem) return { ok: false, reason: problem };

    if (q.kind === 'password') {
      if (value === '') this.passwords.delete(q.key);
      else this.passwords.add(q.key);
      this.changed();
      return { ok: true };
    }
    if (this.isClock(q)) {
      const d = new Date(this.now() + this.clockOffset);
      const [a, b, c] = value as [number, number, number];
      if (q.kind === 'date') d.setFullYear(a, b - 1, c);
      else d.setHours(a, b, c);
      this.clockOffset = d.getTime() - this.now();
      this.changed();
      return { ok: true };
    }

    const place = this.stores.place(q);
    const before = this.stores.slice(place, 'current');
    const own = this.textEntry(q);
    if (own) this.writeNumberText(q, own, number ?? own.accept(String(value), this.storedNumber(own, place, place.store.current)));
    else this.write(q, value);
    const refused = this.failed(entry, 'inconsistentIf');
    if (refused !== null) {
      place.store.current.set(before, place.offset);
      return { ok: false, reason: refused || 'The firmware does not accept this value together with the other settings.' };
    }
    const warning = this.failed(entry, 'warningIf');
    if (this.isLanguage(set, q)) this.languageFromStores();
    this.changed();
    return warning ? { ok: true, warning } : { ok: true };
  }

  /** Message of the first validator that objects, or null. An unknown result does not block. */
  failed(entry: QuestionEntry, kind: 'inconsistentIf' | 'noSubmitIf' | 'warningIf'): string | null {
    for (const v of entry.item.validators) {
      if (v.kind === kind && this.anyOf(entry.set, entry.item, [v.condition]) === true) return entry.set.text(v.messageId);
    }
    return null;
  }

  private setDynamic(key: string, value: QuestionValue): SetOutcome {
    const row = this.dynamic.get(key);
    if (!row) return { ok: false, reason: 'This setting does not exist.' };
    if (!row.selectable || row.grayed) return { ok: false, reason: 'This setting is read only.' };
    if (row.options && !row.options.some((o) => o.value === value)) return { ok: false, reason: 'This is not one of the options.' };
    if (row.range && (typeof value !== 'number' || value < row.range.min || value > row.range.max)) {
      return { ok: false, reason: `Enter a value from ${row.range.min} to ${row.range.max}.` };
    }
    // A drive holds one place in a boot order, so choosing it swaps it with the drive that was here.
    const list = key.slice(0, key.lastIndexOf('~') + 1);
    const now = (r: PageRow): QuestionValue => this.dynamicValues.get(r.key) ?? r.value;
    if (list !== '' && row.options && row.options.at(-1)?.value !== value) {
      const other = [...this.dynamic.values()].find((r) => r.key !== key && r.key.startsWith(list) && r.options !== undefined && now(r) === value);
      if (other) this.dynamicValues.set(other.key, now(row));
    }
    this.dynamicValues.set(key, value);
    this.changed();
    return { ok: true };
  }

  /**
   * Options go round at both ends (the option control of 230 images: P8Z77-V 2b023 and 2afae). Numbers stop, unless the image's own
   * number control goes round, and a step that would pass a limit does nothing. The step is added as it is; 0 means no steps.
   */
  step(key: string, direction: 1 | -1): SetOutcome {
    const entry = this.byKey.get(key);
    const row = entry ? undefined : this.dynamic.get(key);
    const q = entry?.item;
    if (q?.kind === 'checkbox') return this.setValue(key, this.read(q) !== true);
    if (q?.kind === 'oneOf' || row?.options) {
      const options = entry ? this.legalOptions(entry.set, entry.item, true) : row!.options!;
      if (options.length === 0) return { ok: false, reason: 'There are no options to choose from.' };
      const now = this.getValue(key);
      let at = options.findIndex((o) => o.value === now);
      if (at < 0) at = direction > 0 ? -1 : options.length;
      let last: SetOutcome = { ok: false, reason: 'There are no options to choose from.' };
      for (let i = 0; i < options.length; i++) {
        at = (at + direction + options.length) % options.length;
        last = this.setValue(key, options[at]!.value);
        if (last.ok) return last;
      }
      return last;
    }
    if (q?.kind === 'numeric') {
      const own = this.provider?.numberEntry?.(q.key);
      if (own) return this.setValue(key, own.next(Number(toRaw(this.read(q)) ?? 0n), direction));
      const limits = this.limits(q);
      const { min, max } = limits ?? this.widthLimits(q);
      const step = limits ? limits.step : 1n;
      const now = toRaw(this.read(q)) ?? min;
      const end = direction > 0 ? max : min;
      if (step === 0n) return { ok: true };
      if (now === end) return this.provider?.numberRules?.()?.wraps ? this.setValue(key, fromRaw(direction > 0 ? min : max)) : { ok: true };
      const next = now + BigInt(direction) * step;
      if (direction > 0 ? next > max : next < min) return { ok: true };
      return this.setValue(key, fromRaw(next));
    }
    const own = q ? this.textEntry(q) : null;
    if (q && own) {
      const place = this.stores.place(q);
      const next = own.next(this.storedNumber(own, place, place.store.current), direction);
      return this.set(key, own.text(next), next);
    }
    if (row?.range && typeof row.value === 'number') {
      const { min, max, step } = row.range;
      const next = Number(this.getValue(key)) + direction * (step || 1);
      return next > max || next < min ? { ok: true } : this.setValue(key, next);
    }
    return { ok: false, reason: 'This item has no steps.' };
  }

  private readonly buttons = new Map<Question, boolean>();
  private readonly tops = new Map<SetContext, Set<number>>();

  // ---- pages --------------------------------------------------------------------------------

  tabs(): TabInfo[] {
    if (this.tabCache?.revision === this.revision) return this.tabCache.tabs;
    const tabs: TabInfo[] = [];
    const seen = new Set<string>();
    const add = (set: SetContext | undefined, formId: number, origin: Origin): void => {
      const form = set?.forms.get(formId) ?? (formId === 0 ? set?.formSet.forms[0] : undefined);
      if (!set || !form || this.inactive(set)) return;
      const key = formKey(set.formSet.id, form.formId);
      if (seen.has(key)) return;
      if (this.mode === 'as-shipped' && this.formStatus(set, form, false).reasons.length > 0) return;
      seen.add(key);
      tabs.push({ formSetId: set.formSet.id, formId: form.formId, title: this.titleOf(set, form), origin });
    };
    for (const entry of this.model.rootMenu) add(this.activeTwin(this.byId.get(entry.formSetId)), entry.formId, entry.origin);
    if (this.model.rootMenu.length === 0) this.inferTabs(add);
    this.tabCache = { revision: this.revision, tabs };
    return tabs;
  }

  /**
   * Without AMI's menu list. Newer images hold one form set in the Setup module, whose first form links
   * to the tabs. Older ones (Z68 to X99) hold one form set per tab. Form sets of other modules are menus
   * that the board places somewhere at run time, so they only appear in the view with hidden items.
   */
  private inferTabs(add: (set: SetContext | undefined, formId: number, origin: Origin) => void): void {
    const sets = this.sets.filter((s) => !this.inactive(s) && s.formSet.forms.length > 0);
    const size = (s: SetContext): number => s.questions.size + (s.formSet.classGuids.some((g) => g.toUpperCase() === SETUP_CLASS) ? 1e6 : 0);
    const ami = sets.filter((s) => s.formSet.moduleId.toUpperCase().startsWith(AMI_SETUP));
    if (ami.length > 1) {
      for (const s of ami) add(s, s.formSet.forms[0]!.formId, { ...s.formSet.forms[0]!.origin, tag: 'inferred', rule: 'form-sets-of-setup-module' });
    }
    let main = ami[0];
    if (!main) for (const s of sets) if (!main || size(s) > size(main)) main = s;
    if (!main) return;
    const first = main.formSet.forms[0]!;
    const refs = first.items.filter((i): i is Question => i.kind === 'ref');
    const linked = new Set<string>();
    for (const list of this.linkMap().values()) for (const l of list) linked.add(l.to.slice(0, l.to.lastIndexOf('|')));
    if (ami.length > 1) {
      // Already added.
    } else if (refs.length >= 2 && !first.items.some((i) => isQuestion(i) && i.kind !== 'ref')) {
      for (const q of refs) {
        const to = this.target(main, q);
        if (this.mode === 'as-shipped' && this.status(main, q, false).reasons.length > 0) continue;
        if (to) add(this.byId.get(to.formSetId), to.formId, { ...q.origin, tag: 'inferred', rule: 'links-of-first-form' });
      }
    } else {
      add(main, first.formId, { ...first.origin, tag: 'inferred', rule: 'first-form' });
    }
    if (this.mode !== 'show-hidden') return;
    for (const s of sets) {
      if (s === main || linked.has(s.formSet.id)) continue;
      const form = s.formSet.forms[0]!;
      add(s, form.formId, { ...form.origin, tag: 'inferred', rule: 'first-form-of-form-set' });
    }
  }

  /** Shortest way from a tab to every page, once over visible links only and once over all of them. */
  private paths(): { visible: Map<string, Path>; all: Map<string, Path> } {
    if (this.pathCache?.revision === this.revision) return this.pathCache;
    const links = this.linkMap();
    const walk = (onlyVisible: boolean): Map<string, Path> => {
      const out = new Map<string, Path>();
      const queue: string[] = [];
      for (const t of this.tabs()) {
        const key = formKey(t.formSetId, t.formId);
        out.set(key, { titles: [t.title], depth: 0 });
        queue.push(key);
      }
      for (let i = 0; i < queue.length; i++) {
        const from = queue[i]!;
        const list = links.get(from);
        if (!list) continue;
        const path = out.get(from)!;
        for (const link of list) {
          if (out.has(link.to)) continue;
          if (onlyVisible && this.status(link.set, link.item, false).reasons.length > 0) continue;
          const to = this.formByKey(link.to);
          if (!to) continue;
          // A very long chain only happens in damaged files.
          const titles = path.depth < 32 ? [...path.titles, this.titleOf(to.set, to.form)] : path.titles;
          out.set(link.to, { titles, depth: path.depth + 1 });
          queue.push(link.to);
        }
      }
      return out;
    };
    this.pathCache = this.inOnePass(() => ({ revision: this.revision, visible: walk(true), all: walk(false) }));
    return this.pathCache;
  }

  private pathOf(set: SetContext, form: Form): string[] {
    const key = formKey(set.formSet.id, form.formId);
    const paths = this.paths();
    return paths.visible.get(key)?.titles ?? paths.all.get(key)?.titles ?? [this.titleOf(set, form)];
  }

  page(ref: FormRef): PageView {
    const set = this.byId.get(ref.formSetId);
    const form = set?.forms.get(ref.formId);
    if (!set || !form) return { ref: { formSetId: ref.formSetId, formId: ref.formId }, title: '', breadcrumb: [], rows: [] };
    const key = formKey(ref.formSetId, ref.formId);
    const second = form.items.some((i) => isQuestion(i) && this.isClock(i)) ? Math.floor((this.now() + this.clockOffset) / 1000) : 0;
    const cached = this.pages.get(key);
    if (cached && cached.revision === this.revision && cached.second === second) return cached.view;

    const here: FormRef = { formSetId: ref.formSetId, formId: ref.formId };
    const outer = this.formStatus(set, form, this.mode === 'show-hidden');
    let rows: PageRow[] = [];
    this.inOnePass(() => {
      const gray = form.visibility ? this.anyOf(set, null, form.visibility.grayOutIf) : false;
      for (const { set: own, item, reason } of this.itemsOf(set, form)) {
        const row = this.row(own, item, here, outer, gray, reason);
        if (row) rows.push(row);
      }
    });
    if (this.provider && (outer.reasons.length === 0 || this.mode === 'show-hidden')) rows = this.withDynamicRows(here, rows);
    const raw = this.titleOf(set, form);
    const title = this.filledTitle(set, form) ?? raw;
    const breadcrumb = this.pathOf(set, form);
    const view: PageView = { ref: here, title, breadcrumb: title === raw ? breadcrumb : breadcrumb.map((t) => (t === raw ? title : t)), rows };
    if (this.pages.size > 256) this.pages.clear();
    this.pages.set(key, { revision: this.revision, second, view });
    return view;
  }

  /** Drivers fill "%s" in a string, and a page and the link to it often share that string: then the link has the text for both. */
  private filledTitle(set: SetContext, form: Form): string | null {
    if (!this.provider || !/%\d*[dsS]/.test(set.text(form.titleId))) return null;
    for (const from of set.forms.values()) for (const item of from.items) {
      if (item.kind !== 'ref' || item.promptId !== form.titleId || this.target(set, item)?.formId !== form.formId) continue;
      const row = this.row(set, item, { formSetId: set.formSet.id, formId: from.formId }, { reasons: [], uncertain: false }, false);
      if (row && row.prompt.trim() !== '') return row.prompt;
    }
    return null;
  }

  private withDynamicRows(ref: FormRef, rows: PageRow[]): PageRow[] {
    const groups = this.provider!.dynamicRows(ref, rows);
    if (groups.length === 0) return rows;
    const out = rows.slice();
    for (const group of groups) {
      const added = group.rows.filter((r) => r.visible || this.mode === 'show-hidden').map((r) => {
        this.dynamic.set(r.key, r);
        if (!this.dynamicValues.has(r.key)) return r;
        const value = this.dynamicValues.get(r.key)!;
        const text = r.options?.find((o) => o.value === value)?.text ?? (Array.isArray(value) ? value.join(', ') : String(value ?? ''));
        return { ...r, value, valueText: text, changed: this.savedDynamic.get(r.key) !== value };
      });
      const at = group.afterKey === null ? -1 : out.findIndex((r) => r.key === group.afterKey);
      // A template row stands for the rows that drivers create, so those take its place.
      if (at >= 0 && this.isTemplate(out[at]!)) out.splice(at, 1, ...added);
      else out.splice(at < 0 && group.afterKey !== null ? out.length : at + 1, 0, ...added);
    }
    return out;
  }

  /** Null when the row is hidden and the as-shipped view is on. */
  private row(set: SetContext, item: FormItem, page: FormRef, form: Status, formGray: Tri, reason?: Origin): PageRow | null {
    if (form.reasons.length > 0 && this.mode === 'as-shipped') return null;
    const status = this.status(set, item, this.mode === 'show-hidden');
    if (form.reasons.length > 0) status.reasons.push(...form.reasons);
    const visible = status.reasons.length === 0;
    if (!visible && this.mode === 'as-shipped') return null;
    const own = this.anyOf(set, item, item.visibility.grayOutIf);
    const gray = own === true || formGray === true ? true : own === 'unknown' || formGray === 'unknown' ? 'unknown' : false;
    const row: PageRow = {
      key: item.key, kind: item.kind, prompt: set.text(item.promptId), help: set.text(item.helpId),
      valueText: '', value: null, visible, hiddenReasons: status.reasons, grayed: gray === true,
      uncertain: status.uncertain || form.uncertain || gray === 'unknown' || (isQuestion(item) && this.uncertainDefaults.has(item.key)), selectable: false, changed: false,
      // A place that was only inferred makes the row inferred, however certain the item itself is.
      origin: reason?.tag === 'inferred' ? { ...item.origin, tag: 'inferred', ...(reason.rule ? { rule: reason.rule } : {}) } : item.origin,
      valueOrigin: item.origin,
    };
    if (isQuestion(item)) this.fillQuestion(row, set, item);
    else if (item.kind === 'text') row.valueText = set.text(item.textId);

    const bound = this.provider?.resolveText(row, page) ?? null;
    if (bound) {
      if (bound.prompt !== undefined) row.prompt = bound.prompt;
      if (bound.valueText !== undefined) row.valueText = bound.valueText;
      if (bound.optionTexts && row.options) row.options = row.options.filter((o) => bound.optionTexts!.get(o.value) !== null || o.value === row.value).map((o) => ({ ...o, text: bound.optionTexts!.get(o.value) ?? o.text }));
      row.valueOrigin = bound.origin;
      if (bound.hidden) {
        if (this.mode === 'as-shipped') return null;
        row.visible = false;
      }
    } else if (item.kind === 'text' ? item.textId !== 0 && isPlaceholder(row.valueText) : this.isTemplate(row)) {
      row.unbound = true;
    }
    // Boot device groups: drivers name these submenus and hide the others.
    if (row.kind === 'ref' && row.prompt.trim() === '') {
      if (this.mode === 'as-shipped' && this.provider) return null;
      row.selectable = false;
    }
    return row;
  }

  /** Boot order and similar rows: the file holds one row with nameless options, and drivers fill it in. */
  private isTemplate(row: PageRow): boolean {
    return row.kind === 'oneOf' && row.options!.every((o) => o.text.trim() === '');
  }

  private fillQuestion(row: PageRow, set: SetContext, q: Question): void {
    row.question = q;
    row.selectable = !row.grayed && !q.flags.readOnly;
    if (q.kind === 'password') {
      row.valueText = this.passwords.has(q.key) ? PASSWORD_MASK : '';
      row.changed = this.passwords.has(q.key) !== this.savedPasswords.has(q.key);
      return;
    }
    if (q.kind === 'ref') {
      const to = this.target(set, q);
      if (to) row.target = to;
      else if (this.isButton(set, q)) row.button = true;
      return;
    }
    if (!holdsValue(q)) return;
    row.value = this.read(q);
    row.valueText = formatValue(q, row.value, this.optionText(set, q));
    const own = this.textEntry(q);
    if (own) {
      const place = this.stores.place(q);
      row.numeric = true;
      row.valueText = own.colour(this.storedNumber(own, place, place.store.current)) + row.valueText;
    }
    if (q.kind === 'oneOf' || q.kind === 'orderedList') row.options = this.legalOptions(set, q);
    if (this.isLanguage(set, q)) {
      row.changed = this.stores.differs(this.stores.place(q), 'current', 'saved');
      row.valueOrigin = { ...q.origin, tag: 'inferred', rule: 'languages-in-string-package-order' };
      return;
    }
    if (q.kind === 'numeric') {
      const limits = this.limits(q) ?? { ...this.widthLimits(q), step: BigInt(q.range?.step || 1) };
      row.range = { min: Number(limits.min), max: Number(limits.max), step: Number(limits.step), ...this.provider?.numberRules?.() };
      const own = this.provider?.numberEntry?.(q.key);
      if (own) row.entry = own;
    }
    if (this.isClock(q)) {
      row.valueOrigin = { tag: 'simulated', rule: 'virtual-clock' };
      row.changed = false;
      return;
    }
    const place = this.stores.place(q);
    row.changed = this.stores.differs(place, 'current', 'saved');
    if (this.stores.differs(place, 'current', 'optimized')) {
      row.valueOrigin = { tag: 'simulated', rule: 'changed-in-session' };
    } else if (this.stores.isMachine(place)) {
      row.valueOrigin = { tag: 'simulated', rule: 'virtual-hardware' };
    } else if (place.offset + place.length <= place.store.covered && place.store.covered > 0) {
      row.valueOrigin = { ...q.origin, rule: `default:${place.store.coveredBy}` };
    } else if (this.calculated.has(q.key)) {
      row.valueOrigin = { ...q.origin, rule: 'default:ifr-default (calculated)' };
    } else if (q.defaults.source === 'none' || q.defaults.source === 'inferred-minimum') {
      row.valueOrigin = { ...q.origin, tag: 'inferred', rule: q.defaults.source === 'none' && !this.stores.guessed.has(q.key) ? 'no-default-in-firmware' : 'inferred-minimum' };
    } else {
      row.valueOrigin = { ...q.origin, rule: `default:${q.defaults.source}` };
    }
  }

  search(text: string): { ref: FormRef; row: PageRow; path: string[] }[] {
    const needle = text.trim().toLowerCase();
    if (needle === '') return [];
    if (this.index?.language !== this.lang) {
      const entries: SearchEntry[] = [];
      for (const set of this.sets) {
        for (const form of set.forms.values()) {
          const hay = new Map<string, string>();
          for (const { set: own, item } of this.itemsOf(set, form)) {
            const words = `${own.text(item.promptId)}\n${own.text(item.helpId)}`.toLowerCase();
            if (words.length > 1) hay.set(item.key, words);
          }
          entries.push({ set, form, hay });
        }
      }
      this.index = { language: this.lang, entries };
    }
    const { visible, all } = this.paths();
    const reachable = this.mode === 'show-hidden' ? all : visible;
    const out: { ref: FormRef; row: PageRow; path: string[] }[] = [];
    for (const { set, form, hay } of this.index.entries) {
      const path = reachable.get(formKey(set.formSet.id, form.formId));
      if (!path && this.mode !== 'show-hidden') continue;
      const ref: FormRef = { formSetId: set.formSet.id, formId: form.formId };
      const titles = path?.titles ?? [this.titleOf(set, form)];
      const hits = [...this.itemsOf(set, form)].filter(({ item }) => hay.get(item.key)?.includes(needle));
      if (hits.length === 0) continue;
      const outer = this.formStatus(set, form, this.mode === 'show-hidden');
      this.inOnePass(() => {
        const gray = form.visibility ? this.anyOf(set, null, form.visibility.grayOutIf) : false;
        for (const { set: own, item, reason } of hits) {
          const row = this.row(own, item, ref, outer, gray, reason);
          if (row) out.push({ ref, row, path: titles });
        }
      });
    }
    return out;
  }

  // ---- changes ------------------------------------------------------------------------------

  /** Every value question whose bytes differ from the saved ones. */
  private dirtyEntries(): QuestionEntry[] {
    const dirty = new Set(this.stores.all.filter((s) => this.stores.isDirty(s)));
    if (dirty.size === 0) return [];
    const out: QuestionEntry[] = [];
    for (const entry of this.byKey.values()) {
      if (!holdsValue(entry.item) || this.isClock(entry.item)) continue;
      const place = this.stores.place(entry.item);
      if (dirty.has(place.store) && this.stores.differs(place, 'current', 'saved')) out.push(entry);
    }
    return out;
  }

  changes(): ChangeEntry[] {
    const { visible } = this.paths();
    // Questions on the same bytes are one change: name it after the row the user can see.
    const best = new Map<string, { entry: QuestionEntry; score: number }>();
    for (const dirty of this.dirtyEntries()) {
      const p = this.stores.place(dirty.item);
      const id = `${p.store.id}@${p.bitPos ?? p.offset * 8}+${p.bitWidth ?? p.length * 8}`;
      for (const entry of this.places(dirty)) {
        const shown = this.status(entry.set, entry.item, false).reasons.length === 0;
        const score = (visible.has(formKey((entry.page ?? entry.set).formSet.id, entry.form.formId)) ? 2 : 0) + (shown ? 1 : 0);
        const known = best.get(id);
        if (!known || score > known.score) best.set(id, { entry, score });
      }
    }
    const out: ChangeEntry[] = [];
    for (const { entry } of best.values()) {
      out.push({
        key: entry.item.key, prompt: entry.set.text(entry.item.promptId), path: this.pathOf(entry.page ?? entry.set, entry.form),
        from: this.textOf(entry, this.read(entry.item, 'saved')), to: this.textOf(entry, this.read(entry.item)),
      });
    }
    for (const key of new Set([...this.passwords, ...this.savedPasswords])) {
      const was = this.savedPasswords.has(key);
      const is = this.passwords.has(key);
      const entry = this.byKey.get(key);
      if (was === is || !entry) continue;
      out.push({ key, prompt: entry.set.text(entry.item.promptId), path: this.pathOf(entry.set, entry.form), from: was ? PASSWORD_MASK : '', to: is ? PASSWORD_MASK : '' });
    }
    for (const [key, value] of this.dynamicValues) {
      const row = this.dynamic.get(key);
      const from = this.savedDynamic.has(key) ? this.savedDynamic.get(key)! : row?.value ?? null;
      if (!row || from === value) continue;
      const show = (v: QuestionValue): string => row.options?.find((o) => o.value === v)?.text ?? String(v ?? '');
      out.push({ key, prompt: row.prompt, path: [], from: show(from), to: show(value) });
    }
    return out;
  }

  /** NoSubmitIf guards saving, so an unfinished combination may exist until then. */
  save(): SetResult {
    const forms = new Map<Form, SetContext>();
    for (const dirty of this.dirtyEntries()) for (const e of this.places(dirty)) forms.set(e.form, e.page ?? e.set);
    for (const [form, set] of forms) {
      for (const item of form.items) {
        if (!isQuestion(item) || item.validators.length === 0) continue;
        const message = this.failed({ set, form, item }, 'noSubmitIf');
        if (message !== null) return { ok: false, reason: message || `"${set.text(item.promptId)}" does not allow saving.` };
      }
    }
    this.stores.commit();
    this.savedPasswords = new Set(this.passwords);
    this.savedDynamic = new Map(this.dynamicValues);
    this.changed();
    return { ok: true };
  }

  discard(): void {
    this.stores.load('saved');
    this.passwords = new Set(this.savedPasswords);
    this.dynamicValues = new Map(this.savedDynamic);
    this.languageFromStores();
    this.changed();
  }

  loadDefaults(kind: DefaultsKind): void {
    if (kind === 'previous') { this.discard(); return; }
    if (kind !== 'user') this.resolveDefaults();
    this.stores.load(kind);
    this.stores.applyMachine();
    if (kind !== 'user') this.dynamicValues = new Map();
    this.languageFromStores();
    this.changed();
  }

  saveUserDefaults(): void {
    this.stores.keepUserDefaults();
    this.changed();
  }

  snapshot(): Record<string, Uint8Array> {
    const out = this.stores.snapshot();
    if (this.clockOffset !== 0) out[CLOCK] = new Uint8Array(Float64Array.of(this.clockOffset).buffer);
    return out;
  }

  /** Like switching the board on with these variables: DisableIf is decided again. */
  restore(snapshot: Record<string, Uint8Array>): void {
    this.stores.restore(snapshot);
    this.stores.applyMachine();
    const clock = snapshot[CLOCK];
    if (clock instanceof Uint8Array && clock.length === 8) {
      const offset = new Float64Array(clock.slice().buffer)[0]!;
      if (Number.isFinite(offset) && Math.abs(offset) < 1e15) this.clockOffset = offset;
    }
    this.languageFromStores();
    this.resolveDefaults();
    this.startSetup();
    this.changed();
  }

  // ---- profiles -----------------------------------------------------------------------------

  exportProfile(name: string): Profile {
    return exportProfile(this, name);
  }

  importProfile(profile: Profile): ProfileImportReport {
    const report = importProfile(this, profile);
    this.changed();
    return report;
  }

  /** Everything a profile may hold: no passwords, and neither the clock nor the language. */
  *profileEntries(): Iterable<QuestionEntry> {
    for (const entry of this.byKey.values()) {
      if (holdsValue(entry.item) && entry.item !== entry.set.languageQuestion && !this.isClock(entry.item) && !this.inactive(entry.set)) yield entry;
    }
  }
}

export function createSession(model: FirmwareModel, options: SessionOptions = {}): SetupSession {
  return new Session(model, options);
}
