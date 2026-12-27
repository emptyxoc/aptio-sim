import type { InterfaceResources, Origin } from '@aptio/contracts';

export const BACKGROUND = '68BA3E2A-9992-47E6-A087-1C2CC9874CA5';

/** First part of the GUID of each picture file; the same in every board from Z68 to Z87 and FM1 to FM2+. */
export const PICTURE = {
  background: '68BA3E2A', strip: 'EBEE1746', help: '4A7C6E15', clock: '112B7E7F', clockQ: 'E441659C', folder: '755B767F', tool: '4B9B5838', exit: '1605C0E2',
  back: 'A1193CFF', backHover: '263A3F34', fieldFocus: 'D4D47FB4', field: 'FA54910A', edit: '30C84F09',
  language: '442FA849', languageHover: 'FC9F38D5', sound: '7B46002D', up: '6D38FFB8', down: '2B5AFB9C', qr: '94BE4A0E', motto: 'E10DFFD9',
} as const;

/** Three pictures for each menu: at rest, under the mouse, open. Found by the menu's English name. */
export const TABS: { name: RegExp; pictures: [string, string, string] }[] = [
  { name: /^main$/i, pictures: ['8FD5FDAD', '7ECEE4C9', 'C8ED428D'] },
  { name: /^(oc tweaker|oc mode|overclocking)$/i, pictures: ['02088838', 'ADAF7A80', '8EED6A07'] },
  { name: /^advanced$/i, pictures: ['25E0269E', '9EA6488D', '8AEE67F9'] },
  { name: /^tools?$/i, pictures: ['B43E0D50', 'F3BC9F38', 'C092428C'] },
  { name: /^h\/?w monitor$/i, pictures: ['5F4DCDEE', 'ED3F50E2', '8FAFC880'] },
  { name: /^boot$/i, pictures: ['CC749EF1', '707A6E13', '71838A96'] },
  { name: /^security$/i, pictures: ['4B708A74', 'A969CE58', 'C53E0A77'] },
  { name: /^(save & )?exit$/i, pictures: ['BC88CB4C', '1F726773', '71E842D3'] },
];

/** Measured on the screens in ASRock's manuals (H61M-HVS, FM2A88X Pro+, H81M-HDS, Q1900M, Z87 Extreme4), 1024x768. */
export const LIST = {
  x: 24, top: 194, bottom: 707, bar: { width: 448, height: 27 }, line: 19, item: 31, value: 396,
  field: { x: 504, width: 170, height: 28 }, scroll: { x: 679, y: 204, width: 17, height: 503 },
} as const;

export const COLOUR = {
  white: 0xffffffff, grayed: 0xff8c8c8c, black: 0xff000000,
  /** Text of the focused row, and the frame, track and thumb of the scroll bar: constants in AMITSE. */
  focusText: 0xfffffaf7, scrollFrame: 0xff232122, scrollTrack: 0xff313131, scrollThumb: 0xff5a5a5a,
} as const;

export const INFERRED = {
  dialog: { tag: 'inferred', rule: 'asrock-dialog-look-not-read' },
  auto: { tag: 'inferred', rule: 'asrock-zero-is-auto' },
  scroll: { tag: 'inferred', rule: 'asrock-old-scroll-bar-measured' },
} as const satisfies Record<string, Origin>;

export interface Metrics {
  /** The blue design up to 2012 (tiles of 96 pixels); after it the dark one. */
  blue: boolean;
  tabs: { step: number; label: number; labelTop: number; top: number; stripTop: number };
  focusBar: number;
  back: { x: number; y: number };
  help: { x: number; y: number; textX: number; textTop: number; titleTop: number; colour: number };
  qr: { x: number; y: number };
  sound: { x: number; y: number } | null;
}

export function metrics(resources: InterfaceResources, tile: number, tabs: number): Metrics {
  const read = new Map(resources.geometry.filter((g) => g.widget === 'asrock-old').map((g) => [String(g.property), g.value]));
  const n = (name: string, other: number): number => read.get(name) ?? other;
  const blue = tile < 110;
  const help = blue ? { x: n('help.x', 704), y: n('help.y', 162) } : { x: n('help.x', 713), y: n('help.y', 231) };
  // The two numbers of the QR code come in either order: x is the larger one.
  const [a, b] = [n('qr.a', 932), n('qr.b', 604)];
  return {
    blue,
    tabs: blue
      ? { step: 116, label: 96, labelTop: 131, top: 52, stripTop: 102 }
      // 119 pixels wide on Bay Trail, where seven tabs share the room of eight.
      : { step: tile > 117 && tabs < 8 ? 138 : 118, label: tile, labelTop: 141, top: 54, stripTop: 76 },
    focusBar: (0xff000000 | n('focusBar', blue ? 0x565fff : 0x6a5d33)) >>> 0,
    back: { x: n('back.x', 16), y: n('back.y', blue ? 151 : 161) },
    help: { ...help, textX: blue ? 712 : 720, textTop: blue ? 254 : 239, titleTop: blue ? 194 : 187, colour: blue ? COLOUR.black : COLOUR.white },
    qr: a > b ? { x: a, y: b } : { x: b, y: a },
    sound: read.has('sound.x') ? { x: n('sound.x', 0), y: n('sound.y', 0) } : null,
  };
}
