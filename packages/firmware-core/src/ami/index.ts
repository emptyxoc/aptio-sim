import type {
  DefaultSource, FirmwareImage, FirmwareModule, FormItem, FormSet, OptionValue, Question, QuestionDefaults, RootMenuEntry, StringTable,
  VarStore, Variant, Warning,
} from '@aptio/contracts';
import type { ParsedForms } from '../forms/index.ts';
import { accessOf } from './access.ts';
import { findDriverLinks, placeDriverLinks } from './driver-pages.ts';
import { createRowLookup, findRowMaps } from './gigabyte-map.ts';
import { buildPages, findPageTable, mappedForms, textLookup } from './gigabyte.ts';
import type { VendorPages } from './gigabyte.ts';
import { findDefaultStores } from './nvar.ts';
import type { DefaultStore, DefaultVariable } from './nvar.ts';
import { findRootMenu } from './rootmenu.ts';
import type { RootMenuResult } from './rootmenu.ts';
import { findSetupData, parseSetupData, readValue } from './setupdata.ts';
import type { SetupData, SetupDataControl } from './setupdata.ts';
import { findVariants } from './variants.ts';
import type { VariantResult } from './variants.ts';

export { accessOf } from './access.ts';
export { findDefaultStores } from './nvar.ts';
export type { DefaultStore, DefaultVariable } from './nvar.ts';
export { findRootMenu } from './rootmenu.ts';
export type { RootMenuMethod, RootMenuResult } from './rootmenu.ts';
export { buildPages, findPageTable } from './gigabyte.ts';
export { createRowLookup, findRowMaps, readRowMap } from './gigabyte-map.ts';
export type { MapEntry, RowLookup, RowMap } from './gigabyte-map.ts';
export type { PageRecord, VendorPages, VendorPageTable } from './gigabyte.ts';
export { cpuIdsIn, findVariants } from './variants.ts';
export type { VariantResult } from './variants.ts';
export { findSetupData, isSetupData, parseSetupData } from './setupdata.ts';
export type { SetupData, SetupDataControl, SetupDataPage, SetupDataVariable } from './setupdata.ts';

export interface AmiStats {
  questions: number;
  /** Items with a setupdata record, and without one although their form set is covered. */
  withRecord: number;
  withoutRecord: number;
  /** Records whose question id differs from the form's: a sign of a wrong pairing. */
  mismatched: number;
  bySource: Partial<Record<DefaultSource, number>>;
  /** Questions with two or more independent sources, and those where the standard values differ. */
  compared: number;
  disagree: number;
  disagreements: { key: string; values: { source: DefaultSource; value: OptionValue | number[] }[] }[];
  /** Per pair of sources, e.g. `nvar-stddefaults/setupdata`: questions with both, and those where they differ. */
  pairs: Record<string, { compared: number; disagree: number }>;
  /** Questions whose standard value depends on a condition and that no stored default settles. */
  conditional: number;
}

export interface AmiResult {
  formSets: FormSet[];
  rootMenu: RootMenuEntry[];
  variants: Variant[];
  varStores: VarStore[];
  /** 2 = forms only, 3 = with AMI menu data and defaults. 1 when there are no forms. */
  level: 1 | 2 | 3;
  warnings: Warning[];
  /** Details for the report; not part of the shared model. */
  details: { root: RootMenuResult; vendorPages: VendorPages | null; copies: VariantResult['copies']; setupData: SetupData[]; defaultStores: DefaultStore[]; stats: AmiStats };
}

const MAX_WARNINGS = 200;
const MAX_LISTED = 500;
const SETUP_FORM_SET = '7B59104A-C00D-4158-87FF-F04D6396A915';

/** Adds what the forms alone do not say. Returns copies; `parsed` stays as it was. Never throws on damaged data. */
export function applyAmiData(image: Pick<FirmwareImage, 'modules'>, parsed: Pick<ParsedForms, 'formSets' | 'varStores' | 'stringTables'>): AmiResult {
  const warnings: Warning[] = [];
  const warn = (code: string, message: string, severity: Warning['severity'] = 'warn', moduleGuid?: string): void => {
    if (warnings.length < MAX_WARNINGS) warnings.push({ code, message, severity, ...(moduleGuid ? { origin: { tag: 'extracted', moduleGuid } } : {}) });
  };
  const attempt = <T>(what: string, run: () => T, fallback: T): T => {
    try { return run(); } catch (e) {
      warn('ami-data-failed', `${what} could not be read: ${e instanceof Error ? e.message : String(e)}`, 'error');
      return fallback;
    }
  };

  const setupData: SetupData[] = [];
  for (const { module, section, data } of findSetupData(image.modules)) {
    const sd = attempt('AMI setupdata', () => parseSetupData(data, module, section), null);
    if (!sd) continue;
    setupData.push(sd);
    for (const p of sd.problems) warn('setupdata-damaged', p, 'warn', module.guid);
  }
  const defaultStores = attempt('Default stores', () => findDefaultStores(image.modules), []);
  const root = attempt<RootMenuResult>('The top-level menu list', () => findRootMenu(image.modules, parsed.formSets, setupData, parsed.stringTables), { entries: [], method: 'none', excluded: [], notInOrderList: [], runs: [] });
  const { variants, variantOf, copies } = attempt<VariantResult>('Variants', () => findVariants(image.modules, parsed.formSets, parsed.varStores), { variants: [], variantOf: new Map(), copies: [] });

  const varStores = attachStoreDefaults(parsed.varStores, defaultStores, parsed.formSets, image.modules);
  const storeById = new Map(varStores.map((v) => [v.id, v]));
  const stats: AmiStats = { questions: 0, withRecord: 0, withoutRecord: 0, mismatched: 0, bySource: {}, compared: 0, disagree: 0, disagreements: [], pairs: {}, conditional: 0 };
  const records = indexRecords(setupData);

  let formSets = parsed.formSets.map((fs): FormSet => {
    const table = records.get(recordKey(fs.guid, fs.classValue));
    const usable = table && fitsFormSet(table.controls, fs) ? table : undefined;
    if (table && !usable) warn('setupdata-mismatch', `The setupdata records do not fit form set ${fs.guid}; they are ignored`, 'warn', table.moduleGuid);
    const packageAt = packageOffset(fs);
    const variantId = variantOf.get(fs.id);
    return {
      ...fs,
      ...(variantId ? { variantId } : {}),
      forms: fs.forms.map((form) => ({
        ...form,
        items: form.items.map((item): FormItem => {
          const control = usable?.controls.get((item.origin.offset ?? -1) - packageAt);
          if (usable) { if (control) stats.withRecord++; else stats.withoutRecord++; }
          const access = control && usable ? accessOf(control.flags, usable.moduleGuid, control.offset, usable.section) : undefined;
          const visibility = access ? { ...item.visibility, access } : item.visibility;
          if (item.kind === 'subtitle' || item.kind === 'text') return { ...item, visibility };
          stats.questions++;
          if (control && !sameItem(control, item, fs)) stats.mismatched++;
          const store = item.storage ? storeById.get(item.storage.varStoreId) : undefined;
          return { ...item, visibility, defaults: mergeDefaults(item, store, control, stats) };
        }),
      })),
    };
  });

  formSets = attempt('The pages of other drivers', () => placeDriverLinks(formSets, findDriverLinks(image.modules, formSets, varStores)), formSets);

  // Gigabyte draws its own pages from the items of AMI's forms; they join the Setup form set as further forms
  const volumeOf = new Map(image.modules.map((m) => [m.id, m.volumeIndex]));
  // The same driver in two builds for two families is no needless copy
  const variantById = new Map(formSets.map((f) => [f.id, f.variantId]));
  const needless = new Set(copies.flatMap((c) => c.others.filter((o) => variantById.get(o) === variantById.get(c.first))));
  const titles = new Map(formSets.map((f) => [f.id, textLookup(parsed.stringTables.find((t) => t.id === f.stringTableId))(f.titleId)]));
  const readVendorPages = (at: number, modules: FirmwareModule[]): VendorPages | null => {
    const setup = formSets[at];
    const strings = parsed.stringTables.find((t) => t.id === setup?.stringTableId);
    const table = setup ? findPageTable(modules, setup, strings) : null;
    if (!setup || !table) return null;
    const wanted = mappedForms(table);
    const maps = wanted.size > 0 ? attempt('The row maps of the vendor drivers', () => findRowMaps(image.modules, wanted), []) : [];
    const lookup = createRowLookup(maps, image.modules, formSets, variants, needless);
    const pages = buildPages(table, setup, strings, lookup, titles);
    if (pages.rootMenu.length === 0) return null;
    formSets[at] = { ...setup, forms: [...pages.forms, ...setup.forms] };
    return pages;
  };
  const vendorPages = attempt('The vendor page table', () => {
    const main = formSets.findIndex((f) => f.guid === SETUP_FORM_SET && f.id === (root.entries[0]?.formSetId ?? f.id));
    const pages = readVendorPages(main, image.modules);
    // An image with two complete setups holds a page table for each, in its own volume
    const home = volumeOf.get(formSets[main]?.moduleId ?? '');
    if (pages) formSets.forEach((f, at) => {
      const volume = volumeOf.get(f.moduleId);
      if (at !== main && f.guid === SETUP_FORM_SET && volume !== home) readVendorPages(at, image.modules.filter((m) => m.volumeIndex === volume));
    });
    return pages;
  }, null);
  for (const w of vendorPages?.warnings ?? []) if (warnings.length < MAX_WARNINGS) warnings.push(w);
  const rootMenu = vendorPages?.rootMenu ?? root.entries;

  if (setupData.length === 0) warn('no-setupdata', 'The image has no AMI setupdata, so access levels are unknown', 'info');
  if (defaultStores.length === 0) warn('no-default-store', 'The image has no StdDefaults, so defaults come from the forms', 'info');
  if (!vendorPages && root.method === 'form-set-package-order') warn('root-menu-inferred', 'No top-level menu list was found; tabs follow the order of the form sets', 'warn');
  if (rootMenu.length === 0 && parsed.formSets.length > 0) warn('no-root-menu', 'No top-level menu was found', 'warn');
  if (stats.mismatched > 0) warn('setupdata-question-mismatch', `${stats.mismatched} setupdata records name another question than the form`, 'warn');

  const level = parsed.formSets.length === 0 ? 1 : stats.withRecord > 0 && rootMenu.length > 0 && (vendorPages !== null || root.method !== 'form-set-package-order') ? 3 : 2;
  return { formSets, rootMenu, variants, varStores, level, warnings, details: { root, vendorPages, copies, setupData, defaultStores, stats } };
}

interface RecordTable { controls: Map<number, SetupDataControl>; moduleGuid: string; section: number }

/** All menus of the Framework format share one GUID, so the class bits belong to the name there. */
const recordKey = (guid: string, classValue?: number): string => (classValue === undefined ? guid : `${guid}/${classValue}`);

/** Framework questions have no number; their text tells whether a record is theirs. */
const sameItem = (c: SetupDataControl, item: Question, fs: FormSet): boolean => (fs.classValue === undefined ? c.questionId === item.questionId : c.promptId === item.promptId);

/** Form set GUID → records by opcode offset in the form package. */
function indexRecords(all: SetupData[]): Map<string, RecordTable> {
  const out = new Map<string, RecordTable>();
  for (const sd of all) {
    for (const page of sd.pages) {
      const set = sd.formSets[page.formSetIndex];
      if (!set) continue;
      const guid = recordKey(set.guid, sd.version === 0x102 ? set.classValue : undefined);
      let table = out.get(guid);
      if (!table) out.set(guid, table = { controls: new Map(), moduleGuid: sd.moduleGuid, section: sd.section });
      // A second table for the same form set belongs to a copy of the setup; the first one counts
      if (table.moduleGuid !== sd.moduleGuid || table.section !== sd.section) continue;
      for (const c of page.controls) if (c.type !== 0) table.controls.set(c.ifrOffset, c);
    }
  }
  return out;
}

/** The form set opcode follows the package header directly: 4 bytes, in the Framework format 6. */
function packageOffset(fs: FormSet): number {
  return (fs.origin.offset ?? 4) - (fs.classValue === undefined ? 4 : 6);
}

/** Records are only used when they sit on this form set's opcodes. A foreign form set with the same GUID fails here. */
function fitsFormSet(controls: Map<number, SetupDataControl>, fs: FormSet): boolean {
  const base = packageOffset(fs);
  let hit = 0;
  let checked = 0;
  for (const form of fs.forms) {
    for (const item of form.items) {
      if (item.kind === 'subtitle' || item.kind === 'text') continue;
      checked++;
      const control = controls.get((item.origin.offset ?? -1) - base);
      if (control && sameItem(control, item, fs)) hit++;
      if (checked >= 200) return hit >= checked * 0.9;
    }
  }
  return checked === 0 || hit >= checked * 0.9;
}

/**
 * AM4 images of 32 MB hold two setups under the same names, each with its own default stores (MSI MS-7C91: "Setup" has 1475
 * and 2018 bytes). A store of the right size counts first, then the one in the volume of the setup.
 */
function attachStoreDefaults(varStores: VarStore[], stores: DefaultStore[], formSets: readonly FormSet[], modules: readonly FirmwareModule[]): VarStore[] {
  const volumes = new Map(modules.map((m) => [m.id, m.volumeIndex]));
  const names = new Map<string, number>();
  for (const v of varStores) names.set(`${v.name}/${v.guid}/${v.id.slice(0, 36)}`, (names.get(`${v.name}/${v.guid}/${v.id.slice(0, 36)}`) ?? 0) + 1);
  const home = (v: VarStore): number | undefined => {
    if ((names.get(`${v.name}/${v.guid}/${v.id.slice(0, 36)}`) ?? 0) < 2) return undefined;
    const owner = formSets.find((f) => v.id.startsWith(`${f.id}/`));
    return owner ? volumes.get(owner.moduleId) : undefined;
  };
  const lookup = (kind: DefaultStore['name'], v: VarStore): { variable: DefaultVariable; store: DefaultStore } | undefined => {
    const all = stores.filter((s) => s.name === kind);
    const volume = home(v);
    const fits = (s: DefaultStore): number => {
      const x = s.variables.find((y) => y.name === v.name && (y.guid === v.guid || y.guid === null));
      return x && x.data.length === v.size ? (volume !== undefined && volumes.get(s.moduleId) === volume ? 2 : 1) : 0;
    };
    // The sort is stable, so the live store stays first among equals.
    if (volume !== undefined) all.sort((a, b) => fits(b) - fits(a));
    for (const store of all) {
      const exact = store.variables.find((x) => x.name === v.name && x.guid === v.guid);
      if (exact) return { variable: exact, store };
      // Some live stores have an empty GUID table; the name alone is enough when it is unique
      const byName = store.variables.filter((x) => x.name === v.name);
      if (byName.length === 1 && byName[0]!.guid === null) return { variable: byName[0]!, store };
    }
    return undefined;
  };
  return varStores.map((v) => {
    const std = lookup('StdDefaults', v);
    const mfg = lookup('MfgDefaults', v);
    if (!std && !mfg) return { ...v };
    return {
      ...v,
      defaults: {
        ...(std ? { standard: std.variable.data } : {}),
        ...(mfg ? { manufacturing: mfg.variable.data } : {}),
        source: `${(std ?? mfg)!.store.name} in ${(std ?? mfg)!.store.moduleGuid}`,
      },
    };
  });
}

/** Plan 6.6: NVAR, platform files, setupdata, forms, first option or minimum. */
const ORDER: DefaultSource[] = ['nvar-stddefaults', 'platform-defaults', 'setupdata', 'ifr-default', 'ifr-option-flag', 'ifr-checkbox-flag', 'inferred-minimum'];

function mergeDefaults(q: Question, store: VarStore | undefined, control: SetupDataControl | undefined, stats: AmiStats): QuestionDefaults {
  type Candidate = QuestionDefaults['candidates'][number];
  const found: Candidate[] = [];
  const computed = q.defaults.computed ?? [];
  const add = (source: DefaultSource, cls: Candidate['cls'], value: OptionValue | number[] | undefined): void => {
    if (value !== undefined) found.push({ source, cls, value });
  };
  add('nvar-stddefaults', 'standard', fromStore(q, store?.defaults?.standard));
  add('nvar-stddefaults', 'failsafe', fromStore(q, store?.defaults?.manufacturing));
  if (control && q.storage && (q.kind === 'oneOf' || q.kind === 'numeric' || q.kind === 'checkbox')) {
    // 64-bit records keep only the lower half of the value, so a value in the form is better
    const halved = q.storage.width === 8 && q.defaults.candidates.some((c) => c.cls === 'standard');
    if (!halved) add('setupdata', 'standard', asKind(q, control.optimal));
    // AMI's build tool writes 0 when the form declares no manufacturing default, so a 0 alone says nothing
    const declared = q.defaults.candidates.some((c) => c.cls === 'failsafe') || computed.some((c) => c.cls === 'failsafe');
    if (declared || (control.failsafe !== undefined && control.failsafe !== 0)) add('setupdata', 'failsafe', asKind(q, control.failsafe));
  }
  for (const c of q.defaults.candidates) if (c.source.startsWith('ifr-')) add(c.source, c.cls, q.kind === 'checkbox' && typeof c.value === 'number' ? c.value !== 0 : c.value);
  if (!found.some((c) => c.cls === 'standard') && !computed.some((c) => c.cls === 'standard')) add('inferred-minimum', 'standard', firstValue(q));

  const candidates = found.map((c, i) => ({ c, i })).sort((a, b) => ORDER.indexOf(a.c.source) - ORDER.indexOf(b.c.source) || a.i - b.i).map((x) => x.c);
  /** First candidate, unless a conditional default of the form comes first: form-engine evaluates that one. */
  const pick = (cls: Candidate['cls']): Candidate | null | undefined => {
    const c = candidates.find((x) => x.cls === cls);
    return computed.some((x) => x.cls === cls) && (!c || ORDER.indexOf(c.source) >= ORDER.indexOf('ifr-default')) ? null : c;
  };
  const standard = pick('standard');
  const failsafe = pick('failsafe');
  const source = standard === null ? 'ifr-default' : standard?.source ?? (failsafe === null ? 'ifr-default' : failsafe?.source) ?? 'none';
  if (standard === null) stats.conditional++;
  stats.bySource[source] = (stats.bySource[source] ?? 0) + 1;

  const first = new Map<string, Candidate>();
  for (const c of candidates) {
    if (c.cls !== 'standard' || c.source === 'inferred-minimum') continue;
    if (c.source.startsWith('ifr-') && computed.some((x) => x.cls === 'standard')) continue;
    const group = c.source.startsWith('ifr-') ? 'ifr' : c.source;
    if (!first.has(group)) first.set(group, c);
  }
  if (first.size > 1) {
    stats.compared++;
    const values = [...first.values()];
    const names = [...first.keys()];
    for (let a = 0; a < names.length; a++) for (let b = a + 1; b < names.length; b++) {
      const pair = stats.pairs[`${names[a]}/${names[b]}`] ??= { compared: 0, disagree: 0 };
      pair.compared++;
      if (!equal(values[a]!.value, values[b]!.value)) pair.disagree++;
    }
    if (values.some((v) => !equal(v.value, values[0]!.value))) {
      stats.disagree++;
      if (stats.disagreements.length < MAX_LISTED) stats.disagreements.push({ key: q.key, values: values.map((v) => ({ source: v.source, value: v.value })) });
    }
  }
  return {
    ...(standard ? { standard: standard.value } : {}),
    ...(failsafe ? { failsafe: failsafe.value } : {}),
    source,
    candidates,
    ...(computed.length > 0 ? { computed } : {}),
  };
}

function equal(a: unknown, b: unknown): boolean {
  return JSON.stringify(a) === JSON.stringify(b);
}

function asKind(q: Question, v: number | string | undefined): OptionValue | undefined {
  if (v === undefined) return undefined;
  if (q.kind === 'checkbox') return typeof v === 'number' ? v !== 0 : undefined;
  if (q.radix === 'signed' && typeof v === 'number' && q.storage) return signed(v, (q.storage.bitWidth ?? q.storage.width * 8));
  return v;
}

function signed(v: number, bits: number): number {
  return bits < 53 && v >= 2 ** (bits - 1) ? v - 2 ** bits : v;
}

/** Value of a question inside a default variable. Undefined when the variable is too short. */
function fromStore(q: Question, data: Uint8Array | undefined): OptionValue | number[] | undefined {
  const s = q.storage;
  if (!data || !s) return undefined;
  if (q.kind === 'orderedList') {
    const count = Math.min(q.maxContainers ?? 0, 256);
    if (count === 0 || s.offset + count * s.width > data.length) return undefined;
    const out: number[] = [];
    for (let i = 0; i < count; i++) { const v = readValue(data, s.offset + i * s.width, s.width); if (typeof v !== 'number') return undefined; out.push(v); }
    return out;
  }
  if (q.kind !== 'oneOf' && q.kind !== 'numeric' && q.kind !== 'checkbox') return undefined;
  const raw = readValue(data, s.offset, s.width);
  if (raw === undefined) return undefined;
  if (s.bitWidth !== undefined && typeof raw === 'number') return asKind(q, Math.floor(raw / 2 ** (s.bitOffset ?? 0)) % 2 ** s.bitWidth);
  return asKind(q, raw);
}

/** Last resort of plan 6.6, only for questions that hold a value. */
function firstValue(q: Question): OptionValue | undefined {
  if (!q.storage) return undefined;
  if (q.kind === 'numeric') return q.range?.min;
  if (q.kind === 'oneOf') return q.options?.[0]?.value;
  if (q.kind === 'checkbox') return false;
  return undefined;
}

/** Text of a string id in the form set's own table, for reports. */
export function textOf(fs: Pick<FormSet, 'stringTableId'>, tables: StringTable[], id: number, language = 'en-US'): string | undefined {
  const table = tables.find((t) => t.id === fs.stringTableId);
  return table?.languages[language]?.[id] ?? Object.entries(table?.languages ?? {}).find(([l]) => l.startsWith('en'))?.[1][id];
}
