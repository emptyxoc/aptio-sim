/**
 * Property numbers of the style records. The storage type of every number was read from the
 * jump tables of the style applier in AMITSE (the only function that subtracts 0x12D and then
 * scales by screen width / 1024 or screen height / 768). See docs/assets-asus.md for the evidence.
 */
export type PropertyType =
  /** Signed, scaled with the horizontal factor. */
  | 'x'
  /** Signed, scaled with the vertical factor. */
  | 'y'
  /** Unsigned, scaled with the horizontal factor. */
  | 'w'
  /** Unsigned, scaled with the vertical factor. */
  | 'h'
  | 'u32' | 'u16' | 'i16' | 'u8' | 'guid' | 'ptr'
  /** Present in the data, but the applier skips it. */
  | 'ignored';

export interface PropertyInfo {
  name: string;
  status: 'proven' | 'inferred';
  /** 'colour' values are 0xAARRGGBB, 'picture' values are ordinals of the picture pack. */
  role?: 'geometry' | 'colour' | 'picture' | 'font';
}

/**
 * Two numberings exist. 'a': Maximus VII (2014) to Z790 (2026 BIOS), checked in 8 images.
 * 'b': Z890, where five numbers were inserted. Everything below uses 'a' as the common numbering.
 * 'm': MSI Click BIOS X (X870, Z890), read from the function at 0x103124 of X870 Tomahawk 1.A94.
 */
export type Numbering = 'a' | 'b' | 'm';

/** Number of the property that names the picture pack of the normal state. */
export const PACK_PROPERTY: Record<'a' | 'b', number> = { a: 0x16f, b: 0x173 };

/** Common number of a stored property, or null for numbers that only exist in 'b'. */
export function commonProperty(p: number, numbering: Numbering): number | null {
  if (numbering === 'm') return p <= 0x13c ? p : COMMON_M.get(p) ?? null;
  if (numbering === 'a' || p <= 0x152 || p >= 0x23d) return p;
  if (p === 0x153 || p === 0x155 || p === 0x15e || p === 0x162 || p === 0x202) return null;
  if (p === 0x154) return 0x153;
  if (p <= 0x15d) return p - 2;
  if (p <= 0x161) return p - 3;
  if (p <= 0x19d) return p - 4;
  if (p <= 0x201) return p;
  return p - 1;
}

const RANGES: [number, number, PropertyType][] = [
  [0x12d, 0x12d, 'x'], [0x12e, 0x12e, 'y'], [0x12f, 0x12f, 'w'], [0x130, 0x130, 'h'],
  [0x131, 0x132, 'u32'], [0x135, 0x135, 'guid'], [0x136, 0x136, 'h'], [0x138, 0x138, 'u8'],
  [0x139, 0x139, 'guid'], [0x13a, 0x13d, 'u32'], [0x142, 0x142, 'x'], [0x143, 0x143, 'y'],
  [0x144, 0x144, 'guid'], [0x146, 0x147, 'guid'], [0x148, 0x14c, 'u8'], [0x14d, 0x14e, 'x'],
  [0x14f, 0x14f, 'u8'], [0x150, 0x15b, 'u32'], [0x15c, 0x15d, 'u8'], [0x15e, 0x15f, 'w'],
  [0x160, 0x163, 'u8'], [0x164, 0x169, 'ptr'], [0x16a, 0x16d, 'w'], [0x16e, 0x16e, 'u8'],
  [0x16f, 0x170, 'guid'], [0x172, 0x173, 'guid'], [0x174, 0x175, 'u16'], [0x177, 0x178, 'u16'],
  [0x179, 0x17b, 'guid'], [0x17d, 0x17d, 'guid'], [0x17e, 0x182, 'u16'], [0x183, 0x183, 'ptr'],
  [0x184, 0x184, 'u8'], [0x185, 0x185, 'u32'], [0x186, 0x18b, 'u8'], [0x18d, 0x18d, 'u32'],
  [0x18e, 0x191, 'u8'], [0x192, 0x194, 'w'], [0x195, 0x196, 'u8'], [0x197, 0x197, 'u32'],
  [0x198, 0x199, 'u8'], [0x1f5, 0x1fe, 'guid'], [0x200, 0x200, 'h'], [0x201, 0x201, 'w'],
  [0x202, 0x204, 'guid'], [0x205, 0x206, 'u32'], [0x207, 0x20e, 'guid'], [0x20f, 0x20f, 'w'],
  [0x210, 0x210, 'h'], [0x211, 0x218, 'guid'], [0x219, 0x219, 'w'], [0x21a, 0x21a, 'h'],
  [0x21b, 0x224, 'guid'], [0x225, 0x22e, 'u16'], [0x22f, 0x231, 'guid'], [0x232, 0x234, 'u16'],
  [0x235, 0x23b, 'guid'], [0x23d, 0x245, 'guid'], [0x246, 0x255, 'u16'], [0x257, 0x25d, 'u16'],
  [0x3e8, 0x400, 'u32'],
];
const TYPES = new Map<number, PropertyType>();
for (const [lo, hi, t] of RANGES) for (let p = lo; p <= hi; p++) TYPES.set(p, t);

/**
 * MSI. 140 to 150 are two lower than at ASUS: same storage, same order, and the button class keeps them in fields
 * that follow each other. 157 sets 153 and 154, 158 sets 155 and 156, each scaled by its own axis: paddings and gaps.
 */
const COMMON_M = new Map<number, number>([
  ...Array.from({ length: 0x11 }, (_, i): [number, number] => [0x140 + i, 0x142 + i]),
  // Set on every element without a width, next to 148, "height follows the text".
  [0x149, 0x15d],
  [0x153, 0x156], [0x154, 0x157], [0x155, 0x158], [0x156, 0x159], [0x157, 0x15a], [0x158, 0x15b],
]);
const RANGES_M: [PropertyType, string][] = [
  ['x', '12d 140 14b 14c 153 155 157 158'], ['y', '12e 141 154 156 15a'],
  ['w', '12f 15f 160 17b 18a 18d-18f 19b 1aa 1b4 1c2 1cb'], ['h', '130 136 18b 19a 1ab 1b5 1ca 1cc'],
  ['u32', '131-132 13a-13c 14e-152 15c-15d 163 165-173 17c-17e 1a0-1a1 1cd-1cf 1d4 1d6 1d7-1d9 1db 1de-1e0 258-269 2a9-2af 2b3-352'],
  ['guid', '135 139 142 144-145 15b 175 17f-189 191-198 19d-19f 1a2-1a9 1ac-1b3 1b9-1bf 1c3-1c9 2b0-2b2'],
  ['u8', '138 146-149 14a 14d 159 15e 161 164 174 18c 1c0-1c1 1d1-1d3'], ['i16', '19c'],
];
const TYPES_M = new Map<number, PropertyType>();
for (const [type, list] of RANGES_M) {
  for (const part of list.split(' ')) {
    const [lo, hi = lo] = part.split('-').map((x) => Number.parseInt(x, 16)) as [number, number?];
    for (let p = lo; p <= hi; p++) TYPES_M.set(p, type);
  }
}

/** Types that differ from, or do not exist in, the common numbering. */
const TYPES_B = new Map<number, PropertyType>([
  [0x153, 'y'], [0x155, 'u8'], [0x158, 'x'], [0x159, 'y'], [0x15a, 'x'], [0x15b, 'y'], [0x15e, 'u8'],
  [0x162, 'h'], [0x16f, 'h'], [0x171, 'h'], [0x196, 'h'], [0x198, 'h'], [0x202, 'i16'],
]);

export const FIRST_PROPERTY = 0x12d;
/** 0x401 to 0x442 were seen on B850-I Neo 1804 only. Their storage type was not read from the code; all values fit 32 bits. */
export const LAST_PROPERTY = 0x4ff;

/** Storage type of a property as stored in the file, or null when the number is out of range. */
export function propertyType(p: number, numbering: Numbering): PropertyType | null {
  if (numbering === 'm') return p < FIRST_PROPERTY || p > 0x3ff ? null : TYPES_M.get(p) ?? 'ignored';
  if (p < FIRST_PROPERTY || p > LAST_PROPERTY || (p > 0x25d && p < 0x3e8)) return null;
  if (p > 0x400) return 'u32';
  const own = numbering === 'b' ? TYPES_B.get(p) : undefined;
  if (own) return own;
  const c = commonProperty(p, numbering);
  return (c === null ? undefined : TYPES.get(c)) ?? 'ignored';
}

const g = (name: string, status: PropertyInfo['status']): PropertyInfo => ({ name, status, role: 'geometry' });
const c = (name: string, status: PropertyInfo['status']): PropertyInfo => ({ name, status, role: 'colour' });
const p = (name: string, status: PropertyInfo['status']): PropertyInfo => ({ name, status, role: 'picture' });

/** Five colours of a second control inside the widget, in the order of the state slots. */
const states = (first: number, name: string): [number, PropertyInfo][] =>
  ['', 'Focus', 'Disabled', 'Hover', 'FocusHover'].map((s, i) => [first + i, c(name + s, 'inferred')]);

/**
 * Names by common number. Colours and pictures exist per state. The code keeps two flags, "has the
 * focus" and "pointer is over it", and picks: none, focus, hover, both, or disabled.
 */
export const PROPERTIES: ReadonlyMap<number, PropertyInfo> = new Map<number, PropertyInfo>([
  [0x12d, g('x', 'proven')], [0x12e, g('y', 'proven')],
  [0x12f, g('width', 'proven')], [0x130, g('height', 'proven')],
  [0x131, c('colour', 'proven')], [0x13a, c('colourFocus', 'proven')], [0x13b, c('colourDisabled', 'proven')],
  [0x13c, c('colourHover', 'proven')], [0x13d, c('colourFocusHover', 'proven')],
  [0x132, c('background', 'proven')], [0x150, c('backgroundFocus', 'proven')], [0x153, c('backgroundDisabled', 'proven')],
  [0x151, c('backgroundHover', 'proven')], [0x152, c('backgroundFocusHover', 'proven')],
  [0x135, { name: 'font', status: 'proven', role: 'font' }],
  [0x136, { name: 'fontSize', status: 'inferred', role: 'font' }],
  [0x138, { name: 'align', status: 'inferred' }], [0x148, { name: 'alignVertical', status: 'inferred' }],
  [0x142, g('contentX', 'inferred')], [0x143, g('contentY', 'inferred')],
  [0x14a, { name: 'autoHeight', status: 'inferred' }],
  [0x156, g('paddingLeft', 'inferred')], [0x157, g('paddingTop', 'inferred')],
  [0x158, g('gapX', 'inferred')], [0x159, g('gapY', 'inferred')], [0x15b, g('childGap', 'inferred')],
  [0x139, p('pictureFile', 'proven')], [0x144, p('pictureFileFocus', 'proven')],
  [0x146, p('pictureFileHover', 'proven')], [0x147, p('pictureFileFocusHover', 'proven')],
  [0x16f, p('picturePack', 'proven')], [0x170, p('picturePackFocus', 'proven')],
  [0x172, p('picturePackHover', 'proven')], [0x173, p('picturePackFocusHover', 'proven')],
  [0x174, p('picture', 'proven')], [0x175, p('pictureFocus', 'proven')],
  [0x177, p('pictureHover', 'proven')], [0x178, p('pictureFocusHover', 'proven')],
  [0x179, p('iconPack', 'proven')], [0x17a, p('iconPackFocus', 'proven')], [0x17b, p('iconPackHover', 'proven')],
  [0x17d, p('iconPackDisabled', 'proven')],
  [0x17e, p('icon', 'proven')], [0x17f, p('iconFocus', 'proven')], [0x180, p('iconHover', 'proven')],
  [0x181, p('iconFocusHover', 'proven')], [0x182, p('iconDisabled', 'proven')],
  [0x15d, { name: 'autoWidth', status: 'inferred' }], [0x15e, g('iconRoom', 'inferred')], [0x15f, g('maxWidth', 'inferred')],
  [0x160, { name: 'iconSide', status: 'inferred' }], [0x192, g('minHeight', 'inferred')], [0x197, { name: 'barAlign', status: 'inferred' }],
  ...states(0x3e8, 'fieldBorder'), ...states(0x3ed, 'fieldFill'),
  [0x3f8, c('entryColour', 'inferred')], [0x3f9, c('entryBackground', 'inferred')],
  [0x3fa, c('entryColourFocus', 'inferred')], [0x3fb, c('entryBackgroundFocus', 'inferred')],
  [0x3fc, c('entryColourHover', 'inferred')], [0x3fd, c('entryBackgroundHover', 'inferred')],
  // B850-I Neo: pictures 60E to 61B, the drop-down arrow in three sizes. The disabled one differs, so it is last.
  ...['', 'Focus', 'Hover', 'FocusHover', 'Disabled'].map((s, i): [number, PropertyInfo] => [0x421 + i, p(`arrowPicture${s}`, 'inferred')]),
  ...Array.from({ length: 10 }, (_, i): [number, PropertyInfo] => [0x21b + i, p(`switchPack${i + 1}`, 'inferred')]),
  ...Array.from({ length: 10 }, (_, i): [number, PropertyInfo] => [0x225 + i, p(`switchPicture${i + 1}`, 'inferred')]),
]);
