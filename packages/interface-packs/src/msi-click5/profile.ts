import type { InterfaceResources, Origin, Rect } from '@aptio/contracts';

/** Picture files of the interface. The numbers inside a file start at 1. */
export const FILE = {
  interface: '374CC63D', speed: '752A8852', clock: 'BD2B2443', board: 'A91052B5', letters: 'AA0B2C5B',
} as const;
const FONT = 'D83EC4A4';

/** Written by interface-assets/src/msi/click5.ts. */
const MAIN = 'click5-main';
const BAR = 'click5-bar';
const INFO = 'click5-info';
const THEME = 'click5-theme';
export const ICONS = 'msi-boot-icons';
/** Written by interface-assets/src/msi/index.ts: the number of each picture, by pack and offset. */
const NUMBERS = 'msi-numbers';
const CLICK2_FILES = 'click2-files';

export type State = 0 | 1 | 2 | 3;
/** Pictures: normal, pointer over it, not available, switched on. `kind` 2 is not shown; 1 is on. */
export interface Part { index: number; rect: Rect; kind: number; pictures: number[]; origin: Origin }
export interface InfoLine { x: number; y: number; width: number; text: number; origin: Origin }

export interface Design {
  /** 5; 4 for the series before it (Z87): a header of 224 lines and the setup's own 8x19 font; 2 for Click BIOS II (Z77), one picture for the whole page. */
  generation: 2 | 4 | 5;
  /** 1: buttons on the left, speeds in the middle. 3: speeds on the left, CPU and memory profile buttons below. */
  header: number;
  main: Part[];
  bar: Part[];
  info: InfoLine[];
  colours: { accent: number; bar: number; arrow: number };
  /** TrueType font. Null in Click BIOS 4 and the first boards of Click BIOS 5 (X99): the setup's own font. */
  font: string | null;
  picture(file: string, number: number): string | null;
  /** Picture numbers of the help column and of the tabs HELP and INFO above it, found by size: they differ by series. */
  help: { panel: number; tabs: [number, number] | null };
  origin: Origin;
}

/** Null unless the image has the tables, the font and the picture files. */
export function readDesign(resources: InterfaceResources): Design | null {
  const records = (widget: string): Map<number, Map<string, number>> & { origins?: Map<number, Origin> } => {
    const out: Map<number, Map<string, number>> & { origins?: Map<number, Origin> } = new Map();
    out.origins = new Map();
    for (const g of resources.geometry) {
      if (g.widget !== widget || typeof g.property !== 'string') continue;
      const [i, name] = g.property.split(':');
      if (name === undefined) continue;
      const at = Number(i);
      if (!out.has(at)) { out.set(at, new Map()); out.origins.set(at, g.origin); }
      out.get(at)!.set(name, g.value);
    }
    return out;
  };
  const parts = (widget: string): Part[] => {
    const all = records(widget);
    return [...all].map(([index, r]) => ({
      index, kind: r.get('kind') ?? 2,
      rect: { x: r.get('x') ?? 0, y: r.get('y') ?? 0, width: r.get('w') ?? 0, height: r.get('h') ?? 0 },
      pictures: [0, 1, 2, 3].map((k) => r.get(`p${k}`) ?? 0), origin: all.origins!.get(index)!,
    }));
  };
  const main = parts(MAIN);
  const header = resources.geometry.find((g) => g.widget === MAIN && g.property === 'header');
  const font = resources.fonts.find((f) => f.kind === 'truetype' && f.origin.moduleGuid?.startsWith(FONT)) ?? resources.fonts.find((f) => f.kind === 'truetype');
  // B450 Tomahawk Max holds two whole setups. The first of each file belongs to the first setup browser.
  const numbers = new Map(resources.geometry.filter((g) => g.widget === NUMBERS).map((g) => [g.property, g.value]));
  const files = new Map<string, Map<number, string>>();
  const packs = new Map<string, string>();
  for (const p of resources.pictures) {
    const file = p.origin.moduleGuid?.slice(0, 8) ?? '';
    if (!packs.has(file)) { packs.set(file, p.packId); files.set(file, new Map()); }
    if (packs.get(file) === p.packId || p.packId.replace(/#0:.*/, '') === packs.get(file)!.replace(/#0:.*/, '')) {
      const own = files.get(file)!;
      own.set(numbers.get(`${p.packId}@${p.origin.offset}`) ?? own.size + 1, p.id);
    }
  }
  // Click BIOS II: each picture is a file; the reader numbered them.
  const single = resources.geometry.filter((g) => g.widget === CLICK2_FILES);
  if (single.length) files.set(FILE.interface, new Map(single.flatMap((g) => {
    const own = resources.pictures.find((p) => p.origin.moduleGuid === g.property);
    return own ? [[g.value, own.id] as const] : [];
  })));
  const picture = (file: string, number: number): string | null => files.get(file)?.get(number) ?? null;
  const generation = single.length ? 2 : main.some((w) => w.rect.width === 212 && w.rect.height === 178) ? 4 : 5;
  if (main.filter((w) => isTile(w.rect)).length < 6 || !header || !picture(FILE.interface, header.value)) return null;
  const sized = (test: (p: { width: number; height: number }) => boolean): number[] => {
    const byId = new Map(resources.pictures.map((p) => [p.id, p]));
    return [...files.get(FILE.interface) ?? []].filter(([, id]) => { const p = byId.get(id); return p !== undefined && test(p); }).map(([n]) => n).sort((a, b) => a - b);
  };
  // Three states of HELP, then three of INFO. The help column stands behind them, or alone in the first boards of Click BIOS 4.
  const tabs = sized((p) => p.width === 101 && p.height === 19);
  const panel = sized((p) => p.width >= 210 && p.width <= 212 && p.height > 500).at(-1) ?? 0;
  const colour = (name: string, other: number): number => resources.colours.find((c) => c.widget === THEME && c.property === name)?.argb ?? other;
  const info = records(INFO);
  return {
    generation, header: header.value, main, bar: parts(BAR), font: generation === 5 ? font?.id ?? null : null, picture, origin: header.origin,
    info: [...info].map(([i, r]) => ({ x: r.get('x') ?? 0, y: r.get('y') ?? 0, width: r.get('w') ?? 0, text: r.get('text') ?? 0, origin: info.origins!.get(i)! })),
    help: { panel, tabs: tabs.length >= 6 ? [tabs[0]!, tabs[3]!] : null },
    colours: { accent: colour('CmTriBufDot', 0xffff0b00), bar: colour('RowsColorSelect', 0xff4b0d0e), arrow: colour('BootDeviceTri', 0xff878787) },
  };
}

/** The tiles, by size, in the order of the table. The first four open these menus. */
export const isTile = (r: Rect): boolean => r.width >= 210 && r.width <= 212 && r.height >= 161 && r.height <= 178;
export const TILE_MENUS = [/^settings$/i, /^overclocking$/i, /^m-flash$/i, /^oc profiles?$/i] as const;
/** Click BIOS II has other tiles, by the words on their pictures. Browser and Utilities open programs, not menus. */
export const TILE_MENUS2 = [/^settings$/i, /^overclocking$/i, /^green power$/i, null, null, /^security$/i] as const;
export const TILE_NAMES2 = ['Settings', 'OC', 'ECO', 'Browser', 'Utilities', 'Security'] as const;
export const TILE_NAMES = ['Settings', 'OC', 'M-Flash', 'OC Profile', 'Hardware Monitor', ''] as const;

/**
 * Not read from the image: measured in pictures of a MAG Z790 Tomahawk WiFi DDR4 (1.22), which are JPEG files.
 * Speeds and clock are numbers in the code that draws them (Z490 at 4C1A7h, B450 at 4B055h and 4676Fh).
 */
const CLICK5: Layout = {
  size: 14, line: 19, ascent: 14,
  list: { x: 264, end: 761, top: 308, rows: 23, value: 602, indent: 16, text: 540 },
  path: { x: 230, baseline: 282 },
  help: { x: 832, baseline: 320, width: 154, rows: 17 },
  legend: { x: 832, baseline: 681 },
  panel: { x: 814, y: 253 },
  /** HELP and INFO above the help text. */
  tabs: [{ x: 818, y: 256 }, { x: 919, y: 256 }],
  scroll: { x: 789, width: 13, top: 318, bottom: 752, start: 336, length: 404, from: 308, to: 768, well: null },
  page: null, info: 12, dates: 602, plain: 159,
  board: { x: 221, y: 257 },
  clock: { x: 34, y: 44 },
  speed: { 1: { x: 510, cpu: 49, ddr: 75 }, 2: { x: 510, cpu: 49, ddr: 75 }, 3: { x: 184, cpu: 74, ddr: 101 } },
  boot: { step: 51, wide: 127 },
};

/** Click BIOS 4, measured in F12 screenshots of a Z87-G45 Gaming (1.0), which are JPEG files. */
const CLICK4: Layout = {
  size: 19, line: 19, ascent: 15,
  list: { x: 264, end: 761, top: 270, rows: 25, value: 589, indent: 16, text: 540 },
  path: null,
  help: { x: 832, baseline: 266, width: 156, rows: 20 },
  legend: { x: 832, baseline: 684 },
  panel: { x: 812, y: 224 },
  // Not in the first boards (Z87). Later ones have the pictures; the place is taken over from Click BIOS 5.
  tabs: [{ x: 816, y: 227 }, { x: 917, y: 227 }],
  scroll: { x: 789, width: 13, top: 288, bottom: 751, start: 306, length: 428, from: 226, to: 764, well: { x: 788, y: 276, width: 15, height: 487 } },
  page: { x: 221, y: 226, width: 583, height: 538 }, info: 15, dates: 576, plain: 155,
  board: { x: 221, y: 226 },
  clock: { x: 346, y: 57 },
  speed: {},
  boot: { step: 47, wide: 0 },
};

/**
 * Click BIOS II. The header, its texts and the tiles stand in the image; the page picture has the grey field at y 287.
 * No picture of a real screen was compared: inside the page, the places of Click BIOS 4 are used, 59 lines lower like the tiles.
 */
const DOWN = 59;
const CLICK2: Layout = {
  ...CLICK4,
  list: { ...CLICK4.list, top: CLICK4.list.top + DOWN, rows: 22 },
  help: { ...CLICK4.help, baseline: CLICK4.help.baseline + DOWN, rows: 17 },
  tabs: [],
  scroll: { ...CLICK4.scroll, top: 347, start: 365, length: 369, from: 287, to: 762, well: { x: 788, y: 335, width: 15, height: 427 } },
  page: null,
  board: { x: 221, y: 287 },
  boot: { step: 51, wide: 0 },
};

export interface Layout {
  size: number; line: number; ascent: number;
  list: { x: number; end: number; top: number; rows: number; value: number; indent: number; text: number };
  path: { x: number; baseline: number } | null;
  help: { x: number; baseline: number; width: number; rows: number };
  legend: { x: number; baseline: number };
  panel: { x: number; y: number };
  tabs: { x: number; y: number }[];
  scroll: { x: number; width: number; top: number; bottom: number; start: number; length: number; from: number; to: number; well: Rect | null };
  page: Rect | null;
  /** From the top of a header line to its baseline; x of dates; room for a value without brackets. */
  info: number; dates: number; plain: number;
  board: { x: number; y: number };
  clock: { x: number; y: number };
  speed: Record<number, { x: number; cpu: number; ddr: number }>;
  boot: { step: number; wide: number };
}
export const layoutOf = (d: Design): Layout => (d.generation === 2 ? CLICK2 : d.generation === 4 ? CLICK4 : CLICK5);

/** The sign ℃ as the screenshots show it, for a setup font that lacks it. */
export const DEGREE = ['  ###', '#####   ########', '##   ## #########', '##   ####', '##   ####', ' ##### ##', '  ###  ##', ...Array<string>(5).fill('       ##'), '       #########', '        ########'] as const;

/** Digits of Click BIOS 4: x of each, width, height, line width. */
export const DIGITS4 = {
  clock: { at: [346, 394, 466, 514], y: 57, width: 35, height: 38, line: 5, colon: { x: 444, y: [68, 90] } },
  cpu: { at: [187, 218, 249], y: 143, width: 25, height: 31, line: 5, unit: { x: 279, y: 143 } },
  system: { at: [211, 234, 257], y: 188, width: 17, height: 19, line: 3, unit: { x: 279, y: 187 } },
  ghost: 0x30ffffff, name: { x: 20, y: 59, space: 8 },
} as const;

export const PAGE4 = 0xff131313;
export const YELLOW = 0xffffff00;

export const GREY = { dim: 0xff8c8c8c, info: 0xffa0a0a0, help: 0xffb4b4b4, line: 0xff3c3c3c, title: 0xffb2b2b2 } as const;

export const INFERRED = {
  dialog: { tag: 'inferred', rule: 'click5-dialog-by-picture' },
  auto: { tag: 'inferred', rule: 'click5-zero-is-auto' },
  home: { tag: 'inferred', rule: 'click5-start-page' },
  mode: { tag: 'inferred', rule: 'click2-standard-mode-at-start' },
  boot: { tag: 'inferred', rule: 'boot-icon-by-name' },
  version: { tag: 'inferred', rule: 'click4-version-from-board-number' },
} as const satisfies Record<string, Origin>;

/** Icon numbers: normal, and lit when the device is there. Marks: "USB", "U" for UEFI, both. */
export const BOOT_ICONS: readonly [RegExp, number, boolean][] = [
  [/USB.*(CD|DVD)/i, 1, true], [/USB.*floppy/i, 3, true], [/USB.*hard/i, 5, true], [/USB/i, 9, false],
  [/CD|DVD/i, 1, false], [/network|PXE|LAN/i, 11, false], [/hard|NVMe|SSD/i, 5, false],
];
