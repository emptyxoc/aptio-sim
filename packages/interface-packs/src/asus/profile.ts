import type { SetupKeyMap } from '@aptio/renderer';
import type { LayoutRules, PaintRules, WidgetKind } from './interpreter/index.ts';
import { P } from './interpreter/index.ts';

/**
 * Everything that is ASUS and not the widget toolkit. Values marked "measured" come from the
 * screenshots listed in captures-local/asus/sources.md, because the image holds them only as code.
 */

export const AMITSE = 'B1DA0ADF-4F77-4070-A88E-BFFE1C60529A';
const PICTURES = 'CC5840D2-D8EA-459E-BAF4-349AC710EBBE';
const UI_FONT = '10131007-9EDD-469F-A07A-6D875C1FF85F';

export const CLASS = { tabArea: 0x7db, row: 0x7d3, panel: 0x7d1, clock: 0x3f7, list: 0x3ec, line: 0x3fa, dialog: 0x7da, edit: 0x3ee } as const;

const KINDS: Record<number, WidgetKind> = {
  0x3e9: 'label', 0x3ea: 'button', 0x3f4: 'button', 0x3ed: 'picture',
  0x7d1: 'panel', 0x7d2: 'panel', 0x7da: 'panel', 0x7db: 'panel', 0x7d3: 'row', 0x7d4: 'flow', 0x7d7: 'column',
};
export const kindOf = (c: number | string): WidgetKind => (typeof c === 'number' ? KINDS[c] : undefined) ?? 'control';

/** Numbers of the row styles. The same in every image from Maximus VII to Z890. */
export const ROW = {
  question: 0x10000, crumb: 0x10011, text: 0x10020, submenu: 0x10022,
  label: 0x10001, submenuLabel: 0x10002, subtitle: 0x1000d, marked: 0x10008,
  /** Line, picture and text of a heading with an icon (B850-I Neo). */
  iconLine: 0x10026, icon: 0x10025, iconText: 0x10028,
  prompt: 0x10006, value: 0x10007, edit: 0x10012, combo: 0x1000a, toggle: 0x10004, crumbSheet: 0x10010,
} as const;

/** Line distance: font height and 2 pixels. Measured at 12, 13 and 14 pixels. */
const step = (size: number): number => Math.round(size * 1.164) + 2;

export const layoutRules: Pick<LayoutRules, 'lineStep' | 'labelHeight' | 'fontHeight' | 'buttonWidth' | 'bar' | 'fontSize'> = {
  lineStep: step,
  fontSize: (s) => s.px(P.fontSize) || 13,
  fontHeight: (size) => Math.round(size * 1.164),
  // Measured: 12 px gives 20 and 36 for one and two lines, 14 px gives 22 and 40, 16 px gives 20.
  labelHeight: (size, lines) => (lines === 1 && size >= 16 ? step(size) - 1 : lines * step(size) + 4),
  // Measured on the header (icon on the left) and the bottom bar (icon on the right), all eleven buttons of hwj-13.
  buttonWidth: (s, w) => w + (s.has(P.icon) ? s.px(P.iconRoom) + 9 : s.num(P.align) === 1 ? 0 : 2),
  bar: { gap: 15, end: 10, pictureY: 5 },
};

const ZERO = { x: 0, y: 0 };
const brightness = (argb: number): number => 0.299 * ((argb >>> 16) & 255) + 0.587 * ((argb >>> 8) & 255) + 0.114 * (argb & 255);

export const paintRules: PaintRules = {
  defaultPack: PICTURES,
  defaultFont: UI_FONT,
  // The Hot Keys button of VII IMPACT stores no size and is as large as its 13 pixel neighbours (kg-01).
  defaultFontSize: 13,
  // The only font in the image with arrows, Chinese, Japanese and Korean.
  fallbackFont: '5C617E2E-B148-41C2-A6BA-886BC6A09420',
  ascent: (size) => Math.round(size * 0.928),
  // Measured: the bar of a focused row is 6 pixels lower than the row.
  focusInset: (w) => (w.kind === 'flow' && w.style.has(P.backgroundFocus) ? { x: 0, y: 3 } : { x: 0, y: 0 }),
  // Measured: 13 texts of 12 to 18 pixels end at the right pixel with this setting only.
  hinting: 'normal',
  // Fitted to hwj-41 and kg-01: white and yellow text, and the darker orange and greys.
  glyphGamma: (argb) => (brightness(argb) > 210 ? 1.6 : 2.2),
  // Measured: 126 x 31 pixels for a stored size of 130 x 35 with the line around it (tpu-67), 195 for 200 (tpu-14).
  boxInset: 3,
  // Measured: 25 pixel rows, breadcrumb line and version line.
  autoLabelTop: () => 4,
  // Measured on the same eleven buttons. Tabs and dialog buttons need none.
  buttonOffset: (s) => {
    // The line under the open tab is 3 pixels higher than its picture says (hwj-41, kg-01).
    if (s.flag(P.tabButton)) return { icon: ZERO, text: ZERO, picture: { x: 0, y: -3 } };
    // Text at the lower edge: the buttons of the fan profiles (tpu-14, tpu-15).
    if (s.num(P.alignVertical) === 2) return { icon: ZERO, text: { x: 0, y: -1 }, picture: { x: 0, y: 3 } };
    if (!s.flag(P.autoWidth) && s.has(P.width)) return { icon: ZERO, text: ZERO };
    if (!s.has(P.icon)) return { icon: ZERO, text: { x: s.num(P.align) === 1 ? 0 : 2, y: 2 } };
    return s.num(P.iconSide) === 2 ? { icon: { x: -4, y: 3 }, text: { x: 2, y: 2 } } : { icon: { x: 2, y: 0 }, text: { x: 5, y: 1 } };
  },
};

/** Measured details of controls that are drawn by code. */
export const MEASURED = {
  /** The box of edit fields and drop-downs is this much smaller than their rectangle on each side. */
  controlInset: 3,
  crumbExtra: 1,
  /** `right`: from the right edge of the list panel to the left edge of the bar. */
  scrollBar: { right: 9, width: 3, colour: 0xffffffff },
  separator: { y: 5, height: 2 },
  popup: { gapY: 8, itemExtra: 4, textX: 2, visible: 12 },
  clock: { dateSize: 0.75, timeSize: 2, timeX: 70, dateY: 5, dayY: 19, timeY: -2, tall: { date: 16, time: 39, dateY: 8, dayY: 27, timeY: 6 } },
} as const;

/**
 * Colour codes inside texts, "\x1b[;44;m": 30 to 45 in this order. The drawing code looks the number up in a table of 16 codes and takes
 * the colour at the same place of a second one (Maximus XII Apex 77a69, tables 161d30 and 161d60). The same on all 40 images from Z97 to Z890.
 */
const CODES = [0xff000000, 0xffff0037, 0xff178918, 0xfffff100, 0xff5bebe5, 0xfff421cc, 0xff08e0e0, 0xff9e9e9e, 0xff101010, 0xff1010ff, 0xff10ff10, 0xff10ffff, 0xffff1010, 0xffff10f0, 0xffffff10, 0xffffffff];
export const TEXT_COLOURS: Record<number, number> = Object.fromEntries(CODES.map((c, i) => [30 + i, c]));

/** The setup code paints these lines yellow (hwj-13, kg-01). The image stores them as plain grey headings. */
export const YELLOW_LINES = /^Target (CPU|DRAM|FCLK|Cache|iGPU|DMI)\b.*:/;

/** The image's own list of keys: "F1: General Help, F2: Previous Values, F5: Optimized Defaults, F10: Save, F12: Print Screen". */
export const KEY_MAP: SetupKeyMap = {
  ArrowUp: 'up', ArrowDown: 'down', PageUp: 'page-up', PageDown: 'page-down', Home: 'home', End: 'end',
  ArrowLeft: 'tab-previous', ArrowRight: 'tab-next', Enter: 'select', Escape: 'back', Tab: 'next-field',
  '+': 'increase', '-': 'decrease', F1: 'help', F2: 'previous-values', F5: 'optimized-defaults', F10: 'save-reset', F12: 'screenshot',
};

/** Screens and tools that this pack does not draw. The app says so outside the picture. */
export const NOT_DRAWN: Record<string, string> = {
  F3: 'My Favorite', F4: 'LED switch', F6: 'Q-Fan Control', F7: 'EZ Mode', F8: 'Boot Menu', F9: 'Search or Quick Note', F11: 'EZ Tuning Wizard or AI OC Guide',
};
