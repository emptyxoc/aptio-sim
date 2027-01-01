import type { FirmwareModel, KeyBarEntry, Origin, StringTable } from '@aptio/contracts';
import type { SetupCommand, SetupKeyMap, SetupTexts } from '@aptio/renderer';
import { plainText } from '@aptio/renderer';

/** AMITSE: AMI's setup browser. Its string package holds the title, the key legend and all dialogs. */
const AMITSE = 'B1DA0ADF-4F77-4070-A88E-BFFE1C60529A';

export interface TseStrings {
  title: string | null;
  version: string | null;
  legend: string[];
  /** Key lists of the variants with a mouse, English and translated. */
  mouseLegends: { english: string; text: string }[];
  copyright: string | null;
  /** Function keys and Esc of the legend, in its order. */
  legendKeys: KeyBarEntry[];
  helpText: string;
  keyMap: SetupKeyMap;
  texts: Partial<SetupTexts>;
  password: { create: string; confirm: string; mismatch: string };
  weekdays: string[];
  enabled: string;
  disabled: string;
  /** Where the texts came from; the built-in English ones are `inferred`. */
  origin: Origin;
}

const STOCK_LEGEND = '\u2192\u2190: Select Screen\n\u2191\u2193: Select Item\nEnter: Select\n+/-: Change Opt.\nF1: General Help\nF2: Previous Values\nF3: Optimized Defaults\nF4: Save & Exit\nESC: Exit';

const TEXTS: [keyof SetupTexts, RegExp][] = [
  ['yes', /^yes$/i], ['no', /^no$/i], ['ok', /^ok$/i], ['cancel', /^cancel$/i],
  ['saveExitTitle', /^save & exit setup$/i], ['saveExitText', /^save configuration and exit\?$/i],
  ['saveResetTitle', /^save & reset$/i], ['saveResetText', /^save configuration and reset\?$/i],
  ['saveTitle', /^save setup values$/i], ['saveText', /^save configuration\?$/i],
  ['exitTitle', /^exit without saving$/i], ['exitText', /^quit without saving\?$/i],
  ['discardTitle', /^load previous values$/i], ['discardText', /^load previous values\?$/i],
  ['previousTitle', /^load previous values$/i], ['previousText', /^load previous values\?$/i],
  ['optimizedTitle', /^load optimized defaults$/i], ['optimizedText', /^load optimized defaults\?$/i],
  ['failsafeTitle', /^load fail-?safe defaults$/i], ['failsafeText', /^load fail-?safe defaults\?$/i],
  ['userTitle', /^restore user defaults$/i], ['userText', /^restore user defaults\?$/i],
  ['saveUserTitle', /^save values as user defaults$/i], ['saveUserText', /^save configuration\?$/i],
  // The message record of AMITSE names these two texts (P8Z77-V 3da70).
  ['invalidTitle', /^warning$/i], ['invalidText', /^invalid (?:input )?range$/i],
  ['adjustedText', /^invalid input, auto adjusted!$/i],
  ['warningTitle', /^warning!?$/i],
  ['helpTitle', /^general help$/i],
];

const DAYS = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];

/** Reads the setup browser's own texts in `language`, found by their English wording. */
export function readTseStrings(model: FirmwareModel, language: string): TseStrings {
  const isEnglish = (l: string): boolean => /^en(?:-|$)|^eng/i.test(l);
  const size = (t: StringTable): number => Object.entries(t.languages).reduce((n, [l, s]) => (isEnglish(l) ? Math.max(n, Object.keys(s).length) : n), 0);
  // Some images (Maximus XI, B550-PLUS) have a second table with only 4 texts in the same module.
  const table = model.stringTables.filter((t) => t.moduleId.toUpperCase().startsWith(AMITSE))
    .reduce<StringTable | undefined>((best, t) => (best && size(best) >= size(t) ? best : t), undefined);
  const languages = table?.languages ?? {};
  const englishName = Object.keys(languages).find(isEnglish);
  const english = Object.entries((englishName ? languages[englishName] : undefined) ?? {}).map(([id, text]) => ({ id: Number(id), text: clean(text) }));
  const local = languages[language] ?? {};
  const say = (id: number, fallback: string): string => {
    const t = local[id];
    return t && t.trim() !== '' ? clean(t) : fallback;
  };
  const find = (re: RegExp): string | null => {
    const hit = english.find((s) => re.test(s.text.trim()));
    return hit ? say(hit.id, hit.text).trim() : null;
  };

  const texts: Partial<SetupTexts> = {};
  for (const [key, re] of TEXTS) {
    const t = find(re);
    if (t !== null) texts[key] = t;
  }

  // Legends with mouse words belong to the graphical variant of the same browser.
  const legend = english
    .filter((s) => /select screen/i.test(s.text) && /select item/i.test(s.text) && /esc\s*:/i.test(s.text) && !/click|page/i.test(s.text))
    .sort((a, b) => legendScore(b.text) - legendScore(a.text))[0];
  const legendText = legend ? say(legend.id, legend.text) : STOCK_LEGEND;
  const long = english.find((s) => /select screen/i.test(s.text) && /(?:top of screen|next page)/i.test(s.text));

  const title = find(/^(?:aptio|bios) setup(?: utility)?(?:$|\b.*(?:copyright|american megatrends|ami\b))/i);
  const version = find(/^ver(?:sion|\.)? ?%/i);
  return {
    title: title === null ? null : fillUnknown(fillVersion(title, model.resources)),
    version: version === null ? null : fillUnknown(fillVersion(version, model.resources)),
    legend: legendText.trimEnd().split('\n').map((l) => l.trimEnd()),
    mouseLegends: english.filter((s) => /select screen/i.test(s.text) && /right click/i.test(s.text)).map((s) => ({ english: s.text, text: say(s.id, s.text) })),
    copyright: find(/^copyright \(c\)/i),
    legendKeys: legendKeys(legend?.text ?? STOCK_LEGEND, legendText),
    helpText: long ? say(long.id, long.text) : legendText,
    keyMap: { ...BASE_KEYS, ...keysFromLegend(legend?.text ?? STOCK_LEGEND) },
    texts,
    password: { create: find(/^create new password$/i) ?? 'Create New Password', confirm: find(/^confirm new password$/i) ?? 'Confirm New Password', mismatch: find(/^(?:invalid password|passwords? do(?:es)? not match\W*)$/i) ?? 'Passwords do not match' },
    enabled: find(/^enabled$/i) ?? 'Enabled',
    disabled: find(/^disabled$/i) ?? 'Disabled',
    // Gigabyte (Z77X-UP7) has only the whole names.
    weekdays: DAYS.map((d) => find(new RegExp(`^${d}$`)) ?? find(new RegExp(`^${d}(?:s|nes|rs|ur)?day$`)) ?? d),
    origin: table && english.length > 0 ? { ...table.origin, tag: 'extracted' } : { tag: 'inferred', rule: 'ami-text-builtin-strings' },
  };
}

function clean(text: string): string { return plainText(text).replace(/\r\n?/g, '\n'); }

function legendScore(text: string): number {
  const stock = /f2\s*: previous values/i.test(text) && /f3\s*: optimized defaults/i.test(text) && /f4\s*: save & exit/i.test(text);
  const tooWide = text.split('\n').some((l) => l.length > 28);
  return (stock ? 100 : 0) - (tooWide ? 50 : 0) - text.split('\n').length;
}

/** The three numbers come from AMITSE's code where the reader found them (interface-assets/src/common/tse-code.ts). */
export function fillVersion(text: string, resources: FirmwareModel['resources'] | undefined): string {
  const find = (property: string): number | undefined => resources?.geometry.find((g) => g.widget === 'tse' && g.property === property)?.value;
  const hex = find('version')?.toString(16).padStart(8, '0');
  const year = find('year');
  const numbered = hex === undefined ? text : text.replace('%x.%02x.%04x', `${Number(hex.slice(0, 2))}.${hex.slice(2, 4)}.${hex.slice(4)}`);
  return year === undefined ? numbered : numbered.replace(/(\(C\) )%04x/i, `$1${year}`);
}

/**
 * Version and year are numbers inside AMITSE's code, not in the string. Where they were not located,
 * each unknown digit is shown as '?' instead of a made-up value.
 */
export function fillUnknown(text: string): string {
  return text.replace(/%(?:0?(\d+))?[xXdu]/g, (_m, digits: string | undefined) => '?'.repeat(Math.max(1, Math.min(4, Number(digits ?? 1)))));
}

const BASE_KEYS: SetupKeyMap = {
  ArrowUp: 'up', ArrowDown: 'down', ArrowLeft: 'tab-previous', ArrowRight: 'tab-next',
  PageUp: 'page-up', PageDown: 'page-down', Home: 'home', End: 'end',
  Enter: 'select', Tab: 'next-field', Escape: 'back', '+': 'increase', '-': 'decrease', F1: 'help',
};

/** Boards change the function keys and say so in the legend, so the legend decides. */
export function keysFromLegend(english: string): SetupKeyMap {
  const out: SetupKeyMap = {};
  for (const { key, label } of namedKeys(english)) {
    const command = LEGEND_WORDS.find(([re]) => re.test(label))?.[1];
    if (command) out[key] = command;
  }
  return out;
}

function namedKeys(legend: string): KeyBarEntry[] {
  return [...legend.matchAll(/(?:^|\s)(F\d{1,2}|ESC)\s*:\s*([^\n]+?)(?=\s{2,}|\n|$)/gi)]
    .map((m) => ({ key: m[1]!.toUpperCase() === 'ESC' ? 'Escape' : m[1]!.toUpperCase(), label: m[2]!.trim() }));
}

/** The English legend says which keys there are; a translation only changes their words. */
export function legendKeys(english: string, shown: string): KeyBarEntry[] {
  const words = new Map(namedKeys(shown).map((e) => [e.key, e.label]));
  return namedKeys(english).map((e) => ({ key: e.key, label: words.get(e.key) ?? e.label }));
}

const LEGEND_WORDS: [RegExp, SetupCommand][] = [
  [/general help/i, 'help'],
  [/previous values|discard changes/i, 'previous-values'],
  [/fail-?safe/i, 'failsafe-defaults'],
  [/defaults?\b/i, 'optimized-defaults'],
  [/^save (?:&|and) (?:reset|reboot)/i, 'save-reset'],
  [/^save(?: (?:&|and) exit)?(?: setup)?$/i, 'save-exit'],
  [/^search/i, 'search'],
  [/print screen/i, 'screenshot'],
];
