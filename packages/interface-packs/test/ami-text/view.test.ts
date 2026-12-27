import { createHash } from 'node:crypto';
import type { FirmwareModel, PageRow } from '@aptio/contracts';
import { buildDemoModel, createSession } from '@aptio/form-engine';
import { loadCanvasKit } from '@aptio/renderer';
import { afterEach, beforeAll, describe, expect, it } from 'vitest';
import { amiTextPack } from '../../src/ami-text/index.ts';
import { chooseLayout } from '../../src/ami-text/layout.ts';
import { keysFromLegend, readTseStrings } from '../../src/ami-text/strings.ts';
import { createAmiTextView } from '../../src/ami-text/view.ts';
import { Driver, keyboard, mouse, reachable, walk } from './drive.ts';

let ck: unknown;
const model = buildDemoModel();
beforeAll(async () => { ck = await loadCanvasKit(); });

const open: Driver[] = [];
afterEach(() => { for (const d of open.splice(0)) d.dispose(); });
function drive(m: FirmwareModel = model, size = { width: 800, height: 600 }): Driver {
  const d = new Driver(m, ck, size);
  open.push(d);
  return d;
}
const hash = (b: Uint8Array): string => createHash('sha256').update(b).digest('hex').slice(0, 16);
const row = (d: Driver, prompt: string): PageRow => {
  const r = d.view.setup.rows.find((x) => x.prompt === prompt);
  if (!r) throw new Error(`No row "${prompt}".`);
  return r;
};

const AMITSE = 'B1DA0ADF-4F77-4070-A88E-BFFE1C60529A';
/** The demo model with setup browser strings. */
function withStrings(tables: Record<string, string[]>[]): FirmwareModel {
  return {
    ...model,
    stringTables: [...model.stringTables, ...tables.map((languages, n) => ({
      ...model.stringTables[0]!, id: `tse${n}`, moduleId: `${AMITSE}#${n}`,
      languages: Object.fromEntries(Object.entries(languages).map(([l, texts]) => [l, Object.fromEntries(texts.map((t, i) => [i + 1, t]))])),
    }))],
  };
}

describe('drawing', () => {
  it('gives the same pixels for the same state, and the known ones', () => {
    const shots = [{ width: 800, height: 600 }, { width: 640, height: 480 }].map((size) => {
      const a = drive(model, size);
      const b = drive(model, size);
      for (const d of [a, b]) d.press('ArrowRight', 'ArrowDown');
      expect(hash(a.draw())).toBe(hash(a.draw()));
      expect(hash(b.draw())).toBe(hash(a.draw()));
      return hash(a.draw());
    });
    expect(shots).toMatchInlineSnapshot(`
      [
        "659ad2a6ed2e90b3",
        "3d5517e7ef388c09",
      ]
    `);
  });

  it('centres the text screen on larger pictures', () => {
    expect(chooseLayout({ width: 800, height: 600 })).toMatchObject({ x: 0, y: 5, layout: { id: '100x31' } });
    expect(chooseLayout({ width: 1920, height: 1080 })).toMatchObject({ x: 560, y: 245, layout: { id: '100x31' } });
    expect(chooseLayout({ width: 640, height: 480 })).toMatchObject({ x: 0, y: 2, layout: { id: '80x25' } });
  });

  it('keeps every region inside the screen and gives rows their key and origin', () => {
    const d = drive();
    for (let t = 0; t < d.view.setup.tabs.length; t++) {
      for (const r of d.view.scene.regions()) {
        expect(r.rect.x >= 0 && r.rect.y >= 0 && r.rect.x + r.rect.width <= 800 && r.rect.y + r.rect.height <= 600, r.id).toBe(true);
        if (r.role === 'row' || r.role === 'value') expect([r.rowKey, r.origin?.tag].every(Boolean), r.id).toBe(true);
      }
      d.press('ArrowRight');
    }
  });

  it('masks the clock', () => {
    const d = drive();
    expect(d.view.scene.masks().length).toBe(2);
  });

  it('shows no codes and no control characters', () => {
    const m: FirmwareModel = {
      ...model,
      stringTables: model.stringTables.map((t) => ({ ...t, languages: Object.fromEntries(Object.entries(t.languages).map(([l, s]) => [l, Object.fromEntries(Object.entries(s).map(([i, v]) => [i, `\u001b{p90#\\x1b[1;37;m${v}\u001b[;;m`]))])) })),
    };
    const d = drive(m);
    const plain = drive();
    const labels = (x: Driver): (string | undefined)[] => x.view.scene.regions().map((r) => r.label);
    for (let t = 0; t < d.view.setup.tabs.length; t++) {
      expect(labels(d)).toEqual(labels(plain));
      expect(hash(d.draw())).toBe(hash(plain.draw()));
      d.press('ArrowRight'); plain.press('ArrowRight');
    }
  });

  it('marks its own popup look as a guess', () => {
    const d = drive();
    d.press('F4');
    expect(d.region('dialog')?.origin).toEqual({ tag: 'inferred', rule: 'ami-text-popup-look' });
    expect([amiTextPack.finished, amiTextPack.verifiedBoards]).toEqual([false, []]);
  });
});

describe('keys and mouse', () => {
  it.each([['keyboard', keyboard], ['mouse', mouse]] as const)('reaches and opens every row with the %s alone', (_n, hands) => {
    const d = drive();
    const result = walk(d, hands(d));
    expect(result.problems).toEqual([]);
    expect([...reachable(d.session)].filter((r) => !result.rows.has(r))).toEqual([]);
    expect([...result.editors].sort()).toEqual(['message', 'number', 'options', 'ordered', 'password', 'save', 'text']);
  });

  it('changes settings with the keyboard alone', () => {
    const d = drive();
    d.press('ArrowRight', 'ArrowRight', 'ArrowRight', 'Enter', '7', 'Enter');
    const timeout = row(d, 'Setup prompt timeout');
    expect(d.session.getValue(timeout.key)).toBe(7);
    d.press('+');
    expect(d.session.getValue(timeout.key)).toBe(8);
    d.press('ArrowDown', 'Enter', 'ArrowDown', 'Enter');
    const lock = row(d, 'Number lock');
    expect([lock.value, d.session.getValue(lock.key)]).toEqual([lock.options!.at(-1)!.value, lock.value]);
    d.press('ArrowDown', 'ArrowDown');
    const order = [...(row(d, 'Boot order').value as number[])];
    d.press('Enter', '-', 'Enter');
    expect(d.session.getValue(row(d, 'Boot order').key)).toEqual([order[1], order[0], ...order.slice(2)]);
    d.press('F4', 'y');
    expect([d.requests, d.session.changes()]).toEqual([[{ type: 'exit', saved: true }], []]);
  });

  it('changes settings with the mouse alone', () => {
    const d = drive();
    d.click('tab:3');
    const timeout = row(d, 'Setup prompt timeout');
    d.click(`row:${timeout.key}`);
    d.wheel(`value:${timeout.key}`, -1);
    expect(d.session.getValue(timeout.key)).toBe((timeout.value as number) + 1);

    const lock = row(d, 'Number lock');
    d.click(`row:${lock.key}`);
    expect(d.view.setup.overlay).toBeNull();
    d.click(`value:${lock.key}`, 0, 2);
    const other = lock.options!.findIndex((o) => o.value !== lock.value);
    d.click(`option:${other}`);
    expect(d.session.getValue(lock.key)).toBe(lock.value);
    d.click(`option:${other}`, 0, 2);
    expect([d.view.setup.overlay, d.session.getValue(lock.key)]).toEqual([null, lock.options![other]!.value]);

    const boot = row(d, 'Boot order');
    const order = [...(boot.value as number[])];
    d.click(`row:${boot.key}`, 0, 2);
    const from = d.rect('option:0');
    const to = d.rect('option:1');
    d.drag({ x: from.x + 20, y: from.y + 5 }, { x: to.x + 20, y: to.y + 5 });
    d.click('option:1', 0, 2);
    expect(d.session.getValue(boot.key)).toEqual([order[1], order[0], ...order.slice(2)]);

    d.click('screen', 2);
    d.click('button:no');
    expect(d.requests).toEqual([]);
    d.click('page', 2);
    d.click('button:yes');
    expect(d.requests).toEqual([{ type: 'exit', saved: false }]);
  });

  it('sets the clock field by field', () => {
    const d = drive();
    const date = row(d, 'System date');
    d.click(`row:${date.key}`);
    d.click(`field:${date.key}:2`);
    const before = d.session.getValue(date.key) as number[];
    d.press('+');
    expect(d.session.getValue(date.key)).toEqual([before[0]! + 1, before[1], before[2]]);
    d.press('Tab', '0', '5');
    expect((d.session.getValue(date.key) as number[])[1]).toBe(5);
  });

  it('skips grayed options', () => {
    const d = drive();
    d.click('tab:3');
    const lock = row(d, 'Number lock');
    const i = d.view.setup.rows.indexOf(lock);
    const options = [{ value: 90, text: 'one' }, { value: 91, text: 'two', grayed: true }, { value: 92, text: 'three' }];
    d.view.setup.rows[i] = { ...lock, value: 90, options };
    d.view.setup.focus(i);
    d.press('Enter', 'ArrowDown');
    expect(d.region('option:2')?.focused).toBe(true);
    d.click('option:1');
    expect(d.region('option:2')?.focused).toBe(true);
  });

  it('scrolls a long page with the wheel and the scroll bar', () => {
    const d = drive();
    const { setup } = d.view;
    const base = setup.rows[0]!;
    setup.rows = Array.from({ length: 60 }, (_v, i) => ({ ...base, key: `r${i}`, prompt: `Row ${i}`, selectable: true }));
    setup.list.setCount(60, 0);
    d.draw();
    d.wheel('page', 1);
    expect(setup.list.scroll).toBe(3);
    const bar = d.rect('scroll');
    d.drag({ x: bar.x + 4, y: bar.y + 40 }, { x: bar.x + 4, y: bar.y + bar.height - 30 });
    expect(setup.list.scroll).toBe(35);
    expect(d.region('row:r59')).toBeDefined();
    d.clickAt(bar.x + 4, bar.y + 3);
    expect(setup.list.scroll).toBe(34);
    d.press('ArrowDown');
    expect([setup.list.index, setup.list.scroll]).toEqual([1, 1]);
  });
});

describe('texts of the setup browser', () => {
  const small = { 'en-US': ['a', 'b', 'c', 'd'] };
  const legend = '\u2192\u2190: Select Screen\r\n\u2191\u2193: Select Item\r\nEnter: Select\r\n+/-: Change Opt.\r\nF1: General Help\r\nF3: Previous Values\r\nF8: Q-Flash\r\nF9: Optimized Defaults\r\nF10: Save & Exit\r\nESC: Exit';
  const big = {
    'en-US': [legend, 'Bios Setup Utility', 'Yes', 'No', 'Enabled', 'Disabled', 'Version %x.%02x', 'Load Optimized Defaults?'],
    'de-DE': [legend.replace('Save & Exit', 'Sichern'), '', 'Ja', 'Nein', 'Aktiviert', 'Deaktiviert'],
  };

  it('come from the largest table of the module', () => {
    const s = readTseStrings(withStrings([small, big, small]), 'en-US');
    expect([s.title, s.texts.yes, s.origin.tag]).toEqual(['Bios Setup Utility', 'Yes', 'extracted']);
    // The numbers are in the code of the browser, so they are not known.
    expect(s.version).toBe('Version ?.??');
  });

  it('are translated, English where a translation is missing', () => {
    const s = readTseStrings(withStrings([small, big]), 'de-DE');
    expect([s.texts.yes, s.enabled, s.title, s.texts.optimizedText]).toEqual(['Ja', 'Aktiviert', 'Bios Setup Utility', 'Load Optimized Defaults?']);
    expect(s.legendKeys.find((k) => k.key === 'F10')?.label).toBe('Sichern');
  });

  it('decide what the keys do and what the key bar shows', () => {
    const m = withStrings([small, big]);
    const d = drive(m);
    const view = createAmiTextView({
      session: d.session, hardware: undefined as never, resources: m.resources, identity: m.identity, interface: m.interface,
      canvasKit: ck, size: { width: 800, height: 600 }, requestRedraw() {}, request() {},
    });
    expect(view.keyBar!()).toEqual([
      { key: 'F1', label: 'General Help' }, { key: 'F3', label: 'Previous Values' }, { key: 'F8', label: 'Q-Flash' },
      { key: 'F9', label: 'Optimized Defaults' }, { key: 'F10', label: 'Save & Exit' }, { key: 'Escape', label: 'Exit' },
    ]);
    view.dispose();
    const kind = (key: string): string | undefined => { d.press(key); const o = d.view.setup.overlay; if (o) d.press('Escape'); return o?.kind === 'message' ? o.dialog.title : o?.kind; };
    expect(['F1', 'F3', 'F9', 'F10', 'Escape'].map(kind)).toEqual(['help', 'Load Previous Values', 'Load Optimized Defaults', 'save', 'Exit Without Saving']);
    expect(['F2', 'F4', 'F5'].map(kind)).toEqual([undefined, undefined, undefined]);
    d.press('F8');
    expect(d.requests).toEqual([{ type: 'blocked-function', name: 'Q-Flash' }]);
  });

  it('change with the language while the setup is open', () => {
    const d = drive(withStrings([big]));
    d.session.language = 'de-DE';
    d.draw();
    d.press('F10');
    expect(d.region('button:yes')?.label).toBe('Ja');
  });

  it('fall back to built-in English, marked as a guess', () => {
    const s = readTseStrings(model, 'en-US');
    expect([s.title, s.origin.tag, s.legendKeys.length]).toEqual([null, 'inferred', 5]);
  });

  it('understand the legends seen on other boards', () => {
    expect(keysFromLegend('F1  : General Help\nF5  : Previous Values\nF7  : Optimized Defaults\nF10 : Save & Exit\nF12 : Print Screen(FAT16/32 Format Only)'))
      .toEqual({ F1: 'help', F5: 'previous-values', F7: 'optimized-defaults', F10: 'save-exit', F12: 'screenshot' });
    expect(keysFromLegend('F5: Optimized Defaults\nF10: Save  ESC: Exit')).toEqual({ F5: 'optimized-defaults', F10: 'save-exit' });
  });
});

describe('sessions', () => {
  it('releases the session when it is closed', () => {
    const session = createSession(model);
    let listeners = 0;
    const real = session.subscribe.bind(session);
    session.subscribe = (l) => { listeners++; const off = real(l); return () => { listeners--; off(); }; };
    const d = new Driver(model, ck, undefined, session);
    expect(listeners).toBe(1);
    d.dispose();
    expect(listeners).toBe(0);
  });
});
