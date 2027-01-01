import type { BindingRule, FirmwareModel, FormRef, HardwareState, HardwareStore, Origin, PageRow, RuntimeRowProvider, SetResult } from '@aptio/contracts';
import { boardTableLines } from './board-tables.ts';
import { COMPUTED, isUnknown, KEEP, withWeekday } from './computed.ts';
import type { ComputedValue } from './computed.ts';
import { createAmibios8Rows } from './amibios8.ts';
import { hasPlainRatio } from './asus-amd.ts';
import { asusTargetLines } from './asus-targets.ts';
import { asusProfileTexts } from './asus-profiles.ts';
import { asrockMemory } from './asrock-memory.ts';
import { asrockSteps } from './asrock-steps.ts';
import { asusLines } from './asus-lines.ts';
import { createBootList } from './boot.ts';
import { evgaLines } from './evga-lines.ts';
import { createEvgaEntries } from './evga-numbers.ts';
import { msiProfileLines } from './msi-amd.ts';
import { createAsrockEntries } from './asrock-numbers.ts';
import { createAsusFields } from './asus-fields.ts';
import { createMsiEntries } from './msi-numbers.ts';
import type { MsiMachine } from './msi-numbers.ts';
import { readNumberRules } from './number-rules.ts';
import { createNumberEntries } from './numbers.ts';
import { compileRules, fillGroups } from './match.ts';
import type { CompiledRule, RuleProblem } from './match.ts';
import { createEcoPage } from './aod-amd.ts';
import { fillPlaceholders } from './placeholders.ts';
import { asrockProfileTexts } from './profile-copies.ts';
import { cleanText, createRowIndex, englishTable } from './rows.ts';
import type { RowIndex, RowInfo } from './rows.ts';
import { DEFAULT_RULES } from './rules.ts';
import type { RowRule } from './rules.ts';

export interface ProviderOptions {
  /** Replaces the rules shipped with the app. */
  rules?: readonly BindingRule[];
  /** Rules of the user. They win over all others. */
  userRules?: readonly BindingRule[];
}

export interface BindingReport {
  bound: number;
  unbound: { key: string; prompt: string; page: string }[];
}

export interface BindingProvider extends RuntimeRowProvider {
  report(): BindingReport;
  /** Rules that were left out, with the reason. */
  problems(): RuleProblem[];
  /** True when a driver fills this row in at run time. With no text from resolveText the row is unbound. */
  isRuntime(row: Pick<PageRow, 'key'>): boolean;
  /** Changes a generated row, such as "Boot Option #1". */
  setDynamicValue(key: string, value: number): SetResult;
  /** Which rule fills a row, for the overlay. */
  explain(key: string): { ruleId: string; text: string; formatFrom?: 'firmware' | 'measured' } | null;
}

const isSafeKey = (k: string): boolean => k !== '__proto__' && k !== 'constructor' && k !== 'prototype';

/** Reads "voltages.vcore" or "cooling.cpu_fan.rpm"; list entries are found by index or by id. */
export function readPath(state: HardwareState, path: string): string | number | null {
  let at: unknown = state;
  for (const name of path.split('.')) {
    if (at === null || typeof at !== 'object' || !isSafeKey(name)) return null;
    if (Array.isArray(at)) at = /^\d+$/.test(name) ? at[Number(name)] : at.find((x: { id?: unknown }) => x?.id === name);
    else at = Object.hasOwn(at, name) ? (at as Record<string, unknown>)[name] : undefined;
  }
  if (typeof at === 'string') return at === '' ? null : at;
  if (typeof at === 'number') return Number.isFinite(at) ? at : null;
  return null;
}

interface Hit { rule: CompiledRule; groups: string[]; row: RowInfo }

/** The lowest P-state of Threadripper 1000 and 2000 is 2200 MHz. Only the setup of X399 asks for it. */
const msiMachine = ({ cpu, memory, voltages }: HardwareState): MsiMachine => (
  { ddr4: memory.generation === 'DDR4', baseMHz: Math.round(cpu.baseRatio * 100), lowestMHz: 2200, vcore: voltages['vcore'] ?? null });

export function createRuntimeProvider(model: FirmwareModel, hardware: HardwareStore, options: ProviderOptions = {}): BindingProvider {
  const index: RowIndex = createRowIndex(model);
  const { rules, problems } = compileRules(model, (options.rules ?? DEFAULT_RULES) as readonly RowRule[], (options.userRules ?? []) as readonly RowRule[]);
  const plans = new Map<string, Hit[]>();
  const listeners = new Set<() => void>();
  const boot = createBootList(model, hardware, index);
  const eco = createEcoPage(model);
  const numberRules = readNumberRules(model);
  const textEntry = createAsusFields(model);
  const numberEntry = model.interface.vendor === 'asrock' ? createAsrockEntries(model, numberRules) : model.interface.family === 'evga' ? createEvgaEntries(model) : model.interface.family.startsWith('msi') ? createMsiEntries(model, () => msiMachine(hardware.get())) : createNumberEntries(model, () => hardware.get().cpu.family);

  const isUser = (r: CompiledRule): boolean => r.rank <= 0;

  /** Rules for a row, best first. Shipped rules only fill rows that the firmware leaves open. */
  function plan(row: RowInfo): Hit[] {
    const have = plans.get(row.key);
    if (have) return have;
    const hits: Hit[] = [];
    // Rows with one string id show one value, so a rule for "CPU Frequency" also fills "Frequency".
    const rows = row.runtime ? [row, ...index.shared(row).filter((r) => r !== row)] : [row];
    for (const rule of rules) {
      if (!row.runtime && !isUser(rule)) break;
      for (const r of rows) {
        const groups = rule.test(r);
        if (groups) { hits.push({ rule, groups, row: r }); break; }
      }
    }
    plans.set(row.key, hits);
    return hits;
  }

  function valueOf(hit: Hit, state: HardwareState): ComputedValue {
    const v = hit.rule.rule.value;
    if ('path' in v) {
      const path = fillGroups(v.path, hit.groups);
      return isUnknown(state, path) ? null : readPath(state, path);
    }
    const name = fillGroups(v.computed, hit.groups);
    if (isUnknown(state, name)) return null;
    const at = name.indexOf(':');
    const fn = COMPUTED[at < 0 ? name : name.slice(0, at)];
    return fn ? fn({ state, model, row: hit.row }, at < 0 ? '' : name.slice(at + 1)) : null;
  }

  function resolve(row: RowInfo): { hit: Hit; value: string | typeof KEEP } | null {
    const state = hardware.get();
    for (const hit of plan(row)) {
      const value = valueOf(hit, state);
      if (value === null || value === '') continue;
      return { hit, value: value === KEEP ? KEEP : hit.rule.format(value) };
    }
    return null;
  }

  function originOf(hit: Hit): Origin {
    const v = hit.rule.rule.value;
    const { biosVersion, biosDate, buildTime, board: name } = model.identity;
    const { board } = hardware.get();
    const field = 'path' in v ? v.path : v.computed;
    // Board data that came out of the firmware file keeps that origin, until the user edits it.
    const source = field.startsWith('identity:') ? (model.identity as unknown as Record<string, { value: unknown; origin: Origin } | undefined>)[field.slice(9)]
      : field === 'board.biosVersion' && board.biosVersion === biosVersion.value ? biosVersion
        : field === 'board.model' && board.model === name.value ? name
          : /^biosDate/.test(field) && board.biosDate !== '' && (board.biosDate === buildTime.value || board.biosDate === biosDate.value) ? (board.biosDate === buildTime.value ? buildTime : biosDate) : undefined;
    return source ? { ...source.origin, rule: hit.rule.rule.id } : { tag: 'simulated', rule: hit.rule.rule.id };
  }

  /**
   * Gigabyte's own setups store "Auto" as a number with all bits set: 65535 is the default of 100 voltages and
   * timings on the X870 Tachyon, in three sources, and none of them can have that value.
   */
  function isAuto(row: PageRow): boolean {
    const q = row.question;
    return row.kind === 'numeric' && row.value === 0xffff && q?.storage?.width === 2 && q.range?.max === 0xffff && q.defaults.standard === 0xffff
      && model.interface.vendor === 'gigabyte' && /^gigabyte/.test(model.interface.family);
  }

  /**
   * ASUS keeps ratios, voltages and timings as text of 0 to 10 or 0 to 20 characters, without a default in the file. An empty
   * one shows "Auto" (screenshots of the P8 boards, "[Auto]" in the manuals). Names and counters have the same form.
   */
  function isEmptyAuto(row: PageRow): boolean {
    const q = row.question;
    return row.kind === 'string' && row.value === '' && model.interface.vendor === 'asus' && q?.kind === 'string'
      && q.minLength === 0 && (q.maxLength === 10 || q.maxLength === 20) && !/\b(?:name|path|count)\b/i.test(row.prompt);
  }

  /** Records of the overclocking service in Gigabyte images: how a number setting is written (interface-assets, setup-data.ts). */
  const numberRecords = model.resources.geometry.filter((g) => g.page === 'gigabyte/number-text');
  const numberTexts = new Map(numberRecords.map((g) => [`${g.widget}.${g.property}`, g.origin]));
  const listed = new Set(numberRecords.filter((g) => g.property === 'listed').map((g) => String(g.widget).replace(/:\d+$/, '')));
  /** The settings store the records speak about: every entry that also names the right prompt lies in it. */
  const numberStores = new Set<string>();
  if (listed.size > 0) {
    for (const { items } of model.formSets.flatMap((s) => s.forms)) {
      for (const i of items) if (i.kind === 'numeric' && i.promptId !== 0 && i.storage && numberTexts.has(`${i.storage.offset}:${i.storage.width}:${i.promptId}.listed`)) numberStores.add(i.storage.varStoreId);
    }
  }

  function gigabyteNumber(row: PageRow, info: RowInfo): { valueText: string; origin: Origin } | null {
    const q = row.question;
    if (numberStores.size !== 1 || row.kind !== 'numeric' || !q?.storage || !numberStores.has(q.storage.varStoreId) || (row.value !== 0 && row.value !== 1)) return null;
    const item = `${q.storage.offset}:${q.storage.width}:${q.promptId}`;
    const proven = numberTexts.get(`${item}.${row.value === 0 ? 'zeroIsAuto' : 'oneIsNormal'}`);
    if (proven) return { valueText: row.value === 0 ? 'Auto' : 'Normal', origin: proven };
    // Whether these items have an "Auto" entry is only set at run time.
    const guess = row.value === 0 && q.defaults.standard === 0 && !info.runtime && listed.has(`${q.storage.offset}:${q.storage.width}`);
    return guess ? { valueText: 'Auto', origin: { tag: 'inferred', rule: 'overclocking-item-zero-is-auto' } } : null;
  }

  hardware.subscribe(() => { for (const l of [...listeners]) l(); });

  /** "Offset" or "Manual", from the last such setting; the rows of a page are asked for in order. */
  let voltageMode: { page: string; text: string } | null = null;
  function noteMode(row: PageRow, info: RowInfo): void {
    if (row.kind !== 'oneOf' || typeof row.value !== 'number') return;
    const set = model.formSets.find((f) => f.id === info.formSetId);
    const id = row.question?.options?.find((o) => o.value === row.value)?.textId;
    const mode = set && id !== undefined ? /^(Offset|Manual|Adaptive) Mode$/i.exec((englishTable(model, set)[id] ?? '').trim()) : null;
    if (mode) voltageMode = { page: `${info.formSetId}/${info.formId}`, text: mode[1]! };
  }

  const targetLine = asusTargetLines(model.driverLines ?? []);

  const own = asusLines(model);
  const memoryPages = asrockMemory(model);
  const fanSteps = asrockSteps(model);
  const profileLines = msiProfileLines(model);
  const tableLines = boardTableLines(model);
  /** Boards before DDR5 write "3600MHz" where newer ones write "6000MT/s"; the profile line tells which. */
  const saysMHz = model.interface.vendor === 'msi' && (model.driverLines ?? []).some((l) => /^Profile%d: DDR\d %dMHz/.test(l));
  const evga = model.interface.family === 'evga' ? evgaLines(model) : null;
  const a8 = model.interface.family === 'amibios8' ? createAmibios8Rows(model, () => hardware.get()) : null;
  /** Chosen under "DIMM Slot #", counted from 0. */
  const slots = new Map<string, number>();
  function noteSlot(row: PageRow, info: RowInfo): void {
    const page = `${info.formSetId}/${info.formId}`;
    if (row.kind !== 'oneOf' || !(own.forms.has(page) ? /^DIMM Slot (?:#|Number)$/ : memoryPages.forms.has(page) ? /^Memory Slot Selection$/ : null)?.test(info.prompt.trim())) return;
    const n = (row.question?.options ?? []).findIndex((o) => o.value === row.value);
    // Some menus list more slots than the board has, so a name such as "DIMM_B1" counts before the position.
    const name = /([A-H]\d)\s*$/.exec(cleanText(row.valueText))?.[1];
    const all = hardware.get().memory.slots;
    const byName = name === undefined ? -1 : all.findIndex((x) => x.label.endsWith(name));
    const named = name !== undefined && all.some((x) => /[A-H]\d$/.test(x.label));
    if (row.value === 255 && memoryPages.forms.has(page)) slots.delete(page);
    else slots.set(page, named ? (byName < 0 ? all.length : byName) : Math.max(0, n));
  }

  /** What is left when no rule has a value: at least no driver's template and no 65535. */
  function withoutRule(row: PageRow, info: RowInfo): ReturnType<RuntimeRowProvider['resolveText']> {
    // The boot list replaces its own templates.
    const entry = row.entry;
    // A grayed field is a display, and shows what is really set. MSI and ASRock write it like any other.
    if (entry && !entry.plain && typeof row.value === 'number' && (!row.grayed || row.value !== 0 || model.interface.vendor === 'msi' || model.interface.vendor === 'asrock')) {
      // The name can still hold the driver's template for the value in use: "CAS# Latency (tCL) %d".
      const prompt = row.prompt.includes('%') ? fillPlaceholders(row, info, model, hardware.get())?.prompt : undefined;
      return { ...(prompt !== undefined && { prompt }), valueText: entry.format(row.value), origin: entry.origin };
    }
    // ASUS boards for AM3+ and FM2 have one empty line under "CPU Information".
    if (info.blank && /^CPU Information$/i.test(info.section) && model.interface.vendor === 'asus' && !isUnknown(hardware.get(), 'cpu')) return { prompt: hardware.get().cpu.model, origin: { tag: 'simulated', rule: 'asus-cpu-name-line' } };
    const number = gigabyteNumber(row, info);
    if (number) return number;
    const filled = /^(?:Boot|Driver) Option #%d$/i.test(info.prompt) ? null : fillPlaceholders(row, info, model, hardware.get(), () => (voltageMode?.page === `${info.formSetId}/${info.formId}` ? voltageMode.text : null));
    if (!filled && isEmptyAuto(row)) return { valueText: 'Auto', origin: { tag: 'inferred', rule: 'asus-empty-entry-is-auto' } };
    if (!filled) return isAuto(row) ? { valueText: 'Auto', origin: { tag: 'inferred', rule: 'all-bits-set-is-auto' } } : null;
    const { known, ...texts } = filled;
    return { ...texts, origin: known ? { tag: 'simulated', rule: 'printf-template' } : { tag: 'inferred', rule: 'printf-template-without-value' } };
  }

  return {
    resolveText(row, _page: FormRef) {
      const info = index.get(row.key);
      if (!info) return null;
      // The words of this setup are its own, so no rule for UEFI setups applies.
      if (a8) return a8.text(row) ?? (row.kind === 'string' && row.value === '' && !/\bname\b/i.test(row.prompt) ? { valueText: 'Auto', origin: { tag: 'inferred', rule: 'amibios8-empty-entry-is-auto' } } : null);
      noteMode(row, info);
      noteSlot(row, info);
      const evgaLine = evga?.get(row.key)?.(hardware.get());
      if (evgaLine) return row.kind === 'numeric' ? { ...withoutRule(row, info), ...evgaLine } : evgaLine;
      const line = own.lines.get(row.key)?.(hardware.get(), slots.get(`${info.formSetId}/${info.formId}`) ?? 0);
      if (line !== undefined && line !== null) return { ...(row.kind === 'subtitle' ? { prompt: line } : { valueText: line }), origin: { tag: 'simulated', rule: 'asus-driver-lines' } };
      // Before a choice ASRock takes the first slot that holds a module (X870E Taichi, EA0C).
      const moduleLine = memoryPages.lines.get(row.key)?.(hardware.get(), slots.get(`${info.formSetId}/${info.formId}`) ?? Math.max(0, hardware.get().memory.slots.findIndex((x) => x.populated)));
      if (moduleLine) return { prompt: moduleLine.text, origin: moduleLine.known ? { tag: 'simulated', rule: 'asrock-memory-line' } : { tag: 'inferred', rule: 'printf-template-without-value' } };
      const profileLine = profileLines.get(row.key)?.(hardware.get(), 0);
      if (profileLine) return { prompt: profileLine, origin: { tag: 'simulated', rule: 'msi-profile-line' } };
      const tableLine = tableLines.get(row.key);
      if (tableLine) return { ...tableLine, origin: { tag: 'extracted', rule: 'board-tables' } };
      if (row.kind === 'ref') {
        const prompt = boot.promptOf(info);
        return prompt === null ? withoutRule(row, info) : { prompt, origin: { tag: 'simulated', rule: 'boot-list' } };
      }
      if (row.kind === 'date') {
        const text = withWeekday(row.valueText);
        return text === null ? null : { valueText: text, origin: row.valueOrigin };
      }
      const steps = fanSteps.get(row.key);
      if (steps) return { valueText: steps.get(row.value) ?? row.valueText, optionTexts: steps, origin: { tag: 'extracted', rule: 'asrock-fan-steps' } };
      const { vendor } = model.interface;
      const texts: Map<unknown, string | null> | null = row.kind !== 'oneOf' || (vendor !== 'asus' && vendor !== 'asrock') ? null
        : vendor === 'asus' ? asusProfileTexts(model, row.question, info.prompt, row.options ?? [], hardware.get()) : asrockProfileTexts(row.options ?? [], hardware.get());
      if (texts) {
        const chosen = texts.get(row.value);
        return { ...(chosen != null && { valueText: chosen }), optionTexts: texts, origin: { tag: 'simulated', rule: `${vendor}-memory-profile` } };
      }
      if (info.prompt === '> CPU Core Ratio' && model.interface.vendor === 'asus' && hasPlainRatio(hardware.get())) {
        return { ...withoutRule(row, info), prompt: 'CPU Core Ratio', origin: { tag: 'inferred', rule: 'asus-amd-plain-ratio' } };
      }
      // On ASUS monitor pages the user can switch a reading off; then the option text stays.
      if (info.liveOption !== undefined && typeof row.value === 'number' && row.value === 0) return null;
      const found = resolve(info);
      if (!found) return withoutRule(row, info);
      const origin = originOf(found.hit);
      if (found.value === KEEP) return { valueText: row.kind === 'subtitle' ? '' : info.liveOption !== undefined ? info.original : row.valueText, origin };
      if (row.kind === 'subtitle') return { prompt: /N\/A\s*$/i.test(row.prompt) ? targetLine(row.prompt, found.value, hardware.get()) ?? row.prompt.replace(/N\/A\s*$/i, '') + found.value : found.value, origin };
      return { valueText: saysMHz ? found.value.replace(/^(\d+)MT\/s$/, '$1MHz') : found.value, origin };
    },
    numberEntry,
    numberRules: () => numberRules,
    textEntry,
    dynamicRows: (page, rows) => (a8 ? a8.rowsFor(page.formId, rows) : [...boot.rowsFor(page, rows), ...eco(page, rows, hardware.get())]),
    setDynamicValue(key, value) {
      const result = boot.setValue(key, value);
      if (result.ok) for (const l of [...listeners]) l();
      return result;
    },
    subscribe(listener) {
      listeners.add(listener);
      return () => { listeners.delete(listener); };
    },
    isRuntime: (row) => index.get(row.key)?.runtime ?? false,
    explain(key) {
      const info = index.get(key);
      const found = info ? resolve(info) : null;
      if (!found) return null;
      const { id, formatFrom } = found.hit.rule.rule;
      return { ruleId: id, text: found.value === KEEP ? info!.original : found.value, ...(formatFrom ? { formatFrom } : {}) };
    },
    problems: () => [...problems],
    report() {
      const out: BindingReport = { bound: 0, unbound: [] };
      for (const formSet of model.formSets) {
        for (const row of index.formSet(formSet.id)) {
          if (!row.runtime) continue;
          if (resolve(row)) out.bound++;
          else out.unbound.push({ key: row.key, prompt: row.prompt, page: row.formTitle });
        }
      }
      return out;
    },
  };
}
