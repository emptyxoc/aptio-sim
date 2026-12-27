import type { FirmwareImage, FirmwareModule, FormSet, Origin, Question, StringTable, VarStore, Warning } from '@aptio/contracts';
import { finishDefaults, newExtras, parseUefiFormPackage } from './ifr-uefi.ts';
import type { FormExtras, ParseContext } from './ifr-uefi.ts';
import { makeButtons, parseFrameworkFormPackage, parseFrameworkStrings } from './ifr-framework.ts';
import type { FrameworkPackage } from './ifr-framework.ts';
import { PKG_FORMS, PKG_STRINGS, discoverPackages, newBudget } from './packages.ts';
import type { Budget } from './packages.ts';
import { pairStrings, primaryLanguage } from './pairing.ts';
import type { TableCandidate } from './pairing.ts';
import { parseStringPackage } from './strings.ts';

export type { FormExtras } from './ifr-uefi.ts';
export { primaryLanguage, scoreTable, usedStringIds } from './pairing.ts';

export interface ParsedForms {
  formSets: FormSet[];
  varStores: VarStore[];
  stringTables: StringTable[];
  hiiPackageCount: number;
  warnings: Warning[];
  /** Data without a field in the shared model. */
  extras: FormExtras;
}

const MAX_WARNINGS = 500;

/** Finds and parses all setup forms of an image. Damaged input gives warnings, never an exception. */
export function parseFormSets(image: Pick<FirmwareImage, 'modules'>, onWarning?: (w: Warning) => void): ParsedForms {
  const out: ParsedForms = { formSets: [], varStores: [], stringTables: [], hiiPackageCount: 0, warnings: [], extras: newExtras() };
  const budget = newBudget();
  const usedIds = new Map<string, number>();
  let dropped = 0;
  const warn = (w: Warning): void => {
    if (out.warnings.length >= MAX_WARNINGS) { dropped++; return; }
    out.warnings.push(w);
    onWarning?.(w);
  };
  for (const module of image.modules) {
    try {
      parseModule(module, out, budget, usedIds, warn);
    } catch (e) {
      warn({ code: 'forms-module-failed', severity: 'error', message: `Forms of module ${module.guid} could not be read: ${e instanceof Error ? e.message : String(e)}`, origin: { tag: 'extracted', moduleGuid: module.guid } });
    }
  }
  if (dropped > 0) out.warnings.push({ code: 'forms-more-warnings', severity: 'info', message: `${dropped} more form warnings are not listed` });
  return out;
}

function parseModule(module: FirmwareModule, out: ParsedForms, budget: Budget, usedIds: Map<string, number>, warnAll: (w: Warning) => void): void {
  const candidates: (TableCandidate & { group: string })[] = [];
  const pending: { formSet: FormSet; group: string; offset: number; section: number }[] = [];
  const stringDefaults: ParseContext['stringDefaults'] = [];
  const interactive: { formSet: FormSet; list: FrameworkPackage['interactive'] }[] = [];
  const firstOther = out.extras.otherDefaults.length;

  const originAt = (section: number, offset: number): Origin => ({ tag: 'extracted', moduleGuid: module.guid, offset, ...(section ? { section } : {}) });
  const warnIn = (section: number) => (code: string, message: string, offset: number, severity: Warning['severity'] = 'warn'): void =>
    warnAll({ code, message, severity, origin: originAt(section, offset) });
  const formSetId = (guid: string): string => {
    const base = `${module.id}/${guid}`;
    const n = (usedIds.get(base) ?? 0) + 1;
    usedIds.set(base, n);
    return n === 1 ? base : `${base}~${n}`;
  };

  module.sections.forEach((section, sectionIndex) => {
    if (section.kind === 'volume' || section.kind === 'depex' || section.kind === 'ui' || section.kind === 'version') return;
    const d = section.data;
    const warn = warnIn(sectionIndex);
    const found = discoverPackages(d, budget);
    out.hiiPackageCount += found.packageCount;
    for (const p of found.problems) warn(p.code, p.message, p.offset);

    for (const g of found.groups) {
      const group = `${sectionIndex}:${g.offset}`;
      let table: StringTable | null = null;
      const flush = (at: number): void => {
        if (!table) return;
        const lang = primaryLanguage(table);
        candidates.push({ table, offset: at, size: lang ? Object.keys(table.languages[lang]!).length : 0, sameList: false, group: g.kind === 'list' ? group : '' });
        out.stringTables.push(table);
        table = null;
      };
      let tableAt = g.offset;
      for (const p of g.packages) {
        const old = p.format === 'framework';
        if (p.type === (old ? 2 : PKG_STRINGS)) {
          const sp = old ? { ...parseFrameworkStrings(d, p.offset), problem: undefined } : parseStringPackage(d, p.offset);
          if (sp.problem) warn('string-package-damaged', `String package '${sp.language}': ${sp.problem}`, p.offset);
          // A run holds one package per language; the same language again starts the next table.
          if (table && sp.language in (table as StringTable).languages) {
            if (g.kind === 'list') Object.assign((table as StringTable).languages[sp.language]!, sp.strings);
            else flush(tableAt);
            if (table) continue;
          }
          if (!table) {
            tableAt = p.offset;
            table = { id: `${module.id}/s${sectionIndex}_${p.offset.toString(16)}`, moduleId: module.id, origin: originAt(sectionIndex, p.offset), languages: {} };
          }
          (table as StringTable).languages[sp.language] = sp.strings;
        } else if (p.type === (old ? 3 : PKG_FORMS)) {
          const ctx: ParseContext = { moduleGuid: module.guid, moduleId: module.id, section: sectionIndex, formSetId, warn, extras: out.extras, budget, stringDefaults };
          const parsed = old ? parseFrameworkFormPackage(d, p.offset, ctx) : parseUefiFormPackage(d, p.offset, ctx);
          if ('interactive' in parsed) interactive.push({ formSet: parsed.formSets[0]!, list: (parsed as FrameworkPackage).interactive });
          for (const formSet of parsed.formSets) {
            out.formSets.push(formSet);
            pending.push({ formSet, group: g.kind === 'list' ? group : '', offset: p.offset, section: sectionIndex });
          }
          out.varStores.push(...parsed.varStores);
        }
      }
      flush(tableAt);
    }
  });

  for (const { formSet, group, offset, section } of pending) {
    const warn = warnIn(section);
    for (const c of candidates) c.sameList = group !== '' && c.group === group;
    const pair = pairStrings(formSet, offset, candidates);
    if (!pair) {
      warn('forms-without-strings', `No string table fits form set ${formSet.guid}`, offset);
      continue;
    }
    formSet.stringTableId = pair.table.id;
    formSet.stringScore = pair.score;
    if (pair.ambiguous) warn('string-table-ambiguous', `Several string tables fit form set ${formSet.guid} equally well; the nearest is used`, offset, 'info');
  }

  for (const { formSet, list } of interactive) {
    const table = candidates.find((c) => c.table.id === formSet.stringTableId)?.table;
    makeButtons(list, table?.languages[primaryLanguage(table) ?? ''] ?? {});
  }

  if (stringDefaults.length === 0) return;
  const texts = new Map<string, Record<number, string>>();
  for (const { table } of candidates) {
    const lang = primaryLanguage(table);
    if (lang) texts.set(table.id, table.languages[lang]!);
  }
  const missing = new Set<object>();
  const touched = new Set<Question>();
  for (const { formSet, question, entry, stringId } of stringDefaults) {
    const text = texts.get(formSet.stringTableId ?? '')?.[stringId];
    if (text !== undefined) entry.value = text;
    else missing.add(entry);
    touched.add(question);
  }
  for (const question of touched) {
    const df = question.defaults;
    df.candidates = df.candidates.filter((c) => !missing.has(c));
    if (df.computed) df.computed = df.computed.filter((c) => !missing.has(c));
    delete df.standard;
    delete df.failsafe;
    finishDefaults(question);
  }
  if (missing.size) for (const c of out.extras.otherDefaults.splice(firstOther)) if (!missing.has(c)) out.extras.otherDefaults.push(c);
}
