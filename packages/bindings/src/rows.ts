import type { FirmwareModel, FormItem, FormSet, StringTable } from '@aptio/contracts';

/** A row of a form with everything a rule can match, in English. */
export interface RowInfo {
  key: string;
  kind: FormItem['kind'];
  moduleGuid: string;
  formSetId: string;
  formSetGuid: string;
  formId: number;
  formTitle: string;
  /** Nearest non-empty subtitle above the row. */
  section: string;
  /** Prompts of the text rows above, nearest first. */
  above: string[];
  /** Next prompt that is not empty. */
  below: string;
  prompt: string;
  /** Right column, or for a run-time option list the text of the live option. */
  original: string;
  varStore?: string;
  varOffset?: number;
  /** Drivers fill this row in at run time. */
  runtime: boolean;
  /** Rows of one form set with the same id show the same run-time string. */
  sharedId?: string;
  /** Links only: the form in the same form set. */
  targetFormId?: number;
  /** An empty line with a string of its own: a driver writes into it. */
  blank?: boolean;
  /** Option value that shows the live reading (ASUS monitor pages). */
  liveOption?: number;
}

/** AMI colour codes in ASUS strings, with a real or a written-out escape character. */
const COLOUR = /(?:\\x1b|\x1b)?\[\d*;\d+;m/g;
export const cleanText = (s: string): string => s.replace(COLOUR, '').replace(/\s+/g, ' ').trim();

/**
 * Text that a driver replaces. The strings occur in the images as the initial contents of rows whose
 * string id is used by one row or by a few rows with the same meaning.
 */
const PLACEHOLDER = /^(?:: ?)?(?:n\/?a\b.*|un-?known(?: .*)?|undefined|un-?initiali[sz]ed.*|empty|\?|not (?:present|installed|detected|assigned)|%.*|0+|0*\.0+|0{4,}(?: +0{4,})+|[\d.]+ ?mhz|x+core.*|-+)$/i;
/** A driver replaces these too, but only when the string belongs to this one row. */
const NEGATIVE = /^(?:not (?:supported|loaded)|locked|none)$/i;
/** Lines made of punctuation are separators, for example ":--:" in ASUS forms. */
const SEPARATOR = /^[^\p{L}\p{N}]*$/u;
/** A string id shared by more meanings than this is a constant, not a run-time string. */
const MAX_SHARED = 4;
const MAX_ABOVE = 16;

const EMPTY_TARGET = /:\s*N\/A$/i;

const tables = new WeakMap<StringTable, Record<number, string>>();

/** English strings, and for IDs without one the first other language, in the order the setup session uses. */
export function englishTable(model: Pick<FirmwareModel, 'stringTables'>, formSet: FormSet): Record<number, string> {
  const table: StringTable | undefined = model.stringTables.find((t) => t.id === formSet.stringTableId);
  if (!table) return {};
  const known = tables.get(table);
  if (known) return known;
  const all = Object.keys(table.languages);
  // Names starting with "x-" hold AMI's internal names, not text for people.
  const people = all.filter((n) => !/^x-/i.test(n));
  const rank = (n: string): number => (n === 'en-US' ? 0 : /^en(-|$|g$)/i.test(n) ? 1 : 2);
  const names = (people.length > 0 ? people : all).map((n, i) => ({ n, i })).sort((x, y) => rank(x.n) - rank(y.n) || x.i - y.i);
  const out: Record<number, string> = {};
  for (const { n } of names.reverse()) Object.assign(out, table.languages[n]);
  tables.set(table, out);
  return out;
}
export interface RowIndex {
  get(key: string): RowInfo | undefined;
  /** Rows that show the same run-time string, the row itself included. */
  shared(row: RowInfo): RowInfo[];
  formSet(id: string): RowInfo[];
}

function alwaysTrue(expression: FormItem['visibility']['grayOutIf'][number]): boolean {
  const [op] = expression;
  return expression.length === 1 && (op?.op === 'true' || (op?.op === 'eqIdId' && op.questionId === op.otherId));
}

export function createRowIndex(model: Pick<FirmwareModel, 'formSets' | 'stringTables' | 'varStores'>): RowIndex {
  const sets = new Map(model.formSets.map((f) => [f.id, f]));
  const built = new Map<string, RowInfo[]>();
  const byKey = new Map<string, RowInfo>();
  const groups = new Map<string, RowInfo[]>();

  function build(formSet: FormSet): RowInfo[] {
    const text = englishTable(model, formSet);
    const stores = new Map(model.varStores.filter((v) => v.id.startsWith(`${formSet.id}/`)).map((v) => [v.id, v.name]));
    const prompts = new Map<number, Set<string>>();
    const lines = new Map<number, number>();
    const uses = (id: number, prompt: string): void => { const s = prompts.get(id); if (s) s.add(prompt); else prompts.set(id, new Set([prompt])); };
    for (const form of formSet.forms) {
      for (const item of form.items) {
        const prompt = cleanText(text[item.promptId] ?? '');
        lines.set(item.promptId, (lines.get(item.promptId) ?? 0) + 1);
        if (item.kind === 'text') uses(item.textId, prompt);
        else if (item.kind === 'oneOf') for (const o of item.options ?? []) uses(o.textId, prompt);
      }
    }
    const rows: RowInfo[] = [];
    for (const form of formSet.forms) {
      const formTitle = cleanText(text[form.titleId] ?? '');
      let section = '';
      const above: string[] = [];
      for (const item of form.items) {
        const prompt = cleanText(text[item.promptId] ?? '');
        const row: RowInfo = {
          key: item.key, kind: item.kind, moduleGuid: formSet.origin.moduleGuid ?? '', formSetId: formSet.id, formSetGuid: formSet.guid,
          formId: form.formId, formTitle, section, above: above.slice(0, MAX_ABOVE), below: '', prompt, original: '', runtime: false,
        };
        if (item.kind === 'text') {
          row.original = cleanText(text[item.textId] ?? '');
          const meanings = prompts.get(item.textId)?.size ?? 0;
          // An empty string is a run-time string only when it has an id of its own.
          row.runtime = item.textId !== 0 && !(SEPARATOR.test(prompt) && prompt !== '')
            && (row.original === '' ? meanings === 1 && prompt !== ''
              : (PLACEHOLDER.test(row.original) && meanings <= MAX_SHARED) || (NEGATIVE.test(row.original) && meanings === 1));
          if (row.runtime) row.sharedId = `${formSet.id}#${item.textId}`;
          if (prompt) above.unshift(prompt);
        } else if (item.kind === 'subtitle') {
          row.original = prompt;
          const open = /^n\/a$/i.test(prompt);
          row.runtime = open || EMPTY_TARGET.test(prompt);
          if (prompt === '' && item.promptId !== 0 && lines.get(item.promptId) === 1) row.blank = true;
          if (prompt && !open) { section = prompt; above.length = 0; }
        } else {
          if ('storage' in item && item.storage) {
            const name = stores.get(item.storage.varStoreId);
            if (name !== undefined) row.varStore = name;
            row.varOffset = item.storage.offset;
          }
          if (item.kind === 'ref' && item.target?.formId !== undefined && item.target.formSetGuid === undefined) row.targetFormId = item.target.formId;
          // A number with one possible value, all bits set, only displays what a driver measured.
          // So does one that is always grayed out, because its condition compares a question with itself.
          if (item.kind === 'numeric') row.runtime = (item.range !== undefined && item.range.min === 0xffff && item.range.max === 0xffff) || item.visibility.grayOutIf.some(alwaysTrue);
          const live = item.kind === 'oneOf' && (item.options?.length ?? 0) <= 4
            ? (item.options ?? []).filter((o) => /^n\/a$/i.test(cleanText(text[o.textId] ?? '')) && prompts.get(o.textId)?.size === 1) : [];
          if (live.length === 1 && typeof live[0]!.value === 'number') {
            row.liveOption = live[0]!.value;
            row.original = cleanText(text[live[0]!.textId] ?? '');
            row.runtime = true;
          }
        }
        if (prompt) for (let i = rows.length - 1; i >= 0 && rows[i]!.formId === row.formId && rows[i]!.below === ''; i--) rows[i]!.below = prompt;
        rows.push(row);
        byKey.set(row.key, row);
        if (row.sharedId) { const g = groups.get(row.sharedId); if (g) g.push(row); else groups.set(row.sharedId, [row]); }
      }
    }
    return rows;
  }

  const ensure = (id: string): RowInfo[] => {
    const have = built.get(id);
    if (have) return have;
    const formSet = sets.get(id);
    const rows = formSet ? build(formSet) : [];
    built.set(id, rows);
    return rows;
  };

  return {
    get(key) {
      const hit = byKey.get(key);
      if (hit) return hit;
      ensure(key.slice(0, key.lastIndexOf('/')));
      return byKey.get(key);
    },
    shared: (row) => (row.sharedId ? groups.get(row.sharedId) ?? [row] : [row]),
    formSet: ensure,
  };
}
