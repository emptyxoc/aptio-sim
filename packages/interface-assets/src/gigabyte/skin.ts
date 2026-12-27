import type { ColourRecord, FirmwareModule, GeometryRecord, PicturePack, PictureRef } from '@aptio/contracts';
import { FirmwareError } from '@aptio/contracts';
import { ByteReader, DEFAULT_ASSET_LIMITS, indexOfBytes, packIdFor, sniffPicture } from '../common/index.ts';

/** Page name of the areas and text colours of the skinned text setup (Z77 to Z97). */
export const SKIN_PAGE = 'gigabyte/skin';

const SIGNATURE = 0x45535447;
const HEADER = 0x30;
const MAX_RECORDS = 256;
const AMITSE = 'B1DA0ADF-4F77-4070-A88E-BFFE1C60529A';
/** FBC9449A-681C-4517-AB91-0972ACDE77B4: holds the pictures and draws text without its background. */
const DRAWING = [0x9a, 0x44, 0xc9, 0xfb, 0x1c, 0x68, 0x17, 0x45, 0xab, 0x91, 0x09, 0x72, 0xac, 0xde, 0x77, 0xb4];

/**
 * Pictures of the text setup browser with a Gigabyte skin (file EFCB2FDB on Z77X-UP7 and Z97X-SOC Force).
 * Record: "GTSE", u32 role, u32 size, u32 0, u64 width, u64 height, u64 cell width, u64 cell height, file.
 * `index` is the role: 0 background, 1 tabs, 2 buttons, 3 window, 4 sliders, 5 scroll thumb, 6 mask of 2 and 7,
 * 7 row bar, 8 frame, 9 close button, 10 mask of 3, 11 scroll bar, 12 "3D BIOS" button.
 * The code skips pixels that are black in a mask. Null when the section is not such a file.
 */
export function readSkinFile(m: FirmwareModule, si: number, data: Uint8Array): { pack: PicturePack; pictures: PictureRef[] } | null {
  const r = new ByteReader(data);
  if (!r.has(0, HEADER) || r.u32(0) !== SIGNATURE) return null;
  const id = packIdFor('gigabyte-skin', m, si);
  const pictures = new Map<number, PictureRef>();
  let total = 0;
  for (let o = 0, n = 0; r.has(o, HEADER) && r.u32(o) === SIGNATURE; n++) {
    if (n >= MAX_RECORDS) throw new FirmwareError('asset-limit', 'Too many entries in a picture file.');
    const index = r.u32(o + 4);
    const size = r.u32(o + 8);
    const at = o + HEADER;
    if (!r.has(at, size)) break;
    const h = sniffPicture(r, at);
    if (h && h.size <= size && !pictures.has(index)) {
      if ((total += size) > DEFAULT_ASSET_LIMITS.maxTotalBytes) throw new FirmwareError('asset-limit', 'Too much picture data.');
      pictures.set(index, {
        id: `${id}:${index}`, packId: id, index, format: h.format, width: h.width, height: h.height, bytes: r.slice(at, h.size),
        origin: { tag: 'extracted', moduleGuid: m.guid, offset: at },
      });
    }
    o = at + size;
  }
  if (pictures.size === 0) return null;
  return { pack: { id, type: 'gigabyte-skin', count: pictures.size, origin: { tag: 'extracted', moduleGuid: m.guid, offset: 0 } }, pictures: [...pictures.values()] };
}

/** Kinds of page areas in AMITSE's table, in the order of the table. */
const AREAS = [[4, 'tabs'], [0, 'list'], [2, 'help'], [3, 'keys'], [5, 'footer']] as const;
const AREA_SIZE = 20;

/**
 * Areas of the page in text cells, from AMITSE's table: u32 kind, u32 1, u8 width, height, y, x, u8 text colour,
 * u8 back colour, 6 bytes 0. The first entry (title) differs, so the search starts at the tabs.
 */
export function readSkinAreas(m: FirmwareModule, data: Uint8Array): GeometryRecord[] {
  if (m.guid !== AMITSE) return [];
  const r = new ByteReader(data);
  for (let o = 0; r.has(o, AREAS.length * AREA_SIZE); o += 4) {
    if (data[o] !== 4 || !AREAS.every(([kind], i) => r.u32(o + i * AREA_SIZE) === kind && r.u32(o + i * AREA_SIZE + 4) === 1)) continue;
    const out: GeometryRecord[] = [];
    for (const [i, [, widget]] of AREAS.entries()) {
      const at = o + i * AREA_SIZE + 8;
      (['columns', 'rows', 'row', 'column', 'colour'] as const).forEach((property, k) => {
        out.push({ page: SKIN_PAGE, widget, property, value: r.u8(at + k), origin: { tag: 'extracted', moduleGuid: m.guid, offset: at + k } });
      });
    }
    const value = (widget: string, property: string): number => out.find((g) => g.widget === widget && g.property === property)!.value;
    if (AREAS.every(([, a]) => value(a, 'columns') > 0 && value(a, 'columns') + value(a, 'column') <= 160 && value(a, 'rows') + value(a, 'row') <= 60)) return out;
  }
  return [];
}

/** The 16 text colours (blue, green, red, 0) of the module that installs the drawing protocol. */
export function readSkinPalette(m: FirmwareModule, d: Uint8Array): ColourRecord[] {
  if (m.guid === AMITSE || indexOfBytes(d, DRAWING) < 0) return [];
  for (let at = 0; at + 64 <= d.length; at += 4) {
    if (d[at + 63] !== 0 || d[at + 60] !== 255 || d[at + 61] !== 255 || d[at + 62] !== 255) continue;
    const level = d[at + 9]!;
    const is = (i: number, b: number, g: number, red: number): boolean => d[at + 4 * i] === b && d[at + 4 * i + 1] === g && d[at + 4 * i + 2] === red && d[at + 4 * i + 3] === 0;
    // Entry 1 (blue) and 6 (brown) are Gigabyte's own; the others mix one dark level.
    if (level < 0x60 || !is(0, 0, 0, 0) || !is(2, 0, level, 0) || !is(3, level, level, 0) || !is(4, 0, 0, level) || !is(5, level, 0, level) || !is(7, level, level, level)) continue;
    return Array.from({ length: 16 }, (_, i) => {
      const o = at + 4 * i;
      return {
        widget: SKIN_PAGE, property: i, argb: (0xff000000 | (d[o + 2]! << 16) | (d[o + 1]! << 8) | d[o]!) >>> 0,
        origin: { tag: 'extracted' as const, moduleGuid: m.guid, offset: o },
      };
    });
  }
  return [];
}
