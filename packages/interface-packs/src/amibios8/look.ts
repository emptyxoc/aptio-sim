import type { FirmwareModel, GeometryRecord, KeyBarEntry, Origin, PageRow } from '@aptio/contracts';
import type { Argb, SetupTexts } from '@aptio/renderer';
import { rgb } from '@aptio/renderer';

/** Widget classes and states of the colour tables in the setup program. */
export const WIDGET = { item: 0x01, bar: 0x02, window: 0x10, info: 0x16, field: 0x18, message: 0x19 } as const;
export const STATE = { normal: 0x01, disabled: 0x02, focus: 0x04, active: 0x10, title: 0x20 } as const;
/** Keyboard codes beside the lines of the exit page. */
export const KEY = { escape: 0x011b, f5: 0x3f00, f7: 0x4100, f8: 0x4200, f10: 0x4400 } as const;

export interface Pair { fore: Argb; back: Argb }

export interface Look {
  pair(widget: number, state: number): Pair;
  /** Colour of a line made at run time. */
  line(key: string): Pair;
  /** Place of a reading inside a label: first cell and length. */
  slots: Map<string, readonly [number, number]>;
  help: string[];
  /** Page address to its title row. */
  titles: Map<number, string>;
  footer: string;
  optionsTitle: string;
  weekdays: string[];
  password: { create: string; confirm: string; mismatch: string };
  texts: Partial<SetupTexts>;
  legend(row: PageRow | null): string;
  /** Row keys: drawn separators, lines made at run time, key codes and questions of action lines. */
  lines: Set<string>;
  runtime: Set<string>;
  keys: Map<string, number>;
  questions: Map<string, string>;
  keyBar: KeyBarEntry[];
  origin: Origin;
}

/** For an image without readable tables: those of "v02.61", as VGA attributes (ground in the high half). */
const ATTRIBUTES: Record<string, number> = {
  '1.1': 0x71, '1.2': 0x78, '1.4': 0x7f, '1.16': 0xf1, '1.32': 0x70, '2.1': 0x1f, '2.2': 0x17, '2.16': 0x71, '16.1': 0x17, '16.4': 0x1f, '16.32': 0x17,
  '22.1': 0x78, '24.1': 0xf1, '24.4': 0x7f, '25.1': 0xf1, '25.4': 0x07,
};
/** The setup program loads no palette. A photo of a Rampage III Extreme shows the standard colours. */
const VGA = [0x000000, 0x0000aa, 0x00aa00, 0x00aaaa, 0xaa0000, 0xaa00aa, 0xaa5500, 0xaaaaaa, 0x555555, 0x5555ff, 0x55ff55, 0x55ffff, 0xff5555, 0xff55ff, 0xffff55, 0xffffff];

/** Which legend belongs to a kind of row. */
const LEGENDS: Partial<Record<PageRow['kind'], number>> = { oneOf: 1, date: 2, time: 3, string: 4, numeric: 6, ref: 0x42 };

export function readLook(model: FirmwareModel, language: string): Look {
  const records = model.resources.geometry.filter((g) => g.page === 'amibios8');
  const of = (widget: string): GeometryRecord[] => records.filter((g) => g.widget === widget);
  const languages = model.stringTables[0]?.languages ?? {};
  const strings = languages[language] ?? languages['en-US'] ?? {};
  const english = languages['en-US'] ?? strings;
  const string = (id: number | undefined): string => (id === undefined ? '' : strings[id] ?? english[id] ?? '');
  const indexed = (widget: string): Map<number, string> => new Map(of(widget).map((g) => [Number(g.property), string(g.value)]));

  const attributes = { ...ATTRIBUTES, ...Object.fromEntries(of('attribute').map((g) => [String(g.property), g.value])) };
  const palette = VGA.map(rgb);

  const messages = indexed('message');
  const buttons = indexed('button');
  const legends = indexed('legend');
  const weekdays = indexed('weekday');
  const text = (i: number, otherwise: string): string => messages.get(i)?.trim() || otherwise;
  const formSet = model.formSets[0]?.id ?? '';
  const help = messages.get(19) ?? '';
  const [helpTitle = 'General Help', ...helpLines] = help.split('\n');
  const keys = new Map(of('key').map((g) => [`${formSet}/q${g.property}`, g.value]));
  const has = (code: number): boolean => [...keys.values()].includes(code);
  // The legend and the help name the keys in the words of this file.
  const word = (key: string, otherwise: string): string => new RegExp(`(?:^|\\s)${key}\\s+(\\S+(?: \\S+)*)`, 'm').exec(help)?.[1] ?? otherwise;

  const attribute = (widget: number, state: number): number => attributes[`${widget}.${state}`] ?? attributes[`${widget}.${STATE.normal}`] ?? 0x17;
  const pairOf = (a: number): Pair => ({ fore: palette[a & 15]!, back: palette[a >> 4]! });
  const own = new Map(of('colour').map((g) => [`${formSet}/o${g.property}`, g.value]));
  const slots = new Map<string, readonly [number, number]>();
  for (const f of model.formSets[0]?.forms ?? []) for (const i of f.items) {
    const m = /\u2007+/.exec(string(i.promptId));
    if (m) slots.set(i.key, [m.index, m[0].length]);
  }

  return {
    pair: (widget, state) => pairOf(attribute(widget, state)),
    line(key) {
      const usual = attribute(WIDGET.info, STATE.normal);
      const a = own.get(key);
      // Two equal digits change the letters only.
      return pairOf(a === undefined ? usual : a >> 4 === (a & 15) ? (usual & 0xf0) | (a & 15) : a);
    },
    slots,
    help: help.split('\n').map((l) => l.trimEnd()),
    titles: indexed('title'),
    footer: of('footer')[0]?.text ?? '',
    optionsTitle: text(9, 'Options'),
    weekdays: Array.from({ length: 7 }, (_, i) => weekdays.get(i) ?? '???'),
    password: { create: text(11, 'Enter Password:'), confirm: text(13, 'Confirm Password:'), mismatch: text(15, 'Passwords do not match!') },
    texts: {
      yes: buttons.get(0) ?? '[Ok]', no: buttons.get(1) ?? '[Cancel]', ok: buttons.get(0) ?? '[Ok]', cancel: buttons.get(1) ?? '[Cancel]',
      saveExitTitle: '', saveExitText: text(1, 'Save configuration changes and exit now?'), exitTitle: '', exitText: text(2, 'Discard configuration changes and exit now?'),
      previousTitle: '', previousText: text(7, 'Discard Changes?'), discardTitle: '', discardText: text(7, 'Discard Changes?'),
      optimizedTitle: '', optimizedText: text(4, 'Load Optimal Defaults?'), failsafeTitle: '', failsafeText: text(3, 'Load Failsafe Defaults?'),
      invalidTitle: '', warningTitle: '', helpTitle: helpTitle.trim(), helpText: helpLines.join('\n'),
    },
    legend(row) {
      const none = legends.get(0) ?? '';
      return row ? legends.get(LEGENDS[row.kind] ?? 0) ?? none : none;
    },
    lines: new Set(of('line').map((g) => `${formSet}/o${g.property}`)),
    runtime: new Set(of('runtime').map((g) => `${formSet}/o${g.property}`)),
    keys,
    questions: new Map(of('confirm').filter((g) => string(g.value) !== '').map((g) => [`${formSet}/q${g.property}`, string(g.value)])),
    keyBar: [
      { key: 'F1', label: helpTitle.trim() || 'General Help' },
      ...(has(KEY.f5) ? [{ key: 'F5', label: word('F5', 'Load Defaults') }] : []),
      ...(has(KEY.f7) ? [{ key: 'F7', label: word('F7', 'Discard Changes') }] : []),
      ...(has(KEY.f8) ? [{ key: 'F8', label: word('F8', 'Load Failsafe Defaults') }] : []),
      { key: 'F10', label: word('F10', 'Save and Exit') }, { key: 'Escape', label: word('ESC', 'Exit') },
    ],
    origin: { tag: 'extracted', moduleGuid: 'AMIBIOS8-4' },
  };
}
