import type { LayoutPage, LayoutStyle } from '@aptio/contracts';

/**
 * Property numbers of the widget toolkit, in the numbering of 2014 to 2024 images. Evidence for
 * each one is in docs/assets-asus.md and docs/pack-asus.md. Newer images moved some numbers:
 * named records are matched by name, the others with `commonNumber`.
 *
 * Colours and pictures come in arrays of states: normal, focus, disabled, hover, focus and hover.
 */
export const P = {
  x: 0x12d, y: 0x12e, width: 0x12f, height: 0x130,
  colour: 0x131, background: 0x132, font: 0x135, fontSize: 0x136, align: 0x138,
  colourFocus: 0x13a, colourDisabled: 0x13b, colourHover: 0x13c, colourFocusHover: 0x13d,
  contentX: 0x142, contentY: 0x143, alignVertical: 0x148, autoHeight: 0x14a, innerPad: 0x14d,
  backgroundFocus: 0x150, backgroundHover: 0x151, backgroundFocusHover: 0x152, backgroundDisabled: 0x153, opacity: 0x149,
  paddingLeft: 0x156, paddingTop: 0x157, gapX: 0x158, gapY: 0x159, childGap: 0x15b,
  autoWidth: 0x15d, iconRoom: 0x15e, maxWidth: 0x15f, iconSide: 0x160,
  picturePack: 0x16f, picture: 0x174, pictureFocus: 0x175, pictureHover: 0x177, pictureFocusHover: 0x178,
  pictureFile: 0x139, pictureFileFocus: 0x144, pictureFileHover: 0x146, pictureFileFocusHover: 0x147,
  icon: 0x17e, iconFocus: 0x17f, iconHover: 0x180, iconFocusHover: 0x181, iconDisabled: 0x182, tabButton: 0x188,
  minHeight: 0x192, barAlign: 0x197,
  /** Second box inside a control: border and fill, each in the five states. */
  fieldBorder: 0x3e8, fieldBorderFocus: 0x3e9, fieldBorderDisabled: 0x3ea, fieldBorderHover: 0x3eb, fieldBorderFocusHover: 0x3ec,
  fieldFill: 0x3ed, fieldFillFocus: 0x3ee, fieldFillDisabled: 0x3ef, fieldFillHover: 0x3f0, fieldFillFocusHover: 0x3f1,
  /** Entries of an open list: text and background, normal, focused, under the pointer. */
  entryColour: 0x3f8, entryBackground: 0x3f9, entryColourFocus: 0x3fa, entryBackgroundFocus: 0x3fb,
  entryColourHover: 0x3fc, entryBackgroundHover: 0x3fd,
  arrowGap: 0x200, arrowWidth: 0x201,
  /** Newest images: the arrow of a drop-down has pictures of its own, and a tab is as wide as its text and `contentX`. */
  arrowPicture: 0x421, arrowPictureFocus: 0x422, arrowPictureHover: 0x423, arrowPictureFocusHover: 0x424, arrowPictureDisabled: 0x425,
  textWidth: 0x1a7,
  /** Two-way switch: five states, each with one picture for either position. */
  switchPicture1: 0x225, switchPicture2: 0x226, switchPicture3: 0x227, switchPicture4: 0x228, switchPicture5: 0x229,
  switchPicture6: 0x22a, switchPicture7: 0x22b, switchPicture8: 0x22c, switchPicture9: 0x22d, switchPicture10: 0x22e,
} as const;

/** The extractor's names are the keys above. */
const NAMES = new Map<string, number>(Object.entries(P));

/** Numbers of MSI's toolkit without a counterpart, kept apart from the common ones. All read from use, not from code names. */
export const M = {
  opacity: 0x10147, innerPad: 0x1014b, innerPadY: 0x1015a, pictureActive: 0x1015b, colourActive: 0x1015c, backgroundActive: 0x1015d,
  iconFile: 0x1017f, checkedFile: 0x10191, uncheckedFile: 0x10192, scrollWidth: 0x101c2, scrollColour: 0x101d6,
  popupBorderWidth: 0x102ad, popupBorder: 0x102ae, scrollMargin: 0x102af, overlayFocus: 0x102b1, overlayHover: 0x102b2, oneLine: 0x102b6,
  popupWidth: 0x10339, popupGap: 0x1033a, popupColour: 0x10346, popupColourFocus: 0x10347,
  iconX: 0x1034f, iconY: 0x10350, iconWidth: 0x10351, iconHeight: 0x10352,
} as const;

/** 'm': MSI. Its extractor names what has a counterpart; everything else keeps its own number. */
export type Numbering = 'a' | 'b' | 'm';

/** 'b' stores the picture pack under 0x173, 'a' under 0x16F. */
export function numberingOf(pages: readonly LayoutPage[]): Numbering {
  for (const p of pages) {
    for (const n of p.nodes) {
      const s = n.styles.find((x) => x.name === 'picturePack' || (x.property === P.picturePack && typeof x.value === 'string'));
      if (s) return s.property === P.picturePack ? 'a' : 'b';
    }
  }
  return 'a';
}

/** The 'a' number of a record without a name. Numbers that exist only in 'b' give null. */
export function commonNumber(p: number, numbering: Numbering): number | null {
  if (numbering === 'm') return 0x10000 + p;
  if (numbering === 'a' || p <= 0x152 || p >= 0x23d) return p;
  if (p === 0x153 || p === 0x155 || p === 0x15e || p === 0x162 || p === 0x202) return null;
  if (p === 0x154) return 0x153;
  if (p <= 0x15d) return p - 2;
  if (p <= 0x161) return p - 3;
  if (p <= 0x19d) return p - 4;
  return p <= 0x201 ? p : p - 1;
}

const MAX_PIXEL = 8192;

/** One style list, last value wins. */
export class Style {
  readonly #values = new Map<number, number | string>();
  readonly id: number;

  constructor(list: readonly LayoutStyle[], id = list[0]?.style ?? 0, numbering: Numbering = 'a') {
    this.id = id;
    for (const s of list) {
      const p = (s.name === undefined ? undefined : NAMES.get(s.name)) ?? commonNumber(s.property, numbering);
      if (p !== null) this.#values.set(p, s.value);
    }
  }

  has(property: number): boolean { return this.#values.has(property); }

  num(property: number): number | null {
    const v = this.#values.get(property);
    return typeof v === 'number' && Number.isFinite(v) ? v : null;
  }

  /** Pixel value. Small negatives may appear as 0xFFFF....; anything absurd is ignored. */
  px(property: number, fallback = 0): number {
    const v = this.num(property);
    if (v === null) return fallback;
    const n = v >= 0x80000000 ? v - 0x100000000 : v;
    return Math.abs(n) <= MAX_PIXEL ? n : fallback;
  }

  flag(property: number): boolean { return this.num(property) === 1; }

  /** GUID value, upper-case. */
  guid(property: number): string | null {
    const v = this.#values.get(property);
    return typeof v === 'string' ? v.toUpperCase() : null;
  }

  /** The value for a state of a colour or picture array, else the normal one. */
  state(normal: number, state: WidgetState): number | null {
    const at = STATE_SLOT[state];
    const own = at === null ? null : this.num(STATES.get(normal)?.[at] ?? normal);
    if (own !== null) return own;
    return state === 'focusHover' ? this.state(normal, 'focus') : this.num(normal);
  }
}

export type WidgetState = 'normal' | 'focus' | 'disabled' | 'hover' | 'focusHover';

const STATE_SLOT: Record<WidgetState, number | null> = { normal: null, focus: 0, disabled: 1, hover: 2, focusHover: 3 };

/** Numbers of the other states behind each normal value; null where the toolkit has none. */
const STATES = new Map<number, readonly (number | null)[]>([
  [P.colour, [P.colourFocus, P.colourDisabled, P.colourHover, P.colourFocusHover]],
  [P.background, [P.backgroundFocus, P.backgroundDisabled, P.backgroundHover, P.backgroundFocusHover]],
  [P.picture, [P.pictureFocus, null, P.pictureHover, P.pictureFocusHover]],
  [P.icon, [P.iconFocus, P.iconDisabled, P.iconHover, P.iconFocusHover]],
  [P.arrowPicture, [P.arrowPictureFocus, P.arrowPictureDisabled, P.arrowPictureHover, P.arrowPictureFocusHover]],
  [P.fieldBorder, [P.fieldBorderFocus, P.fieldBorderDisabled, P.fieldBorderHover, P.fieldBorderFocusHover]],
  [P.fieldFill, [P.fieldFillFocus, P.fieldFillDisabled, P.fieldFillHover, P.fieldFillFocusHover]],
  [P.entryColour, [P.entryColourFocus, null, P.entryColourHover, null]],
  [P.entryBackground, [P.entryBackgroundFocus, null, P.entryBackgroundHover, null]],
]);

export const EMPTY_STYLE = new Style([]);
