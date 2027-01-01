import type { FirmwareModel, InterfaceResources, Origin, TabInfo } from '@aptio/contracts';

export interface TabEntry { text: number; rest: number; over: number; active: number; origin: Origin }

/** The tab bar of Gigabyte's drawing module (interface-assets/src/gigabyte/tabs.ts), in the order on screen. */
export function readTabEntries(resources: InterfaceResources): TabEntry[] {
  const own = resources.geometry.filter((g) => g.page === 'gigabyte/tabs' && typeof g.widget === 'number');
  const value = (widget: string | number, property: string): number => own.find((g) => g.widget === widget && g.property === property)?.value ?? 0;
  return own.filter((g) => g.property === 'text').sort((a, b) => Number(a.widget) - Number(b.widget))
    .map((g) => ({ text: g.value, rest: value(g.widget, 'rest'), over: value(g.widget, 'over'), active: value(g.widget, 'active'), origin: g.origin }));
}

/**
 * The setup's pages in the order and with the names of the tab bar, or null when the two do not fit together.
 * An entry belongs to the page with the same title; what is left over goes to the first page left ("System" to "Main").
 */
export function inTabOrder(tabs: TabInfo[], entries: readonly TabEntry[], model: FirmwareModel, language: string): TabInfo[] | null {
  const sets = new Map(model.formSets.map((f) => [f.id, f]));
  const main = tabs.map((t) => sets.get(t.formSetId)).find((s) => s !== undefined);
  const languages = model.stringTables.find((t) => t.id === main?.stringTableId)?.languages;
  if (!main || !languages || entries.length === 0) return null;
  const text = (id: number, code: string): string => (languages[code]?.[id] ?? languages['en-US']?.[id] ?? '').trim();
  const titleId = (t: TabInfo): number | undefined => (t.formSetId === main.id ? main.forms.find((f) => f.formId === t.formId)?.titleId : undefined);
  const left = [...tabs];
  const take = (test: (t: TabInfo) => boolean): TabInfo | null => {
    const at = left.findIndex(test);
    return at < 0 ? null : left.splice(at, 1)[0]!;
  };
  const found = entries.map((e) => take((t) => titleId(t) === e.text) ?? take((t) => t.title.trim() === text(e.text, language)));
  const out: TabInfo[] = [];
  for (const [i, e] of entries.entries()) {
    const own = found[i];
    const tab = own ?? left.shift();
    const title = text(e.text, language);
    if (!tab || title === '') return null;
    out.push({ ...tab, title, origin: own ? e.origin : { tag: 'inferred', rule: 'gigabyte-tab-is-the-page-left-over' } });
  }
  return out;
}
