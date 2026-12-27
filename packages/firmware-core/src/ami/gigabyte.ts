import type { BorrowedItem, FirmwareModule, Form, FormItem, FormSet, Origin, Question, RootMenuEntry, StringTable, Warning } from '@aptio/contracts';
import { u16, u32 } from '../forms/bytes.ts';
import { primaryLanguage } from '../forms/index.ts';
import type { RowLookup } from './gigabyte-map.ts';
import { AMITSE_GUID, ESAFULL_GUID } from './rootmenu.ts';

/**
 * Gigabyte's own page table ("Tweaker, Settings, System Info, Boot, Save & Exit"). The forms still hold AMI's page
 * tree (M.I.T., BIOS, Peripherals, ...), but the user sees the pages of this table, which places the items of
 * those forms anew. 8-byte records {u16 code, a, b, c}. Proofs: docs/ami-data-format.md.
 */
export const COOL_GUI_GUID = '3B87CD35-0D65-415E-8B35-0DDADA13F30E';

const RECORD = 8;
const PAGE = 0;
const ITEM = 0xfff1;
const HEADING = 0xfff2;
const BLANK = 0xfff3;
const LINK = 0xfff4;
const INFO = 0xfff6;
const TAB = 0xfff7;
const ACTION = 0xfff8;
const SPAN = 0xfff9;
const SPAN_AFTER = 0xfffa;
const SPAN_BEFORE = 0xfffb;
const THEME = 0xfffc;
const END = 0xffff;

const REST = 0xffff;
/** Third field of an item record: place it here and leave it out of later whole-form records. */
const CLAIM = 0xfff5;
/** 0xffe0 to 0xffe3: a driver translates form and prompt at run time. */
const MAPPED_FIRST = 0xffe0;
const MAPPED_LAST = 0xffe3;
/** Prompt numbers from here on are an index into a list of texts in front of the table. */
const TEXT_PROMPT = 0xfe00;

const MAX_RECORDS = 4096;
const MAX_TEXTS = 64;

export interface PageRecord { code: number; a: number; b: number; c: number; offset: number }

export interface VendorPageTable {
  moduleGuid: string;
  section: number;
  offset: number;
  records: PageRecord[];
  /** Texts behind the prompt numbers 0xfe00 and up. */
  texts: string[];
}

export interface VendorPages {
  table: VendorPageTable;
  /** Pages as forms of the Setup form set. They repeat items of its other forms, with the same keys. */
  forms: Form[];
  rootMenu: RootMenuEntry[];
  /** Rows that the vendor's drivers choose for the installed processor. */
  mapped: PageRecord[];
  /** Those of `mapped` for which no processor family has an item, so they are missing from `forms`. */
  unresolved: PageRecord[];
  /** Records whose form or prompt this image does not have. The firmware shows nothing for them either. */
  absent: PageRecord[];
  warnings: Warning[];
}

/** The longest valid table in the modules that draw the setup, or null. */
export function findPageTable(modules: FirmwareModule[], setup: FormSet, table: StringTable | undefined): VendorPageTable | null {
  const text = textLookup(table);
  const formIds = new Set(setup.forms.map((f) => f.formId));
  let best: VendorPageTable | null = null;
  for (const module of modules) {
    if (module.guid !== AMITSE_GUID && module.guid !== COOL_GUI_GUID && module.guid !== ESAFULL_GUID) continue;
    module.sections.forEach((s, section) => {
      if (s.kind !== 'pe32' && s.kind !== 'te') return;
      const d = s.data;
      for (let o = 0; o + 2 * RECORD <= d.length; o += 4) {
        if (u16(d, o) !== PAGE || u16(d, o + 2) === 0 || u16(d, o + 8) < ITEM) continue;
        const records = readTable(d, o);
        if (!records || !isPlausible(records, formIds, text)) continue;
        if (!best || records.length > best.records.length) best = { moduleGuid: module.guid, section, offset: o, records, texts: textsBefore(d, o) };
        o += records.length * RECORD;
      }
    });
  }
  return best;
}

/** Records up to and including the end mark, or null when anything else comes first. */
function readTable(d: Uint8Array, start: number): PageRecord[] | null {
  const out: PageRecord[] = [];
  for (let o = start; o + RECORD <= d.length && out.length < MAX_RECORDS; o += RECORD) {
    const r = { code: u16(d, o), a: u16(d, o + 2), b: u16(d, o + 4), c: u16(d, o + 6), offset: o };
    if (r.code === END) return r.a === 0 && r.b === 0 && r.c === 0 ? out : null;
    if (r.code === PAGE ? r.a === 0 : r.code < ITEM || r.code > THEME) return null;
    out.push(r);
  }
  return null;
}

/** Chance hits fail here: titles must be real texts, most items must name real forms, and every tab must exist. */
function isPlausible(records: PageRecord[], formIds: Set<number>, text: (id: number) => string): boolean {
  const pages = records.filter((r) => r.code === PAGE);
  const tabs = records.filter((r) => r.code === TAB);
  const items = records.filter((r) => r.code === ITEM && !isMapped(r));
  if (pages.length < 2 || tabs.length < 2 || items.length < 2) return false;
  const known = new Set([...formIds, ...pages.map((p) => p.a)]);
  return pages.every((p) => p.b === 0 || text(p.b) !== '') && tabs.every((t) => known.has(t.a))
    && items.filter((r) => formIds.has(r.a)).length >= items.length * 0.7;
}

/** Form numbers per row kind that drivers have to translate. */
export function mappedForms(table: VendorPageTable): Map<number, Set<number>> {
  const out = new Map<number, Set<number>>();
  for (const r of table.records) if (isMapped(r)) out.set(r.c, (out.get(r.c) ?? new Set()).add(r.a));
  return out;
}

function isMapped(r: PageRecord): boolean {
  return r.code === ITEM && r.c >= MAPPED_FIRST && r.c <= MAPPED_LAST;
}

/** The list ends in front of the table, after 8 bytes of padding at most: 8-byte pointers to CHAR16 texts. */
function textsBefore(d: Uint8Array, tableAt: number): string[] {
  const toOffset = peMapper(d);
  const out: string[] = [];
  const padded = tableAt >= 16 && u32(d, tableAt - 8) === 0 && u32(d, tableAt - 4) === 0;
  for (let o = tableAt - (padded ? 16 : 8); o >= 0 && out.length < MAX_TEXTS; o -= 8) {
    const at = u32(d, o + 4) === 0 ? toOffset(u32(d, o)) : -1;
    let s = '';
    for (let i = at; at >= 0 && i + 2 <= d.length && s.length < 80; i += 2) {
      const c = u16(d, i);
      if (c === 0) break;
      if (c < 0x20 || c > 0x7e) { s = ''; break; }
      s += String.fromCharCode(c);
    }
    if (s.length < 2) break;
    out.unshift(s);
  }
  return out;
}

/** Address in the loaded module → offset in the file. */
function peMapper(d: Uint8Array): (rva: number) => number {
  const none = (): number => -1;
  if (d.length < 0x40 || u16(d, 0) !== 0x5a4d) return none;
  const pe = u32(d, 0x3c);
  if (pe + 24 > d.length || u32(d, pe) !== 0x4550) return none;
  const first = pe + 24 + u16(d, pe + 20);
  const sections: { rva: number; size: number; at: number }[] = [];
  for (let i = 0; i < Math.min(u16(d, pe + 6), 96); i++) {
    const o = first + 40 * i;
    if (o + 40 > d.length) break;
    sections.push({ rva: u32(d, o + 12), size: u32(d, o + 16), at: u32(d, o + 20) });
  }
  return (rva) => {
    const s = sections.find((x) => rva >= x.rva && rva < x.rva + x.size);
    return s && s.at + rva - s.rva < d.length ? s.at + rva - s.rva : -1;
  };
}

export function textLookup(table: StringTable | undefined): (id: number) => string {
  const language = table ? primaryLanguage(table) : null;
  const texts = language ? table!.languages[language]! : {};
  return (id) => (texts[id] ?? '').trim();
}

export function buildPages(table: VendorPageTable, setup: FormSet, strings: StringTable | undefined, lookup?: RowLookup, driverTitles: ReadonlyMap<string, string> = new Map()): VendorPages {
  const text = textLookup(strings);
  const byId = new Map(setup.forms.map((f) => [f.formId, f]));
  const out: VendorPages = { table, forms: [], rootMenu: [], mapped: [], unresolved: [], absent: [], warnings: [] };
  const claimed = new Set<string>();
  const originAt = (offset: number): Origin => ({ tag: 'extracted', moduleGuid: table.moduleGuid, offset, ...(table.section ? { section: table.section } : {}) });
  const plain = (r: PageRecord, promptId: number, helpId: number): Pick<FormItem, 'key' | 'promptId' | 'helpId' | 'visibility' | 'origin'> =>
    ({ key: `${setup.id}/m${r.offset.toString(16)}`, promptId, helpId, visibility: { suppressIf: [], grayOutIf: [], disableIf: [] }, origin: originAt(r.offset) });
  const question = (r: PageRecord, kind: 'ref' | 'action'): Question =>
    ({ ...plain(r, r.b, r.c), kind, questionId: 0, flags: { interactive: true, readOnly: false, resetRequired: false, raw: 0 }, defaults: { source: 'none', candidates: [] }, validators: [] });
  const hasPrompt = (item: FormItem, prompt: number): boolean => {
    const wanted = prompt >= TEXT_PROMPT ? table.texts[prompt - TEXT_PROMPT] : undefined;
    return wanted === undefined ? item.promptId === prompt : text(item.promptId) === wanted;
  };

  let page: Form | null = null;
  let keys = new Set<string>();
  const put = (item: FormItem): void => {
    if (!page || keys.has(item.key)) return;
    keys.add(item.key);
    page.items.push(item);
  };
  const borrow = (item: Omit<BorrowedItem, 'before'>): void => {
    if (!page || keys.has(item.key)) return;
    keys.add(item.key);
    (page.borrowed ??= []).push({ before: page.items.length, ...item });
  };
  const putAll = (items: FormItem[]): void => { for (const i of items) if (!claimed.has(i.key)) put(i); };

  for (const r of table.records) {
    const source = byId.get(r.a)?.items;
    switch (r.code) {
      case PAGE:
        page = { formId: r.a, titleId: r.b, items: [], origin: originAt(r.offset) };
        keys = new Set();
        if (byId.has(r.a) || out.forms.some((f) => f.formId === r.a)) {
          out.warnings.push({ code: 'vendor-page-twice', severity: 'warn', message: `The vendor page table defines page ${r.a} again; the first one is kept`, origin: originAt(r.offset) });
        } else {
          out.forms.push(page);
        }
        break;
      case ITEM: {
        if (isMapped(r)) {
          out.mapped.push(r);
          const found = lookup?.find(r.c, r.a, r.b) ?? [];
          if (found.length === 0) out.unresolved.push(r);
          for (const f of found) borrow(f);
          break;
        }
        if (!source) { out.absent.push(r); break; }
        if (r.b === REST) { putAll(source); break; }
        if (r.c !== 0 && r.c !== CLAIM) { putAll(source.slice(r.b, r.c === REST ? undefined : r.b + r.c)); break; }
        const hits = source.filter((i) => hasPrompt(i, r.b));
        // Pages of other drivers on that form are named by their title only
        const title = r.b >= TEXT_PROMPT ? table.texts[r.b - TEXT_PROMPT] : undefined;
        const guests = title === undefined ? [] : (byId.get(r.a)?.borrowed ?? []).filter((b) => driverTitles.get(b.formSetId) === title);
        if (hits.length + guests.length === 0) out.absent.push(r);
        for (const i of hits) { put(i); if (r.c === CLAIM) claimed.add(i.key); }
        for (const { formSetId, key, origin } of guests) borrow({ formSetId, key, origin });
        break;
      }
      case SPAN: case SPAN_AFTER: case SPAN_BEFORE: {
        let i = source ? source.findIndex((x) => hasPrompt(x, r.b)) : -1;
        if (!source || i < 0) { out.absent.push(r); break; }
        if (r.code === SPAN_AFTER) while (i < source.length && hasPrompt(source[i]!, r.b)) i++;
        const from = i;
        while (i < source.length && !hasPrompt(source[i]!, r.c)) i++;
        if (r.code !== SPAN_BEFORE) while (i < source.length && hasPrompt(source[i]!, r.c)) i++;
        putAll(source.slice(from, i));
        break;
      }
      case BLANK: put({ ...plain(r, 0, 0), kind: 'subtitle' }); break;
      case HEADING: put({ ...plain(r, r.b, 0), kind: 'subtitle' }); break;
      case INFO: put({ ...plain(r, r.b, 0), kind: 'text', textId: r.c }); break;
      case LINK: put({ ...question(r, 'ref'), target: { formId: r.a } }); break;
      case ACTION: case THEME: put(question(r, 'action')); break;
      case TAB: out.rootMenu.push({ formSetId: setup.id, formId: r.a, origin: originAt(r.offset) }); break;
      default: break;
    }
  }
  if (out.unresolved.length > 0) {
    out.warnings.push({
      code: 'vendor-rows-at-run-time', severity: 'warn', origin: originAt(out.unresolved[0]!.offset),
      message: `${out.unresolved.length} rows of the vendor's pages are chosen by a driver for the installed processor and could not be found, so they are missing here`,
    });
  }
  return out;
}
