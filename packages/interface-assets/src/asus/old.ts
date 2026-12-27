import type { ColourRecord, FirmwareModule } from '@aptio/contracts';
import { indexOfBytes } from '../common/index.ts';

/** AGI: the drawing driver of the first graphical setups (Z68, X79). */
const DRAW_DRIVER = 'E79A7050-8109-40D1-B3C0-2A3C74C40204';
const AMITSE = 'B1DA0ADF-4F77-4070-A88E-BFFE1C60529A';

/** Names of the records in `InterfaceResources.colours`. The property is the place in the table. */
export const OLD_TABLE = 'asus-2011-table';
export const OLD_PALETTE = 'asus-2011-palette';

/** Entries 19 to 24 of the table, the same on Rampage IV Extreme and Black Edition; it starts 0x4c bytes earlier. */
const TABLE_MARK = [0x7c8b1b, 0x7c8b1b, 0xad8d0d, 0xad8d0d, 0xce4b19, 0xce4b19].flatMap((c) => [c & 255, (c >> 8) & 255, c >> 16, 0]);
const TABLE_BEFORE = 0x4c;
const TABLE_ENTRIES = 31;

/**
 * Colours of the setup before the widget tables: the 16 text colours in the drawing driver, and the colour table of
 * the ROG design in AMITSE. The blue design (P8Z68-V) has no such table; its colours are single constants in code.
 */
export function readOldColours(modules: FirmwareModule[]): ColourRecord[] {
  const out: ColourRecord[] = [];
  const add = (m: FirmwareModule, d: Uint8Array, widget: string, at: number, count: number): void => {
    for (let i = 0; i < count; i++) {
      const o = at + i * 4;
      const argb = (0xff000000 | (d[o + 2]! << 16) | (d[o + 1]! << 8) | d[o]!) >>> 0;
      out.push({ widget, property: i, argb, origin: { tag: 'extracted', moduleGuid: m.guid, offset: o } });
    }
  };
  for (const m of modules) {
    if (m.guid !== DRAW_DRIVER && m.guid !== AMITSE) continue;
    const d = m.sections.find((s) => s.kind === 'pe32')?.data;
    if (!d || out.some((c) => c.origin.moduleGuid === m.guid)) continue;
    if (m.guid === DRAW_DRIVER) {
      const at = findPalette(d);
      if (at !== null) add(m, d, OLD_PALETTE, at, 16);
    } else {
      const at = indexOfBytes(d, TABLE_MARK) - TABLE_BEFORE;
      if (at >= 0 && at + TABLE_ENTRIES * 4 <= d.length) add(m, d, OLD_TABLE, at, TABLE_ENTRIES);
    }
  }
  return out;
}

/** Sixteen blue-green-red-zero entries: black, then every mix of one dark level, then grey, and white at the end. */
function findPalette(d: Uint8Array): number | null {
  for (let at = 0; at + 64 <= d.length; at += 4) {
    const level = d[at + 4]!;
    if (level === 0 || d[at] !== 0) continue;
    let good = true;
    for (let i = 0; good && i < 8; i++) {
      for (let c = 0; good && c < 4; c++) good = d[at + i * 4 + c] === (c < 3 && (i >> c) & 1 ? level : 0);
    }
    if (good && d[at + 60] === 255 && d[at + 61] === 255 && d[at + 62] === 255 && d[at + 63] === 0) return at;
  }
  return null;
}
