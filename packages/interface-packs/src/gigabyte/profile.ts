import type { HostRequest, Origin } from '@aptio/contracts';
import type { SetupKeyMap } from '@aptio/renderer';

/**
 * What the Advanced Mode page of "UC BIOS 2.0" needs besides the records of extractGigabyte().
 * Everything was read from CoolGUIDxe of the X870 AORUS TACHYON ICE F10; docs/pack-gigabyte.md has the
 * evidence. No capture of a real screen exists, so nothing here is confirmed by a picture.
 */
export const TEXT = {
  /** Letters are 0.8 of the size the setup asks for; the baseline moves down by 0.08 of it. */
  em: 0.8,
  shift: 0.08,
  /** Asked first, then the second for characters the first one lacks. */
  fonts: ['B2531C2C-0A9E-4DAB-9704-76571D50C57A', '6EE97A9C-AECD-42B0-949B-6608779CE62A'],
} as const;

export const FIXED = {
  /** Window with the clock: vertically centred in the theme's rectangle 1. */
  clockGap: 4,
  help: { x: 12, y: 3 },
  buttonFont: 20,
  /** Fourth header button: a frame picture with an icon in it. */
  languageButton: { x: 1505, y: 16, width: 103, height: 59, fill: 0x1201, icon: 0x1229 },
  submenuMarker: 0x741,
  /** The star of a favourite ends this far before the value (467ec). */
  starGap: 8,
  /** The gap between a value and the next column. */
  cellGap: 4,
  /** The setup makes the lower arrow itself, by mirroring this picture. 0x410 is a second state of it. */
  scrollBar: { width: 12, arrow: 0x40f },
  /** Information panel, relative to its window. Colours are entries of the theme's table. */
  cards: {
    top: 40, x: 32, secondX: 288, firstWidth: 248, secondWidth: 152, valueStep: 70, valueHeight: 68,
    headingWidth: 416, headingStep: 36, headingHeight: 34, headingFont: 28, headingTextY: 4, headingColour: 35, linePicture: 0x308,
    labelFont: 24, labelY: 4, labelColour: 34, valueFont: 36, valueY: 28, valueColour: 36, unitFont: 24, unitY: 40, extraFont: 22, gap: 4, extraGap: 8,
  },
} as const;

/**
 * Themes of 2023 in the same engine, from the parts of CoolGUIDxe that run for their version only (X670E AORUS MASTER F43).
 * Gigabyte's manual of the AMD 600 series shows the same pictures in the engine before this one.
 */
export const EARLIER = {
  backdrop: { top: 0x65, bottom: 0x66, bottomY: 998, colour: 74 },
  /** Easy Mode and Advanced Mode in the header: chosen, normal, hovered. */
  modes: { easyX: 876, advancedX: 1249, easy: [0x15, 0x14, 0x16], advanced: [0x0b, 0x0a, 0x0c] },
  gear: 0x346,
  tab: { normal: 0x41e, active: 0x41f, text: 104, iconGap: 6 },
  /** The engine picks a tab's icon by the title; by place they are these. Under the pointer the coloured one, 0x64 further on. */
  tabIcons: [0x834, 0x838, 0x83b, 0x83a, 0x839, 0x836],
  hoverIcon: 0x64,
  selection: [0x42c, 0x42d, 0x42e],
  button: { normal: 0x450, hover: 0x451 },
  /** Plate behind the title of a window. */
  title: { picture: 0x505, x: 708, y: 29, font: 30, colour: 66 },
  /** Shown on pages below a tab's own: a picture of the key and the text 0x5f of the module. */
  back: { picture: 0x448, text: 0x5f, font: 24, gap: 6, hover: 0xffff6a00 },
  /** Table entries: chosen, not to be changed. */
  accent: 20, grayed: 21,
  /** "Settings \ Miscellaneous" above the list, as in the manual's picture of the engine with this font. */
  path: { x: 47, y: 172, height: 30, separator: ' \\ ' },
  easyIcons: { help: 0x83d, language: 0x832, defaults: 0x837, exit: 0x836, favorites: 0x834, search: 0x83c, flash: 0x833, memory: 0x83e, fan: 0x835, disk: 0x80b },
  corner: { art: 0x801, drive: 0x806 },
} as const;

/** Window states with a known use on this page. Their names are our reading, see docs/pack-gigabyte.md. */
export const STATE = { disabled: 1, active: 5, all: 6 } as const;

export const INFERRED = {
  tabState: { tag: 'inferred', rule: 'gigabyte-active-tab-is-state-5' },
  dialog: { tag: 'inferred', rule: 'gigabyte-dialog-look-not-read' },
  scrollBar: { tag: 'inferred', rule: 'gigabyte-scroll-bar-look-not-read' },
  path: { tag: 'inferred', rule: 'gigabyte-path-line-from-a-picture' },
  /** For an image whose panel form was not found. */
  panel: { tag: 'inferred', rule: 'gigabyte-information-panel-not-read' },
} as const satisfies Record<string, Origin>;

/** From the key list in the image ("F1 :Help, F2 :Classic Mode, ... F10 ..."). */
export const KEY_MAP: SetupKeyMap = {
  ArrowUp: 'up', ArrowDown: 'down', ArrowLeft: 'tab-previous', ArrowRight: 'tab-next',
  PageUp: 'page-up', PageDown: 'page-down', Home: 'home', End: 'end',
  Enter: 'select', Tab: 'next-field', Escape: 'back', '+': 'increase', '-': 'decrease',
  F1: 'help', F5: 'previous-values', F7: 'optimized-defaults', F10: 'save-exit', F12: 'screenshot',
};

/** Functions the board has and this pack does not draw. */
export const NOT_DRAWN: Record<string, string> = {
  F2: 'Easy Mode', F3: 'Save Profile', F4: 'Load Profile', F6: 'Smart Fan 6', F8: 'Q-Flash', F9: 'System Information', Insert: 'Favorites',
};

export const notDrawn = (name: string): HostRequest => ({ type: 'blocked-function', name, reason: 'not-drawn' });
