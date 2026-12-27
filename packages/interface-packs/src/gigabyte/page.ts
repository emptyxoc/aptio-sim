import type { InterfaceResources, Origin, Rect } from '@aptio/contracts';
import type { Picture, TextFont } from '@aptio/renderer';
import { FontLibrary, PictureCache } from '@aptio/renderer';
import { TEXT } from './profile.ts';

/** The records of one theme's Advanced Mode page, by widget and property. */
export class PageData {
  readonly theme: string;
  readonly #numbers = new Map<string, { value: number; origin: Origin }>();
  readonly #colours = new Map<string, number>();
  readonly #table = new Map<number, number>();
  readonly #pictures = new Map<number, string>();

  private constructor(resources: InterfaceResources, theme: string) {
    this.theme = theme;
    const page = `${theme}/advanced`;
    for (const g of resources.geometry) {
      if (g.page === page) this.#numbers.set(`${g.widget}.${g.property}`, g);
      else if (g.page === theme) this.#numbers.set(`theme.${g.widget}.${g.property}`, g);
    }
    for (const c of resources.colours) {
      if (c.theme !== theme) continue;
      if (c.widget === 'theme') this.#table.set(Number(c.property), c.argb);
      else this.#colours.set(`${c.widget}.${c.property}`, c.argb);
    }
    const pack = resources.packs.find((p) => p.meta?.['theme'] === theme);
    const ids = new Map(resources.pictures.filter((p) => p.packId === pack?.id).map((p) => [p.index, p.id]));
    for (const [key, index] of Object.entries(pack?.meta ?? {})) {
      const id = /^res:([0-9A-F]+)$/.exec(key)?.[1];
      const picture = id === undefined ? undefined : ids.get(Number(index));
      if (id !== undefined && picture !== undefined) this.#pictures.set(parseInt(id, 16), picture);
    }
  }

  /** The theme the board starts with, or null when the file gave no page layout. */
  static read(resources: InterfaceResources): PageData | null {
    const start = resources.geometry.find((g) => g.widget === 'page' && g.property === 'defaultTheme' && g.value === 1 && g.page?.endsWith('/advanced'));
    return start ? new PageData(resources, start.page!.slice(0, -'/advanced'.length)) : null;
  }

  has(widget: string, property: string): boolean { return this.#numbers.has(`${widget}.${property}`); }
  number(widget: string, property: string, fallback = 0): number { return this.#numbers.get(`${widget}.${property}`)?.value ?? fallback; }
  origin(widget: string, property = 'x'): Origin | undefined { return this.#numbers.get(`${widget}.${property}`)?.origin; }
  rect(widget: string): Rect {
    return { x: this.number(widget, 'x'), y: this.number(widget, 'y'), width: this.number(widget, 'width'), height: this.number(widget, 'height') };
  }
  colour(widget: string, property: string, fallback = 0): number { return this.#colours.get(`${widget}.${property}`) ?? fallback; }
  /** Entry of the theme's colour table. */
  entry(index: number, fallback = 0): number { return this.#table.get(index) ?? fallback; }
  /** State 6 stands for all states, a single state overrides it. */
  state(widget: string, state: number, part: 'text' | 'fill' | 'frame'): number | undefined {
    return this.#colours.get(`${widget}.state:${state}:${part}`) ?? this.#colours.get(`${widget}.state:6:${part}`);
  }
  stateNumber(widget: string, state: number, property: string): number | undefined {
    return this.#numbers.get(`${widget}.state:${state}:${property}`)?.value ?? this.#numbers.get(`${widget}.state:6:${property}`)?.value;
  }
  pictureId(resource: number): string | undefined { return this.#pictures.get(resource); }
}

export interface SetupFont {
  font: TextFont;
  /** From the top of the text to its baseline. */
  baseline: number;
  /** Distance between two lines, which is also the height the setup centres with. */
  line: number;
  /** Text width as the setup measures it: one pixel more for every space than it draws. */
  measure(text: string): number;
}

/** Pictures and fonts of the page. The text rules follow the font code of the setup module. */
export class PageAssets {
  readonly #pictures: PictureCache;
  readonly #library: FontLibrary;
  readonly #files: InterfaceResources['fonts'];
  readonly #data: PageData;
  readonly #fonts = new Map<number, SetupFont | null>();

  constructor(canvasKit: unknown, resources: InterfaceResources, data: PageData) {
    this.#data = data;
    this.#pictures = new PictureCache(canvasKit, resources);
    this.#library = new FontLibrary(canvasKit);
    this.#files = TEXT.fonts.flatMap((guid) => resources.fonts.find((f) => f.kind === 'truetype' && f.origin.moduleGuid === guid) ?? []);
  }

  picture(resource: number): Picture | null {
    const id = this.#data.pictureId(resource);
    return id === undefined ? null : this.#pictures.get(id);
  }

  font(size: number): SetupFont | null {
    let known = this.#fonts.get(size);
    if (known === undefined) this.#fonts.set(size, known = this.#make(size));
    return known;
  }

  #make(size: number): SetupFont | null {
    const [first, second] = this.#files;
    const metrics = first ? readLineMetrics(first.bytes) : null;
    if (!first || !metrics) return null;
    const em = size * TEXT.em;
    const options = { size: em, wholeAdvances: 'cut', spaceAdvance: Math.trunc(Math.trunc(em) / 2), hinting: 'none' } as const;
    const fallback = second ? this.#library.outline(second, options) : null;
    const font = this.#library.outline(first, { ...options, ...(fallback ? { fallback } : {}) });
    if (!font) return null;
    return {
      font,
      baseline: Math.trunc((metrics.ascent + metrics.descent) * em + size * TEXT.shift),
      line: Math.trunc((metrics.ascent + metrics.gap) * em),
      measure: (text) => font.width(text) + (text.split(' ').length - 1),
    };
  }

  dispose(): void {
    this.#pictures.dispose();
    this.#library.dispose();
  }
}

/** Ascent, descent (negative) and line gap of a TrueType file in em, from its `hhea` table as the setup reads them. */
export function readLineMetrics(bytes: Uint8Array): { ascent: number; descent: number; gap: number } | null {
  const v = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  if (bytes.length < 12) return null;
  const table = (tag: number, need: number): number | null => {
    const count = Math.min(v.getUint16(4), 256);
    for (let i = 0; i < count && 12 + 16 * i + 16 <= bytes.length; i++) {
      if (v.getUint32(12 + 16 * i) !== tag) continue;
      const at = v.getUint32(12 + 16 * i + 8);
      return at + need <= bytes.length ? at : null;
    }
    return null;
  };
  const head = table(0x68656164, 54);
  const hhea = table(0x68686561, 36);
  const units = head === null ? 0 : v.getUint16(head + 18);
  if (hhea === null || units === 0) return null;
  return { ascent: v.getInt16(hhea + 4) / units, descent: v.getInt16(hhea + 6) / units, gap: v.getInt16(hhea + 8) / units };
}
