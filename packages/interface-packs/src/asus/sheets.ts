import type { FirmwareModel, LayoutPage, Size, StringTable } from '@aptio/contracts';
import type { Numbering, Widget } from './interpreter/index.ts';
import { P, Style, StyleSheet, buildTree, numberingOf, walk } from './interpreter/index.ts';
import { AMITSE, CLASS, ROW, TEXT_COLOURS, kindOf } from './profile.ts';

/** Texts of the setup program itself: buttons, captions, dialogs. */
export class ProgramTexts {
  readonly #table: StringTable | null;
  readonly #english: Record<number, string>;
  readonly #ids = new Map<string, number>();
  readonly #reverse = new Map<string, Map<string, string>>();
  language: () => string;
  /** The setup offers "AI Optimized" as a value, so the board can overclock by itself. */
  readonly hasAiOverclocking: boolean;

  constructor(model: FirmwareModel, language: () => string) {
    this.language = language;
    this.hasAiOverclocking = model.formSets.some((s) => {
      const texts = Object.entries(model.stringTables.find((t) => t.id === s.stringTableId)?.languages ?? {}).find(([l]) => /^en(-|$)/i.test(l))?.[1] ?? {};
      return s.forms.some((f) => f.items.some((i) => i.kind === 'oneOf' && (i.options ?? []).some((o) => (texts[o.textId] ?? '').trim() === 'AI Optimized')));
    });
    const size = (t: StringTable): number => Math.max(0, ...Object.values(t.languages).map((l) => Object.keys(l).length));
    this.#table = model.stringTables.filter((t) => t.moduleId.toUpperCase().startsWith(AMITSE)).sort((a, b) => size(b) - size(a))[0] ?? null;
    const english = this.#table && Object.keys(this.#table.languages).find((l) => /^en(-|$)/i.test(l));
    this.#english = (english && this.#table?.languages[english]) || {};
    for (const [id, text] of Object.entries(this.#english)) {
      for (const key of [text, text.toLowerCase()]) if (!this.#ids.has(key)) this.#ids.set(key, Number(id));
    }
  }

  get(id: number): string | null { return this.#table?.languages[this.language()]?.[id] ?? this.#english[id] ?? null; }
  english(id: number): string | null { return this.#english[id] ?? null; }
  /** The text in the current language for an English one of this image, or null when the image has no such text. */
  find(english: string): string | null {
    const id = this.idOf(english);
    return id === null ? null : this.get(id);
  }
  /** The English text for one that is shown in the current language. */
  toEnglish(text: string): string {
    const language = this.language();
    let map = this.#reverse.get(language);
    if (!map) {
      map = new Map(Object.entries(this.#table?.languages[language] ?? {}).map(([id, t]) => [t, this.#english[Number(id)] ?? t]));
      this.#reverse.set(language, map);
    }
    return map.get(text) ?? text;
  }
  /** Numbers of all texts whose English form fits. */
  search(test: RegExp): number[] { return Object.keys(this.#english).map(Number).filter((id) => test.test(this.#english[id]!)); }
  idOf(english: string): number | null { return this.#ids.get(english) ?? this.#ids.get(english.toLowerCase()) ?? null; }
}

/** Splits a leading colour code from a text. Further codes are dropped. */
export function colourCode(text: string): { text: string; colour: number | null } {
  let colour: number | null = null;
  const plain = text.replace(/(?:\\x1b|\u001b)\[\d*;(\d+);m/g, (_all, code: string, at: number) => {
    if (at === 0) colour = TEXT_COLOURS[Number(code)] ?? null;
    return '';
  }).replace(/(?:\\x1b|\u001b)\[\d*m/g, '');
  return { text: plain.replace(ICON_MARK, ''), colour };
}

/** In front of headings that get an icon. */
export const ICON_MARK = '$SubtitleIcon$';

/** Styles for the hardware monitor, found by their shape in the list behind the page. */
export interface MonitorStyles { heading: Style; cell: Style; wideCell: Style; caption: Style; wideCaption: Style; value: Style; wideValue: Style; divider: Style | null }

/** Newer monitor (B850-I Neo): two stored groups, each with a heading line and lines of caption and value. */
export interface MonitorLines { first: Widget; second: Widget; headingRow: Style; heading: Style; group: Style; line: Style; caption: Style; value: Style }

export interface AdvancedPage {
  size: Size;
  root: Widget;
  all: Widget[];
  tabs: Widget | null;
  panel: Widget | null;
  help: Widget | null;
  monitor: Widget | null;
  clock: Widget | null;
}

const fits = (p: LayoutPage, size: Size): boolean => {
  const m = p.native ?? (/\/(\d+)x(\d+)$/.exec(p.id)?.slice(1).map(Number));
  if (!m) return true;
  const [w, h] = Array.isArray(m) ? m : [m.width, m.height];
  return w === size.width && h === size.height;
};

/** The parts of the image's layout data that this pack uses, for one screen size. */
export class Sheets {
  readonly numbering: Numbering;
  readonly pages: LayoutPage[];
  readonly templates: StyleSheet[];
  readonly texts: ProgramTexts;
  readonly #rows: StyleSheet[];
  readonly #missing = new Set<number>();

  constructor(layouts: readonly LayoutPage[], texts: ProgramTexts, size: Size) {
    this.texts = texts;
    this.numbering = numberingOf(layouts);
    const own = layouts.filter((p) => fits(p, size));
    this.pages = own.filter((p) => p.role !== 'templates');
    this.templates = own.filter((p) => p.role === 'templates').map((p) => new StyleSheet(p, this.numbering));
    // Several lists carry row styles. The menu uses the one with most of them; the rest of it may follow as a list of its own.
    // The menu's own list also has the style of the scrolling list itself. AM5 boards store it for two screen sizes without saying which;
    // the right one is as wide as the panel of the page.
    const page = this.pages.find((p) => p.role === 'advanced');
    const widths = new Set(page ? [...walk(this.tree(page))].filter((w) => w.widgetClass === CLASS.panel).map((w) => w.style.px(P.width)) : []);
    const count = (s: StyleSheet): number => Object.values(ROW).filter((id) => s.get(id)).length + (s.all().some((x) => x.has(P.childGap)) ? 20 : 0)
      + (s.all().some((x) => x.has(P.childGap) && widths.has(x.px(P.width))) ? 20 : 0);
    const best = this.templates.reduce<StyleSheet | null>((a, b) => (count(b) > (a ? count(a) : 0) ? b : a), null);
    const at = best ? this.templates.indexOf(best) : -1;
    this.#rows = best ? [best, ...this.templates.slice(at + 1, at + 2)] : [];
  }

  tree(page: LayoutPage): Widget[] {
    const roots = buildTree(page, {
      numbering: this.numbering, kindOf,
      text: (n) => (n.stringId === undefined || n.stringId === 0 ? null : this.texts.get(n.stringId)),
    });
    // A plain container with a gap between its children stacks them (B850-I Neo, monitor).
    for (const w of walk(roots)) if (w.kind === 'panel' && w.style.has(P.childGap)) w.kind = 'column';
    return roots;
  }

  /** Style of a menu row part. An empty style when the image has none, noted in `missing`. */
  row(id: number): Style {
    for (const s of this.#rows) {
      const style = s.get(id);
      if (style) return style;
    }
    this.#missing.add(id);
    return new Style([], id);
  }

  missing(): number[] { return [...this.#missing]; }

  rowStyle(test: (s: Style) => boolean): Style | null {
    return this.#rows[0]?.all().find(test) ?? null;
  }

  /** Other pages have tab buttons too (EZ Flash: AB83B). Those of Advanced Mode have numbers next to its root style. */
  tabButton(): Style | null {
    const all = this.templates.flatMap((t) => t.all().filter((s) => s.flag(P.tabButton)));
    const root = this.pages.find((p) => p.role === 'advanced')?.nodes[0]?.styleId;
    return all.find((s) => root !== undefined && s.id >>> 8 === root >>> 8) ?? all[0] ?? null;
  }

  crumb(): { label: Style; arrow: Style } | null {
    for (const t of this.templates) {
      if (!t.get(ROW.crumbSheet)) continue;
      const label = t.all().find((s) => s.flag(P.autoHeight) && s.has(P.width));
      const arrow = t.all().find((s) => s.has(P.picture));
      if (label && arrow) return { label, arrow };
    }
    return null;
  }

  /** `title` is the style of the monitor's title: the list that goes on with the next number is the right one. */
  monitor(title: Style): MonitorStyles | null {
    for (const sheet of this.templates) {
      const found = sheet.get(title.id + 1)?.has(P.fontSize) ? this.#monitorFrom(sheet, title) : null;
      if (found) return found;
    }
    return null;
  }

  monitorLines(page: AdvancedPage): MonitorLines | null {
    const column = page.all.find((w) => w.kind === 'column' && w.children.length === 3 && w.children[1]!.kind === 'picture' && w.children[0]!.kind === 'flow' && w.children[2]!.kind === 'flow');
    if (!column) return null;
    const [first, , second] = column.children as [Widget, Widget, Widget];
    for (const sheet of this.templates) {
      const styles = sheet.all().filter((s) => s.id > second.style.id && s.id >>> 8 === second.style.id >>> 8);
      const width = second.style.px(P.width);
      const lines = styles.filter((s) => !s.has(P.fontSize) && !s.has(P.picture) && s.px(P.width) === width);
      const headingRow = lines.find((s) => s.has(P.height));
      const group = lines.find((s) => s.flag(P.autoHeight));
      const line = lines.find((s) => group !== undefined && s.id > group.id && s.has(P.height));
      const heading = styles.find((s) => s.has(P.fontSize));
      const value = styles.find((s) => s.has(P.fontSize) && s.num(P.align) === 2);
      const caption = value && styles.find((s) => s.has(P.fontSize) && s.px(P.width) + value.px(P.width) === width);
      if (headingRow && group && line && heading && value && caption) return { first, second, headingRow, heading, group, line, caption, value };
    }
    return null;
  }

  #monitorFrom(sheet: StyleSheet, title: Style): MonitorStyles | null {
    const styles = sheet.all().filter((s) => s.id > title.id);
    const heading = styles[0];
    const cells = styles.filter((s) => !s.has(P.fontSize) && s.has(P.gapX)).sort((a, b) => a.px(P.width) - b.px(P.width));
    const labels = styles.slice(1).filter((s) => s.has(P.fontSize) && s.px(P.fontSize) < title.px(P.fontSize));
    const [caption, wideCaption, value, wideValue] = labels;
    if (!heading || !cells[0] || !cells[1] || !caption || !wideCaption || !value || !wideValue) return null;
    return { heading, cell: cells[0], wideCell: cells[1], caption, wideCaption, value, wideValue, divider: styles.find((s) => s.has(P.picture)) ?? null };
  }

  advanced(size: Size): AdvancedPage | null {
    const page = this.pages.find((p) => p.role === 'advanced');
    const root = page && this.tree(page)[0];
    if (!root) return null;
    const all = [...walk([root])];
    const body = all.find((w) => w.widgetClass === CLASS.tabArea);
    const inBody = body ? [...walk(body.children)] : [];
    const monitor = all.find((w) => w.kind === 'flow' && w.children[0]?.kind === 'flow' && w.children[0].children[0]?.kind === 'picture') ?? null;
    return {
      size, root, all, monitor,
      tabs: body?.children.find((w) => w.widgetClass === CLASS.row) ?? null,
      panel: body?.children.find((w) => w.widgetClass === CLASS.panel) ?? null,
      help: inBody.find((w) => w.kind === 'label') ?? null,
      clock: all.find((w) => w.widgetClass === CLASS.clock) ?? null,
    };
  }

  /** A window by one of its English texts, or the plain message window: title, text, Ok and Cancel. */
  dialog(english: string | null): Widget | null {
    for (const p of this.pages) {
      if (p.role !== 'dialog') continue;
      const has = (t: string): boolean => p.nodes.some((n) => n.stringId !== undefined && this.texts.english(n.stringId)?.toLowerCase() === t.toLowerCase());
      if (!has('Ok')) continue;
      const labels = p.nodes.filter((n) => kindOf(n.widgetClass) === 'label');
      if (english !== null ? has(english) : has('Cancel') && labels.length === 2 && labels.every((n) => !n.stringId) && p.nodes.length <= 8) return this.tree(p)[0] ?? null;
    }
    return null;
  }
}
