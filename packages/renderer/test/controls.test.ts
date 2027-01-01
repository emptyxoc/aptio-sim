import type { HostRequest, KeyInput, PageRow } from '@aptio/contracts';
import { buildDemoModel, createSession } from '@aptio/form-engine';
import { describe, expect, it } from 'vitest';
import {
  DateTimeInput, HelpPanel, ListModel, MessageDialog, NumericInput, OptionPopup, OrderedListEditor, PasswordDialog, SearchPanel,
  SetupController, TabBar, TextInput, scrollFromThumb, scrollThumb,
} from '../src/index.ts';

const k = (key: string, more: Partial<KeyInput> = {}): KeyInput => ({ key, shift: false, ctrl: false, alt: false, ...more });
const type = (c: { key(k: KeyInput): unknown }, text: string): void => { for (const ch of text) c.key(k(ch)); };

describe('ListModel', () => {
  const list = (count: number, viewport: number, unselectable: number[] = [], more = {}): ListModel => {
    const l = new ListModel({ viewport, selectable: (i) => !unselectable.includes(i), ...more });
    l.setCount(count, 0);
    return l;
  };

  it('skips unselectable entries and stays at the ends', () => {
    const l = list(5, 10, [0, 2]);
    expect(l.index).toBe(1);
    l.move(1);
    expect(l.index).toBe(3);
    l.move(1); l.move(1);
    expect(l.index).toBe(4);
  });

  it('wraps when asked', () => {
    const l = list(3, 10, [0], { wrap: true });
    l.move(-1);
    expect(l.index).toBe(2);
    l.move(1);
    expect(l.index).toBe(1);
  });

  it('scrolls the least needed', () => {
    const l = list(10, 4);
    for (let i = 0; i < 5; i++) l.move(1);
    expect([l.index, l.scroll]).toEqual([5, 2]);
    l.move(-1);
    expect(l.scroll).toBe(2);
    l.end();
    expect([l.index, l.scroll]).toEqual([9, 6]);
    l.home();
    expect([l.index, l.scroll]).toEqual([0, 0]);
  });

  it('can open at the top with the focus out of view, and Home then shows the lines above', () => {
    const l = new ListModel({ viewport: 25, selectable: (i) => i >= 25 });
    l.setCount(27, 0, false);
    expect([l.index, l.scroll, l.focusVisible()]).toEqual([25, 0, false]);
    l.move(1);
    expect([l.index, l.scroll, l.focusVisible()]).toEqual([26, 2, true]);
    l.home();
    l.home();
    expect([l.index, l.scroll]).toEqual([25, 0]);
  });

  it('counts tall entries', () => {
    const l = new ListModel({ viewport: 5, height: (i) => i + 1 });
    l.setCount(4, 3);
    expect([l.total(), l.scroll]).toEqual([10, 5]);
    expect(l.visible()).toEqual([{ index: 2, top: -2, height: 3 }, { index: 3, top: 1, height: 4 }]);
  });

  it('lives with an empty list', () => {
    const l = list(0, 4);
    for (const act of [() => l.move(1), () => l.page(1), () => l.home(), () => l.end()]) act();
    expect([l.index, l.scroll, l.visible().length]).toEqual([-1, 0, 0]);
  });

  it('maps the thumb there and back', () => {
    const track = { start: 4, length: 23 };
    expect(scrollThumb(track, 27, 25, 2, 22)).toEqual({ start: 5, length: 22 });
    expect(scrollFromThumb(track, 22, 27, 25, 5)).toBe(2);
    expect(scrollThumb(track, 5, 25, 0)).toEqual(track);
  });
});

describe('inputs', () => {
  it('types a number, keeps the range and the step', () => {
    const n = new NumericInput(40, { min: 8, max: 63, step: 1, radix: 'dec' });
    type(n, '412');
    expect([n.text, n.value()]).toEqual(['41', 41]);
    n.key(k('Backspace')); n.key(k('Backspace'));
    expect(n.value()).toBe(8);
    type(n, '99');
    expect([n.value(), n.error, n.clamped()]).toEqual([null, 'range', 63]);
    const s = new NumericInput(0, { min: 0, max: 100, step: 10, radix: 'dec' });
    type(s, '15');
    expect(s.value()).toBe(15);
    const typed = (text: string, grid: 'keep' | 'from-zero' | 'from-minimum'): number | null => {
      const x = new NumericInput(5, { min: 5, max: 100, step: 10, radix: 'dec', grid });
      type(x, text);
      return x.value();
    };
    expect([typed('28', 'keep'), typed('28', 'from-zero'), typed('28', 'from-minimum')]).toEqual([28, 20, 25]);
  });

  it('types hexadecimal and negative numbers', () => {
    const h = new NumericInput(255, { min: 0, max: 0xffff, step: 0, radix: 'hex' });
    expect(h.text).toBe('FF');
    type(h, 'c0de');
    expect(h.value()).toBe(0xc0de);
    const n = new NumericInput(0, { min: -500, max: 500, step: 0, radix: 'signed' });
    type(n, '-250');
    expect(n.value()).toBe(-250);
  });

  it('edits text at the caret, up to its length', () => {
    const t = new TextInput({ value: 'abc', maxLength: 5 });
    t.key(k('Home')); type(t, 'x'); t.key(k('Delete')); t.key(k('End')); type(t, 'yzz');
    expect([t.value, t.caret]).toEqual(['xbcyz', 5]);
    expect(t.key(k('F4'))).toBe('none');
  });

  it('edits date and time field by field', () => {
    const d = new DateTimeInput('date', [2024, 3, 31]);
    type(d, '02');
    expect(d.parts).toEqual([2024, 2, 29]);
    d.nextField();
    expect(d.field).toBe(1);
    d.nextField(); type(d, '2023');
    expect(d.parts).toEqual([2023, 2, 28]);
    const t = new DateTimeInput('time', [23, 0, 0]);
    expect(t.step(1)).toEqual([0, 0, 0]);
    type(t, '77');
    expect(t.parts[0]).toBe(0);
  });
});

describe('dialogs', () => {
  it('moves in an option list and skips grayed options', () => {
    const p = new OptionPopup([{ value: 0, text: 'a' }, { value: 1, text: 'b', grayed: true }, { value: 2, text: 'c' }], 0, 5);
    p.key(k('ArrowDown'));
    expect(p.choice?.value).toBe(2);
    expect(p.key(k('Enter'))).toBe('commit');
  });

  it('answers with buttons and hot keys', () => {
    const make = (): MessageDialog => new MessageDialog({ title: '', text: '', buttons: [{ id: 'yes', label: 'Yes', hotkey: 'y' }, { id: 'no', label: 'No', hotkey: 'n' }] });
    const a = make();
    a.key(k('ArrowRight'));
    expect([a.choice, a.key(k('Enter'))]).toEqual(['no', 'commit']);
    const b = make();
    expect([b.key(k('N')), b.choice]).toEqual(['commit', 'no']);
    expect(make().key(k('Escape'))).toBe('cancel');
  });

  it('reorders by key and by dragging', () => {
    const e = new OrderedListEditor([1, 2, 3].map((value) => ({ value, text: `${value}` })), 5);
    e.key(k('-'));
    expect(e.value()).toEqual([2, 1, 3]);
    e.moveTo(1, 2);
    expect([e.value(), e.list.index]).toEqual([[2, 3, 1], 2]);
  });

  it('asks a password twice and keeps none', () => {
    const d = new PasswordDialog(3, 20);
    type(d, 'ab'); d.key(k('Enter'));
    expect(d.error).toBe('too-short');
    type(d, 'abcd'); d.key(k('Enter')); type(d, 'abce'); d.key(k('Enter'));
    expect([d.error, d.stage]).toEqual(['mismatch', 'new']);
    type(d, 'abcd'); d.key(k('Enter')); type(d, 'abcd');
    expect(d.input.shown()).toBe('****');
    expect([d.key(k('Enter')), d.length]).toEqual(['commit', 4]);
  });

  it('scrolls help, searches and moves tabs', () => {
    const h = new HelpPanel('t', 'x', 3);
    h.setTotal(9);
    h.key(k('End'));
    expect([h.list.scroll, h.key(k('Enter'))]).toEqual([6, 'cancel']);
    const s = new SearchPanel((t) => ['one', 'two'].filter((x) => x.includes(t)).map((item) => ({ item, label: item })), 5);
    type(s, 'tw');
    expect([s.choice, s.key(k('Enter'))]).toEqual(['two', 'commit']);
    const b = new TabBar(false);
    b.setCount(2);
    expect([b.move(-1), b.move(1), b.move(1), b.index]).toEqual([false, true, false, 1]);
  });
});

describe('SetupController', () => {
  const make = (options = {}): { c: SetupController; requests: HostRequest[]; find: (p: string) => PageRow } => {
    const requests: HostRequest[] = [];
    const session = createSession(buildDemoModel(), { language: 'en-US' });
    const c = new SetupController({ session, requestRedraw() {}, request: (r) => { requests.push(r); } }, {
      viewport: 20, wrap: true, ...options,
      keyMap: { ArrowUp: 'up', ArrowDown: 'down', ArrowLeft: 'tab-previous', ArrowRight: 'tab-next', Enter: 'select', Escape: 'back', '+': 'increase', '-': 'decrease', F3: 'optimized-defaults', F4: 'save-exit' },
    });
    const find = (p: string): PageRow => {
      const i = c.rows.findIndex((r) => r.prompt === p);
      expect(i, p).toBeGreaterThanOrEqual(0);
      c.focus(i);
      return c.rows[i]!;
    };
    return { c, requests, find };
  };

  it('opens a submenu and returns to the row it came from', () => {
    const { c, find } = make();
    c.key(k('ArrowRight'));
    find('Memory settings');
    c.key(k('Enter'));
    expect([c.depth, c.page?.title]).toEqual([1, 'Memory settings']);
    expect(c.key(k('ArrowRight'))).toBe(true);
    expect(c.depth).toBe(1);
    c.key(k('Escape'));
    expect([c.depth, c.focused?.prompt]).toEqual([0, 'Memory settings']);
  });

  it('keeps the old number when the new one is out of range', () => {
    const { c, find } = make();
    c.selectTab(3);
    const row = find('Setup prompt timeout');
    c.key(k('Enter'));
    type(c, '99999999'); c.key(k('Enter'));
    expect([c.overlay?.kind, c.session.getValue(row.key)]).toEqual(['message', row.value]);
    c.key(k('Enter'));
    type(c, '7'); c.key(k('ArrowDown'));
    expect([c.overlay, c.session.getValue(row.key), c.focused?.prompt]).toEqual([null, 7, 'Number lock']);
  });

  it('saves on yes only, and asks before leaving', () => {
    const { c, requests } = make();
    c.key(k('F4')); c.key(k('n'));
    expect([c.overlay, requests]).toEqual([null, []]);
    c.key(k('F4')); c.key(k('Enter'));
    c.key(k('Escape')); c.key(k('y'));
    expect(requests).toEqual([{ type: 'exit', saved: true }, { type: 'exit', saved: false }]);
  });

  it('shows the warning of an accepted value', () => {
    const { c, find } = make();
    c.selectTab(3);
    const row = find('Number lock');
    const real = c.session.step.bind(c.session);
    c.session.step = (key, d) => ({ ...real(key, d), ok: true, warning: 'Be careful.' });
    c.step(row, 1);
    expect(c.overlay).toMatchObject({ kind: 'message', dialog: { title: 'Warning', text: 'Be careful.' } });
  });

  it('runs a row that points to its own page instead of opening the page again', () => {
    const { c, requests } = make();
    const row = { ...c.rows[0]!, key: 'x', kind: 'ref' as const, selectable: true, target: { ...c.ref! } };
    c.activate({ ...row, prompt: 'Save Changes and Exit' });
    expect([c.depth, c.overlay?.kind]).toEqual([0, 'save']);
    c.cancel();
    c.activate({ ...row, prompt: 'Start the flash tool' });
    expect(requests).toEqual([{ type: 'blocked-function', name: 'Start the flash tool' }]);
    c.activate({ ...row, prompt: 'Lost page', target: undefined });
    expect([c.depth, c.overlay, requests.length]).toEqual([0, null, 1]);
  });

  it('keeps the place while values change in the background', () => {
    const { c } = make({ viewport: 2 });
    c.list.scroll = 0;
    expect(c.list.focusVisible()).toBe(false);
    c.refresh();
    expect(c.list.scroll).toBe(0);
  });
});
