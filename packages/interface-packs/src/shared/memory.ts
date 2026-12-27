import type { ChangeEntry, FormRef, Origin, PageRow, PageView, Profile, SetupSession } from '@aptio/contracts';
import type { ProgramList } from './program-list.ts';

/** One entry of "My Favorites": the page it stands on and the key of its row. */
export interface Favourite { ref: FormRef; key: string; origin?: Origin; /** Boards with several lists: its number. */ group?: number }

/**
 * What a board keeps besides its settings. It lives as long as the session, so it survives a restart of the
 * simulated board but not a reload of the app.
 */
export interface SetupMemory {
  favourites: Favourite[];
  /** Changes of the last save, for "Last Modified". */
  lastSaved: ChangeEntry[];
  note: string;
  /** Profiles kept in the board's own memory, by number. */
  profiles: Map<number, { name: string; savedMs: number; profile: Profile }>;
}

const MEMORY = new WeakMap<SetupSession, SetupMemory>();

export function memoryOf(session: SetupSession, defaults: () => Favourite[] = () => []): SetupMemory {
  let m = MEMORY.get(session);
  if (!m) MEMORY.set(session, m = { favourites: defaults(), lastSaved: [], note: '', profiles: new Map() });
  return m;
}

export const sameRow = (a: Favourite, b: Favourite): boolean => a.key === b.key && (a.group ?? 0) === (b.group ?? 0) && a.ref.formSetId === b.ref.formSetId && a.ref.formId === b.ref.formId;

export function toggleFavourite(m: SetupMemory, f: Favourite): boolean {
  const at = m.favourites.findIndex((x) => sameRow(x, f));
  if (at >= 0) { m.favourites.splice(at, 1); return false; }
  m.favourites.push(f);
  return true;
}

/** The rows behind the entries as they stand on their own pages now. Hidden ones are left out, as on their page. */
export function favouriteRows(session: SetupSession, m: SetupMemory, group = 0): PageRow[] {
  const pages = new Map<string, PageView>();
  return m.favourites.filter((f) => (f.group ?? 0) === group).flatMap(({ ref, key, origin }) => {
    const id = `${ref.formSetId}|${ref.formId}`;
    let page = pages.get(id);
    if (!page) pages.set(id, page = session.page(ref));
    const row = page.rows.find((r) => r.key === key);
    return row && (row.visible || session.viewMode === 'show-hidden') ? [origin ? { ...row, origin } : row] : [];
  });
}

/** Every page the menus reach, with its depth and its rows, in the order of the menus. */
export function reachablePages(list: ProgramList, limit = 400): { ref: FormRef; depth: number; tab: number; page: PageView }[] {
  const { session, tabs } = list;
  const seen = new Set<string>();
  const out: { ref: FormRef; depth: number; tab: number; page: PageView }[] = [];
  const visit = (ref: FormRef, depth: number, tab: number): void => {
    const id = `${ref.formSetId}|${ref.formId}`;
    if (seen.has(id) || out.length >= limit || depth > 8) return;
    seen.add(id);
    const page = session.page(ref);
    out.push({ ref, depth, tab, page });
    for (const row of page.rows) if (row.kind === 'ref' && row.target && row.visible && !row.grayed) visit(row.target, depth + 1, tab);
  };
  tabs.forEach((t, i) => visit({ formSetId: t.formSetId, formId: t.formId }, 0, i));
  return out;
}

/** The first visible setting or submenu for each name, in the order of the names. */
export function findByName(list: ProgramList, names: readonly RegExp[]): Favourite[] {
  const found: (Favourite | undefined)[] = names.map(() => undefined);
  for (const { ref, page } of reachablePages(list)) {
    for (const row of page.rows) {
      if (!row.visible || !row.selectable || row.kind === 'text') continue;
      const prompt = list.english(ref, row).trim();
      const at = names.findIndex((n, i) => found[i] === undefined && n.test(prompt));
      if (at >= 0) found[at] = { ref, key: row.key };
    }
  }
  return found.filter((f): f is Favourite => f !== undefined);
}
