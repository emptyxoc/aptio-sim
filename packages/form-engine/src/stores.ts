import type { DefaultSource, FirmwareModel, OptionValue, Question, VarStore } from '@aptio/contracts';

/** A variable's size field is 16 bits wide in the forms; anything far above it is a damaged file. */
const MAX_STORE = 1 << 20;
const MAX_TOTAL = 1 << 24;
const MAX_LIST = 255;
const MAX_STRING = 1024;

export interface Store {
  id: string;
  current: Uint8Array;
  saved: Uint8Array;
  user: Uint8Array | null;
  /** What loading the defaults gives, worked out from the fixed values below and the state at that moment. */
  optimized: Uint8Array;
  failsafe: Uint8Array;
  fixedOptimized: Uint8Array;
  fixedFailsafe: Uint8Array;
  /** Bits that have a fixed default. Loading defaults leaves the others alone, as EDK II does. */
  known: Uint8Array;
  /** Bits whose default comes from setupdata or better, which calculated form defaults must not replace. */
  strong: Uint8Array;
  /** Bytes filled from the firmware's own default contents. */
  covered: number;
  coveredBy: string;
  /** Bytes that drivers set on a real board. The mask is nonzero where one is set. */
  machine: { mask: Uint8Array; bytes: Uint8Array } | null;
}

export interface Place {
  store: Store;
  offset: number;
  /** Whole value: element width times count for lists, two bytes per character for strings. */
  length: number;
  /** One element. */
  width: number;
  /** Absolute position in the store, for bit fields only. */
  bitPos?: number;
  bitWidth?: number;
}

export type Layer = 'current' | 'saved' | 'optimized' | 'failsafe';

/** Later entries win when several questions describe the same bytes (plan 6.6). */
const RANK: Record<DefaultSource, number> = {
  none: 0,
  'inferred-minimum': 1,
  'ifr-checkbox-flag': 2,
  'ifr-option-flag': 3,
  'ifr-default': 4,
  setupdata: 5,
  'platform-defaults': 6,
  'nvar-stddefaults': 7,
};
const RANKS = 8;
/** The place of calculated form defaults. */
const FORM_RANK = RANK['ifr-default'];
/** At or above this rank a value comes from the same place as the store's default contents. */
const STORE_RANK = 6;

export function holdsValue(q: Question): boolean {
  return q.kind !== 'action' && q.kind !== 'ref' && q.kind !== 'resetButton' && q.kind !== 'password';
}

/** Whole number for any stored form of an option value, or null when it is not a number. */
export function toRaw(value: unknown): bigint | null {
  if (typeof value === 'boolean') return value ? 1n : 0n;
  if (typeof value === 'number') return Number.isInteger(value) ? BigInt(value) : null;
  if (typeof value === 'string' && /^\s*(-?\d{1,20}|0x[0-9a-f]{1,16})\s*$/i.test(value)) return BigInt(value.trim());
  return null;
}

/** Numbers up to 2^53 stay numbers; larger ones become decimal text, as the contract says. */
export function fromRaw(raw: bigint): number | string {
  return raw <= BigInt(Number.MAX_SAFE_INTEGER) && raw >= BigInt(Number.MIN_SAFE_INTEGER) ? Number(raw) : raw.toString();
}

export function bitsOf(q: Question): number {
  return q.storage?.bitWidth ?? (q.storage?.width ?? (q.kind === 'checkbox' ? 1 : 8)) * 8;
}

/** Signed questions store two's complement; values and ranges are used as the user sees them. */
export function displayed(q: Question, raw: bigint): bigint {
  const bits = Math.min(64, Math.max(1, bitsOf(q)));
  return q.radix === 'signed' ? BigInt.asIntN(bits, raw) : BigInt.asUintN(bits, raw);
}

function equal(a: Uint8Array, b: Uint8Array, from = 0, to = a.length): boolean {
  for (let i = from; i < to; i++) if (a[i] !== b[i]) return false;
  return true;
}

export class Stores {
  readonly all: Store[] = [];
  /** Keys of questions whose default is the first option or the minimum, because the firmware names none. */
  readonly guessed = new Set<string>();
  /** Questions with calculated defaults, weakest source first. */
  readonly computed: Question[] = [];
  /** Questions without any default. */
  private readonly open: Question[] = [];
  private readonly byId = new Map<string, Store>();
  private readonly nameValue = new Set<string>();
  private readonly places = new Map<Question, Place>();
  private total = 0;

  constructor(model: FirmwareModel) {
    const setOfStore = new Map<string, string | undefined>();
    const inVariant = new Map<string, string>();
    // A form set of several variants is common to them, so its variables are too.
    const listed = new Map<string, number>();
    for (const v of model.variants) for (const id of v.formSetIds) listed.set(id, (listed.get(id) ?? 0) + 1);
    for (const v of model.variants) for (const id of v.formSetIds) if (listed.get(id) === 1) inVariant.set(id, v.id);
    for (const fs of model.formSets) if (fs.variantId) inVariant.set(fs.id, fs.variantId);
    for (const vs of model.varStores) setOfStore.set(vs.id, inVariant.get(vs.id.slice(0, vs.id.lastIndexOf('/'))));

    // Form sets that name the same variable share its bytes, as they do on the board. Setup modules for
    // different CPUs reuse one variable name with different layouts, so those stay apart.
    const nameOf = (vs: VarStore): string => `${vs.guid.toUpperCase()}/${vs.name}`;
    const common = new Set<string>();
    for (const vs of model.varStores) if (setOfStore.get(vs.id) === undefined) common.add(nameOf(vs));
    // The same holds without variant data: AM4 images carry one CBS module per CPU family, all with one
    // form set GUID and a variable "AmdSetup" of 1447, 1448, 1471 or 1553 bytes (ASUS B550-PLUS 3645).
    const guidOf = new Map(model.formSets.map((fs) => [fs.id, fs.guid.toUpperCase()]));
    const sizes = new Map<string, Map<string, Set<number>>>();
    for (const vs of model.varStores) {
      const name = nameOf(vs);
      const byGuid = sizes.get(name) ?? new Map<string, Set<number>>();
      sizes.set(name, byGuid);
      const guid = guidOf.get(vs.id.slice(0, vs.id.lastIndexOf('/'))) ?? '';
      byGuid.set(guid, (byGuid.get(guid) ?? new Set()).add(vs.size));
    }
    const layouts = new Map<string, Set<number>>();
    for (const [name, byGuid] of sizes) for (const set of byGuid.values()) if (set.size > 1) layouts.set(name, set);
    const groups = new Map<string, VarStore[]>();
    for (const vs of model.varStores) {
      if (vs.kind === 'nameValue') { this.nameValue.add(vs.id); continue; }
      const name = nameOf(vs);
      const shared = common.has(name) ? name : `${setOfStore.get(vs.id) ?? ''}|${name}`;
      const key = !vs.name && !vs.guid ? `#${vs.id}` : layouts.get(name)?.has(vs.size) ? `${shared}|${vs.size}` : shared;
      const group = groups.get(key);
      if (group) group.push(vs);
      else groups.set(key, [vs]);
    }
    for (const group of groups.values()) {
      let size = 0;
      for (const vs of group) if (vs.size > size && vs.size <= MAX_STORE) size = vs.size;
      for (const vs of group) {
        const d = vs.defaults?.standard?.length ?? 0;
        if (d > size && d <= MAX_STORE) size = d;
      }
      const store = this.add(group[0]!.id, size);
      if (!store) continue;
      for (const vs of group) this.byId.set(vs.id, store);
      const source = group.find((vs) => vs.defaults?.standard ?? vs.defaults?.manufacturing)?.defaults;
      if (source) {
        const standard = source.standard ?? source.manufacturing!;
        const manufacturing = source.manufacturing ?? standard;
        store.fixedOptimized.set(standard.subarray(0, size));
        store.fixedFailsafe.set(manufacturing.subarray(0, size));
        store.covered = Math.min(size, standard.length, manufacturing.length);
        store.known.fill(0xff, 0, store.covered);
        store.strong.fill(0xff, 0, store.covered);
        store.coveredBy = source.source;
      }
    }

    const buckets: Question[][] = Array.from({ length: RANKS }, () => []);
    for (const fs of model.formSets) {
      for (const form of fs.forms) {
        for (const item of form.items) {
          if (item.kind === 'subtitle' || item.kind === 'text' || !holdsValue(item)) continue;
          this.place(item);
          buckets[RANK[item.defaults.source] ?? 0]!.push(item);
        }
      }
    }
    for (let rank = 0; rank < RANKS; rank++) {
      for (const q of buckets[rank]!) {
        const place = this.place(q);
        if (rank < STORE_RANK && place.offset + place.length <= place.store.covered) continue;
        if (rank <= FORM_RANK && q.defaults.computed?.length) { this.computed.push(q); continue; }
        const standard = q.defaults.standard ?? this.impliedDefault(q);
        if (standard === undefined) { this.open.push(q); continue; }
        this.setFixed(q, standard, q.defaults.failsafe ?? standard);
        if (rank > FORM_RANK) this.mark(place, place.store.strong);
      }
    }
  }

  /** Sets a default that holds from now on. */
  setFixed(q: Question, standard: OptionValue | number[], failsafe: OptionValue | number[]): void {
    const place = this.place(q);
    if (this.write(q, place, place.store.fixedOptimized, standard)) this.mark(place, place.store.known);
    this.write(q, place, place.store.fixedFailsafe, failsafe);
  }

  private mark(place: Place, mask: Uint8Array): void {
    if (place.bitPos === undefined) { mask.fill(0xff, place.offset, place.offset + place.length); return; }
    for (let bit = place.bitPos; bit < place.bitPos + place.bitWidth!; bit++) mask[bit >> 3]! |= 1 << (bit & 7);
  }

  private isStrong(place: Place): boolean {
    const mask = place.store.strong;
    if (place.bitPos !== undefined) return ((mask[place.bitPos >> 3] ?? 0) & (1 << (place.bitPos & 7))) !== 0;
    for (let i = place.offset; i < place.offset + place.length; i++) if (mask[i] !== 0) return true;
    return false;
  }

  /**
   * Works out what loading one class of defaults would give right now. `compute` runs the calculated
   * defaults against this layer. One may depend on another, so they run until nothing moves, a few times
   * at most. Settings without a default keep their current value, or with `asBefore` the one from last time.
   */
  resolve(layer: 'optimized' | 'failsafe', compute: (q: Question) => OptionValue | number[] | null, asBefore = false): void {
    for (const s of this.all) {
      const fixed = layer === 'optimized' ? s.fixedOptimized : s.fixedFailsafe;
      const out = s[layer];
      const rest = asBefore ? out : s.current;
      for (let i = 0; i < out.length; i++) {
        const k = s.known[i]!;
        out[i] = (fixed[i]! & k) | (rest[i]! & ~k);
      }
    }
    const weak = this.computed.filter((q) => !this.isStrong(this.place(q)));
    for (let round = 0; round < 4; round++) {
      let moved = false;
      for (const q of weak) {
        const value = compute(q);
        if (value === null) continue;
        const place = this.place(q);
        const before = place.store[layer].slice(place.offset, place.offset + place.length);
        this.write(q, place, place.store[layer], value);
        this.overlay(place.store, place.store[layer]);
        if (!equal(before, place.store[layer].subarray(place.offset, place.offset + place.length))) moved = true;
      }
      if (!moved) break;
    }
    for (const q of this.open) {
      const place = this.place(q);
      if (!this.fallBack(q, place, place.store[layer])) continue;
      this.overlay(place.store, place.store[layer]);
      if (layer === 'optimized') this.guessed.add(q.key);
    }
  }

  private overlay(store: Store, bytes: Uint8Array): void {
    if (!store.machine) return;
    const { mask, bytes: from } = store.machine;
    for (let i = 0; i < mask.length; i++) if (mask[i] !== 0) bytes[i] = from[i]!;
  }

  /** Bytes that no user sets, in every layer. False when they do not fit, 'same' when nothing moved. */
  setMachine(id: string, offset: number, bytes: Uint8Array): 'written' | 'same' | false {
    // Places of questions without a variable have ids of this engine, which are no variables.
    const store = id.startsWith('~') ? undefined : this.byId.get(id);
    if (!store || !Number.isInteger(offset) || offset < 0 || offset + bytes.length > store.current.length) return false;
    const size = store.current.length;
    store.machine ??= { mask: new Uint8Array(size), bytes: new Uint8Array(size) };
    const end = offset + bytes.length;
    let moved = store.machine.mask.subarray(offset, end).includes(0);
    store.machine.mask.fill(1, offset, end);
    store.machine.bytes.set(bytes, offset);
    store.known.fill(0xff, offset, end);
    for (const layer of [store.current, store.saved, store.user, store.optimized, store.failsafe, store.fixedOptimized, store.fixedFailsafe]) {
      if (!layer || equal(bytes, layer.subarray(offset, end))) continue;
      layer.set(bytes, offset);
      moved = true;
    }
    return moved ? 'written' : 'same';
  }

  /** Drivers write their bytes at every start, whatever was loaded before. */
  applyMachine(): void {
    for (const s of this.all) {
      if (!s.machine) continue;
      for (const layer of [s.current, s.saved, s.user]) if (layer) this.overlay(s, layer);
    }
  }

  isMachine(place: Place): boolean {
    return place.store.machine?.mask.subarray(place.offset, place.offset + place.length).includes(1) ?? false;
  }

  /** Without any default, a value the form itself forbids becomes the first option or the minimum (plan 6.6, step 5). */
  private fallBack(q: Question, place: Place, bytes: Uint8Array): boolean {
    let value: OptionValue | undefined;
    if (q.kind === 'oneOf' && q.options && q.options.length > 0) {
      const now = displayed(q, this.readRaw(place, bytes));
      const legal = q.options.some((o) => { const raw = toRaw(o.value); return raw !== null && displayed(q, raw) === now; });
      if (!legal) value = q.options[0]!.value;
    } else if (q.kind === 'numeric' && q.range && Number.isFinite(q.range.min) && Number.isFinite(q.range.max) && q.range.max > q.range.min) {
      const now = Number(displayed(q, this.readRaw(place, bytes)));
      if (now < q.range.min || now > q.range.max) value = Math.trunc(q.range.min);
    }
    return value !== undefined && this.write(q, place, bytes, value);
  }

  /** An ordered list without a default keeps the order in which the form declares its options. */
  private impliedDefault(q: Question): number[] | undefined {
    if (q.kind !== 'orderedList' || !q.options) return undefined;
    const out: number[] = [];
    for (const o of q.options.slice(0, MAX_LIST)) {
      const raw = toRaw(o.value);
      if (raw !== null) out.push(Number(raw));
    }
    return out;
  }

  private add(id: string, size: number): Store | null {
    if (this.total + size > MAX_TOTAL) return null;
    this.total += size;
    const store: Store = {
      id, current: new Uint8Array(size), saved: new Uint8Array(size), user: null,
      optimized: new Uint8Array(size), failsafe: new Uint8Array(size), fixedOptimized: new Uint8Array(size), fixedFailsafe: new Uint8Array(size),
      known: new Uint8Array(size), strong: new Uint8Array(size), covered: 0, coveredBy: '', machine: null,
    };
    this.all.push(store);
    this.byId.set(id, store);
    return store;
  }

  storeById(id: string): Store | undefined {
    return this.byId.get(id);
  }

  place(q: Question): Place {
    const known = this.places.get(q);
    if (known) return known;
    const place = this.locate(q);
    this.places.set(q, place);
    return place;
  }

  private locate(q: Question): Place {
    const width = q.storage?.width ?? (q.kind === 'numeric' || q.kind === 'oneOf' ? 8 : 1);
    let length: number;
    switch (q.kind) {
      case 'date': length = 4; break;
      case 'time': length = 3; break;
      case 'checkbox': length = 1; break;
      case 'orderedList':
        length = width * Math.min(MAX_LIST, Math.max(1, q.maxContainers ?? 0, q.maxContainers ? 0 : q.options?.length ?? 0));
        break;
      case 'string': length = 2 * Math.min(MAX_STRING, Math.max(1, q.maxLength ?? 0)); break;
      default: length = width;
    }
    const st = q.storage;
    if (st) {
      // For name/value stores the offset field is the string ID of the value's name.
      if (this.nameValue.has(st.varStoreId)) return this.privatePlace(`~name/${st.varStoreId}/${st.offset}`, length, width);
      const store = this.byId.get(st.varStoreId);
      if (store && st.offset >= 0 && st.offset <= MAX_STORE) {
        if (st.bitWidth && st.bitWidth <= 64) {
          const bitPos = st.offset * 8 + (st.bitOffset ?? 0);
          const first = bitPos >> 3;
          const last = (bitPos + st.bitWidth + 7) >> 3;
          if (last <= store.current.length) return { store, offset: first, length: last - first, width, bitPos, bitWidth: st.bitWidth };
        } else if (st.offset + length <= store.current.length) {
          return { store, offset: st.offset, length, width };
        }
      }
    }
    return this.privatePlace(`~private/${q.key}`, length, width);
  }

  private privatePlace(id: string, length: number, width: number): Place {
    const known = this.byId.get(id);
    const store = known && known.current.length >= length ? known : this.add(id, length) ?? this.add(id, 0)!;
    return { store, offset: 0, length: Math.min(length, store.current.length), width };
  }

  /** Raw, zero-extended integer of a one-element question. */
  readRaw(place: Place, bytes: Uint8Array): bigint {
    if (place.bitPos !== undefined) {
      const end = place.offset + place.length;
      let v = 0n;
      for (let i = end - 1; i >= place.offset; i--) v = (v << 8n) | BigInt(bytes[i] ?? 0);
      return BigInt.asUintN(place.bitWidth!, v >> BigInt(place.bitPos - place.offset * 8));
    }
    return this.readElement(bytes, place.offset, Math.min(place.width, place.length));
  }

  private readElement(bytes: Uint8Array, offset: number, width: number): bigint {
    if (width <= 4) {
      let n = 0;
      for (let i = width - 1; i >= 0; i--) n = n * 256 + (bytes[offset + i] ?? 0);
      return BigInt(n);
    }
    let v = 0n;
    for (let i = width - 1; i >= 0; i--) v = (v << 8n) | BigInt(bytes[offset + i] ?? 0);
    return v;
  }

  private writeElement(bytes: Uint8Array, offset: number, width: number, raw: bigint): void {
    let v = BigInt.asUintN(64, raw);
    for (let i = 0; i < width && offset + i < bytes.length; i++) {
      bytes[offset + i] = Number(v & 0xffn);
      v >>= 8n;
    }
  }

  readList(place: Place, bytes: Uint8Array): number[] {
    const out: number[] = [];
    for (let i = 0; i + place.width <= place.length; i += place.width) {
      out.push(Number(this.readElement(bytes, place.offset + i, place.width)));
    }
    return out;
  }

  readText(place: Place, bytes: Uint8Array): string {
    let s = '';
    for (let i = 0; i + 1 < place.length; i += 2) {
      const c = bytes[place.offset + i]! | (bytes[place.offset + i + 1]! << 8);
      if (c === 0) break;
      s += String.fromCharCode(c);
    }
    return s;
  }

  slice(place: Place, layer: Layer): Uint8Array {
    return place.store[layer].slice(place.offset, place.offset + place.length);
  }

  /** False when the value has the wrong type; nothing is written then. */
  write(q: Question, place: Place, bytes: Uint8Array, value: OptionValue | number[]): boolean {
    switch (q.kind) {
      case 'date': {
        if (!Array.isArray(value) || value.length < 3) return false;
        if (place.length < 4) return false;
        this.writeElement(bytes, place.offset, 2, BigInt(Math.trunc(value[0]!) || 0));
        bytes[place.offset + 2] = value[1]!;
        bytes[place.offset + 3] = value[2]!;
        return true;
      }
      case 'time': {
        if (!Array.isArray(value) || value.length < 3 || place.length < 3) return false;
        for (let i = 0; i < 3; i++) bytes[place.offset + i] = value[i]!;
        return true;
      }
      case 'orderedList': {
        if (!Array.isArray(value)) return false;
        bytes.fill(0, place.offset, place.offset + place.length);
        for (let i = 0; i < value.length && (i + 1) * place.width <= place.length; i++) {
          this.writeElement(bytes, place.offset + i * place.width, place.width, BigInt(Math.trunc(value[i]!) || 0));
        }
        return true;
      }
      case 'string': {
        if (typeof value !== 'string') return false;
        bytes.fill(0, place.offset, place.offset + place.length);
        for (let i = 0; i < value.length && 2 * i + 1 < place.length; i++) {
          this.writeElement(bytes, place.offset + 2 * i, 2, BigInt(value.charCodeAt(i)));
        }
        return true;
      }
      default: {
        if (Array.isArray(value)) return false;
        const raw = toRaw(value);
        if (raw === null) return false;
        if (place.bitPos === undefined) {
          this.writeElement(bytes, place.offset, Math.min(place.width, place.length), raw);
          return true;
        }
        const shift = BigInt(place.bitPos - place.offset * 8);
        const mask = ((1n << BigInt(place.bitWidth!)) - 1n) << shift;
        const field = (BigInt.asUintN(place.bitWidth!, raw) << shift) & mask;
        for (let i = 0; i < place.length; i++) {
          const m = Number((mask >> BigInt(8 * i)) & 0xffn);
          const f = Number((field >> BigInt(8 * i)) & 0xffn);
          bytes[place.offset + i] = (bytes[place.offset + i]! & ~m) | f;
        }
        return true;
      }
    }
  }

  /** Does this question's own part differ between two layers? */
  differs(place: Place, a: Layer, b: Layer): boolean {
    const x = place.store[a];
    const y = place.store[b];
    if (place.bitPos !== undefined) return this.readRaw(place, x) !== this.readRaw(place, y);
    return !equal(x, y, place.offset, place.offset + place.length);
  }

  isDirty(store: Store): boolean {
    return !equal(store.current, store.saved);
  }

  load(layer: Exclude<Layer, 'current'> | 'user'): void {
    for (const s of this.all) {
      const from = s[layer];
      if (from) s.current.set(from);
    }
  }

  commit(): void {
    for (const s of this.all) s.saved.set(s.current);
  }

  keepUserDefaults(): void {
    for (const s of this.all) s.user = s.current.slice();
  }

  /**
   * Plain ids hold the saved variables, which is what the board's flash would hold. Unsaved edits and
   * user defaults follow under a suffix, only where they exist.
   */
  snapshot(): Record<string, Uint8Array> {
    const out: Record<string, Uint8Array> = {};
    for (const s of this.all) {
      if (s.current.length === 0) continue;
      out[s.id] = s.saved.slice();
      if (this.isDirty(s)) out[`${s.id}${EDITED}`] = s.current.slice();
      if (s.user) out[`${s.id}${USER}`] = s.user.slice();
    }
    return out;
  }

  /** Stores of another size are skipped, because their layout is another one. */
  restore(snapshot: Record<string, Uint8Array>): void {
    for (const s of this.all) {
      const saved = snapshot[s.id];
      if (!(saved instanceof Uint8Array) || saved.length !== s.saved.length) continue;
      s.saved.set(saved);
      const edited = snapshot[`${s.id}${EDITED}`];
      s.current.set(edited instanceof Uint8Array && edited.length === saved.length ? edited : saved);
      const user = snapshot[`${s.id}${USER}`];
      s.user = user instanceof Uint8Array && user.length === saved.length ? user.slice() : null;
    }
  }
}

const EDITED = '@edited';
const USER = '@user';
