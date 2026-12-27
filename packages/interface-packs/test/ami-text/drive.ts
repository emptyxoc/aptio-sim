import type { FirmwareModel, FormRef, HostRequest, PageRow, Rect, SceneRegion, SetupSession } from '@aptio/contracts';
import { createSession } from '@aptio/form-engine';
import { createRasterHost } from '@aptio/renderer';
import { AmiTextView } from '../../src/ami-text/view.ts';

/** Uses the view like a person: keys or pointer in, regions of the last frame out. */
export class Driver {
  readonly view: AmiTextView;
  readonly session: SetupSession;
  readonly requests: HostRequest[] = [];
  readonly #host;

  constructor(model: FirmwareModel, canvasKit: unknown, size = { width: 800, height: 600 }, session = createSession(model, { language: 'en-US', now: () => Date.UTC(2026, 0, 2, 12) })) {
    this.session = session;
    this.#host = createRasterHost({ canvasKit, size });
    this.view = new AmiTextView({
      session, hardware: undefined as never, resources: model.resources, identity: model.identity, interface: model.interface,
      canvasKit, size, requestRedraw() {}, request: (r) => { this.requests.push(r); },
    });
    this.draw();
  }

  dispose(): void { this.view.dispose(); this.#host.dispose(); }

  draw(): Uint8Array { return this.#host.draw({ draw: (c, t) => this.view.scene.frame(c, t, (p) => this.view.draw(p)) }); }

  press(...keys: string[]): void {
    for (const key of keys) this.view.key({ key, shift: false, ctrl: false, alt: false });
    this.draw();
  }

  region(id: string): SceneRegion | undefined { return this.view.scene.regions().findLast((r) => r.id === id); }

  rect(id: string): Rect {
    const r = this.region(id);
    if (!r) throw new Error(`Nothing is drawn for ${id}.`);
    return r.rect;
  }

  click(id: string, button: 0 | 2 = 0, times = 1): void {
    const { x, y, width, height } = this.rect(id);
    for (let i = 0; i < times; i++) this.clickAt(x + (width >> 1), y + Math.min(9, height >> 1), button);
  }

  clickAt(x: number, y: number, button: 0 | 2 = 0): void {
    this.view.scene.pointer({ type: 'down', x, y, button });
    this.draw();
    this.view.scene.pointer({ type: 'up', x, y, button });
    this.draw();
  }

  wheel(id: string, deltaY: number): void {
    const { x, y, width, height } = this.rect(id);
    this.view.scene.pointer({ type: 'wheel', x: x + (width >> 1), y: y + (height >> 1), button: 0, deltaY });
    this.draw();
  }

  drag(from: { x: number; y: number }, to: { x: number; y: number }): void {
    this.view.scene.pointer({ type: 'down', ...from, button: 0 });
    this.view.scene.pointer({ type: 'move', ...to, button: 0 });
    this.draw();
    this.view.scene.pointer({ type: 'up', ...to, button: 0 });
    this.draw();
  }
}

const same = (a: FormRef | null | undefined, b: FormRef | null | undefined): boolean => a?.formId === b?.formId && a?.formSetId === b?.formSetId;
const name = (r: FormRef): string => `${r.formSetId}#${r.formId}`;

/** Every selectable row that can be reached from the tabs, as page and row key. */
export function reachable(session: SetupSession): Set<string> {
  const out = new Set<string>();
  const seen = new Set<string>();
  const visit = (ref: FormRef): void => {
    if (seen.has(name(ref))) return;
    seen.add(name(ref));
    for (const row of session.page(ref).rows) {
      if (!row.visible || !row.selectable) continue;
      out.add(`${name(ref)} ${row.key}`);
      if (row.kind === 'ref' && row.target && !row.grayed) visit(row.target);
    }
  };
  for (const t of session.tabs()) visit(t);
  return out;
}

export interface Walk { rows: Set<string>; editors: Set<string>; problems: string[] }

export interface Hands {
  tab(index: number): void;
  /** Puts the focus on a row. */
  focus(row: PageRow, index: number): void;
  open(row: PageRow): void;
  /** Leaves an editor or a page. */
  leave(): void;
}

/** Goes to every row of every page and opens everything that opens, with the given hands only. */
export function walk(d: Driver, hands: Hands): Walk {
  const out: Walk = { rows: new Set(), editors: new Set(), problems: [] };
  const seen = new Set<string>();
  const { setup } = d.view;
  const visit = (ref: FormRef): void => {
    seen.add(name(ref));
    const depth = setup.depth;
    for (const [index, row] of [...setup.rows].entries()) {
      if (!row.selectable) continue;
      hands.focus(row, index);
      if (setup.focused?.key !== row.key) { out.problems.push(`no focus: ${name(ref)} ${row.prompt}`); continue; }
      const drawn = d.region(`row:${row.key}`);
      // A page opens at its top, even when its first selectable row lies below (seen on the MB10-DS1).
      if (!drawn?.focused && setup.list.focusVisible()) out.problems.push(`focus not drawn: ${name(ref)} ${row.prompt}`);
      out.rows.add(`${name(ref)} ${row.key}`);
      if (row.kind === 'ref' && row.target && !same(row.target, ref)) {
        if (row.grayed || seen.has(name(row.target))) continue;
        hands.open(row);
        if (!same(setup.ref, row.target)) { out.problems.push(`did not open: ${row.prompt}`); continue; }
        visit(row.target);
        hands.leave();
        if (setup.depth !== depth) { out.problems.push(`did not return from: ${row.prompt}`); return; }
        continue;
      }
      if (row.grayed || row.kind === 'date' || row.kind === 'time') continue;
      const before = d.requests.length;
      hands.open(row);
      const { overlay } = setup;
      if (overlay) {
        out.editors.add(overlay.kind);
        if (overlay.kind !== 'number' && !d.region('dialog')) out.problems.push(`no dialog drawn: ${row.prompt}`);
        hands.leave();
        if (setup.overlay) { out.problems.push(`dialog stays open: ${row.prompt}`); return; }
      } else if (d.requests.length === before && row.kind !== 'ref' && setup.canEdit(row)) out.problems.push(`nothing happened: ${name(ref)} ${row.kind} ${row.prompt}`);
    }
  };
  setup.tabs.forEach((t, i) => {
    hands.tab(i);
    if (!same(setup.ref, t)) out.problems.push(`tab not reached: ${t.title}`);
    else if (!seen.has(name(t))) visit(t);
  });
  return out;
}

export function keyboard(d: Driver): Hands {
  const { setup } = d.view;
  return {
    tab(index) { for (let i = 0; i < setup.tabs.length && setup.tabBar.index !== index; i++) d.press('ArrowRight'); },
    focus(row) { for (let i = 0; i <= setup.rows.length && setup.focused?.key !== row.key; i++) d.press('ArrowDown'); },
    open() { d.press('Enter'); },
    leave() { d.press('Escape'); },
  };
}

export function mouse(d: Driver): Hands {
  const { setup, layout } = d.view;
  /** The wheel brings a row into view; the pointer can only hit what is drawn. */
  const show = (row: PageRow, index: number): void => {
    const list = setup.list;
    for (let i = 0; i < 400; i++) {
      const top = list.offsetOf(index) - list.scroll;
      if (top >= 0 && top + list.height(index) <= layout.listLast - layout.listFirst + 1) return;
      d.wheel('page', top < 0 ? -1 : 1);
    }
    throw new Error(`The wheel does not reach ${row.prompt}.`);
  };
  return {
    tab(index) { if (setup.tabBar.index !== index || setup.depth > 0) d.click(`tab:${index}`); },
    focus(row, index) { show(row, index); if (setup.focused?.key !== row.key) d.click(`row:${row.key}`); },
    open(row) {
      const state = (): string => `${setup.depth}/${setup.overlay?.kind}/${d.requests.length}`;
      const before = state();
      // The click that set the focus may count as the first of the two.
      for (let i = 0; i < 2 && state() === before; i++) d.click(`row:${row.key}`);
    },
    leave() { d.clickAt(3, 8, 2); },
  };
}
