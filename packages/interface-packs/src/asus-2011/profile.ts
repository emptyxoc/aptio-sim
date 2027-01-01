import type { InterfaceResources, Origin } from '@aptio/contracts';

export const CELL_WIDTH = 8;
export const CELL_HEIGHT = 19;

/** Picture packs: Advanced Mode, and the pieces all programs share. */
const ADVANCED = '3D9D911C-510E-4834-95A7-7E3E1DEE6778';
const COMMON = '0E0DB566-F7A9-4DBF-9A74-FA5B1371A12F';

/** Written by interface-assets/src/asus/old.ts. */
const TABLE = 'asus-2011-table';
const PALETTE = 'asus-2011-palette';

/** The numbers of the menus differ between boards (Boot is 0x408 on a P8Z77-V, 0x409 on an F2A85-M), so their English names count. */
export type TabKind = 'main' | 'tweaker' | 'advanced' | 'monitor' | 'boot' | 'tool' | 'exit' | 'favorites';
const NAMES: readonly (readonly [TabKind, RegExp])[] = [
  ['favorites', /^my favorites?$/i], ['main', /^main$/i], ['tweaker', /tweaker$/i], ['advanced', /^advanced$/i],
  ['monitor', /^monitor$/i], ['boot', /^boot$/i], ['tool', /^tools?$/i], ['exit', /exit$/i],
];
export function tabKind(english: string): TabKind | null { return NAMES.find(([, re]) => re.test(english.trim()))?.[0] ?? null; }
const TAB_PICTURE: Readonly<Partial<Record<TabKind, number>>> = {
  main: 0x109, tweaker: 0x10c, advanced: 0x10f, monitor: 0x112, boot: 0x115, tool: 0x118, favorites: 0x11b,
};
/** Three pictures for each tab: normal, pointer over it, open. */
export function tabPicture(kind: TabKind | null, state: 0 | 1 | 2): number | null {
  const base = kind === null ? undefined : TAB_PICTURE[kind];
  return base === undefined ? null : base + state;
}

interface Colours {
  text: number; fixed: number; target: number; grayed: number; bar: number;
  tab: number; tabHover: number; tabActive: number;
  value: number; edit: number; editGrayed: number; changed: number; editFocus: number;
  help: number; legend: number; legendMark: number; version: number; line: readonly [number, number];
}

/** Places in pixels at 1024x768; rows and columns are cells of 8x19. */
export interface Design {
  kind: 'rog' | 'blue';
  id(pack: 'advanced' | 'common', index: number): string | null;
  colours: Colours;
  firstRow: number; rows: number; textColumn: number; textColumns: number;
  help: { column: number; row: number; columns: number; rows: number };
  legend: { row: number; mark: RegExp };
  /** From the top of a row. */
  option: { bar: number; button: number; text: number; label: number };
  /** Colour of a code like "[;44;m" in front of a text. */
  codeColour(text: string): number | null;
  /** Drawn by code; not every number was found there. */
  origin: Origin;
}

export const INFERRED = {
  dialog: { tag: 'inferred', rule: 'asus-2011-dialog-look-not-read' },
} as const satisfies Record<string, Origin>;

/** Text colours of the drawing driver, for an image whose table was not found. */
const STOCK = [0x000000, 0x000098, 0x009800, 0x009898, 0x980000, 0x980098, 0x989800, 0x989898, 0x101010, 0x1010ff, 0x10ff10, 0x10ffff, 0xff1010, 0xff10f0, 0xffff10, 0xffffff];
/** Codes in the order of these colours (P8Z77-V, drawing driver 5170; the same on Rampage IV Extreme). */
const CODES = [30, 34, 32, 36, 31, 35, 33, 37, 38, 39, 40, 41, 42, 43, 44, 45];
const alpha = (argb: number, a: number): number => ((argb & 0xffffff) + a * 0x1000000) >>> 0;

export function readDesign(resources: InterfaceResources): Design | null {
  const ids = new Map<string, { id: string; width: number; height: number }>();
  for (const p of resources.pictures) {
    const guid = p.origin.moduleGuid;
    if (guid === ADVANCED || guid === COMMON) ids.set(`${guid}:${p.index}`, { id: p.id, width: p.width, height: p.height });
  }
  const find = (pack: 'advanced' | 'common', index: number): { id: string; width: number; height: number } | undefined => ids.get(`${pack === 'advanced' ? ADVANCED : COMMON}:${index}`);
  const isSize = (p: { width: number; height: number } | undefined, w: number, h: number): boolean => p?.width === w && p.height === h;
  const frame = isSize(find('advanced', 0x101), 1024, 768);
  const kind = !frame ? null : isSize(find('common', 0x200), 1024, 768) ? 'rog' : isSize(find('advanced', 0x109), 162, 72) ? 'blue' : null;
  if (!kind) return null;

  const colour = (widget: string, n: number, fallback: number): number => resources.colours.find((c) => c.widget === widget && c.property === n)?.argb ?? 0xff000000 + fallback;
  const text = (n: number): number => colour(PALETTE, n, STOCK[n]!);
  // Two more entries stand in front of the table on a P8Z77-V. They hold the colour of transparent points, which is no line colour.
  const shift = (colour(TABLE, 4, 0) & 0xffffff) === 0xff00ff ? 2 : 0;
  const table = (n: number, fallback: number): number => colour(TABLE, n + shift, fallback);
  const shared = { text: text(15), target: text(14), value: text(15), edit: text(0), changed: text(5), help: text(15), legend: text(15), legendMark: text(14), version: text(7) };
  const codeColour = (value: string): number | null => {
    const at = CODES.indexOf(Number(/^\u001b\[\d*;(\d+);m/.exec(value)?.[1] ?? 0));
    return at < 0 ? null : text(at);
  };
  const line = [table(4, 0x06090b), table(5, 0xa5b4b9)] as const;
  const origin: Origin = { tag: 'extracted', moduleGuid: 'B1DA0ADF-4F77-4070-A88E-BFFE1C60529A' };
  const id = (pack: 'advanced' | 'common', index: number): string | null => find(pack, index)?.id ?? null;
  if (kind === 'rog') {
    return {
      kind, id, origin, codeColour,
      colours: {
        ...shared, fixed: text(7), grayed: text(7), line, bar: alpha(table(8, 0xb7b1b1), 0xb3), editFocus: alpha(table(14, 0x2d2d2d), 0x99), editGrayed: 0xff5a5a5a,
        tab: table(28, 0x8d8d8d), tabHover: table(30, 0xffffff), tabActive: table(29, 0xe90000),
      },
      firstRow: 7, rows: 28, textColumn: 6, textColumns: 74,
      help: { column: 86, row: 7, columns: 37, rows: 14 },
      legend: { row: 24, mark: /^F4\s*:/ },
      option: { bar: 0, button: 0, text: 2, label: 3 },
    };
  }
  return {
    kind, id, origin, codeColour,
    colours: {
      ...shared, fixed: text(8), grayed: text(8), line, bar: 0xb343aecc, editFocus: alpha(text(9), 0x33), editGrayed: text(7),
      tab: text(7), tabHover: text(15), tabActive: text(15),
    },
    firstRow: 9, rows: 27, textColumn: 6, textColumns: 74,
    help: { column: 88, row: 9, columns: 37, rows: 16 },
    legend: { row: 26, mark: /^F12\s*:/ },
    option: { bar: -2, button: -3, text: 0, label: 0 },
  };
}
