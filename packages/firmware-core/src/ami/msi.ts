import type { FormSet, RootMenuEntry, StringTable } from '@aptio/contracts';

/**
 * MSI's setup (seen in Z77A-GD65 and Z75A-G43) keeps AMI's list of start pages, but opens another page: form set E14F04FA starts
 * with form 1032, "Overclocking", which holds AMI's Advanced menu, while the real one is form 1035 with the same title.
 * No link leads there. Only a single such page counts.
 */
export function withTwinPages(rootMenu: RootMenuEntry[], formSets: FormSet[], tables: StringTable[]): RootMenuEntry[] {
  const linked = new Set<string>();
  for (const fs of formSets) for (const f of fs.forms) for (const item of f.items) {
    const to = 'target' in item ? item.target : undefined;
    if (to) linked.add(`${to.formSetGuid ?? fs.guid}:${to.formId}`);
  }
  const used = new Set(rootMenu.map((r) => `${r.formSetId}:${r.formId}`));
  return rootMenu.map((entry) => {
    const fs = formSets.find((x) => x.id === entry.formSetId);
    const languages = tables.find((t) => t.id === fs?.stringTableId)?.languages ?? {};
    const english = languages[Object.keys(languages).find((l) => /^en(-|$)/i.test(l)) ?? ''] ?? {};
    const title = (id: number): string => (english[id] ?? '').trim();
    const own = fs?.forms.find((f) => f.formId === entry.formId);
    const name = own ? title(own.titleId) : '';
    if (!fs || !own || name === '') return entry;
    const twins = fs.forms.filter((f) => f !== own && title(f.titleId) === name && f.items.length > 0
      && !linked.has(`${fs.guid}:${f.formId}`) && !used.has(`${fs.id}:${f.formId}`));
    if (twins.length !== 1) return entry;
    return { ...entry, formId: twins[0]!.formId, origin: { ...entry.origin, tag: 'inferred', rule: 'msi-page-with-the-same-title' } };
  });
}