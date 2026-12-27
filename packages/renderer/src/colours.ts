import type { ColourRecord, Origin } from '@aptio/contracts';

/** Colours are 0xAARRGGBB numbers everywhere in the toolkit, as in ColourRecord. */
export type Argb = number;

export function rgb(hex: number): Argb {
  return ((0xff000000 | (hex & 0xffffff)) >>> 0);
}

/** 0 = transparent, 1 = the colour's own alpha. */
export function withAlpha(argb: Argb, factor: number): Argb {
  const a = Math.round((argb >>> 24) * Math.min(1, Math.max(0, factor)));
  return (((a << 24) | (argb & 0xffffff)) >>> 0);
}

export function parseHexColour(text: string): Argb {
  const t = text.replace('#', '');
  if (!/^(?:[0-9a-f]{6}|[0-9a-f]{8})$/i.test(t)) throw new Error(`Not a colour: ${text}`);
  return t.length === 6 ? rgb(parseInt(t, 16)) : parseInt(t, 16) >>> 0;
}

/** Skia's colour, 4 floats. 8-bit input survives the trip exactly. */
export function toSkia(argb: Argb): Float32Array {
  return Float32Array.of(((argb >>> 16) & 255) / 255, ((argb >>> 8) & 255) / 255, (argb & 255) / 255, (argb >>> 24) / 255);
}

export interface FoundColour { argb: Argb; origin: Origin; found: boolean }

/** Looks up colours the vendor stores as widget + property, optionally per theme. */
export class ColourTable {
  readonly #map = new Map<string, ColourRecord>();
  readonly #missing = new Set<string>();
  theme: string | undefined;

  constructor(records: ColourRecord[], theme?: string) {
    for (const r of records) {
      const key = `${r.theme ?? ''}|${r.widget}|${r.property}`;
      if (!this.#map.has(key)) this.#map.set(key, r);
    }
    this.theme = theme;
  }

  /** The record of the current theme, else the one without a theme, else the fallback. */
  find(widget: string | number, property: string | number, fallback: Argb, fallbackOrigin: Origin): FoundColour {
    const r = (this.theme !== undefined ? this.#map.get(`${this.theme}|${widget}|${property}`) : undefined)
      ?? this.#map.get(`|${widget}|${property}`);
    if (r) return { argb: r.argb, origin: r.origin, found: true };
    this.#missing.add(`${widget}/${property}`);
    return { argb: fallback, origin: fallbackOrigin, found: false };
  }

  get(widget: string | number, property: string | number, fallback: Argb): Argb {
    return this.find(widget, property, fallback, { tag: 'measured' }).argb;
  }

  /** Every lookup that used its fallback: shows a pack author what the file does not provide. */
  missing(): string[] { return [...this.#missing]; }
}
