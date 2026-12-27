import type { BorrowedItem, FirmwareModule, FormSet, Variant } from '@aptio/contracts';
import { u16, u32 } from '../forms/bytes.ts';
import { amdFamilyName, cpuIdsIn } from './variants.ts';

/**
 * Gigabyte AM5 boards name some rows of their page table only by a number, and one small driver per processor
 * family and topic turns {form number, prompt number} into a real form and prompt. Each driver does this in one
 * function without loops or calls: a chain of comparisons that ends in two stores. The function is read here as
 * the table it was compiled from. Nothing is run: every branch is followed once and only its conditions are noted.
 */
export interface MapEntry { fromForm: number; fromPrompt: number; form: number; prompt: number }

export interface RowMap {
  moduleGuid: string;
  moduleId: string;
  section: number;
  /** Offset of the function. */
  offset: number;
  /** Kind of row, the third field of the page record: 0xffe0 to 0xffe3. */
  kind: number;
  entries: MapEntry[];
}

/** Protocols through which AMITSE asks the drivers, in the order of the row kinds. */
const PROTOCOLS: [number, string][] = [
  [0xffe0, 'DF85B035-7A8B-4090-A9E7-C90649570462'], [0xffe1, 'C36F81B1-0DFE-4F33-AC9B-E2FBA791CBE7'],
  [0xffe2, 'C36F81B1-0DFE-4F33-AC9B-2EFB7A91CBE7'], [0xffe3, '8BC1A482-198A-4166-AB85-773413169309'],
];

const MAX_STEPS = 4096;
const MAX_PATHS = 512;
const MAX_TRIES = 256;

type Field = 'form' | 'prompt';
/** What a register holds: a number, a field of the record minus a number, or the address of a field. */
type Held = { is: 'number'; value: number } | { is: 'field'; field: Field; minus: number } | { is: 'address'; field: Field };

interface Path {
  at: number;
  registers: Map<number, Held>;
  known: Partial<Record<Field, number>>;
  not: Record<Field, number[]>;
  stored: Partial<Record<Field, number>>;
  /** The last comparison: equal when the field has this value, or already decided. */
  compared: { field: Field; value: number } | boolean | null;
}

const RCX = 1;
const RDX = 2;

/** Null when the bytes at `start` are anything but such a function. */
export function readRowMap(d: Uint8Array, start: number): MapEntry[] | null {
  const out: MapEntry[] = [];
  const paths: Path[] = [{
    at: start, registers: new Map<number, Held>([[RCX, { is: 'address', field: 'form' }], [RDX, { is: 'address', field: 'prompt' }]]),
    known: {}, not: { form: [], prompt: [] }, stored: {}, compared: null,
  }];
  let steps = 0;
  let count = 1;
  while (paths.length > 0) {
    const p = paths.pop()!;
    for (;;) {
      if (++steps > MAX_STEPS || p.at < 0 || p.at + 12 > d.length) return null;
      const next = step(d, p);
      if (next === null) return null;
      if (next === 'end') {
        const { form: fromForm, prompt: fromPrompt } = p.known;
        const { form, prompt } = p.stored;
        if (fromForm !== undefined && fromPrompt !== undefined && form !== undefined && prompt !== undefined) out.push({ fromForm, fromPrompt, form, prompt });
        break;
      }
      if (next === 'on') continue;
      if (next.length === 0) break;
      if ((count += next.length - 1) > MAX_PATHS) return null;
      paths.push(...next);
      break;
    }
  }
  return out;
}

/** One instruction: goes on in place, ends, splits into the paths that are possible, or null when it is unknown. */
function step(d: Uint8Array, p: Path): 'on' | 'end' | Path[] | null {
  let o = p.at;
  const word = d[o] === 0x66;
  if (word) o++;
  let rex = 0;
  if (d[o]! >= 0x40 && d[o]! <= 0x4f) rex = d[o++]!;
  // 64-bit operands and index registers do not occur here
  if (rex & 0x0a) return null;
  const op = d[o++]!;
  const reg = (m: number): number => ((m >> 3) & 7) | (rex & 4 ? 8 : 0);
  const rm = (m: number): number => (m & 7) | (rex & 1 ? 8 : 0);
  const number = (r: number): number | null => {
    const h = p.registers.get(r);
    if (h?.is === 'number') return h.value;
    if (h?.is === 'field' && p.known[h.field] !== undefined) return p.known[h.field]! - h.minus;
    return null;
  };
  const compare = (h: Held | undefined, value: number): boolean => {
    if (h?.is === 'number') p.compared = h.value === value;
    else if (h?.is === 'field') p.compared = p.known[h.field] !== undefined ? p.known[h.field]! - h.minus === value : { field: h.field, value: h.minus + value };
    else return false;
    return true;
  };
  const field = (m: number): Field | null => {
    const h = m >> 6 === 0 && (m & 7) !== 4 && (m & 7) !== 5 ? p.registers.get(rm(m)) : undefined;
    return h?.is === 'address' ? h.field : null;
  };
  /** The field as it came in; a changed one is never read again by these functions. */
  const fresh = (f: Field | null): Held | undefined => (f && p.stored[f] === undefined ? { is: 'field', field: f, minus: 0 } : undefined);
  const subtract = (r: number, value: number): boolean => {
    const h = p.registers.get(r);
    if (!compare(h, value)) return false;
    p.registers.set(r, h!.is === 'number' ? { is: 'number', value: h!.value - value } : { is: 'field', field: (h as { field: Field }).field, minus: (h as { minus: number }).minus + value });
    return true;
  };
  const go = (length: number): 'on' => { p.at = o + length; return 'on'; };
  const signed8 = (at: number): number => (d[at]! << 24) >> 24;
  const signed32 = (at: number): number => u32(d, at) | 0;
  const branch = (equal: boolean, target: number, after: number): Path[] | null => {
    if (p.compared === null || word) return null;
    const c = p.compared;
    if (typeof c === 'boolean') return [{ ...p, at: c === equal ? target : after }];
    const copy = (at: number): Path => ({ ...p, at, registers: new Map(p.registers), known: { ...p.known }, not: { form: [...p.not.form], prompt: [...p.not.prompt] }, stored: { ...p.stored }, compared: null });
    const yes = copy(equal ? target : after);
    yes.known[c.field] = c.value;
    const no = copy(equal ? after : target);
    no.not[c.field].push(c.value);
    return p.not[c.field].includes(c.value) || c.value < 0 || c.value > 0xffff ? [no] : [yes, no];
  };

  if (op === 0xc3) return word || rex ? null : 'end';
  if (op === 0x74 || op === 0x75) return branch(op === 0x74, o + 1 + signed8(o), o + 1);
  if (op === 0xeb) { p.at = o + 1 + signed8(o); return 'on'; }
  if (op === 0xe9 && !word) { p.at = o + 4 + signed32(o); return 'on'; }
  if (op >= 0xb8 && op <= 0xbf && !word) { p.registers.set((op & 7) | (rex & 1 ? 8 : 0), { is: 'number', value: u32(d, o) }); return go(4); }
  const m = d[o++]!;
  if (op === 0x0f) {
    if (m === 0x84 || m === 0x85) return branch(m === 0x84, o + 4 + signed32(o), o + 4);
    if (m !== 0xb7 || word) return null;
    const source = fresh(field(d[o]!));
    if (!source) return null;
    p.registers.set(reg(d[o]!), source);
    return go(1);
  }
  if ((op === 0x81 || op === 0x83) && m >> 6 === 3 && !word) {
    const value = op === 0x83 ? signed8(o) : signed32(o);
    const done = reg(m & 0x3f) % 8 === 5 ? subtract(rm(m), value) : reg(m & 0x3f) % 8 === 7 && compare(p.registers.get(rm(m)), value);
    return done ? go(op === 0x83 ? 1 : 4) : null;
  }
  if ((op === 0x2b || op === 0x3b) && m >> 6 === 3 && !word) {
    const value = number(rm(m));
    if (value === null) return null;
    return (op === 0x2b ? subtract(reg(m), value) : compare(p.registers.get(reg(m)), value)) ? go(0) : null;
  }
  if (!word) return null;
  const target = field(m);
  if (!target) return null;
  if (op === 0x39) {
    const value = number(reg(m));
    return value !== null && compare(fresh(target), value & 0xffff) ? go(0) : null;
  }
  if ((op === 0x81 || op === 0x83) && ((m >> 3) & 7) === 7) return compare(fresh(target), op === 0x83 ? signed8(o) & 0xffff : u16(d, o)) ? go(op === 0x83 ? 1 : 2) : null;
  if (op === 0xc7 && ((m >> 3) & 7) === 0) { p.stored[target] = u16(d, o); return go(2); }
  return null;
}

/** Row maps of the drivers that name one of the protocols. `wanted` holds the form numbers per row kind. */
export function findRowMaps(modules: FirmwareModule[], wanted: Map<number, Set<number>>): RowMap[] {
  const out: RowMap[] = [];
  for (const module of modules) {
    module.sections.forEach((s, section) => {
      if (s.kind !== 'pe32' && s.kind !== 'te') return;
      const kinds = PROTOCOLS.filter(([kind, guid]) => wanted.has(kind) && indexOfGuid(s.data, guid) >= 0).map(([kind]) => kind);
      if (kinds.length === 0) return;
      let tries = 0;
      for (const offset of starts(s.data)) {
        if (++tries > MAX_TRIES) break;
        const entries = readRowMap(s.data, offset);
        if (!entries || entries.length === 0) continue;
        // A driver may use one protocol and offer another: the numbers tell which one the function belongs to
        const kind = kinds.find((k) => entries.some((e) => wanted.get(k)!.has(e.fromForm)));
        if (kind !== undefined) out.push({ moduleGuid: module.guid, moduleId: module.id, section, offset, kind, entries });
      }
    });
  }
  return out;
}

/** Both ways such a function begins: movzx r8d,[rcx] / sub r8d,number and mov eax,number / cmp [rcx],ax. */
function* starts(d: Uint8Array): Iterable<number> {
  for (let o = 0; o + 16 <= d.length; o++) {
    if (d[o] === 0x44 && d[o + 1] === 0x0f && d[o + 2] === 0xb7 && d[o + 3] === 0x01 && d[o + 4] === 0x41 && d[o + 5] === 0x81 && d[o + 6] === 0xe8) yield o;
    else if (d[o] === 0xb8 && d[o + 3] === 0 && d[o + 4] === 0 && d[o + 5] === 0x66 && d[o + 6] === 0x39 && d[o + 7] === 0x01) yield o;
  }
}

function indexOfGuid(d: Uint8Array, guid: string): number {
  const h = guid.replaceAll('-', '');
  const b = Array.from({ length: 16 }, (_, i) => parseInt(h.slice(2 * i, 2 * i + 2), 16));
  const bytes = [b[3]!, b[2]!, b[1]!, b[0]!, b[5]!, b[4]!, b[7]!, b[6]!, ...b.slice(8)];
  for (let o = d.indexOf(bytes[0]!); o >= 0 && o + 16 <= d.length; o = d.indexOf(bytes[0]!, o + 1)) {
    if (bytes.every((x, i) => d[o + i] === x)) return o;
  }
  return -1;
}

export interface RowLookup {
  /** Items for a row; none when no processor family of this board has it. */
  find(kind: number, fromForm: number, fromPrompt: number): Omit<BorrowedItem, 'before'>[];
  maps: RowMap[];
}

/**
 * The form set is not part of the map. One that belongs to the driver's processor family counts, or for drivers of no
 * family one of no family. When several have such an item, the one with all rows of the driver as settings is
 * taken, and the result is marked as inferred.
 */
export function createRowLookup(maps: RowMap[], modules: FirmwareModule[], formSets: FormSet[], variants: Variant[], copies: Set<string>): RowLookup {
  const moduleById = new Map(modules.map((m) => [m.id, m]));
  const usable = formSets.filter((f) => !copies.has(f.id));
  const itemsOf = (fs: FormSet, e: MapEntry) => fs.forms.filter((f) => f.formId === e.form).flatMap((f) => f.items.filter((i) => i.promptId === e.prompt));
  const complete = (fs: FormSet, map: RowMap): boolean => map.entries.every((e) => itemsOf(fs, e).some((i) => i.kind !== 'text' && i.kind !== 'subtitle'));
  const homes = maps.map((map) => {
    const module = moduleById.get(map.moduleId);
    const family = module ? familyOf(module, formSets, variants) : undefined;
    return { map, sets: family === undefined ? [] : usable.filter((f) => (f.variantId ?? null) === family) };
  });
  return {
    maps,
    find(kind, fromForm, fromPrompt) {
      const out: Omit<BorrowedItem, 'before'>[] = [];
      for (const { map, sets } of homes) {
        if (map.kind !== kind) continue;
        const e = map.entries.find((x) => x.fromForm === fromForm && x.fromPrompt === fromPrompt);
        if (!e) continue;
        const hits = sets.filter((f) => itemsOf(f, e).length > 0);
        const best = hits.length > 1 ? hits.filter((f) => complete(f, map)) : hits;
        if (best.length !== 1) continue;
        const origin: BorrowedItem['origin'] = {
          tag: hits.length > 1 ? 'inferred' : 'extracted', moduleGuid: map.moduleGuid, offset: map.offset, ...(map.section ? { section: map.section } : {}),
          rule: hits.length > 1 ? 'form-set-with-all-rows-of-the-driver' : 'row-map-of-vendor-driver',
        };
        for (const i of itemsOf(best[0]!, e)) if (!out.some((x) => x.key === i.key)) out.push({ formSetId: best[0]!.id, key: i.key, origin });
      }
      return out;
    },
  };
}

/** The processor family a driver is for: by its own form set, or by the CPUID values it compares with. Null = none, undefined = unclear. */
function familyOf(module: FirmwareModule, formSets: FormSet[], variants: Variant[]): string | null | undefined {
  const own = formSets.find((f) => f.moduleId === module.id && f.variantId);
  if (own) return own.variantId!;
  const names = cpuIdsIn(module).map(amdFamilyName).filter((n) => n !== undefined);
  if (names.length === 0) return null;
  const fitting = variants.filter((v) => v.cpuFamilies?.some((f) => names.includes(f)));
  return fitting.length === 1 ? fitting[0]!.id : undefined;
}
