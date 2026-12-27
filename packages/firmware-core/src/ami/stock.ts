import type { FormSet, RootMenuEntry, StringTable } from '@aptio/contracts';

/**
 * The W790 WS lists AMI's stock pages (Main, Advanced, Security, Boot, Exit) and after them the maker's own set, which begins
 * with a second "Main" and has all of these titles again. A menu bar shows one page per title, so the first set is left out.
 * MSI's AM1M has AMI's Advanced, Chipset and Security in front of its own "Main", which then has all but "Chipset" again.
 */
export function withoutStockPages(rootMenu: RootMenuEntry[], formSets: FormSet[], tables: StringTable[]): RootMenuEntry[] {
  const titles = rootMenu.map((entry) => {
    const fs = formSets.find((x) => x.id === entry.formSetId);
    const languages = tables.find((t) => t.id === fs?.stringTableId)?.languages ?? {};
    const english = languages[Object.keys(languages).find((l) => /^en(-|$)/i.test(l)) ?? ''] ?? {};
    return (english[fs?.forms.find((f) => f.formId === entry.formId)?.titleId ?? -1] ?? '').trim().toLowerCase();
  });
  const second = titles.indexOf('main', 1);
  if (second < 3) return rootMenu;
  const own = new Set(titles.slice(second));
  const stock = titles.slice(0, second);
  if (own.size !== titles.length - second || own.size <= second || !stock.every((t) => t !== '' && (own.has(t) || t === 'chipset'))) return rootMenu;
  return rootMenu.slice(second).map((entry) => ({ ...entry, origin: { ...entry.origin, tag: 'inferred', rule: 'second-page-set-is-the-makers' } }));
}
