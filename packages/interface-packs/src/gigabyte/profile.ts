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

/** Window states with a known use on this page. Their names are our reading, see docs/pack-gigabyte.md. */
export const STATE = { disabled: 1, active: 5, all: 6 } as const;

export const INFERRED = {
  tabState: { tag: 'inferred', rule: 'gigabyte-active-tab-is-state-5' },
  dialog: { tag: 'inferred', rule: 'gigabyte-dialog-look-not-read' },
  scrollBar: { tag: 'inferred', rule: 'gigabyte-scroll-bar-look-not-read' },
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
