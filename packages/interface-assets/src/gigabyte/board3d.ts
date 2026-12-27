import type { FirmwareModule, LayoutNode, LayoutPage, LayoutStyle, Origin } from '@aptio/contracts';
import { ByteReader } from '../common/index.ts';

/** Role of the page below in `InterfaceResources.layouts`. */
export const BOARD3D_ROLE = 'gigabyte-3d';

const SETUP = '899407D7-99FE-43D8-9A21-79EC328CAC21';
const REGION = 0x28;
/** Parts of the board: tuning, power, BIOS, devices, drives, slots; then two status lists and the fans. */
const PARTS = 6;
/** Place and number of the fans: the ninth entry has no number of its own. */
const FANS = { place: 8, number: 10 } as const;
const MOST = 64;

/**
 * "3D BIOS" of Gigabyte boards of 2012: the Setup driver lists what opens on each part of the board (seen in Z77X-UD5H
 * F16j at 0x11200 and G1.Sniper M3 F10f at 0xFC50, both 64-bit). All pointers include the image base.
 *   part: u32 text, 0, u64 list, u32 number (2, 3, 4, ...), 20 bytes
 *   list: u32 count, 0, u64 array of pointers; used for the tabs of a part and for the rows of a tab
 *   tab:  u32 number, u32 title, u64 0, u64 list
 *   row:  u32 number, u32, u32, u32 name, u32 help, ... at 0xC4: offset of the setting in "Setup", its size in bytes,
 *         at 0xD8 the handler for its keys (0: the row only shows a value)
 * An empty row has no name.
 */
export function readBoard3d(m: FirmwareModule): LayoutPage | null {
  if (m.guid !== SETUP) return null;
  const pe = m.sections.find((s) => s.kind === 'pe32');
  if (!pe) return null;
  const r = new ByteReader(pe.data);
  if (!r.has(0, 0x40)) return null;
  const head = r.u32(0x3c);
  if (!r.has(head, 0x60) || r.u32(head) !== 0x4550 || r.u16(head + 24) !== 0x20b) return null;
  const low = r.u32(head + 24 + 24);
  const high = r.u32(head + 24 + 28);
  // Sections of these drivers stand in the file where they stand in memory.
  const pointer = (at: number, need: number): number | null => {
    if (!r.has(at, 8) || r.u32(at + 4) !== high) return null;
    const to = r.u32(at) - low;
    return to > 0 && r.has(to, need) ? to : null;
  };
  const list = (at: number, need: number): number[] | null => {
    const count = r.u32(at);
    const array = pointer(at + 8, count * 8);
    if (count === 0 || count > MOST || array === null) return null;
    const out: number[] = [];
    for (let i = 0; i < count; i++) {
      const to = pointer(array + i * 8, need);
      if (to === null) return null;
      out.push(to);
    }
    return out;
  };
  const isPart = (at: number, number: number): boolean => r.has(at, REGION) && r.u32(at + 16) === number && r.u32(at + 4) === 0 && r.u32(at) > 1 && r.u32(at) < 0x10000 && pointer(at + 8, 16) !== null;

  for (let at = 0; at + PARTS * REGION <= r.length; at += 8) {
    if (r.u32(at + 16) !== 2 || !Array.from({ length: PARTS }, (_, i) => isPart(at + i * REGION, i + 2)).every(Boolean)) continue;
    const nodes: LayoutNode[] = [];
    const origin = (offset: number): Origin => ({ tag: 'extracted', moduleGuid: m.guid, offset });
    const add = (parentIndex: number | null, widgetClass: string, widgetId: number, stringId: number, offset: number, styles: LayoutStyle[] = []): number => {
      nodes.push({ index: nodes.length, parentIndex, widgetClass, widgetId, stringId, styles, origin: origin(offset) });
      return nodes.length - 1;
    };
    const style = (name: string, offset: number): LayoutStyle => ({ style: 0, property: 0, name, nameStatus: 'proven', value: r.u32(offset), raw: r.slice(offset, 4) });
    for (let i = 0; i <= FANS.place; i++) {
      const o = at + i * REGION;
      if (i === PARTS || i === PARTS + 1) continue;
      if (i === FANS.place && (!r.has(o, 16) || r.u32(o + 4) !== 0 || pointer(o + 8, 16) === null)) continue;
      const part = add(null, 'part', i === FANS.place ? FANS.number : r.u32(o + 16), r.u32(o), o);
      for (const tab of list(pointer(o + 8, 16)!, 24) ?? []) {
        const rows = pointer(tab + 16, 16);
        const page = add(part, 'tab', r.u32(tab), r.u32(tab + 4), tab);
        for (const row of (rows === null ? null : list(rows, 0xdc)) ?? []) add(page, 'row', r.u32(row), r.u32(row + 12), row, [style('help', row + 16), style('offset', row + 0xc4), style('size', row + 0xc8), style('press', row + 0xd8)]);
      }
    }
    if (nodes.some((n) => n.widgetClass === 'row')) return { id: `${m.guid}@${at.toString(16)}`, role: BOARD3D_ROLE, nodes, origin: origin(at) };
  }
  return null;
}
