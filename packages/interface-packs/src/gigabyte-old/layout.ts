import type { Rect } from '@aptio/contracts';

/**
 * The Advanced Mode pages of Gigabyte's setups before "UC BIOS 2.0". Every number was read from the page code of
 * CoolGUIDxe (docs/pack-gigabyte-old.md names the functions); rows, columns and the row font come from the image
 * itself. Pictures are named by the number the code asks for, without the leading 0x50000.
 */
export type Look = 'uc' | 'classic' | 'edge';

/** Three pictures side by side: left end, stretched middle, right end. */
export type Strip = readonly [number, number, number];
/** Frame of nine pictures, row by row. */
export type Frame = readonly [number, number, number, number, number, number, number, number, number];

export interface BottomButton {
  id: string;
  rect: Rect;
  /** A fixed text of the module, or the number of a string of the main menus. */
  text: string | number | RegExp;
  suffix: string;
  key: string;
  icon?: number;
}

export interface OldLayout {
  look: Look;
  width: number;
  height: number;
  /** Colour the page is cleared with; black when absent. */
  paper?: number;
  /** Drawn first, in this order, stretched to the rectangle or cut by it (`natural`). */
  backdrop: readonly { picture: number; rect: Rect; natural?: boolean; /** Not behind the windows. */ page?: boolean }[];
  logo: { picture: number; rect: Rect | 'top' };
  /** The date ends 4 left of `x`, the time begins there; both start at the same height, centred in `height`. */
  clock: { x: number; height: number; date: number; time: number; gear?: number };
  tabs: {
    x: number; y: number; width: number; height: number;
    /** Distance of two tabs, or the room they share evenly. */
    step?: number; room?: number;
    font: number; normal: number; active: number; hover: number; text: number; activeText: number; hoverText: number;
    /** 'under': the picture is a line below the text; 'behind': it is the tab. */
    picture: 'under' | 'behind';
    /** By place, because the code picks them by the title's number. */
    icons?: readonly number[];
  };
  grid: { scaleX: number; scaleY: number; firstRow: number; rows: number; fallback: { left: number; top: number; columnWidth: number; rowHeight: number; font: number; columns: readonly number[] } };
  list: { rect: Rect; frame?: { rect: Rect; pictures: Frame }; stripes?: { odd: number; even: number } };
  /** From 8 left of the marker column, or from `left`. */
  highlight: { pictures: Strip; left?: number; right: number; raise: number };
  marker: number;
  colours: { /** White when absent. */ text?: number; selected: number; heading: number; grayed: number; extra: number; edit: number };
  /** Heads of the three value columns on the page with the memory timings. */
  heads?: { y: number; form: number; texts: readonly [string, string, string] };
  scroll: { rect: Rect; caps?: { colour: number; height: number }; track: number; thumb: number; inset: number; proven: boolean };
  help: { rect: Rect; font: number; colour?: number; box?: Frame };
  panel: {
    rect: Rect;
    /** The panel moves out of the screen until this much is left. */
    closed?: number;
    picture?: number;
    top: number; x: number; pairStep: number; width: number; rowStep: number; headStep: number;
    headFont: number; headColour: number; headY: number; labelFont: number; labelColour: number; labelY: number; valueFont: number; valueY: number; valueColour?: number;
    line: number;
  };
  buttons: { list: readonly BottomButton[]; font: number; picture: number; active: number; ends: number };
  back: { rect: Rect; picture: number; text: number | RegExp };
  /** `edge`: the glow around the frame, part of its pictures. */
  dialog: { frame: Frame; side: number; font: number; item: number; edge: number };
}

const at = (x: number, y: number, width: number, height: number): Rect => ({ x, y, width, height });
const ORANGE = 0xffff6a00;
const WHITE = 0xffffffff;

/** Z790 AORUS ELITE: designed for 1920 x 1080. */
export const UC: OldLayout = {
  look: 'uc', width: 1920, height: 1080,
  backdrop: [{ picture: 0x6500, rect: at(0, 0, 1920, 116) }, { picture: 0x6600, rect: at(0, 998, 1920, 82) },
    { picture: 0x1400, rect: at(876, 0, 400, 54), natural: true, page: true }, { picture: 0x0b00, rect: at(1249, 0, 400, 54), natural: true, page: true }],
  logo: { picture: 0x0900, rect: at(44, 24, 173, 41) },
  clock: { x: 1752, height: 88, date: 26, time: 52, gear: 0x4601 },
  tabs: {
    x: 40, y: 108, width: 280, height: 46, room: 1840, font: 24, normal: 0x1e02, active: 0x1f02, hover: 0x1f02,
    text: 0xffbfbfbf, activeText: WHITE, hoverText: WHITE, picture: 'behind', icons: [0x3406, 0x3806, 0x3b06, 0x3a06, 0x3906, 0x3606],
  },
  grid: { scaleX: 1, scaleY: 1, firstRow: 2, rows: 23, fallback: { left: 0, top: 18, columnWidth: 12, rowHeight: 31, font: 24, columns: [7, 9, 64, 83, 92, 101, 110, 119, 128, 137] } },
  list: { rect: at(56, 173, 1324, 713), stripes: { odd: 0xff0f0f0f, even: 0xff1f1f1f } },
  highlight: { pictures: [0x2c02, 0x2d02, 0x2e02], left: 48, right: 1380, raise: 2 },
  marker: 0x4105,
  colours: { selected: WHITE, heading: ORANGE, grayed: 0xff808080, extra: 0xff787878, edit: 0xff00ffff },
  heads: { y: 154, form: 10888, texts: ['JEDEC', 'CONA', 'CONB'] },
  scroll: { rect: at(1382, 173, 14, 713), track: 0xff303030, thumb: 0xffff6400, inset: 0, proven: false },
  help: { rect: at(45, 906, 1240, 144), font: 24 },
  panel: {
    rect: at(1400, 172, 580, 768), top: 40, x: 32, pairStep: 278, width: 270, rowStep: 70, headStep: 36,
    headFont: 28, headColour: 0xff9d9d9d, headY: 4, labelFont: 24, labelColour: 0xff787878, labelY: 4, valueFont: 24, valueY: 28, line: 0x0801,
  },
  buttons: {
    font: 20, picture: 0x5002, active: 0x5102, ends: 16,
    list: [
      { id: 'fan', rect: at(1300, 952, 164, 44), text: /^Smart Fan( \d)?$/, suffix: ' [F6]', key: 'F6', icon: 0x3506 },
      { id: 'flash', rect: at(1472, 952, 164, 44), text: 'Q-Flash', suffix: ' [F8]', key: 'F8', icon: 0x3306 },
      { id: 'help', rect: at(1644, 952, 164, 44), text: /^Help \(F1\)$/, suffix: '', key: 'F1', icon: 0x3d06 },
      { id: 'mode', rect: at(1814, 952, 66, 44), text: '', suffix: '', key: 'F2', icon: 0x3c06 },
    ],
  },
  back: { rect: at(0, 1028, 203, 53), picture: 0x4802, text: /^Back$/ },
  dialog: { frame: [0x2905, 0x2a05, 0x2b05, 0x2c05, 0x2d05, 0x2e05, 0x2f05, 0x3005, 0x3105], side: 51, font: 24, item: 31, edge: 0 },
};

/** TRX50 AERO D: the same pages in light colours, with the maker's name at the bottom right (page code of its CoolGUIDxe). */
export const AERO: OldLayout = {
  ...UC, paper: 0xffeeeeee,
  logo: { picture: 0x0900, rect: at(1748, 1046, 120, 16) },
  tabs: { ...UC.tabs, y: 102, text: WHITE },
  list: { ...UC.list, stripes: { odd: 0xffbfbfbf, even: 0xffb2b2b2 } },
  colours: { selected: WHITE, heading: 0xff14fadc, grayed: 0xff808080, extra: 0xff7d7878, edit: 0xff00ffc6 },
  scroll: { ...UC.scroll, track: 0xffd5d5d5, thumb: 0xff00ffc6 },
  help: { ...UC.help, colour: 0xff747474 },
  panel: { ...UC.panel, headColour: 0xff6a6a6a, labelColour: 0xff7d7878, valueColour: 0xff747474 },
};

/** Z490 AORUS ELITE: x in 1/1024 of the width, y in 1/576 of the height, rows and fonts in 1/768 of it. */
const wide = (v: number): number => Math.trunc((v * 1920) / 1024);
const tall = (v: number): number => Math.trunc((v * 1080) / 576);
const line = (v: number): number => Math.trunc((v * 1080) / 768);
export const part = (x: number, y: number, width: number, height: number): Rect => at(wide(x), tall(y), wide(width), tall(height));

const KEY = { width: wide(102) + 2, height: line(16) + 8 };
const keyAt = (n: number): Rect => at(wide(998) - (n + 1) * (KEY.width + 8), tall(531), KEY.width, KEY.height);

export const CLASSIC: OldLayout = {
  look: 'classic', width: 1920, height: 1080,
  backdrop: [{ picture: 0x0100, rect: at(0, 0, 1920, 1080) }, { picture: 0x0507, rect: part(341, 0, 308, 34), page: true }, { picture: 0x0803, rect: at(0, tall(480), wide(565), 1), page: true }],
  logo: { picture: 0x0900, rect: part(14, 9, 71, 74) },
  clock: { x: wide(928), height: tall(72), date: line(18), time: line(36), gear: 0x4603 },
  tabs: {
    x: wide(96), y: tall(74) - tall(48), width: wide(100), height: tall(48), step: wide(100) + 4 - 0, font: line(18),
    normal: 0x0b04, active: 0x0d04, hover: 0x0c04, text: ORANGE, activeText: 0xffffd800, hoverText: WHITE, picture: 'under',
  },
  grid: { scaleX: 1920 / 1024, scaleY: 1080 / 768, firstRow: 2, rows: 25, fallback: { left: 0, top: 18, columnWidth: 6, rowHeight: 20, font: 18, columns: [7, 9, 69, 86, 93, 100, 107, 114, 121, 128] } },
  list: { rect: at(wide(34), tall(101), wide(712), tall(376)) },
  highlight: { pictures: [0x2c04, 0x2d04, 0x2e04], right: wide(716), raise: 0 },
  marker: 0x1807,
  colours: { selected: ORANGE, heading: ORANGE, grayed: 0xffa0a0a0, extra: 0xffa0a0a0, edit: WHITE },
  heads: { y: line(98) + 18, form: 10613, texts: ['JEDEC', 'CHA', 'CHB'] },
  scroll: { rect: part(746, 101, 14, 376), caps: { colour: 0xff813001, height: tall(2) }, track: 0xff303030, thumb: 0xffff6100, inset: 8, proven: true },
  help: { rect: part(53, 483, 475, 76), font: line(18) },
  panel: {
    rect: part(756, 84, 268, 445), top: line(40), x: wide(32), pairStep: wide(123), width: wide(115), rowStep: line(50), headStep: line(32),
    headFont: line(24), headColour: 0xffffd800, headY: line(4), labelFont: line(18), labelColour: 0xffa0a0a0, labelY: line(4), valueFont: line(18), valueY: line(28), line: 0x0803,
  },
  buttons: {
    font: line(18), picture: 0x3c07, active: 0x3c07, ends: 0,
    list: [
      { id: 'flash', rect: keyAt(0), text: 'Q-Flash', suffix: ' (F8)', key: 'F8' },
      { id: 'fan', rect: keyAt(1), text: /^Smart Fan( \d)?$/, suffix: ' (F6)', key: 'F6' },
      { id: 'mode', rect: keyAt(2), text: /^Easy Mode$/, suffix: ' (F2)', key: 'F2' },
      { id: 'help', rect: keyAt(3), text: /^Help \(F1\)$/, suffix: '', key: 'F1' },
    ],
  },
  back: { rect: part(0, 548, 108, 28), picture: 0x4804, text: /^Back$/ },
  dialog: { frame: [0x2905, 0x2a05, 0x2b05, 0x2c05, 0x2d05, 0x2e05, 0x2f05, 0x3005, 0x3105], side: 51, font: line(18), item: line(22), edge: 16 },
};

/** Z170X-SOC FORCE: 1024 x 768; pictures are drawn for 576 lines, rows and fonts are not scaled at all. */
const edgeY = (v: number): number => Math.trunc((v * 768) / 576);
const edge = (x: number, y: number, width: number, height: number): Rect => at(x, edgeY(y), width, edgeY(height));

export const EDGE: OldLayout = {
  look: 'edge', width: 1024, height: 768,
  backdrop: [{ picture: 0x0100, rect: at(0, 0, 1024, 768) }, { picture: 0x0500, rect: edge(0, 506, 273, 70) }],
  logo: { picture: 0x0400, rect: 'top' },
  clock: { x: 928, height: edgeY(72), date: 18, time: 36 },
  tabs: {
    x: 64, y: edgeY(80) - edgeY(48), width: 100, height: edgeY(48), step: 104, font: 18,
    normal: 0x0b04, active: 0x0d04, hover: 0x0c04, text: ORANGE, activeText: 0xffffd800, hoverText: WHITE, picture: 'under',
  },
  grid: { scaleX: 1, scaleY: 1, firstRow: 2, rows: 24, fallback: { left: 0, top: 18, columnWidth: 8, rowHeight: 22, font: 18, columns: [7, 9, 69, 83, 93, 103, 116] } },
  list: { rect: at(48, 150, 900, 528), frame: { rect: edge(40, 98, 922, 450), pictures: [0x2907, 0x2a07, 0x2b07, 0x2c07, 0x2d07, 0x2e07, 0x2f07, 0x3007, 0x3107] } },
  highlight: { pictures: [0x2904, 0x2a04, 0x2b04], right: 945, raise: 0 },
  marker: 0x1807,
  colours: { selected: 0xffffd800, heading: ORANGE, grayed: 0xffa0a0a0, extra: WHITE, edit: 0xff00ffff },
  scroll: { rect: edge(962, 118, 12, 396), track: 0xff303030, thumb: 0xffff0000, inset: 4, proven: false },
  help: { rect: edge(700, 240, 250, 250), font: 18, box: [0x2907, 0x2a07, 0x2b07, 0x2c07, 0x2d07, 0x2e07, 0x2f07, 0x3007, 0x3107] },
  panel: {
    rect: edge(714, 84, 310, 445), closed: 26, picture: 0x1400, top: 40, x: 32, pairStep: 123, width: 115, rowStep: 50, headStep: 32,
    headFont: 24, headColour: 0xffffd800, headY: 4, labelFont: 18, labelColour: 0xffa0a0a0, labelY: 4, valueFont: 18, valueY: 28, line: 0x0803,
  },
  buttons: { font: 18, picture: 0x3c07, active: 0x3c07, ends: 0, list: [] },
  back: { rect: edge(40, 524, 209, 28), picture: 0x4804, text: 7526 },
  dialog: { frame: [0x2907, 0x2a07, 0x2b07, 0x2c07, 0x2d07, 0x2e07, 0x2f07, 0x3007, 0x3107], side: 24, font: 18, item: 22, edge: 0 },
};
