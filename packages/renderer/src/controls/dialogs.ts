import type { ChangeEntry, KeyInput, OptionValue } from '@aptio/contracts';
import type { InputResult } from './inputs.ts';
import { ListModel } from './list.ts';
import { TextInput } from './inputs.ts';

const UP = 'ArrowUp';
const DOWN = 'ArrowDown';

function listKey(list: ListModel, k: KeyInput): InputResult {
  switch (k.key) {
    case UP: list.move(-1); return 'changed';
    case DOWN: list.move(1); return 'changed';
    case 'PageUp': list.page(-1); return 'changed';
    case 'PageDown': list.page(1); return 'changed';
    case 'Home': list.home(); return 'changed';
    case 'End': list.end(); return 'changed';
    case 'Enter': return 'commit';
    case 'Escape': return 'cancel';
    default: return 'none';
  }
}

/** `grayed` options are shown but cannot be chosen. */
export interface PopupOption { value: OptionValue; text: string; grayed?: boolean }

/** List of options of a one-of question. */
export class OptionPopup {
  readonly options: PopupOption[];
  /** The option in effect when the popup opened. */
  readonly current: number;
  readonly list: ListModel;

  constructor(options: PopupOption[], value: unknown, viewport: number, wrap = false) {
    this.options = options;
    this.current = options.findIndex((o) => o.value === value);
    this.list = new ListModel({ viewport, wrap, selectable: (i) => options[i]?.grayed !== true });
    this.list.setCount(options.length, Math.max(0, this.current));
  }

  get choice(): PopupOption | undefined { return this.options[this.list.index]; }

  key(k: KeyInput): InputResult {
    if (k.key === '+' || k.key === '-') {
      this.list.move(k.key === '+' ? -1 : 1);
      return 'changed';
    }
    return listKey(this.list, k);
  }
}

/** Reordering: + and - move the focused entry, Enter takes the order, Esc drops it. */
export class OrderedListEditor {
  items: { value: number; text: string }[];
  readonly list: ListModel;

  constructor(items: { value: number; text: string }[], viewport: number) {
    this.items = [...items];
    this.list = new ListModel({ viewport });
    this.list.setCount(items.length, 0);
  }

  /** -1 moves the entry towards the top. */
  shift(direction: 1 | -1): boolean {
    const from = this.list.index;
    const to = from + direction;
    const a = this.items[from];
    const b = this.items[to];
    if (!a || !b) return false;
    this.items[from] = b;
    this.items[to] = a;
    this.list.select(to);
    return true;
  }

  /** Drag and drop with the mouse. */
  moveTo(from: number, to: number): void {
    const [item] = this.items.splice(from, 1);
    if (!item) return;
    this.items.splice(Math.max(0, Math.min(this.items.length, to)), 0, item);
    this.list.select(Math.max(0, Math.min(this.items.length - 1, to)));
  }

  value(): number[] { return this.items.map((i) => i.value); }

  key(k: KeyInput): InputResult {
    if (k.key === '+') { this.shift(-1); return 'changed'; }
    if (k.key === '-') { this.shift(1); return 'changed'; }
    return listKey(this.list, k);
  }
}

export interface DialogButton { id: string; label: string; hotkey?: string }

/** Yes/no questions and messages. */
export class MessageDialog {
  readonly title: string;
  readonly text: string;
  readonly buttons: DialogButton[];
  readonly cancelId: string | null;
  index: number;

  constructor(o: { title: string; text: string; buttons: DialogButton[]; focus?: string; cancelId?: string | null }) {
    this.title = o.title;
    this.text = o.text;
    this.buttons = o.buttons;
    this.cancelId = o.cancelId === undefined ? (o.buttons.at(-1)?.id ?? null) : o.cancelId;
    this.index = Math.max(0, o.buttons.findIndex((b) => b.id === o.focus));
  }

  /** Id of the chosen button after 'commit'; `cancelId` after 'cancel'. */
  get choice(): string | null { return this.buttons[this.index]?.id ?? null; }

  key(k: KeyInput): InputResult {
    const n = this.buttons.length;
    if (k.key === 'ArrowLeft' || (k.key === 'Tab' && k.shift)) { this.index = (this.index + n - 1) % n; return 'changed'; }
    if (k.key === 'ArrowRight' || k.key === 'Tab') { this.index = (this.index + 1) % n; return 'changed'; }
    if (k.key === 'Enter') return 'commit';
    if (k.key === 'Escape') return this.cancelId === null ? 'none' : 'cancel';
    const hot = this.buttons.findIndex((b) => b.hotkey && b.hotkey.toLowerCase() === k.key.toLowerCase());
    if (hot >= 0) { this.index = hot; return 'commit'; }
    return 'none';
  }
}

/** Question before saving, with the scrollable list of changes. */
export class SaveDialog extends MessageDialog {
  readonly changes: ChangeEntry[];
  readonly list: ListModel;

  constructor(o: ConstructorParameters<typeof MessageDialog>[0] & { changes: ChangeEntry[]; viewport: number }) {
    super(o);
    this.changes = o.changes;
    this.list = new ListModel({ viewport: o.viewport });
    this.list.setCount(o.changes.length, 0);
  }

  override key(k: KeyInput): InputResult {
    if (k.key === UP || k.key === DOWN || k.key === 'PageUp' || k.key === 'PageDown' || k.key === 'Home' || k.key === 'End') return listKey(this.list, k);
    return super.key(k);
  }
}

/** Text that is only scrolled: general help, long messages. The pack sets `total` when it knows the lines. */
export class HelpPanel {
  readonly title: string;
  readonly text: string;
  readonly list: ListModel;

  constructor(title: string, text: string, viewport: number) {
    this.title = title;
    this.text = text;
    this.list = new ListModel({ viewport, selectable: () => false });
  }

  setTotal(lines: number): void { if (lines !== this.list.count) this.list.setCount(lines); }

  key(k: KeyInput): InputResult {
    const r = listKey(this.list, k);
    return r === 'commit' || k.key === 'F1' ? 'cancel' : r;
  }
}

export interface SearchHit<T> { item: T; label: string }

/** Search field with a result list. The caller supplies the search itself. */
export class SearchPanel<T> {
  readonly input: TextInput;
  readonly list: ListModel;
  hits: SearchHit<T>[] = [];
  readonly #find: (text: string) => SearchHit<T>[];

  constructor(find: (text: string) => SearchHit<T>[], viewport: number, maxLength = 60) {
    this.#find = find;
    this.input = new TextInput({ maxLength });
    this.list = new ListModel({ viewport });
  }

  get choice(): T | undefined { return this.hits[this.list.index]?.item; }

  key(k: KeyInput): InputResult {
    if (k.key === UP || k.key === DOWN || k.key === 'PageUp' || k.key === 'PageDown') return listKey(this.list, k);
    if (k.key === 'Enter') return this.choice === undefined ? 'changed' : 'commit';
    const before = this.input.value;
    const r = this.input.key(k);
    if (this.input.value !== before) {
      this.hits = this.input.value.trim() === '' ? [] : this.#find(this.input.value);
      this.list.scroll = 0;
      this.list.setCount(this.hits.length, 0);
    }
    return r;
  }
}

/** New password twice, or the current one first when `needsCurrent`. Nothing is stored or passed on. */
export class PasswordDialog {
  readonly minLength: number;
  readonly maxLength: number;
  stage: 'new' | 'confirm';
  input: TextInput;
  error: 'too-short' | 'mismatch' | null = null;
  /** Length of the accepted password, 0 when it was cleared. */
  length = 0;
  #first = '';

  constructor(minLength: number, maxLength: number) {
    this.minLength = minLength;
    this.maxLength = maxLength;
    this.stage = 'new';
    this.input = new TextInput({ maxLength, mask: '*' });
  }

  key(k: KeyInput): InputResult {
    const r = this.input.key(k);
    if (r !== 'commit') {
      if (r === 'changed') this.error = null;
      return r;
    }
    const typed = this.input.value;
    if (this.stage === 'new') {
      if (typed.length > 0 && typed.length < this.minLength) {
        this.error = 'too-short';
        this.input = new TextInput({ maxLength: this.maxLength, mask: '*' });
        return 'changed';
      }
      this.#first = typed;
      this.stage = 'confirm';
      this.input = new TextInput({ maxLength: this.maxLength, mask: '*' });
      return 'changed';
    }
    const same = typed === this.#first;
    this.#first = '';
    if (!same) {
      this.error = 'mismatch';
      this.stage = 'new';
      this.input = new TextInput({ maxLength: this.maxLength, mask: '*' });
      return 'changed';
    }
    this.length = typed.length;
    return 'commit';
  }
}

/** Focus in a row of tabs. */
export class TabBar {
  index = 0;
  count = 0;
  wrap: boolean;
  constructor(wrap = true) { this.wrap = wrap; }

  setCount(count: number): void {
    this.count = count;
    this.index = Math.max(0, Math.min(count - 1, this.index));
  }

  move(direction: 1 | -1): boolean {
    if (this.count === 0) return false;
    const next = this.index + direction;
    if (!this.wrap && (next < 0 || next >= this.count)) return false;
    this.index = (next + this.count) % this.count;
    return true;
  }
}
