import type { Expr, FormSet, StringTable } from '@aptio/contracts';

/** String ids a form set really uses, zero (= none) left out. */
export function usedStringIds(fs: FormSet): Set<number> {
  const ids = new Set<number>();
  const add = (id: number | undefined): void => { if (id) ids.add(id); };
  const expr = (e: Expr): void => { for (const t of e) if (t.op === 'stringRef1') add(t.stringId); };
  add(fs.titleId);
  add(fs.helpId);
  for (const ds of fs.defaultStores) add(ds.nameId);
  for (const form of fs.forms) {
    add(form.titleId);
    for (const item of form.items) {
      add(item.promptId);
      add(item.helpId);
      if (item.kind === 'text') add(item.textId);
      if ('options' in item && item.options) for (const op of item.options) add(op.textId);
      if ('validators' in item) for (const v of item.validators) { add(v.messageId); expr(v.condition); }
    }
  }
  return ids;
}

/** The language used for scoring and display fallbacks. Mapping languages ('x-...') hold no display text. */
export function primaryLanguage(table: StringTable): string | null {
  const langs = Object.keys(table.languages);
  const find = (re: RegExp): string | undefined => langs.find((l) => re.test(l));
  return find(/^en-US$/i) ?? find(/^en(g|\b)/i) ?? langs.find((l) => !/^x-/i.test(l)) ?? null;
}

export interface TableCandidate {
  table: StringTable;
  /** Position of the package group, to prefer the nearest table when everything else is equal. */
  offset: number;
  /** Number of strings in the primary language. */
  size: number;
  /** Same package list as the form set: certain, no scoring needed. */
  sameList: boolean;
}

export interface PairResult { table: StringTable; score: number; ambiguous: boolean }

/** Share of the ids that resolve to clean text, 0..1. */
export function scoreTable(ids: Set<number>, table: StringTable): number {
  const lang = primaryLanguage(table);
  if (!lang || ids.size === 0) return 0;
  const strings = table.languages[lang]!;
  let hits = 0;
  for (const id of ids) {
    const s = strings[id];
    // An empty string is a legal entry (blank help), so it counts; control characters do not,
    // except escape: ASRock and ASUS put colour and font marks behind it, e.g. ESC {a1#.
    if (s !== undefined && !/[\u0000-\u0008\u000e-\u001a\u001c-\u001f\ufffe\uffff]/.test(s)) hits++;
  }
  return hits / ids.size;
}

/**
 * Picks the string table of a form set. Packages of one list belong together by definition. Loose
 * packages are scored: first by how many ids resolve, then by how much of the table the form set
 * uses (a large foreign table resolves every id of a small form set, but is hardly used by it),
 * then by distance.
 */
export function pairStrings(fs: FormSet, fsOffset: number, candidates: TableCandidate[]): PairResult | null {
  const ids = usedStringIds(fs);
  let best: { c: TableCandidate; score: number; use: number; dist: number } | null = null;
  let ambiguous = false;
  const own = candidates.filter((c) => c.sameList);
  for (const c of own.length ? own : candidates) {
    const score = scoreTable(ids, c.table);
    if (score === 0) continue;
    const use = c.size ? Math.min(1, ids.size / c.size) : 0;
    const dist = Math.abs(c.offset - fsOffset);
    if (!best) { best = { c, score, use, dist }; continue; }
    const ds = score - best.score;
    const du = use - best.use;
    const better = Math.abs(ds) > 0.02 ? ds > 0 : Math.abs(du) > 0.02 ? du > 0 : dist < best.dist;
    if (Math.abs(ds) <= 0.02 && Math.abs(du) <= 0.02) ambiguous = true;
    else if (better) ambiguous = false;
    if (better) best = { c, score, use, dist };
  }
  if (!best) return null;
  return { table: best.c.table, score: best.score, ambiguous };
}
