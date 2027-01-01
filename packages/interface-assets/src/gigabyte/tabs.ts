import type { FirmwareModule, GeometryRecord } from '@aptio/contracts';
import { ByteReader } from '../common/index.ts';

/** Page name of the tab bar in CoolGUIDxe: widget = place in the bar, or `button:<label>`. */
export const TABS_PAGE = 'gigabyte/tabs';

const ENTRY = 20;
const MAX_TABS = 10;
const MAX_BUTTONS = 8;

/**
 * The tab bar and the corner buttons of the setups with M.I.T. (100 to 400 series, X99, X399, AM4).
 * Tabs: u32 string number in the Setup module's texts, then the picture at rest, under the pointer, chosen and
 * pressed; 0 ends the table. The code makes one tab for each entry and sends its place to AMITSE, so this is the
 * order on screen; AMITSE's own list of pages only says which forms are pages.
 * Buttons: u32 address of the label, x, kind. Seen in H170N-WIFI F4 (25e0, 2670), AX370-Gaming 3, Z270X-UD5.
 */
export function readTabBar(m: FirmwareModule, data: Uint8Array): GeometryRecord[] {
  const r = new ByteReader(data);
  const out: GeometryRecord[] = [];
  const start = findTabs(r, data);
  if (start < 0) return out;
  const put = (widget: string | number, property: string, value: number, offset: number): void => {
    out.push({ page: TABS_PAGE, widget, property, value, origin: { tag: 'extracted', moduleGuid: m.guid, offset } });
  };
  let o = start;
  for (let i = 0; i < MAX_TABS && isTab(r, o); i++, o += ENTRY) {
    put(i, 'text', r.u32(o), o);
    (['rest', 'over', 'active'] as const).forEach((name, k) => put(i, name, r.u32(o + 4 + 4 * k) & 0xffff, o + 4 + 4 * k));
  }
  for (let i = 0, b = o + 4; i < MAX_BUTTONS && r.has(b, 12); i++, b += 12) {
    const label = labelAt(r, r.u32(b));
    if (!label || r.u32(b + 4) >= 1920) break;
    put(`button:${label}`, 'x', r.u32(b + 4), b + 4);
  }
  return out;
}

/** Picture numbers 5xx01; the chosen picture is given twice. */
const isTab = (r: ByteReader, o: number): boolean => r.has(o, ENTRY) && r.u32(o) > 0 && r.u32(o) < 0x10000
  && [4, 8, 12].every((k) => (r.u32(o + k) & 0xffff00ff) >>> 0 === 0x50001) && r.u32(o + 12) === r.u32(o + 16);

function findTabs(r: ByteReader, data: Uint8Array): number {
  for (let o = 4; r.has(o, 3 * ENTRY); o += 4) {
    if (data[o + 6] === 5 && isTab(r, o) && isTab(r, o + ENTRY) && isTab(r, o + 2 * ENTRY)) return o;
  }
  return -1;
}

/** A printable constant of 2 to 16 letters in UTF-16, or ''. */
function labelAt(r: ByteReader, at: number): string {
  let text = '';
  for (let i = 0; i <= 16; i++) {
    if (!r.has(at + 2 * i, 2)) return '';
    const c = r.u8(at + 2 * i) | (r.u8(at + 2 * i + 1) << 8);
    if (c === 0) return text.length >= 2 ? text : '';
    if (c < 0x20 || c > 0x7e) return '';
    text += String.fromCharCode(c);
  }
  return '';
}
