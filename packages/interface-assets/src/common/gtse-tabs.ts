import type { FirmwareModule, LayoutNode, LayoutPage, LayoutStyle } from '@aptio/contracts';
import { ByteReader, guidAt } from './reader.ts';

const AMITSE = 'B1DA0ADF-4F77-4070-A88E-BFFE1C60529A';
/** Role of the page in `InterfaceResources.layouts`. */
export const GTSE_TABS_ROLE = 'gtse-tabs';
const SIZE = 200;
const MAX_TABS = 16;

/**
 * Tab table of AMI's graphical setup as EVGA fills it in (X299 Dark, Z590 Dark): records of 200 bytes with the form set, the form,
 * x, y, width, height (32 bits each) and the picture files for the open, the resting and the pointed-at tab.
 * Found by its shape: at least three records in a row whose three pictures are files of this image.
 */
export function readGtseTabs(modules: FirmwareModule[]): LayoutPage | null {
  const tse = modules.find((m) => m.guid === AMITSE)?.sections.find((s) => s.kind === 'pe32');
  if (!tse) return null;
  const files = new Map<number, string>();
  for (const m of modules) if (m.guid !== AMITSE) files.set(Number.parseInt(m.guid.slice(0, 8), 16), m.guid);
  const r = new ByteReader(tse.data);
  const picture = (at: number): string | null => {
    const guid = files.get(r.u32(at));
    return guid !== undefined && guidAt(r, at) === guid ? guid : null;
  };
  const tabAt = (at: number): number[] | null => {
    if (!r.has(at, SIZE)) return null;
    const v = [0, 4, 8, 12, 16].map((o) => r.u32(at + 16 + o));
    const [form, x, y, w, h] = v as [number, number, number, number, number];
    const fits = form > 0 && form < 0x10000 && w >= 40 && w <= 400 && h >= 20 && h <= 120 && x + w <= 1024 && y + h <= 768;
    return fits && [36, 52, 68].every((o) => picture(at + o)) ? v : null;
  };
  for (let at = 0; at + 3 * SIZE <= r.length; at += 8) {
    if (!tabAt(at) || !tabAt(at + SIZE) || !tabAt(at + 2 * SIZE)) continue;
    const nodes: LayoutNode[] = [];
    for (let i = 0; i < MAX_TABS; i++) {
      const base = at + i * SIZE;
      const v = tabAt(base);
      if (!v) break;
      const number = (name: string, k: number): LayoutStyle => ({ style: 0, property: 16 + 4 * k, name, nameStatus: 'proven', value: v[k]!, raw: r.slice(base + 16 + 4 * k, 4) });
      nodes.push({
        index: i, parentIndex: null, widgetClass: 'tab', widgetId: v[0]!,
        styles: [
          number('form', 0), number('x', 1), number('y', 2), number('width', 3), number('height', 4),
          ...(['picture.open', 'picture', 'picture.hover'] as const).map((name, k): LayoutStyle => ({ style: 0, property: 36 + 16 * k, name, nameStatus: 'proven', value: picture(base + 36 + 16 * k)!, raw: r.slice(base + 36 + 16 * k, 16) })),
        ],
        origin: { tag: 'extracted', moduleGuid: AMITSE, offset: base },
      });
    }
    return { id: `${AMITSE}@${at.toString(16)}`, role: GTSE_TABS_ROLE, native: { width: 1024, height: 768 }, nodes, origin: { tag: 'extracted', moduleGuid: AMITSE, offset: at } };
  }
  return null;
}
