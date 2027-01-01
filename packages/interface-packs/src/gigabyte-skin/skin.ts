import type { InterfaceResources, Origin } from '@aptio/contracts';

/** Text cells; the grid of 128 x 30 stands 9 pixels below the top of 1024 x 768. */
export const CELL = { width: 8, height: 25, top: 9 } as const;
/** Letters of 19 pixels in rows of 25. */
export const TEXT_TOP = 3;

/** Picture numbers of the skin (interface-assets/src/gigabyte/skin.ts). */
export const PART = { background: 0, tabs: 1, button: 2, window: 3, thumb: 5, buttonMask: 6, bar: 7, frame: 8, close: 9, windowMask: 10, scroll: 11, start: 12 } as const;
/** Rows of the button picture. 11 and 2 are an option at rest and chosen, 10 a corner button under the pointer, 8 and 4 entries of a list. */
export const BUTTON = { focused: 2, chosen: 4, entry: 8, light: 9, hover: 10, normal: 11 } as const;

/**
 * Numbers in AMITSE's code of Z77X-UP7 F5: start of the settings, their button, and the corner buttons.
 * `current` and `date` are measured on F12 pictures of that board (docs/pack-gigabyte-old.md).
 */
export const PLACE = { margin: 2, value: 61, valueWidth: 12, second: 45, current: 42, date: 55, language: 25, flash: 12, start: 39, back: 8 } as const;

export interface Area { column: number; row: number; columns: number; rows: number; colour: number; origin: Origin }
export interface Skin {
  parts: ReadonlyMap<number, string>;
  colours: readonly number[];
  areas: Record<'tabs' | 'list' | 'help' | 'keys' | 'footer', Area>;
}

/** What the setup draws with, or null when the skin, its areas or its colours are missing. */
export function readSkin(resources: InterfaceResources): Skin | null {
  const pack = resources.packs.find((p) => p.type === 'gigabyte-skin');
  if (!pack) return null;
  const parts = new Map(resources.pictures.filter((p) => p.packId === pack.id).map((p) => [p.index, p.id]));
  const colours = resources.colours.filter((c) => c.widget === 'gigabyte/skin').sort((a, b) => Number(a.property) - Number(b.property)).map((c) => c.argb);
  const areas = readAreas(resources);
  if (colours.length !== 16 || !areas) return null;
  if (![PART.background, PART.tabs, PART.button, PART.frame, PART.bar].every((n) => parts.has(n))) return null;
  return { parts, colours, areas };
}

/** Areas of the page, from AMITSE's table. */
export function readAreas(resources: InterfaceResources): Skin['areas'] | null {
  const records = resources.geometry.filter((g) => g.page === 'gigabyte/skin');
  const area = (widget: string): Area | null => {
    const own = records.filter((g) => g.widget === widget);
    const value = (property: string): number => own.find((g) => g.property === property)?.value ?? 0;
    const first = own[0];
    return first ? { column: value('column'), row: value('row'), columns: value('columns'), rows: value('rows'), colour: value('colour') & 15, origin: first.origin } : null;
  };
  const [tabs, list, help, keys, footer] = ['tabs', 'list', 'help', 'keys', 'footer'].map(area);
  if (!tabs || !list || !help || !keys || !footer) return null;
  return { tabs, list, help, keys, footer };
}
