import type { InterfaceResources, LayoutPage, Origin, PageRow, Size } from '@aptio/contracts';
import type { FontLibrary, SetupKeyMap, TextFont } from '@aptio/renderer';
import { FontLibrary as Library, splitMarkup } from '@aptio/renderer';

/** Set by the reader in interface-assets/src/asrock. */
const STYLE_ROLE = 'asrock-style';
/** Both TrueType files of the setup (Latin, then Chinese, Japanese and Korean) sit in this firmware file. */
const FONT_FILE = 'ACB93808-5A10-4A79-8446-9E7E5583E17C';

/** What the style table does not say, measured on screens in ASRock's manuals (docs/pack-asrock.md). */
export const MEASURED = {
  1024: {
    font: 16, small: 14, listTop: 8, markerX: 0, submenuX: 6, submenuText: 36, crumbY: 96, crumbText: 38, separator: 12, line: 6,
    scrollBar: { gap: 9, width: 20, top: 17, bottom: 16, arrow: 17 },
    easyMode: { x: 868, y: 7, width: 150, height: 30 }, favorite: { x: 823, y: 87, width: 182, height: 38 }, search: { x: 480, y: 735, width: 95, height: 28 },
    logo: { x: 28, y: 14 }, mode: { x: 120, y: 14 },
  },
  1920: {
    font: 26, small: 22, listTop: 8, markerX: 0, submenuX: 4, submenuText: 47, crumbY: 116, crumbText: 62, separator: 18, line: 6,
    scrollBar: { gap: 7, width: 20, top: 20, bottom: 22, arrow: 18 },
    easyMode: { x: 1609, y: 7, width: 268, height: 42 }, favorite: { x: 1601, y: 106, width: 294, height: 42 }, search: { x: 940, y: 1030, width: 180, height: 42 },
    logo: { x: 49, y: 13 }, mode: { x: 200, y: 13 },
  },
} as const;

/**
 * "My Favorite" and "Easy Mode" have pictures of their own since X99, always under these names (first eight digits). Their size tells the
 * design. `hanging`: X99, H110M and Z170, tabs that hang from the menu bar, whose text stands lower. `row`: Z270, B360 and X299, two
 * framed buttons side by side. Later boards keep the places of MEASURED. 1920 x 1080 measured on screenshots of an X99 Extreme4, a Z170
 * OC Formula, a Z270 Killer SLI and an X299 Taichi; 1024 x 768 follows from it.
 */
export const BUTTONS = {
  1024: {
    favorite: '5497C57F', favoriteHover: 'D17BFB23', star: '6B93512D', easy: '55E6C92F', easyHover: '12037DC3',
    hanging: { width: 130, favorite: 739, alone: 866, easy: 872, y: 114, star: -38, text: 3 },
    row: { width: 188, right: 1008, y: 87, starX: 20, starY: 5 },
  },
  1920: {
    favorite: '6786E853', favoriteHover: '08BCA761', star: '60356837', easy: '23167D48', easyHover: '3B845B2E',
    hanging: { width: 247, favorite: 1385, alone: 1623, easy: 1635, y: 142, star: -52, text: 7 },
    row: { width: 295, right: 1896, y: 106, starX: 35, starY: 7 },
  },
} as const;

export const COLOUR = {
  text: 0xffffffff, grayed: 0xff828282, field: 0xffc8c8c8, button: 0xff969696,
  /** Behind a value inside an item's name. */
  reading: 0xff3c3c3c,
  /** For an image whose own pair was not found. */
  focusBar: 0xff14778a, focusText: 0xff00fcff,
} as const;

/** Text colours the setup turns `ESC [1;3Nm` into, by N. */
const ANSI = [0xff101010, 0xffff1010, 0xff10ff10, 0xffffff10, 0xff1010ff, 0xffff10f0, 0xffe0ffff, 0xffffffff];

export const INFERRED = {
  dialog: { tag: 'inferred', rule: 'asrock-dialog-look-not-read' },
  scrollBar: { tag: 'inferred', rule: 'asrock-scroll-bar-look-not-read' },
  button: { tag: 'inferred', rule: 'asrock-button-position-from-manual' },
  qr: { tag: 'inferred', rule: 'asrock-qr-code-not-built' },
} as const satisfies Record<string, Origin>;

/** From the key list in AMITSE ("F1:General Help, F7:Discard Changes, F9:Load Defaults, F10:Save, ESC:Exit"). */
export const KEY_MAP: SetupKeyMap = {
  ArrowUp: 'up', ArrowDown: 'down', ArrowLeft: 'tab-previous', ArrowRight: 'tab-next',
  PageUp: 'page-up', PageDown: 'page-down', Home: 'home', End: 'end',
  Enter: 'select', Tab: 'next-field', Escape: 'back', '+': 'increase', '-': 'decrease',
  F1: 'help', F7: 'previous-values', F9: 'optimized-defaults', F10: 'save-exit', F12: 'screenshot',
};

export const NOT_DRAWN: Record<string, string> = { F6: 'Easy Mode' };

/**
 * The tabs' pictures (and, on earlier boards, the manual's screens) have a fixed order: star, tools, monitor, shield, power, door.
 * Bay Trail and Apollo Lake images list Boot and Exit right after Main, so their menus are put in that order.
 */
const PICTURE_ORDER = ['main', 'oc tweaker', 'advanced', 'tool', 'h/w monitor', 'security', 'boot', 'exit'];
export function inPictureOrder<T extends { title: string }>(tabs: T[]): T[] {
  const rank = (t: T): number => PICTURE_ORDER.indexOf(t.title.trim().toLowerCase());
  const last = tabs.length - 1;
  if (last < 1 || rank(tabs[last]!) === 7 || !tabs.some((t) => rank(t) === 7) || tabs.some((t) => rank(t) < 0)) return tabs;
  return [...tabs].sort((a, b) => rank(a) - rank(b));
}

const ICON_NAME = /^ASRGUID:([0-9A-Fa-f-]{36})#/;
/** The help text of a row may start with the name of the icon the row wants. */
export function splitHelp(help: string): { icon: string | null; text: string } {
  const m = ICON_NAME.exec(help);
  return m ? { icon: m[1]!.toUpperCase(), text: help.slice(m[0].length) } : { icon: null, text: help };
}

export interface TextPart { text: string; x: number | null; colour: number | null }

/** `ESC {pN#` moves to column N, `ESC [1;3N;m` sets a colour and `ESC [;;m` ends it. The other codes do not show. */
export function textParts(text: string): TextPart[] {
  const out: TextPart[] = [];
  let colour: number | null = null;
  for (const run of splitMarkup(text)) {
    let x: number | null = null;
    for (const code of run.codes) {
      const column = /^\{p(\d{1,4})#$/.exec(code);
      if (column) x = Number(column[1]);
      const ansi = /^\[[\d;]*?3([0-7])[;\d]*m$/.exec(code);
      if (ansi) colour = ANSI[Number(ansi[1])]!;
      else if (code.startsWith('[')) colour = null;
    }
    if (run.text !== '') out.push({ text: run.text, x, colour });
  }
  return out;
}

/** `{fN#` in the name of a number gives its decimals, `{a1#` writes 0 as "Auto". Null for any other row. */
export function numberText(row: PageRow): string | null {
  if (row.kind !== 'numeric' || typeof row.value !== 'number') return null;
  const codes = splitMarkup(row.prompt).flatMap((r) => r.codes);
  if (row.value === 0 && codes.includes('{a1#')) return 'Auto';
  const decimals = Number(/^\{f([1-6])#$/.exec(codes.find((c) => c.startsWith('{f')) ?? '')?.[1] ?? 0);
  return decimals === 0 ? null : (row.value / 10 ** decimals).toFixed(decimals);
}

export const isSeparator = (row: PageRow): boolean => row.kind === 'subtitle' && row.prompt.trim() === 'STR_LINE';

/** One style table: numbers and pictures by the names the reader gave them. */
export class Style {
  readonly #values: ReadonlyMap<string, number | string>;
  readonly origin: Origin;
  readonly measured: (typeof MEASURED)[1024] | (typeof MEASURED)[1920];
  readonly buttons: (typeof BUTTONS)[1024] | (typeof BUTTONS)[1920];

  private constructor(page: LayoutPage, width: 1024 | 1920) {
    this.#values = new Map((page.nodes[0]?.styles ?? []).flatMap((s) => (s.name && s.value !== null ? [[s.name, s.value] as const] : [])));
    this.origin = page.origin;
    this.measured = MEASURED[width];
    this.buttons = BUTTONS[width];
  }

  static read(resources: InterfaceResources, size: Size): Style | null {
    if (size.width !== 1024 && size.width !== 1920) return null;
    const page = resources.layouts?.find((l) => l.role === STYLE_ROLE && l.native?.width === size.width);
    return page ? new Style(page, size.width) : null;
  }

  number(name: string, fallback = 0): number { const v = this.#values.get(name); return typeof v === 'number' ? v : fallback; }
  guid(name: string): string | null { const v = this.#values.get(`picture.${name}`); return typeof v === 'string' ? v : null; }
  rect(name: string): { x: number; y: number; width: number; height: number } {
    return { x: this.number(`${name}.x`), y: this.number(`${name}.y`), width: this.number(`${name}.width`), height: this.number(`${name}.height`) };
  }
  /** Name of the picture a row asked for, or null when the setup does not know it either. */
  rowIcon(guid: string): string | null {
    for (const [name, value] of this.#values) if (value === guid && name.startsWith('rowIconName:')) return `rowIcon:${name.slice(12)}`;
    return null;
  }
}

export interface RowFont {
  font: TextFont;
  size: number;
  /** From the top of a text line to its baseline. */
  baseline: number;
  /** Height of a line in the help area. */
  line: number;
}

/** Letters stand in cells of half the font size, as in the setup. */
export function openFonts(canvasKit: unknown, resources: InterfaceResources, normal: number, little: number): { library: FontLibrary; font: RowFont; small: RowFont; sized(size: number): RowFont | null } | null {
  const files = resources.fonts.filter((f) => f.kind === 'truetype' && f.origin.moduleGuid === FONT_FILE).sort((a, b) => a.bytes.length - b.bytes.length);
  if (!files[0]) return null;
  const library = new Library(canvasKit);
  const open = (size: number): RowFont | null => {
    // Neither file has a space; the setup steps by one cell.
    const options = { size, hinting: 'none', spaceAdvance: size >> 1 } as const;
    const wide = files[1] ? library.outline(files[1], options) : null;
    const font = library.outline(files[0]!, { ...options, ...(wide ? { fallback: wide } : {}) });
    return font && { font, size, baseline: Math.round(size * 0.875), line: size + 6 };
  };
  const font = open(normal);
  const small = open(little);
  if (!font || !small) { library.dispose(); return null; }
  const known = new Map<number, RowFont | null>([[normal, font], [little, small]]);
  const sized = (size: number): RowFont | null => { let f = known.get(size); if (f === undefined) known.set(size, f = open(size)); return f; };
  return { library, font, small, sized };
}
