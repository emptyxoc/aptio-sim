import type { Origin, Warning } from './origin.ts';

/** Everything the interface is drawn with. Bytes stay in typed arrays, never base64. */
export interface InterfaceResources {
  packs: PicturePack[];
  pictures: PictureRef[];
  fonts: FontRef[];
  colours: ColourRecord[];
  geometry: GeometryRecord[];
  /** Widget trees, when the interface stores its layout as data (ASUS from 2014 on). */
  layouts?: LayoutPage[];
  themes: ThemeInfo[];
  warnings: Warning[];
}

/** One page table of the interface module: a flat node list, parents by index. */
export interface LayoutPage {
  /** Stable within the image, e.g. `${moduleGuid}@${offset}`. */
  id: string;
  /** Known or guessed role ('advanced', 'ez', 'dialog'); omit when unknown. */
  role?: string;
  /** Resolution the page was laid out for, when the data says so. */
  native?: { width: number; height: number };
  nodes: LayoutNode[];
  origin: Origin;
}

export interface LayoutNode {
  /** Position in `LayoutPage.nodes`. */
  index: number;
  parentIndex: number | null;
  widgetClass: number | string;
  widgetId: number;
  styleId?: number;
  stringId?: number;
  /** Raw handler reference. Recorded only, never called. */
  handler?: number;
  styles: LayoutStyle[];
  origin: Origin;
}

export interface LayoutStyle {
  /** State or style selector as stored (normal, focus, disabled, theme, ...). */
  style: number;
  property: number;
  /** Meaning of `property`, only when known. */
  name?: 'x' | 'y' | 'width' | 'height' | 'colour' | 'background' | 'font' | 'fontSize' | 'picture' | 'align' | 'visible' | string;
  /** 'proven' = confirmed by code reading or a capture; 'inferred' = from value ranges. */
  nameStatus?: 'proven' | 'inferred';
  /** Decoded value; `raw` always keeps the stored bytes. */
  value: number | string;
  raw: Uint8Array;
}

export const EMPTY_RESOURCES: InterfaceResources = {
  packs: [], pictures: [], fonts: [], colours: [], geometry: [], themes: [], warnings: [],
};

export type PictureFormat = 'png' | 'jpeg' | 'bmp' | 'gif' | 'tga' | 'rgba' | 'vendor';

export interface PicturePack {
  id: string;
  /** Unpacker that read it: 'asus-*', 'gigabyte-*', 'msi-*', 'asrock-*', 'plain'. */
  type: string;
  count: number;
  origin: Origin;
  /** Free-form header fields kept for the reverse-engineering overlay. */
  meta?: Record<string, number | string>;
}

export interface PictureRef {
  /** `${packId}:${index}`. The original index is kept, because layouts refer to it. */
  id: string;
  packId: string;
  index: number;
  name?: string;
  format: PictureFormat;
  width: number;
  height: number;
  bytes: Uint8Array;
  origin: Origin;
}

export interface FontRef {
  id: string;
  /** 'gigabyte-font': letters as squares of 8-bit coverage (interface-assets, gigabyte/sheets.ts). */
  kind: 'truetype' | 'opentype' | 'uefi-simple' | 'uefi-font' | 'glyph-pictures' | 'gigabyte-font';
  family?: string;
  style?: string;
  pixelHeight?: number;
  bytes: Uint8Array;
  origin: Origin;
}

/** Colour as stored by the vendor: widget, property, value. */
export interface ColourRecord {
  theme?: string;
  widget: string | number;
  property: string | number;
  /** 0xAARRGGBB */
  argb: number;
  origin: Origin;
}

/** Position or size records, if the interface stores them as data (open question of phase 0). */
export interface GeometryRecord {
  page?: string;
  widget: string | number;
  property: string | number;
  value: number;
  /** For the few records that carry a text; `value` is 0 then. */
  text?: string;
  origin: Origin;
}

export interface ThemeInfo {
  id: string;
  label: string;
  origin: Origin;
}
