import type { KeyInput, NumberEntry, NumberRules, OptionValue } from '@aptio/contracts';

/** What a control did with a key. 'none' means: not for me. */
export type InputResult = 'none' | 'changed' | 'commit' | 'cancel';

export interface NumberFormat { min: number; max: number; step: number; radix: 'dec' | 'hex' | 'signed'; grid?: NumberRules['grid'] }

export function formatNumber(value: OptionValue, radix: NumberFormat['radix']): string {
  if (radix !== 'hex') return String(value);
  try {
    return BigInt(value === true ? 1 : value === false ? 0 : value).toString(16).toUpperCase();
  } catch {
    return String(value);
  }
}

/** Typing a number. The value itself does not change before `commit`. */
export class NumericInput {
  readonly format: NumberFormat;
  /** What is shown while editing. */
  text: string;
  /** True until the first digit: typing then replaces the old value. */
  fresh = true;
  error: string | null = null;
  readonly entry: NumberEntry | null;

  constructor(value: OptionValue, format: NumberFormat, entry: NumberEntry | null = null) {
    this.format = format;
    this.entry = entry;
    this.text = entry ? entry.edit(Number(value)) : formatNumber(value, format.radix);
  }

  maxDigits(): number {
    const { min, max, radix } = this.format;
    const base = radix === 'hex' ? 16 : 10;
    return Math.max(Math.abs(min).toString(base).length, Math.abs(max).toString(base).length);
  }

  key(k: KeyInput): InputResult {
    if (k.ctrl || k.alt) return 'none';
    if (k.key === 'Enter') return 'commit';
    if (k.key === 'Escape') return 'cancel';
    if (this.entry?.type) {
      const removes = k.key === 'Backspace' || k.key === 'Delete';
      const text = this.entry.type(this.fresh && !removes ? '' : this.text, k.key);
      if (text === null) return 'none';
      this.text = text;
      this.fresh = false;
      this.error = null;
      return 'changed';
    }
    if (k.key === 'Backspace') {
      this.text = this.fresh ? '' : this.text.slice(0, -1);
      this.fresh = false;
      this.error = null;
      return 'changed';
    }
    if (this.entry) return this.#translated(k.key, this.entry);
    const hex = this.format.radix === 'hex';
    if (k.key === '-' && this.format.radix === 'signed' && (this.fresh || this.text === '')) {
      this.text = '-';
      this.fresh = false;
      return 'changed';
    }
    if (!(hex ? /^[0-9a-f]$/i : /^[0-9]$/).test(k.key)) return 'none';
    const now = this.fresh ? '' : this.text;
    if (now.replace('-', '').length >= this.maxDigits()) return 'changed';
    this.text = now + k.key.toUpperCase();
    this.fresh = false;
    this.error = null;
    return 'changed';
  }

  /** Digits, one point, a leading sign, or a letter for a named value such as "Auto". */
  #translated(key: string, entry: NumberEntry): InputResult {
    const now = this.fresh ? '' : this.text;
    const letter = /^[a-z]$/i.test(key);
    if (letter && entry.parse(key) === null) return 'none';
    const sign = key === '-' && entry.signed && now === '';
    const point = (key === '.' || key === ',') && entry.decimals && !now.includes('.');
    if (!letter && !sign && !point && !/^[0-9]$/.test(key)) return 'none';
    this.fresh = false;
    this.error = null;
    if (letter) this.text = key.toUpperCase();
    else if (/^[a-z]/i.test(now)) this.text = key;
    else if (now.length < 9) this.text = now + (point ? '.' : key);
    return 'changed';
  }

  /** The typed number, or null when it is empty or outside the range or step. `error` says why. */
  value(): number | null {
    const n = this.#typed();
    this.error = n === null ? 'empty' : null;
    if (n === null || (this.entry && !this.entry.ranged)) return n;
    const { min, max, step, grid } = this.format;
    if (n < min || n > max) {
      this.error = 'range';
      return null;
    }
    // "from-zero" could fall below a minimum that is no multiple of the step; the minimum is used then.
    const below = step <= 0 || !grid || grid === 'keep' ? n : n - (grid === 'from-zero' ? n % step : (n - min) % step);
    return Math.max(min, below);
  }

  /** An empty field means the lowest value (AMITSE: P8Z77-V 2de68, Z490 AORUS MASTER 1cc42). */
  #typed(): number | null {
    if (this.entry) return this.entry.parse(this.text);
    if (this.text === '' || this.text === '-') return this.format.min;
    const n = Number.parseInt(this.text, this.format.radix === 'hex' ? 16 : 10);
    return Number.isNaN(n) ? null : n;
  }

  /** The nearest limit, for setups that correct instead of refuse. */
  clamped(): number {
    const { min, max } = this.format;
    return Math.max(min, Math.min(max, this.#typed() ?? min));
  }
}

export interface TextInputOptions {
  value?: string;
  minLength?: number;
  maxLength: number;
  /** Shown instead of the characters: '*'. */
  mask?: string;
  /** Characters that may be typed. Default: every printable one. */
  allow?: RegExp;
}

export class TextInput {
  readonly options: TextInputOptions;
  value: string;
  caret: number;

  constructor(options: TextInputOptions) {
    this.options = options;
    this.value = (options.value ?? '').slice(0, options.maxLength);
    this.caret = this.value.length;
  }

  shown(): string { return this.options.mask ? this.options.mask.repeat(this.value.length) : this.value; }
  longEnough(): boolean { return this.value.length >= (this.options.minLength ?? 0); }

  key(k: KeyInput): InputResult {
    if (k.key === 'Enter') return 'commit';
    if (k.key === 'Escape') return 'cancel';
    if (k.key === 'Backspace') {
      if (this.caret > 0) {
        this.value = this.value.slice(0, this.caret - 1) + this.value.slice(this.caret);
        this.caret--;
      }
      return 'changed';
    }
    if (k.key === 'Delete') {
      this.value = this.value.slice(0, this.caret) + this.value.slice(this.caret + 1);
      return 'changed';
    }
    const to = { ArrowLeft: this.caret - 1, ArrowRight: this.caret + 1, Home: 0, End: this.value.length }[k.key];
    if (to !== undefined) {
      this.caret = Math.max(0, Math.min(this.value.length, to));
      return 'changed';
    }
    if (k.ctrl || k.alt || [...k.key].length !== 1) return 'none';
    if (k.key < ' ' || (this.options.allow && !this.options.allow.test(k.key))) return 'changed';
    if (this.value.length < this.options.maxLength) {
      this.value = this.value.slice(0, this.caret) + k.key + this.value.slice(this.caret);
      this.caret += k.key.length;
    }
    return 'changed';
  }
}

export interface DateTimeField { part: 0 | 1 | 2; digits: number; min: number; max: number }

/** Editing a date (y, m, d) or time (h, m, s) in place, field by field, in the order it is shown. */
export class DateTimeInput {
  readonly kind: 'date' | 'time';
  /** Display order: indexes into the value. AMI shows month/day/year. */
  readonly order: readonly (0 | 1 | 2)[];
  parts: number[];
  /** Position in `order`. */
  field = 0;
  typed = '';

  constructor(kind: 'date' | 'time', parts: number[], order: readonly (0 | 1 | 2)[] = kind === 'date' ? [1, 2, 0] : [0, 1, 2]) {
    this.kind = kind;
    this.parts = [parts[0] ?? 0, parts[1] ?? 0, parts[2] ?? 0];
    this.order = order;
  }

  fieldInfo(position = this.field): DateTimeField {
    const part = this.order[position] ?? 0;
    if (this.kind === 'time') return { part, digits: 2, min: 0, max: part === 0 ? 23 : 59 };
    if (part === 0) return { part, digits: 4, min: 1998, max: 2099 };
    return { part, digits: 2, min: 1, max: part === 1 ? 12 : daysInMonth(this.parts[0]!, this.parts[1]!) };
  }

  /** Text of one shown field, with what is being typed. */
  fieldText(position: number): string {
    const f = this.fieldInfo(position);
    if (position === this.field && this.typed !== '') return this.typed.padStart(f.digits, ' ');
    return String(this.parts[f.part]).padStart(f.digits, '0');
  }

  nextField(direction: 1 | -1 = 1): void {
    this.#take();
    this.field = (this.field + direction + 3) % 3;
  }

  step(direction: 1 | -1): number[] {
    this.typed = '';
    const f = this.fieldInfo();
    const v = this.parts[f.part]! + direction;
    this.parts[f.part] = v > f.max ? f.min : v < f.min ? f.max : v;
    this.#fixDay();
    return [...this.parts];
  }

  /** Returns 'commit' when a field is complete: write `parts` to the session then. */
  key(k: KeyInput): InputResult {
    if (k.ctrl || k.alt) return 'none';
    if (/^[0-9]$/.test(k.key)) {
      this.typed += k.key;
      if (this.typed.length < this.fieldInfo().digits) return 'changed';
      this.#take();
      return 'commit';
    }
    if (k.key === 'Backspace' && this.typed !== '') {
      this.typed = this.typed.slice(0, -1);
      return 'changed';
    }
    if (k.key === 'Enter' && this.typed !== '') {
      this.#take();
      return 'commit';
    }
    return 'none';
  }

  #take(): void {
    if (this.typed === '') return;
    const f = this.fieldInfo();
    const n = Number(this.typed);
    this.typed = '';
    if (n >= f.min && n <= f.max) this.parts[f.part] = n;
    this.#fixDay();
  }

  #fixDay(): void {
    if (this.kind === 'date') this.parts[2] = Math.min(this.parts[2]!, daysInMonth(this.parts[0]!, this.parts[1]!));
  }
}

export function daysInMonth(year: number, month: number): number {
  if (month === 2) return (year % 4 === 0 && year % 100 !== 0) || year % 400 === 0 ? 29 : 28;
  return [4, 6, 9, 11].includes(month) ? 30 : 31;
}

/** 0 = Sunday. */
export function weekday(year: number, month: number, day: number): number {
  return new Date(Date.UTC(year, month - 1, day)).getUTCDay();
}
