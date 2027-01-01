import type { FirmwareModel, OptionValue, Question, QuestionKind } from './model.ts';
import type { Origin } from './origin.ts';

/** Values as the user sees them. Ordered lists are arrays, date/time are part arrays (y,m,d / h,m,s). */
export type QuestionValue = OptionValue | number[] | null;

export interface FormRef { formSetId: string; formId: number }

export interface TabInfo extends FormRef { title: string; origin: Origin }

export interface HiddenReason {
  kind: 'access-level' | 'suppressIf' | 'disableIf' | 'other-variant' | 'unknown';
  text: string;
}

/** How a number is written and typed when the setup stores something else than it shows: a step number for a voltage. */
export interface NumberEntry {
  /** Text of a stored value, with its unit. */
  format(value: number): string;
  /** Text to start editing with, without the unit. */
  edit(value: number): string;
  /** The stored value for a typed text, corrected the way the setup does it. Null when it is no number. */
  parse(text: string): number | null;
  /**
   * The text after a key, for setups with typing rules of their own; null when the field does not take the key. `text` is empty when the
   * key replaces the old value. Such a field closes without a message and keeps its value when `parse` returns null.
   */
  type?(text: string, key: string): string | null;
  /** Next stored value for + and -. */
  next(value: number, direction: 1 | -1): number;
  valid(value: number): boolean;
  decimals: boolean;
  signed: boolean;
  /** The number is written as it is; only typing and stepping follow rules of their own. */
  plain?: boolean;
  /** `parse` leaves limits and steps to the field's `range`. */
  ranged?: boolean;
  /** Set when every value has a name: the setup lets the user pick from a list. */
  options?: { value: number; text: string }[];
  origin: Origin;
}

/** A number that is kept twice: as text, and as a number next to it. The setup works with the number and writes the text from it. */
export interface TextEntry {
  /** Place and bytes of the number in the variable that also holds the text. */
  place: number;
  width: number;
  text(stored: number): string;
  /** Colour code to put before the text, or an empty string. */
  colour(stored: number): string;
  /** The number for a typed text; `stored` itself when the text means nothing. */
  accept(text: string, stored: number): number;
  next(stored: number, direction: 1 | -1): number;
  origin: Origin;
}

/** What the setup browser of an image does with numbers it writes as they are. Left out: not read from the image. */
export interface NumberRules {
  /** + at the highest value goes to the lowest, and - back. Else both stop. */
  wraps: boolean;
  /** Enter on a number between two steps: kept, or lowered to a step counted from 0 or from the minimum. */
  grid: 'keep' | 'from-zero' | 'from-minimum';
  /** Enter on a number outside the limits: refused with a message, or set to the nearest limit with a message. */
  outside: 'refuse' | 'nearest';
}

/** One line of a setup page, fully resolved for drawing. */
export interface PageRow {
  key: string;
  kind: QuestionKind | 'subtitle' | 'text';
  prompt: string;
  help: string;
  /** Right-hand column as text, e.g. "[Enabled]" is NOT applied here: brackets belong to the pack. */
  valueText: string;
  value: QuestionValue;
  /** Visible in the as-shipped view. */
  visible: boolean;
  hiddenReasons: HiddenReason[];
  grayed: boolean;
  /** An expression used an unknown opcode: shown, but marked in the overlay. */
  uncertain: boolean;
  selectable: boolean;
  changed: boolean;
  target?: FormRef;
  options?: { value: OptionValue; text: string; grayed?: boolean }[];
  range?: { min: number; max: number; step: number } & Partial<NumberRules>;
  /** A link that vendor code answers with a window of its own; it has no `target`. */
  button?: boolean;
  /** Replaces `range` and the plain number for typing and stepping. */
  entry?: NumberEntry;
  /** A text question that holds a number: + and - work on it. */
  numeric?: boolean;
  question?: Question;
  /** Origin of the prompt/structure. */
  origin: Origin;
  /** Origin of valueText when it differs (bound to virtual hardware → 'simulated'). */
  valueOrigin: Origin;
  /** A run-time row with no binding: keeps its original text and is marked. */
  unbound?: boolean;
}

export interface PageView {
  ref: FormRef;
  title: string;
  /** Titles from the tab down to this page. */
  breadcrumb: string[];
  rows: PageRow[];
}

/** `warning` carries the WarningIf text of an accepted value. */
export type SetResult = { ok: true; warning?: string } | { ok: false; reason: string };

export interface ChangeEntry {
  key: string;
  prompt: string;
  path: string[];
  from: string;
  to: string;
}

export type DefaultsKind = 'optimized' | 'failsafe' | 'previous' | 'user';
export type ViewMode = 'as-shipped' | 'show-hidden';

/** Supplies run-time text and rows from the virtual hardware. Implemented by `bindings`. */
export interface RuntimeRowProvider {
  /** Text for the right-hand column (and optionally the prompt) of a row, or null when unbound. `hidden`: the setup leaves the row out, for example without a drive. */
  resolveText(row: PageRow, page: FormRef): { valueText?: string; prompt?: string; hidden?: boolean; /** New texts for options, by value. Null leaves the option out. */ optionTexts?: ReadonlyMap<unknown, string | null>; origin: Origin } | null;
  /** For numbers that the setup translates. `key` is the key of the question. */
  numberEntry?(key: string): NumberEntry | null;
  numberRules?(): NumberRules | null;
  /** For text questions that hold a number. */
  textEntry?(key: string): TextEntry | null;
  /** Rows that do not exist in the file: boot order, boot override, drive lists. */
  dynamicRows(page: FormRef, rows: PageRow[]): { afterKey: string | null; rows: PageRow[] }[];
  subscribe(listener: () => void): () => void;
}

export interface Profile {
  format: 'aptio-sim-profile';
  version: 1;
  name: string;
  createdAt: string;
  firmware: { sha256: string; board: string | null; biosVersion: string | null };
  values: { formSetGuid: string; formId: number; prompt: string; varStore?: string; offset?: number; value: QuestionValue }[];
}

export interface ProfileImportReport { applied: number; unmatched: { prompt: string; reason: string }[] }

/** The running setup utility. Implemented by `form-engine`, drawn by the renderer. */
export interface SetupSession {
  readonly model: FirmwareModel;
  language: string;
  viewMode: ViewMode;
  variantId: string | null;
  languages(): string[];
  tabs(): TabInfo[];
  page(ref: FormRef): PageView;
  /** Finds rows by prompt or help text, across visible pages. */
  search(text: string): { ref: FormRef; row: PageRow; path: string[] }[];
  getValue(key: string): QuestionValue;
  setValue(key: string, value: QuestionValue): SetResult;
  /** +/- keys: next or previous legal value. */
  step(key: string, direction: 1 | -1): SetResult;
  changes(): ChangeEntry[];
  save(): SetResult;
  discard(): void;
  loadDefaults(kind: DefaultsKind): void;
  saveUserDefaults(): void;
  exportProfile(name: string): Profile;
  importProfile(profile: Profile): ProfileImportReport;
  /** Raw variable-store bytes, for persistence. */
  snapshot(): Record<string, Uint8Array>;
  restore(snapshot: Record<string, Uint8Array>): void;
  setRuntimeProvider(provider: RuntimeRowProvider | null): void;
  /**
   * Bytes that drivers set on a real board and that no question may describe (processor type, XMP support
   * mask). Written to every layer: not a user change, not undone by discard or defaults. False when out of range.
   */
  setMachineBytes?(varStoreId: string, offset: number, bytes: Uint8Array): boolean;
  subscribe(listener: () => void): () => void;
}
