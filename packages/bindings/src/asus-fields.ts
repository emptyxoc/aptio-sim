import type { FirmwareModel, Origin, TextEntry } from '@aptio/contracts';

/** Page name of the records interface-assets reads from the Setup driver (number-fields.ts there). */
const FIELDS = 'asus/number-fields';
const TEXT_SIZE = 20;
/** From the highest of the four positions down (P8Z77-V 3ccf, Z890 Apex 34bf3). */
const COLOURS = ['\x1b[;42;m', '\x1b[;35;m', '\x1b[;43;m', '\x1b[;44;m'] as const;

interface Field {
  width: number; max: number; min: number; step: number; part: number; divisor: number;
  /** Stored number of the first position, and the distance of the next ones. */
  base: number; distance: number;
  /** Zero-based positions from which the text has a colour, lowest first. */
  colours: number[];
}

/**
 * ASUS's text fields hold a position: 0 is "Auto", 1 the lowest value, then one step each. Texts are written and read by the Setup
 * driver, as the functions named in the reader do it.
 */
export function createAsusFields(model: FirmwareModel): (key: string) => TextEntry | null {
  const records = model.resources.geometry.filter((g) => g.page === FIELDS);
  const entries = new Map<string, TextEntry>();
  if (records.length === 0) return () => null;
  const zeroIsAuto = records.some((g) => g.property === 'zeroIsAuto' && g.value === 1);
  const byId = new Map<string, TextEntry>();
  const byPlace = new Map<string, TextEntry>();
  for (const g of records) {
    if (g.property !== 'field' && g.property !== 'signed') continue;
    const [width, max, min, step, part, divisor, base, distance, ...colours] = (g.text ?? '').split(',').map(Number) as [number, number, number, number, number, number, number, number, ...number[]];
    const found = g.property === 'signed' ? signedEntry(width, max, min, g.value, g.origin) : entry({ width, max, min, step, part, divisor, base, distance, colours }, g.value, g.origin, zeroIsAuto);
    const [id, text, size] = String(g.widget).split(':');
    if (!byId.has(`${id}:${text}`)) byId.set(`${id}:${text}`, found);
    if (!byPlace.has(`${text}:${size}`)) byPlace.set(`${text}:${size}`, found);
  }
  const sizes = new Map(model.varStores.map((v) => [v.id, v.size]));
  for (const set of model.formSets) for (const form of set.forms) for (const q of form.items) {
    if (q.kind !== 'string' || !q.storage || entries.has(q.key)) continue;
    // The first AMD boards count the fields themselves instead of using question ids.
    const hit = byId.get(`${q.questionId}:${q.storage.offset}`) ?? byPlace.get(`${q.storage.offset}:${sizes.get(q.storage.varStoreId) ?? -1}`);
    if (hit) entries.set(q.key, hit);
  }
  return (key) => entries.get(key) ?? null;
}

/** Values around 0, which itself is "Auto". Only + and - change them; the driver ignores typed digits. */
function signedEntry(width: number, max: number, min: number, place: number, origin: Origin): TextEntry {
  const range = 256 ** width;
  const value = (stored: number): number => (stored >= range / 2 ? stored - range : stored);
  return {
    place, width, origin,
    text(stored) {
      const v = value(stored);
      return v === 0 ? 'Auto' : `${v > 0 ? '+' : '-'}${Math.abs(v)}`;
    },
    colour: () => '',
    accept: (text, stored) => (/^a/i.test(text) ? 0 : stored),
    next: (stored, direction) => (Math.max(min, Math.min(max, value(stored) + direction)) + range) % range,
  };
}

function entry(f: Field, place: number, origin: Origin, zeroIsAuto: boolean): TextEntry {
  const last = Math.floor(((f.max - f.min) * f.part) / f.step) + 1;
  const digits = String(f.divisor).length - 1;
  const position = (stored: number): number => (stored === 0 ? 0 : Math.max(1, Math.floor((stored - f.base) / f.distance) + 1));
  const store = (at: number): number => (at === 0 ? 0 : f.base + (at - 1) * f.distance);
  const value = (at: number): number => Math.floor(((at - 1) * f.step) / f.part) + f.min;

  /** Position of a typed text. Null when it is no number: the old value stays then. */
  const typed = (text: string): number | null => {
    if (text === '') return null;
    if (/^a/i.test(text)) return 0;
    const t = text.slice(0, TEXT_SIZE);
    if (!/^[0-9]*\.?[0-9]*$/.test(t)) return null;
    let whole = 0;
    let rest = 0;
    let scale = 0;
    for (const c of t) {
      if (c === '.') { scale = 1; continue; }
      if (scale === 0) whole = whole * 10 + Number(c);
      else {
        rest = rest * 10 + Number(c);
        scale *= 10;
        if (scale >= f.divisor) break;
      }
    }
    scale ||= 1;
    // Whole numbers with a digit after the point come out as 0, and the driver counts in 32 bits.
    const v = ((whole * scale + rest) * Math.floor(f.divisor / scale)) % 2 ** 32;
    if (v === 0 && zeroIsAuto) return 0;
    if (v < f.min) return 1;
    if (v > f.max) return last;
    const at = Math.floor(((v - f.min) * f.part) / f.step);
    return (v > Math.floor((at * f.step) / f.part) + f.min ? at + 1 : at) + 1;
  };

  return {
    place, width: f.width, origin,
    text(stored) {
      const at = position(stored);
      if (at === 0) return 'Auto';
      const v = value(at);
      return digits === 0 ? String(v) : `${Math.floor(v / f.divisor)}.${String(v % f.divisor).padStart(digits, '0')}`;
    },
    colour(stored) {
      const at = position(stored);
      if (at === 0) return '';
      for (let i = 3; i >= 0; i--) if (at - 1 >= (f.colours[i] ?? Infinity)) return COLOURS[3 - i]!;
      return '';
    },
    accept(text, stored) {
      const at = typed(text);
      return at === null ? stored : store(at);
    },
    next(stored, direction) {
      const at = position(stored);
      return store(direction > 0 ? Math.min(last, at + 1) : Math.max(0, at - 1));
    },
  };
}
