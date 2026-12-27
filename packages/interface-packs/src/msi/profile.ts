import type { SetupKeyMap } from '@aptio/renderer';
import type { LayoutRules, PaintRules, WidgetKind } from '../asus/interpreter/index.ts';
import { M, P } from '../asus/interpreter/index.ts';

/**
 * Everything that belongs to MSI Click BIOS X and not to the widget toolkit. Code addresses are
 * those of AMITSE in X870 Tomahawk 1.A94. Nothing here was compared with a screen yet.
 */

/** AR JingXiHei. The only outline font in the images, and no style names one. */
const UI_FONT = 'D83EC4A4-9F1C-4DE9-B02C-6B16AF0CE7A7';

export const ROOT = { advanced: 0x614000, ez: 0x602000 } as const;

/** Numbers of widgets that the setup code fills or moves. The same in X870 and Z890. */
export const WIDGET = {
  tabs: 0x51402b, tabPicture: 0x50104f, list: 0x501000, path: 0x50104e, pathText: 0x501001, help: 0x514034,
  clock: 0x500003, bootIcons: 0x500029, bootLine: 0x50001b, language: 0x500007,
} as const;

/** Row styles by question type, as the row builder at 0x674D0 and 0x679AE assigns them. */
export const ROW = {
  row: 0x10000, arrow: 0x20021, link: 0x10002, label: 0x10001, listLabel: 0x1000b, checkLabel: 0x10009, editLabel: 0x10013,
  prompt: 0x10006, value: 0x10007, heading: 0x1000d, combo: 0x1000a, edit: 0x1000c, check: 0x10004, date: 0x1000f, time: 0x10010,
} as const;

/** Left column. The icon tells which style belongs to which menu; the link itself is code. */
export const TAB_STYLES: Record<string, number> = {
  'System Status': 0x65006, Advanced: 0x65007, Security: 0x6500a, Boot: 0x65009, 'Save & Exit': 0x6500b, Overclocking: 0x65012, OC: 0x65012,
};
/** These menus have a button in the header instead of a line on the left. */
export const HEADER_MENUS: Record<string, number> = { 'M-Flash': 0x500010 };

const KINDS: Record<number, WidgetKind> = {
  0x3e9: 'label', 0x3ea: 'button', 0x3ed: 'picture', 0x3f9: 'picture',
  0x7d1: 'panel', 0x7d2: 'column', 0x7d3: 'row', 0x7d4: 'panel', 0x7d5: 'picture', 0x7d7: 'row',
};
export const kindOf = (c: number | string): WidgetKind => (typeof c === 'number' ? KINDS[c] : undefined) ?? 'control';

/** The font's own numbers: ascent 0.88, descent 0.12, line gap 0.21. */
export const layoutRules: Omit<LayoutRules, 'font' | 'pictureSize'> = {
  lineStep: (size) => Math.round(size * 1.21),
  fontSize: (s) => s.px(P.fontSize) || 20,
  fontHeight: (size) => size,
  // 12 + 20 + 12 and 14 + 16 + 14 both give the 44 pixels of a row.
  labelHeight: (size, lines) => size + (lines - 1) * Math.round(size * 1.21),
  buttonWidth: (_s, w) => w,
  bar: { gap: 0, end: 0, pictureY: 0 },
  axis: true, padAutoLabel: true,
};

const ZERO = { x: 0, y: 0 };

/** `size` is 2 for 1920x1080; `series` is the product series whose pictures the image holds. */
export function paintRules(size: number, series: number): PaintRules {
  const prefix = ((size << 4) | series).toString(16).toUpperCase().padStart(2, '0');
  return {
    defaultPack: null, defaultFont: UI_FONT, defaultFontSize: 20, fallbackFont: null,
    ascent: (px) => Math.round(px * 0.88),
    focusInset: () => ZERO, hinting: 'normal', glyphGamma: null, autoLabelTop: () => 0,
    buttonOffset: () => ({ icon: ZERO, text: ZERO }),
    // 0x9B6AB: the second part of the GUID gets size and series in its high byte unless that is F. Part three is the number.
    resolveFile: (guid) => {
      const m = /^004D5349-([0-9A-F]{2})([0-9A-F]{2})-([0-9A-F]{4})-/.exec(guid);
      if (!m || m[3] === '0000') return null;
      return { module: `004D5349-${m[1]!.startsWith('F') ? m[1] : prefix}${m[2]}-0000-55AA-55AA55AA55AA`, index: Number.parseInt(m[3]!, 16) };
    },
    opacity: (s, argb) => {
      // The only filled control that is drawn through its style is the language list; its colour belongs to the open list.
      if (s.has(M.popupColourFocus)) return 0;
      const a = s.num(M.opacity);
      return a === null ? argb : (((a & 255) << 24) | (argb & 0xffffff)) >>> 0;
    },
  };
}

/** Not in the layout data, or not understood. Plausible values, not measured. */
export const ASSUMED = { popupVisible: 10, popupItem: 36, entryPadY: 4 } as const;

/** The image's own list of keys: F1 General Help, F4 CPU Specifications, F5 Memory-Z, F6 Optimized Defaults, F10 Save & Reset. */
export const KEY_MAP: SetupKeyMap = {
  ArrowUp: 'up', ArrowDown: 'down', PageUp: 'page-up', PageDown: 'page-down', Home: 'home', End: 'end',
  ArrowLeft: 'tab-previous', ArrowRight: 'tab-next', Enter: 'select', Escape: 'back', Tab: 'next-field',
  '+': 'increase', '-': 'decrease', F1: 'help', F6: 'optimized-defaults', F10: 'save-reset', F12: 'screenshot',
};

export const NOT_DRAWN: Record<string, string> = {
  F2: 'Favorites', F3: 'Favorites', F4: 'CPU Specifications', F5: 'Memory-Z', F8: 'OC Profile', F9: 'OC Profile', F11: 'Boot Menu',
};

/** Header buttons by widget number, with the names the image lists in the same order. */
export const ICON_BUTTONS: Record<number, string> = {
  0x500010: 'M-Flash', 0x500016: 'Hardware Monitor', 0x500013: 'MSI Performance Preset', 0x500015: 'Profile',
  0x500011: 'Favorites', 0x500012: 'BIOS Log', 0x500005: 'Search', 0x500006: 'Screenshot', 0x500008: 'Exit', 0x500007: 'Language',
};
