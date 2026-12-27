import type { FormRef, PageRow, SetupSession, TabInfo } from '@aptio/contracts';

/** What windows about the whole setup need to know: its menus, and the English name of a row. */
export interface ProgramList {
  session: SetupSession;
  tabs: readonly TabInfo[];
  english(ref: FormRef, row: PageRow): string;
  englishTitle(tab: TabInfo): string;
}

export function programList(session: SetupSession, tabs: readonly TabInfo[]): ProgramList {
  const { model } = session;
  const tables = new Map<string, Record<number, string>>();
  const table = (formSetId: string): Record<number, string> => {
    let t = tables.get(formSetId);
    if (!t) {
      const id = model.formSets.find((f) => f.id === formSetId)?.stringTableId;
      const all = model.stringTables.find((s) => s.id === id)?.languages ?? {};
      tables.set(formSetId, t = all[Object.keys(all).find((l) => /^en(?:-|$)|^eng/i.test(l)) ?? ''] ?? {});
    }
    return t;
  };
  return {
    session, tabs,
    english: (ref, row) => (row.question ? table(ref.formSetId)[row.question.promptId] : undefined) ?? row.prompt,
    englishTitle: (t) => {
      const id = model.formSets.find((f) => f.id === t.formSetId)?.forms.find((f) => f.formId === t.formId)?.titleId;
      return (id === undefined ? undefined : table(t.formSetId)[id]) ?? t.title;
    },
  };
}

const NAMES: Record<string, string> = { en: 'English', fr: 'Français', de: 'Deutsch', es: 'Español', ru: 'Русский', ja: '日本語', ko: '한국어', it: 'Italiano', pt: 'Português', nl: 'Nederlands', pl: 'Polski', tr: 'Türkçe' };

/** The languages of the setup, each under the name its own texts give it. */
export function languageChoices(session: SetupSession): { value: string; text: string }[] {
  const { model } = session;
  const root = model.formSets.find((f) => f.id === model.rootMenu[0]?.formSetId)?.stringTableId;
  const tables = [...model.stringTables].sort((a, b) => Number(b.id === root) - Number(a.id === root));
  const seen = new Set<string>();
  return session.languages().map((value) => {
    // String 1 of a table is the name of its language.
    const own = tables.map((t) => t.languages[value]?.[1]?.trim()).find((t) => t !== undefined && t !== '' && t.length < 40);
    const chinese = /^(zh.*(hant|tw|cht)|cht)/i.test(value) ? '繁體中文' : /^(zh|chs)/i.test(value) ? '简体中文' : undefined;
    return { value, text: (own !== undefined && !(/^(ko|ja|zh|ru)/i.test(value) && /^[\x20-\x7e]+$/.test(own)) ? own : undefined) ?? chinese ?? NAMES[value.slice(0, 2).toLowerCase()] ?? value };
  // Some files keep one language twice, under an old and a new code.
  }).filter(({ value, text }) => {
    const name = /^中文\(简/.test(text) ? '简体中文' : text.replace(/ ?\(.*$/, '').toLowerCase();
    if (seen.has(name) && value !== session.language) return false;
    seen.add(name);
    return true;
  });
}
