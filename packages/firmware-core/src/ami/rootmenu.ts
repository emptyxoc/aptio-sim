import type { FirmwareModule, FormSet, RootMenuEntry, StringTable } from '@aptio/contracts';
import { guidAt, u16 } from '../forms/bytes.ts';
import type { SetupData } from './setupdata.ts';

export const AMITSE_GUID = 'B1DA0ADF-4F77-4070-A88E-BFFE1C60529A';
export const ESAFULL_GUID = 'A2DF5376-C2ED-49C0-90FF-8B173B0FD066';
const SETUP_MODULE_GUID = '899407D7-99FE-43D8-9A21-79EC328CAC21';

/** UEFI specification: EFI_HII_DRIVER_HEALTH_FORMSET_GUID. */
const DRIVER_HEALTH = 'F22FC20C-8CF4-45EB-8E06-AD4E50B95DD3';
/** First record of the display-order list in every image that has one. Meaning unknown. */
const ORDER_LIST_PREFIX = '9204ECBE';

/**
 * Form sets the order list names although their drivers publish them only on an event: a PCI resource shortage and
 * the recovery flash. The MB10-DS1 manual shows the other entries of its list as tabs, and not these two.
 */
const EVENT_FORM_SETS: Record<string, true> = {
  '932D37B0-0D4A-11E0-81E0-0800200C9A66': true,
  '80E1202E-2697-4264-9CC9-80762C3E5863': true,
};

const RECORD = 32;
const MAX_RUNS = 200;
const MAX_RECORDS = 256;

export interface MenuRecord { guid: string; formId: number; offset: number }
export interface MenuRun { moduleGuid: string; moduleId: string; section: number; records: MenuRecord[] }

export type RootMenuMethod = 'page-order-list' | 'page-list' | 'setupdata-order' | 'guid-list-order' | 'form-set-package-order' | 'none';

export interface RootMenuResult {
  entries: RootMenuEntry[];
  method: RootMenuMethod;
  /** Forms AMITSE keeps out of the top level by its own list, such as the "Setup" index page. */
  excluded: { formSetId: string | null; guid: string; formId: number; offset: number }[];
  /** In the page list, but not in the display-order list of the same image. */
  notInOrderList: RootMenuEntry[];
  runs: MenuRun[];
}

/** Runs of 32-byte records: form set GUID, form id u16, 14 zero bytes. */
export function findMenuRuns(module: FirmwareModule, known: Set<string>): MenuRun[] {
  const runs: MenuRun[] = [];
  for (const [section, s] of module.sections.entries()) {
    if (s.kind !== 'pe32' && s.kind !== 'te') continue;
    const d = s.data;
    const isRecord = (o: number): boolean => {
      if (o < 0 || o + RECORD > d.length) return false;
      for (let i = 18; i < RECORD; i++) if (d[o + i] !== 0) return false;
      let used = 0;
      for (let i = 0; i < 16; i++) if (d[o + i] !== 0) used++;
      return used >= 10;
    };
    let seenTo = 0;
    for (let o = 0; o + RECORD <= d.length && runs.length < MAX_RUNS; o += 4) {
      if (o < seenTo || !isRecord(o) || !known.has(guidAt(d, o))) continue;
      let start = o;
      while (isRecord(start - RECORD) && start - RECORD >= seenTo && o - start < MAX_RECORDS * RECORD) start -= RECORD;
      const records: MenuRecord[] = [];
      let end = start;
      while (isRecord(end) && records.length < MAX_RECORDS) {
        records.push({ guid: guidAt(d, end), formId: u16(d, end + 16), offset: end });
        end += RECORD;
      }
      seenTo = end;
      runs.push({ moduleGuid: module.guid, moduleId: module.id, section, records });
    }
  }
  return runs;
}

/** Consecutive GUIDs (16-byte steps) that contain at least three known form sets. */
function findGuidList(module: FirmwareModule, known: Set<string>): { guid: string; offset: number; section: number }[] {
  let best: { guid: string; offset: number; section: number }[] = [];
  let bestKnown = 2;
  for (const [section, s] of module.sections.entries()) {
    if (s.kind !== 'pe32' && s.kind !== 'te') continue;
    const d = s.data;
    const plausible = (o: number): boolean => {
      if (o < 0 || o + 16 > d.length) return false;
      let used = 0;
      for (let i = 0; i < 16; i++) if (d[o + i] !== 0) used++;
      return used >= 10;
    };
    let seenTo = 0;
    for (let o = 0; o + 16 <= d.length; o += 4) {
      if (o < seenTo || !plausible(o) || !known.has(guidAt(d, o))) continue;
      const list: { guid: string; offset: number; section: number }[] = [];
      let at = o;
      while (plausible(at) && list.length < MAX_RECORDS) {
        const guid = guidAt(d, at);
        if (known.has(guid)) list.push({ guid, offset: at, section });
        at += 16;
      }
      seenTo = at;
      const distinct = new Set(list.map((x) => x.guid)).size;
      if (distinct > bestKnown) { best = list; bestKnown = distinct; }
    }
  }
  return best;
}

function titleOf(e: RootMenuEntry, formSets: FormSet[], tables: StringTable[]): string {
  const set = formSets.find((f) => f.id === e.formSetId);
  const id = set?.forms.find((f) => f.formId === e.formId)?.titleId;
  const languages = tables.find((t) => t.id === set?.stringTableId)?.languages ?? {};
  const english = Object.keys(languages).find((l) => /^en/i.test(l));
  return (id !== undefined && english && languages[english]?.[id]?.trim()) || '';
}

export function findRootMenu(modules: FirmwareModule[], formSets: FormSet[], setupData: Pick<SetupData, 'moduleGuid' | 'section' | 'formSets'>[] = [], tables: StringTable[] = []): RootMenuResult {
  const known = new Set(formSets.map((f) => f.guid));
  const byGuid = new Map<string, FormSet[]>();
  for (const f of formSets) byGuid.set(f.guid, [...(byGuid.get(f.guid) ?? []), f]);
  const resolve = (guid: string, formId: number): FormSet | undefined =>
    (byGuid.get(guid) ?? []).find((f) => f.forms.some((x) => x.formId === formId)) ?? (formId === 0 ? byGuid.get(guid)?.[0] : undefined);

  const runs: MenuRun[] = [];
  const hosts = [...modules.filter((m) => m.guid === ESAFULL_GUID), ...modules.filter((m) => m.guid === AMITSE_GUID)];
  for (const m of hosts) runs.push(...findMenuRuns(m, known));

  const isPage = (r: MenuRecord): boolean => r.formId !== 0 && resolve(r.guid, r.formId) !== undefined;
  // The page list is the first run whose records are all real forms; one entry alone proves nothing
  const pageRun = runs.find((r) => r.records.length >= 2 && r.records.every(isPage));
  if (pageRun) {
    const toEntry = (run: MenuRun) => (r: MenuRecord): RootMenuEntry =>
      ({ formSetId: resolve(r.guid, r.formId)!.id, formId: r.formId, origin: { tag: 'extracted', moduleGuid: run.moduleGuid, offset: r.offset, ...(run.section ? { section: run.section } : {}) } });
    const pages = pageRun.records.map(toEntry(pageRun));
    const orderRun = runs.find((r) => r !== pageRun && r.records.some((x) => x.guid.startsWith(ORDER_LIST_PREFIX)) && r.records.filter(isPage).length >= 2);
    // The order list also names pages of other modules, such as IntelRCSetup and Server Mgmt on server boards
    const ordered = orderRun?.records.filter((r) => isPage(r) && !EVENT_FORM_SETS[r.guid]).map(toEntry(orderRun)) ?? [];
    const same = (a: RootMenuEntry, b: RootMenuEntry): boolean => a.formSetId === b.formSetId && a.formId === b.formId;
    const inPages = new Set(pageRun.records.map((r) => `${r.guid}/${r.formId}`));
    const excluded = runs.filter((r) => r !== pageRun && r !== orderRun).flatMap((r) => r.records)
      .filter((r) => known.has(r.guid) && r.guid !== DRIVER_HEALTH && !inPages.has(`${r.guid}/${r.formId}`))
      .map((r) => ({ formSetId: resolve(r.guid, r.formId)?.id ?? null, guid: r.guid, formId: r.formId, offset: r.offset }));
    // ASUS X99 boards kept AMI's own order list, without My Favorites, Ai Tweaker and Monitor. Elsewhere the pages missing from the order
    // list are second copies of tabs it has (ASRock), or one page the maker took out (Gigabyte: Security).
    const shown = new Set(ordered.map((o) => titleOf(o, formSets, tables)));
    const lost = pages.filter((p) => !ordered.some((o) => same(p, o))).map((p) => titleOf(p, formSets, tables)).filter((t) => t && !shown.has(t));
    const useOrder = lost.length < 2 && ordered.filter((o) => pages.some((p) => same(p, o))).length >= 2;
    return {
      entries: useOrder ? ordered : pages,
      method: useOrder ? 'page-order-list' : 'page-list',
      excluded,
      notInOrderList: useOrder ? pages.filter((p) => !ordered.some((o) => same(p, o))) : [],
      runs,
    };
  }

  // Aptio IV: one form set per tab, the first form is the tab page
  const setup = formSets.filter((f) => f.moduleId.startsWith(SETUP_MODULE_GUID) && f.forms.length > 0);
  if (setup.length < 2) return { entries: [], method: 'none', excluded: [], notInOrderList: [], runs };
  // In the Framework format all menus have one GUID and differ in their class.
  const nameOf = (guid: string, classValue?: number): string => (classValue === undefined ? guid : `${guid}/${classValue}`);
  const byClass = setup.some((f) => f.classValue !== undefined);
  const setupGuids = new Set(setup.map((f) => nameOf(f.guid, f.classValue)));
  // The form set table of setupdata has the order on screen: on the MAXIMUS VII IMPACT it equals the manual's menu bar,
  // while the GUID list and the package order put Main first and My Favorites last
  for (const sd of setupData) {
    const name = (x: { guid: string; classValue: number }): string => nameOf(x.guid, byClass ? x.classValue : undefined);
    const listed = sd.formSets.filter((x, i) => setupGuids.has(name(x)) && sd.formSets.findIndex((y) => name(y) === name(x)) === i);
    if (listed.length !== setupGuids.size) continue;
    const entries = listed.map((x): RootMenuEntry => {
      const fs = setup.find((f) => nameOf(f.guid, f.classValue) === name(x))!;
      return { formSetId: fs.id, formId: fs.forms[0]!.formId, origin: { tag: 'extracted', moduleGuid: sd.moduleGuid, offset: x.offset, ...(sd.section ? { section: sd.section } : {}) } };
    });
    return { entries, method: 'setupdata-order', excluded: [], notInOrderList: [], runs };
  }
  for (const m of hosts) {
    const list = findGuidList(m, setupGuids);
    if (new Set(list.map((x) => x.guid)).size !== setup.length) continue;
    const seen = new Set<string>();
    const entries: RootMenuEntry[] = [];
    for (const x of list) {
      const fs = setup.find((f) => f.guid === x.guid)!;
      if (seen.has(fs.id)) continue;
      seen.add(fs.id);
      entries.push({ formSetId: fs.id, formId: fs.forms[0]!.formId, origin: { tag: 'extracted', moduleGuid: m.guid, offset: x.offset, ...(x.section ? { section: x.section } : {}) } });
    }
    return { entries, method: 'guid-list-order', excluded: [], notInOrderList: [], runs };
  }
  return {
    entries: setup.map((f) => ({ formSetId: f.id, formId: f.forms[0]!.formId, origin: { ...f.origin, tag: 'inferred', rule: 'form-set-package-order' } })),
    method: 'form-set-package-order',
    excluded: [],
    notInOrderList: [],
    runs,
  };
}
