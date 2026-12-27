import type { ColourRecord, FirmwareModule, GeometryRecord } from '@aptio/contracts';
import { ByteReader, guidAt } from '../common/index.ts';

/**
 * The simple Click BIOS with a row of icon tabs (B450 Tomahawk, 1.JB). AMITSE's data section holds the tabs and
 * buttons with the GUIDs of their picture files, the text windows in cells of 8x19, and the 16 text colours.
 */
const AMITSE = 'B1DA0ADF-4F77-4070-A88E-BFFE1C60529A';

/**
 * Records: `<part>:x|y|w|h|kind`, `<part>:p<0..3>:<GUID>` (value 1), where a part is a number or `back`;
 * `background:<GUID>`; `window<n>:w|h|top|left` in cells; `grid:columns|rows`.
 */
export const GSE_LAYOUT = 'msi-gse';
export const GSE_COLOURS = 'msi-gse-colours';

/** x, y, w, h (64 bits each), kind, four picture GUIDs, four zero bytes. */
const PART = 0x68;
/** Window: number, kind, u16 width, height, top, left, two more words. The five of the wide screen stand in this order. */
const WINDOW = 0x18;
const WINDOWS = [4, 5, 3, 2, 0];
/** Columns, rows, then the size in pixels. */
const MODE = [128, 40, 1024, 768];
/** Three neighbouring entries of the colour table that MSI kept from AMI: numbers 9 to 11. */
const KNOWN_COLOURS = [0xadd8e6, 0x90ee90, 0xe0ffff];
/** Between the back button's record and the tabs stand its pictures and the GUID of the page background. */
const BEFORE_TABS = 0x100;
/** First picture of the back button, 74x29, and the page with a frame around list and help. Same GUIDs in all images seen. */
const BACK = 0x2f96427c;
const FRAMED = 'AFD94715-625C-4EFE-A73E-36BCC2D8EA28';

export function readGse(modules: FirmwareModule[]): { geometry: GeometryRecord[]; colours: ColourRecord[] } | null {
  const files = new Set(modules.map((m) => m.guid));
  for (const m of modules) {
    const pe = m.guid === AMITSE ? m.sections.find((x) => x.kind === 'pe32') : undefined;
    if (!pe) continue;
    const r = new ByteReader(pe.data);
    const tabs = findParts(r, files);
    if (!tabs) continue;
    const geometry: GeometryRecord[] = [];
    const colours: ColourRecord[] = [];
    const add = (property: string, value: number, offset: number): void => { geometry.push({ widget: GSE_LAYOUT, property, value, origin: { tag: 'extracted', moduleGuid: m.guid, offset } }); };
    const part = (name: string, o: number): void => {
      ['x', 'y', 'w', 'h', 'kind'].forEach((p, k) => add(`${name}:${p}`, r.u32(o + k * 8), o));
      for (let k = 0; k < 4; k++) {
        const guid = guidAt(r, o + 0x24 + k * 16);
        if (files.has(guid)) add(`${name}:p${k}:${guid}`, 1, o);
      }
    };
    // The back button follows the tabs on H110 boards.
    const count = r.u32(tabs.at + (tabs.count - 1) * PART + 0x24) === BACK ? tabs.count - 1 : tabs.count;
    for (let i = 0; i < count; i++) part(String(i), tabs.at + i * PART);
    const from = Math.max(0, tabs.at - BEFORE_TABS);
    const back = find(r, (o) => r.u32(o + 0x24) === BACK && isPart(r, o, files) && (o < tabs.at || o >= tabs.at + tabs.count * PART), PART);
    if (back !== null) part('back', back);
    // Two pages are named there: the framed one, and one with a header only for start-up screens (B450 names the framed one last).
    if (files.has(FRAMED)) add(`background:${FRAMED}`, 1, tabs.at);
    else for (let o = tabs.at - 16; o >= from; o -= 8) {
      const guid = guidAt(r, o);
      if (!files.has(guid)) continue;
      const size = pictureWidth(modules, guid);
      if (size === MODE[2]) { add(`background:${guid}`, 1, o); break; }
    }
    const windows = find(r, (o) => WINDOWS.every((n, i) => r.u32(o + i * WINDOW) === n && isWindow(r, o + i * WINDOW)), WINDOW * WINDOWS.length);
    if (windows !== null) WINDOWS.forEach((n, i) => {
      const o = windows + i * WINDOW;
      ['w', 'h', 'top', 'left'].forEach((p, k) => add(`window${n}:${p}`, r.u16(o + 8 + k * 2), o));
    });
    const mode = find(r, (o) => MODE.every((v, i) => r.u32(o + i * 4) === v), 16);
    if (mode !== null) { add('grid:columns', r.u32(mode), mode); add('grid:rows', r.u32(mode + 4), mode); }
    const table = find(r, (o) => KNOWN_COLOURS.every((v, i) => r.u32(o + i * 4) === v), 28);
    if (table !== null && table >= 36) {
      for (let i = 0; i < 16; i++) colours.push({ widget: GSE_COLOURS, property: i, argb: (0xff000000 | r.u32(table - 36 + i * 4)) >>> 0, origin: { tag: 'extracted', moduleGuid: m.guid, offset: table - 36 + i * 4 } });
    }
    if (windows !== null && mode !== null) return { geometry, colours };
  }
  return null;
}

function isWindow(r: ByteReader, o: number): boolean {
  const [w, h, top, left] = [8, 10, 12, 14].map((k) => r.u16(o + k)) as [number, number, number, number];
  return w > 0 && h > 0 && w + left <= MODE[0]! && h + top <= MODE[1]!;
}

function isPart(r: ByteReader, o: number, files: ReadonlySet<string>): boolean {
  if (!r.has(o, PART) || r.u32(o + 0x20) > 5 || r.u32(o + 0x64) !== 0) return false;
  for (let k = 0; k < 4; k++) if (r.u32(o + k * 8 + 4) !== 0) return false;
  const [x, y, w, h] = [0, 8, 16, 24].map((k) => r.u32(o + k)) as [number, number, number, number];
  return w > 0 && h > 0 && x + w <= MODE[2]! && y + h <= MODE[3]! && files.has(guidAt(r, o + 0x24));
}

/** The longest run of records, at least five, whose pictures are files of this image. */
function findParts(r: ByteReader, files: ReadonlySet<string>): { at: number; count: number } | null {
  let best: { at: number; count: number } | null = null;
  for (let o = 0; o + PART <= r.length; o += 8) {
    if (!isPart(r, o, files)) continue;
    let count = 1;
    while (count < 64 && isPart(r, o + count * PART, files)) count++;
    if (count >= 5 && count > (best?.count ?? 0)) best = { at: o, count };
    o += count * PART - 8;
  }
  return best;
}

function find(r: ByteReader, test: (o: number) => boolean, size: number): number | null {
  for (let o = 0; o + size <= r.length; o += 4) if (test(o)) return o;
  return null;
}

/** Width in the frame header of a JPEG file, 0 for anything else. */
function pictureWidth(modules: FirmwareModule[], guid: string): number {
  const data = modules.find((m) => m.guid === guid)?.sections.find((s) => s.data[0] === 0xff && s.data[1] === 0xd8)?.data;
  if (!data) return 0;
  const r = new ByteReader(data);
  for (let o = 2; r.has(o, 9) && r.u8(o) === 0xff;) {
    const kind = r.u8(o + 1);
    if (kind >= 0xc0 && kind <= 0xc3) return r.u16be(o + 7);
    o += 2 + Math.max(2, r.u16be(o + 2));
  }
  return 0;
}
