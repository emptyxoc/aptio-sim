import type { ColourRecord, FirmwareModule, GeometryRecord } from '@aptio/contracts';
import { ByteReader, indexOfBytes } from '../common/index.ts';

/** Page name of the grey Classic Mode of the first CoolGUIDxe (H170N-WIFI): text grid and colours. */
export const FLAT_PAGE = 'gigabyte/flat';

/** Name of theme 1. The engine uses it when the picture sheets of the other themes are missing from the image. */
const THEME = [...'Obsidian\0'].flatMap((c) => [c.charCodeAt(0), 0]);
const THEME_COLOURS = 0x70;
const ATTRIBUTES = 0x38;

/**
 * Tables of CoolGUIDxe, seen in H170N-WIFI F4:
 * - 1240, the grid: u32 columns, rows, 3, left, top, cell width, cell height; at +38 a byte for each of the 16 text
 *   colours: the number of a colour in the theme.
 * - 14d0 + 2c4 * n, the themes: name in UTF-16, colours (ARGB) at +70. Text in an even grey is drawn 28h brighter (f334).
 */
export function readFlat(m: FirmwareModule, data: Uint8Array): { geometry: GeometryRecord[]; colours: ColourRecord[] } {
  const out = { geometry: [] as GeometryRecord[], colours: [] as ColourRecord[] };
  const r = new ByteReader(data);
  const grid = findGrid(r, data);
  const theme = indexOfBytes(data, THEME);
  if (grid < 0 || theme < 0) return out;
  const origin = (offset: number): GeometryRecord['origin'] => ({ tag: 'extracted', moduleGuid: m.guid, offset });
  const colours: ColourRecord[] = [];
  for (let i = 0; i < 16; i++) {
    const at = theme + THEME_COLOURS + 4 * r.u8(grid + ATTRIBUTES + i);
    if (!r.has(at, 4)) return out;
    colours.push({ widget: FLAT_PAGE, property: i, argb: brighter(r.u32(at)), origin: origin(at) });
  }
  if (colours.some((c) => c.argb >>> 24 !== 0xff)) return out;
  const geometry: GeometryRecord[] = [];
  const put = (widget: string, property: string, value: number, offset: number): void => { geometry.push({ page: FLAT_PAGE, widget, property, value, origin: origin(offset) }); };
  (['columns', 'rows', null, 'left', 'top', 'cellWidth', 'cellHeight'] as const).forEach((name, i) => { if (name) put('grid', name, r.u32(grid + 4 * i), grid + 4 * i); });
  out.geometry = geometry;
  out.colours = colours;
  return out;
}

function brighter(argb: number): number {
  const level = argb & 0xff;
  const grey = level === ((argb >>> 8) & 0xff) && level === ((argb >>> 16) & 0xff);
  return grey && level + 0x28 <= 0xff ? (argb + 0x282828) >>> 0 : argb;
}

function findGrid(r: ByteReader, data: Uint8Array): number {
  for (let o = 0; r.has(o, ATTRIBUTES + 16); o += 4) {
    if (data[o] !== 128 || r.u32(o) !== 128) continue;
    const [rows, left, top, width, height] = [4, 12, 16, 20, 24].map((k) => r.u32(o + k)) as [number, number, number, number, number];
    if (rows >= 20 && rows <= 60 && left <= 64 && top <= 64 && width === 8 && height >= 16 && height <= 32) return o;
  }
  return -1;
}
