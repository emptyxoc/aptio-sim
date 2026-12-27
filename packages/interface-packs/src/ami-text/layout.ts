import type { Origin, Size } from '@aptio/contracts';
import { rgb } from '@aptio/renderer';

/**
 * Character cells of the stock setup screen, counted from 0.
 *
 * Sources:
 * - 'mb10': 53 pictures of a GIGABYTE MB10-DS1 (BIOS F06, 100x31 on 800x600) in its public manual,
 *   embedded without scaling. Every position of the 100x31 layout is read from them.
 * - 'acromag': public "Aptio Haswell BIOS User Manual 1026D" by Acromag, terminal pictures with
 *   80x24 characters (Aptio 2.15 and 2.16). The board's own 80x25 mode was not seen, so the
 *   80x25 rows are derived from it.
 */
export interface TextLayout {
  id: string;
  columns: number;
  rows: number;
  titleRow: number;
  tabRow: number;
  firstTabColumn: number;
  /** Frame lines. */
  topRow: number;
  bottomRow: number;
  middleColumn: number;
  /** Item list: rows, and the columns of arrow, prompt, value and scroll bar. */
  listFirst: number;
  listLast: number;
  arrowColumn: number;
  promptColumn: number;
  valueColumn: number;
  scrollColumn: number;
  valueWidth: number;
  /** A value wider than its column: end with '...', or continue on the next row. */
  valueOverflow: 'ellipsis' | 'wrap';
  /** Help text: first column and usable width, separator row, first row of the key legend. */
  helpColumn: number;
  helpWidth: number;
  separatorRow: number;
  legendRow: number;
  versionRow: number;
  origin: Origin;
}

export const LAYOUT_100X31: TextLayout = {
  id: '100x31', columns: 100, rows: 31,
  titleRow: 0, tabRow: 1, firstTabColumn: 3, topRow: 2, bottomRow: 29, middleColumn: 70,
  listFirst: 3, listLast: 27, arrowColumn: 1, promptColumn: 3, valueColumn: 40, scrollColumn: 69,
  valueWidth: 28, valueOverflow: 'ellipsis',
  helpColumn: 71, helpWidth: 27, separatorRow: 15, legendRow: 16, versionRow: 30,
  origin: { tag: 'measured', rule: 'mb10' },
};

export const LAYOUT_80X25: TextLayout = {
  id: '80x25', columns: 80, rows: 25,
  titleRow: 0, tabRow: 1, firstTabColumn: 3, topRow: 2, bottomRow: 23, middleColumn: 53,
  listFirst: 3, listLast: 22, arrowColumn: 1, promptColumn: 3, valueColumn: 27, scrollColumn: 52,
  valueWidth: 25, valueOverflow: 'wrap',
  helpColumn: 54, helpWidth: 24, separatorRow: 13, legendRow: 14, versionRow: 24,
  origin: { tag: 'inferred', rule: '80x25-from-acromag-80x24' },
};

export const CELL_WIDTH = 8;
export const CELL_HEIGHT = 19;

/** 100x31 when it fits, else 80x25, centred like the UEFI graphics console: half the rest, rounded down. */
export function chooseLayout(size: Size): { layout: TextLayout; x: number; y: number } {
  const layout = size.width >= 800 && size.height >= 31 * CELL_HEIGHT ? LAYOUT_100X31 : LAYOUT_80X25;
  return {
    layout,
    x: Math.max(0, (size.width - layout.columns * CELL_WIDTH) >> 1),
    y: Math.max(0, (size.height - layout.rows * CELL_HEIGHT) >> 1),
  };
}

/** Colours of the UEFI text console (EDK II GraphicsConsole). All but dark gray are confirmed by 'mb10'. */
export const EFI = {
  black: rgb(0x000000), blue: rgb(0x000098), darkGray: rgb(0x303030), lightGray: rgb(0x989898), white: rgb(0xffffff),
} as const;

export const COLOURS = {
  bar: EFI.blue, title: EFI.white, tab: EFI.lightGray, activeTab: EFI.blue, activeTabBack: EFI.lightGray,
  panel: EFI.lightGray, frame: EFI.blue, text: EFI.black, item: EFI.blue, focus: EFI.white,
  // 11 grayed rows on 4 pages of 'mb10' are as black as the static text.
  grayed: EFI.black,
  help: EFI.blue, field: EFI.blue, fieldText: EFI.white,
  popup: EFI.blue, popupText: EFI.white, popupFocus: EFI.blue, popupFocusBack: EFI.lightGray, popupGrayed: EFI.lightGray,
};

/** No picture of a popup was found: its look follows the title bar and is a guess. */
export const POPUP_ORIGIN: Origin = { tag: 'inferred', rule: 'ami-text-popup-look' };
