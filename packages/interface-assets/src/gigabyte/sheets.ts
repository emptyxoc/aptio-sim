import type { FirmwareModule, FontRef, GeometryRecord, PicturePack, PictureRef } from '@aptio/contracts';
import { FirmwareError } from '@aptio/contracts';
import { ByteReader, DEFAULT_ASSET_LIMITS, packIdFor, sniffPicture } from '../common/index.ts';

/** Page name of the record with the rows and columns of the item list. */
export const GRID_PAGE = 'gigabyte/grid';

const SHEET = 0x1964;
const PICTURE = 0x00cc;
const FONT = 0x544e4f46;
const MAX_ENTRIES = 8192;

export interface SheetFile { pack: PicturePack | null; pictures: PictureRef[]; fonts: FontRef[] }

/**
 * Picture and font files of the interface engine before "UC BIOS 2.0" (Z97 to Z790).
 * Container: {u16 0x1964, u8 sheet, u8 type, u32 size}, may be nested. Type 6 holds one font.
 * Picture: {u16 0x00CC, u8 number, u8 type (7 PNG, 4 JPEG), u32 size, file}. The setup code asks for picture
 * 0x50000 | number << 8 | sheet, so `index` here is number << 8 | sheet.
 * The code fills a table by number, so of two pictures with one number the last one is used.
 * Null when the section is not such a file.
 */
export function readSheetFile(m: FirmwareModule, si: number, data: Uint8Array): SheetFile | null {
  const r = new ByteReader(data);
  if (!r.has(0, 8) || r.u16(0) !== SHEET || r.u32(4) + 8 > data.length) return null;
  const id = packIdFor('gigabyte-sheet', m, si);
  const pictures: PictureRef[] = [];
  const fonts: FontRef[] = [];
  const seen = new Map<number, number>();
  let entries = 0;
  let total = 0;
  const walk = (from: number, end: number, sheet: number, depth: number): void => {
    for (let o = from; o + 8 <= end;) {
      if (++entries > MAX_ENTRIES) throw new FirmwareError('asset-limit', 'Too many entries in a picture file.');
      const kind = r.u16(o);
      const number = r.u8(o + 2);
      const type = r.u8(o + 3);
      const size = r.u32(o + 4);
      const at = o + 8;
      if ((kind !== SHEET && kind !== PICTURE) || at + size > end) return;
      if (kind === SHEET && type === 6) {
        const height = fontHeight(r, at, size);
        if (height !== null) {
          fonts.push({
            id: `gigabyte-font:${m.id}:${si}:${at.toString(16)}`, kind: 'gigabyte-font', pixelHeight: height, bytes: r.slice(at, size),
            origin: { tag: 'extracted', moduleGuid: m.guid, offset: at },
          });
        }
      } else if (kind === SHEET) {
        if (depth < 4) walk(at, at + size, number, depth + 1);
      } else {
        const index = (number << 8) | sheet;
        const h = sniffPicture(r, at);
        if (h && h.size <= size) {
          if ((total += size) > DEFAULT_ASSET_LIMITS.maxTotalBytes) throw new FirmwareError('asset-limit', 'Too much picture data.');
          const place = seen.get(index) ?? pictures.length;
          seen.set(index, place);
          pictures[place] = {
            id: `${id}:${index}`, packId: id, index, format: h.format, width: h.width, height: h.height, bytes: r.slice(at, h.size),
            origin: { tag: 'extracted', moduleGuid: m.guid, offset: at },
          };
        }
      }
      o = at + size;
    }
  };
  walk(0, data.length, 0, 0);
  if (pictures.length === 0 && fonts.length === 0) return null;
  const pack: PicturePack | null = pictures.length === 0 ? null
    : { id, type: 'gigabyte-sheet', count: pictures.length, origin: { tag: 'extracted', moduleGuid: m.guid, offset: 0 } };
  return { pack, pictures, fonts };
}

/** "FONT", u16 height, u16 letter space, u16 flags, u16 first, u16 last, u16 count; glyphs from +0x20: u16 character, u16 advance, height x height bytes. */
function fontHeight(r: ByteReader, at: number, size: number): number | null {
  if (size < 0x20 || r.u32(at) !== FONT) return null;
  const height = r.u16(at + 4);
  const count = r.u16(at + 14);
  return height > 0 && height <= 128 && count > 0 && 0x20 + count * (4 + height * height) <= size ? height : null;
}

/**
 * The item list of the same engine is a grid of text cells: x = column * column width + left, y = row * row height + top.
 * Its record in the engine's data is i32 {127, last row, first row, left, top, column width, row height, font size}.
 * Seen: {127, 33, 3, 0, 18, 12, 31, 24} (Z790), {127, 33, 4, 0, 18, 6, 20, 18} (Z490), {127, 33, 4, 0, 18, 8, 22, 18}
 * (Z170X). The start columns of an ordinary row are an i32 list that begins with 7, 9.
 */
export function readGrid(m: FirmwareModule, data: Uint8Array): GeometryRecord[] {
  const r = new ByteReader(data);
  const out: GeometryRecord[] = [];
  const put = (widget: string, property: string, value: number, offset: number): void => {
    out.push({ page: GRID_PAGE, widget, property, value, origin: { tag: 'extracted', moduleGuid: m.guid, offset } });
  };
  const within = (value: number, low: number, high: number): boolean => value >= low && value <= high;
  for (let o = 0; o + 32 <= data.length; o += 4) {
    if (data[o] !== 127 || r.u32(o) !== 127) continue;
    const last = r.i32(o + 4);
    const first = r.i32(o + 8);
    const left = r.i32(o + 12);
    const top = r.i32(o + 16);
    const columnWidth = r.i32(o + 20);
    const rowHeight = r.i32(o + 24);
    const font = r.i32(o + 28);
    if (!within(last, 20, 60) || !within(first, 1, 10) || !within(left, 0, 64) || !within(top, 0, 64)) continue;
    if (!within(columnWidth, 4, 24) || !within(rowHeight, 12, 64) || !within(font, 10, rowHeight)) continue;
    for (const [name, value] of Object.entries({ last, first, left, top, columnWidth, rowHeight, font })) put('grid', name, value, o);
    break;
  }
  if (out.length === 0) return out;
  // The palette is filled by calls in a row; the colour of a tab's text, and of the focused row, follows picture 0x50C04 (mov r9d, imm32).
  for (let o = 0; o + 64 <= data.length; o++) {
    if (data[o] !== 0x41 || data[o + 1] !== 0xb9 || r.u32(o + 2) !== 0x50c04) continue;
    for (let i = o + 6; i < o + 48; i++) {
      if (data[i] !== 0x41 || data[i + 1]! < 0xb8 || data[i + 1]! > 0xbf || data[i + 5] !== 0xff) continue;
      put('colours', 'selected', r.u32(i + 2), i + 2);
      break;
    }
    break;
  }
  // Scroll bar of the 400 to 700 series: imul eax, r8d; mov r8d, colour (thumb) and lea rdx, [rbp-30h]; mov r32, colour (the two ends).
  const one = (name: string, before: readonly number[], skip: number): void => {
    for (let o = 0; o + 16 <= data.length; o++) {
      if (data[o] !== before[0] || !before.every((b, i) => data[o + i] === b) || data[o + before.length + skip + 3] !== 0xff) continue;
      put('colours', name, r.u32(o + before.length + skip), o + before.length + skip);
      return;
    }
  };
  one('thumb', [0x41, 0x0f, 0xaf, 0xc0, 0x41, 0xb8], 0);
  one('cap', [0x48, 0x8d, 0x55, 0xd0], 1);
  // Row colours: cmp ecx, 0x80000 (a heading), then cmove from the heading's colour or cmovne from the ordinary one; bit 10 is a grayed row.
  for (let o = 12; o + 64 <= data.length; o++) {
    if (data[o] !== 0x81 || data[o + 1] !== 0xf9 || r.u32(o + 2) !== 0x80000) continue;
    let colour: number | null = null;
    let kind = 0;
    for (let i = o - 5; i < o + 16; i++) if (data[i]! >= 0xb8 && data[i]! <= 0xbf && data[i + 4] === 0xff) { colour = r.u32(i + 1); break; }
    for (let i = o + 6; i < o + 24 && kind === 0; i++) if (data[i] === 0x0f && (data[i + 1] === 0x44 || data[i + 1] === 0x45)) kind = data[i + 1]!;
    if (colour === null || kind === 0) continue;
    if (kind === 0x44) {
      put('colours', 'heading', colour, o);
      // The ordinary colour was loaded further up: mov ebx, colour (light VISION boards), or ebx, -1 for white.
      for (let i = o - 3; i > Math.max(0, o - 0x400); i--) {
        if (data[i] === 0x83 && data[i + 1] === 0xcb && data[i + 2] === 0xff) break;
        if (data[i] === 0xbb && data[i + 4] === 0xff) { put('colours', 'text', r.u32(i + 1), i); break; }
      }
      break;
    }
    put('colours', 'heading', 0xffffffff, o);
    put('colours', 'text', colour, o);
    for (let i = o + 12; i < o + 32; i++) if (data[i] === 0x0f && data[i + 1] === 0xba && data[i + 3] === 0x0a) { put('colours', 'grayed', data[i + 6] === 0xba ? r.u32(i + 7) : colour, i); break; }
    break;
  }
  // VISION and its like, with colours of their own for the panel, the open tab and the track of the scroll bar, and another place for the clock.
  const colourNear = (from: number, to: number, op: readonly number[], back = false): { value: number; at: number } | null => {
    for (let i = back ? to : from; back ? i >= from : i < to; i += back ? -1 : 1) {
      if (i >= 0 && i + op.length + 4 <= data.length && data[i + op.length + 3] === 0xff && op.every((b, k) => data[i + k] === b)) return { value: r.u32(i + op.length), at: i };
    }
    return null;
  };
  const loads = (number: number): number => { for (let o = 0; o + 64 <= data.length; o++) if (data[o] === 0xb9 && r.u32(o + 1) === number) return o; return -1; };
  const line = loads(0x50803);
  if (line >= 0) {
    const edx = [0xba];
    const head = colourNear(line - 0x40, line, edx, true);
    const label = colourNear(line, line + 0x80, edx);
    const value = label && colourNear(label.at + 5, label.at + 0x50, edx);
    if (head && label) {
      put('colours', 'panelHead', head.value, head.at);
      put('colours', 'panelLabel', label.value, label.at);
      if (value) put('colours', 'panelValue', value.value, value.at);
    }
  }
  for (let o = 0; o + 0x90 <= data.length; o++) {
    if (data[o] !== 0x41 || data[o + 1] !== 0xb9 || r.u32(o + 2) !== 0x50c04) continue;
    const active = colourNear(o + 6, o + 0x78, [0xbf], true);
    if (active) put('colours', 'tabActive', active.value, active.at);
    break;
  }
  // The track is filled just before its two ends: mov r8d, colour.
  const cap = out.find((g) => g.widget === 'colours' && g.property === 'cap')?.origin.offset;
  const track = cap === undefined ? null : colourNear(cap - 0x40, cap - 6, [0x41, 0xb8], true);
  if (track) put('colours', 'track', track.value, track.at);
  const clock = loads(0x54603);
  if (clock >= 0) {
    const numbers: { value: number; at: number }[] = [];
    for (let i = clock + 5; i < clock + 0x80 && numbers.length < 3; i++) if (data[i] === 0xb9 && r.has(i, 5) && r.u32(i + 1) < 0x400) { numbers.push({ value: r.u32(i + 1), at: i }); i += 4; }
    const [date, x, time] = numbers;
    if (date && x && time && date.value >= 12 && time.value > date.value && time.value < 64 && x.value > 0x100) {
      put('clock', 'date', date.value, date.at);
      put('clock', 'x', x.value, x.at);
      put('clock', 'time', time.value, time.at);
    }
  }
  // The page is cleared after picture 0x56600 is fetched: xor edx, edx; mov r8d, colour. Only the light AERO design has one.
  for (let o = 0; o + 64 <= data.length; o++) {
    if (data[o] !== 0xb9 || r.u32(o + 1) !== 0x56600) continue;
    for (let i = o + 5; i < o + 56; i++) {
      if (data[i] !== 0x33 || data[i + 1] !== 0xd2 || data[i + 2] !== 0x41 || data[i + 3] !== 0xb8 || data[i + 7] !== 0xff) continue;
      put('colours', 'background', r.u32(i + 4), i + 4);
      break;
    }
    break;
  }
  // Logo of the 400 to 700 series: four numbers go through the scaling functions in the order height, width, y, x.
  for (let o = 0; o + 96 <= data.length; o++) {
    if (data[o] !== 0xb9 || r.u32(o + 1) !== 0x50900) continue;
    const box: { value: number; at: number }[] = [];
    for (let i = o + 5; i < o + 72 && box.length < 4; i++) {
      if (data[i] === 0xb9 && r.u32(i + 1) < 0x400) { box.push({ value: r.u32(i + 1), at: i + 1 }); i += 4; }
      else if (data[i] === 0x8d && data[i + 1] === 0x4b && [0x48, 0x8b, 0xe8].includes(data[i + 3]!)) { box.push({ value: data[i + 2]!, at: i + 2 }); i += 2; }
    }
    if (box.length === 4) ['height', 'width', 'y', 'x'].forEach((name, i) => put('logo', name, box[i]!.value, box[i]!.at));
    break;
  }
  for (let o = 0; o + 40 <= data.length; o += 4) {
    if (data[o] !== 7 || r.u32(o) !== 7 || r.u32(o + 4) !== 9) continue;
    const columns = [7, 9];
    for (let i = 2; i < 10; i++) {
      const c = r.i32(o + 4 * i);
      if (c <= columns[i - 1]! || c > 255) break;
      columns.push(c);
    }
    // 7, 9, 13, 17, 25 ... is the distance table of the decompression code, not a list of columns.
    if (columns.length < 6 || columns[2] === 13) continue;
    columns.forEach((c, i) => put('columns', String(i), c, o + 4 * i));
    break;
  }
  return out;
}
