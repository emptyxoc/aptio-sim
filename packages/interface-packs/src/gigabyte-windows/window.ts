import type { KeyInput, Origin, PageRow, Rect, SceneRegion } from '@aptio/contracts';
import type { Painter } from '@aptio/renderer';
import { OptionPopup } from '@aptio/renderer';
import { choicesOf } from './model.ts';

/** Something the keyboard can reach. Controls are listed again with every frame, in reading order. */
export interface Control {
  id: string;
  rect: Rect;
  label: string;
  press(): void;
  /** Left/right and -/+ on this control. */
  step?(direction: 1 | -1): void;
  /** All four arrows, for points in a graph. */
  arrow?(dx: number, dy: number): void;
  /** The pointer moves while it is held down on this control. */
  drag?(x: number, y: number): void;
  release?(): void;
  wheel?(delta: number): void;
  role?: SceneRegion['role'];
  rowKey?: string;
  origin?: Origin;
}

export interface DropDown { id: string; rect: Rect; popup: OptionPopup; pick(value: unknown): void }

export interface WindowActions {
  set(row: PageRow, value: unknown): void;
  close(): void;
  redraw(): void;
}

/** Behaviour all windows share: a focused control, one open drop-down list, Esc to leave. */
export abstract class BoardWindow {
  protected readonly actions: WindowActions;
  protected drop: DropDown | null = null;
  focus = '';
  #controls: Control[] = [];

  constructor(actions: WindowActions) { this.actions = actions; }

  protected abstract paint(p: Painter, timeMs: number): void;
  protected abstract paintDrop(p: Painter, d: DropDown): void;
  /** Esc and the right mouse button. */
  protected back(): void { this.actions.close(); }
  /** Keys of this window alone. True when used. */
  protected own(_key: string): boolean { return false; }

  draw(p: Painter, timeMs: number): void {
    this.#controls = [];
    this.paint(p, timeMs);
    const { drop } = this;
    if (!drop) return;
    p.modal();
    p.region({ id: 'drop-outside', role: 'region', rect: { x: 0, y: 0, width: 1e5, height: 1e5 } }, { click: () => { this.drop = null; this.actions.redraw(); } });
    this.paintDrop(p, drop);
  }

  /** Lists a control and answers whether it has the focus. */
  protected control(p: Painter, c: Control): boolean {
    this.#controls.push(c);
    if (this.focus === '') this.focus = c.id;
    const focused = this.focus === c.id;
    p.region({ id: c.id, role: c.role ?? 'button', rect: c.rect, label: c.label, focused, ...(c.rowKey ? { rowKey: c.rowKey } : {}), ...(c.origin ? { origin: c.origin } : {}) }, {
      click: (button) => {
        if (button === 2) this.back();
        else if (button === 0) { this.focus = c.id; c.press(); }
        this.actions.redraw();
      },
      cursor: 'pointer',
      ...(c.drag ? { drag: (x: number, y: number) => { c.drag!(x, y); this.actions.redraw(); } } : {}),
      ...(c.release ? { release: () => c.release!() } : {}),
      ...(c.wheel ? { wheel: (d: number) => { c.wheel!(d); this.actions.redraw(); } } : {}),
    });
    return focused;
  }

  protected open(id: string, rect: Rect, options: { value: unknown; text: string }[], value: unknown, pick: (value: unknown) => void): void {
    if (options.length > 0) this.drop = { id, rect, popup: new OptionPopup(options as never, value as never, 14), pick };
  }

  /** The list of a setting, or its next value. */
  protected edit(id: string, rect: Rect, row: PageRow): Pick<Control, 'press' | 'step'> {
    const options = choicesOf(row);
    return {
      press: () => this.open(id, rect, options, row.value, (value) => this.actions.set(row, value)),
      step: (direction) => {
        const next = options[options.findIndex((o) => o.value === row.value) + direction];
        if (next) this.actions.set(row, next.value);
      },
    };
  }

  protected entry(p: Painter, d: DropDown, index: number, rect: Rect): boolean {
    const focused = index === d.popup.list.index;
    p.region({ id: `option:${index}`, role: 'value', rect, label: d.popup.options[index]?.text ?? '', focused }, {
      click: (button) => { if (button === 0) { d.popup.list.select(index); this.#take(d); } else { this.drop = null; this.actions.redraw(); } },
      wheel: (delta) => { d.popup.list.scrollBy(Math.sign(delta)); }, cursor: 'pointer',
    });
    return focused;
  }

  #take(d: DropDown): void {
    const choice = d.popup.choice;
    this.drop = null;
    if (choice) d.pick(choice.value);
    this.actions.redraw();
  }

  key(k: KeyInput): boolean {
    if (this.drop) {
      const d = this.drop;
      const r = d.popup.key(k);
      if (r === 'commit') this.#take(d);
      else if (r === 'cancel') this.drop = null;
      this.actions.redraw();
      return true;
    }
    const used = this.#pageKey(k);
    if (used) this.actions.redraw();
    return used;
  }

  #pageKey(k: KeyInput): boolean {
    if (k.key === 'Escape') { this.back(); return true; }
    if (this.own(k.key)) return true;
    const at = Math.max(0, this.#controls.findIndex((c) => c.id === this.focus));
    const c = this.#controls[at];
    if (!c) return false;
    const arrows: Record<string, [number, number]> = { ArrowLeft: [-1, 0], ArrowRight: [1, 0], ArrowUp: [0, 1], ArrowDown: [0, -1] };
    const go = arrows[k.key];
    if (go && c.arrow) { c.arrow(...go); return true; }
    const sideways = (by: 1 | -1): void => {
      if (c.step) c.step(by);
      else this.focus = this.#controls[(at + by + this.#controls.length) % this.#controls.length]!.id;
    };
    switch (k.key) {
      case 'Enter': c.press(); return true;
      case '-': c.step?.(-1); return true;
      case '+': c.step?.(1); return true;
      case 'ArrowLeft': sideways(-1); return true;
      case 'ArrowRight': sideways(1); return true;
      case 'ArrowDown': case 'ArrowUp': case 'Tab': {
        const by = k.key === 'ArrowUp' || (k.key === 'Tab' && k.shift) ? -1 : 1;
        this.focus = this.#controls[(at + by + this.#controls.length) % this.#controls.length]!.id;
        return true;
      }
      default: return false;
    }
  }
}
