import type { SceneRegion } from '@aptio/contracts';
import { loadCanvasKit } from '@aptio/renderer';
import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vitest';
import type { CurvePoint } from '../../src/asus/qfan-model.ts';
import { profileCurve } from '../../src/asus/qfan-model.ts';
import { Driver, hasImage, loadModel } from './drive.ts';

let ck: unknown;
beforeAll(async () => { ck = await loadCanvasKit(); });
const open: Driver[] = [];
afterEach(() => { for (const d of open.splice(0)) d.dispose(); });

const has = (d: Driver, id: string): boolean => d.view.regions().some((r) => r.id === id);
const labels = (d: Driver, start: string): string[] => d.view.regions().filter((r: SceneRegion) => r.id.startsWith(start)).map((r) => r.label ?? '');
const points = (d: Driver): [number, number][] => ((d.region('curve').label ?? '').match(/\d+ °C \d+ %/g) ?? []).map((t) => (t.match(/\d+/g) ?? []).map(Number) as [number, number]);

/** Image, fans as the page lists them, points of a curve. */
const BOARDS: [string, number, number][] = [
  ['asus-m7-impact-3503', 4, 3], ['asus-m7-impact-2702', 4, 3], ['asus-m8-impact-3801', 5, 3], ['asus-m9-apex-1301', 5, 3], ['asus-m10-apex-2701', 5, 3],
  ['asus-m11-gene-1602', 4, 3], ['asus-m12-apex-3401', 12, 3], ['asus-r6e-4401', 10, 3], ['asus-b550-plus-3645', 5, 3],
  ['asus-z690-apex-4601', 6, 4], ['asus-z790-apex-encore-2301', 6, 4], ['asus-z890-apex-3402', 6, 8], ['asus-b850i-neo-1804', 4, 8],
];

describe('profile curves', () => {
  const stored: CurvePoint[] = [{ t: 20, duty: 20 }, { t: 45, duty: 40 }, { t: 65, duty: 70 }, { t: 70, duty: 100 }];
  it('come from the board, and are the stored one without it', () => {
    const curves = { standard: stored, silent: [{ t: 30, duty: 20 }, { t: 75, duty: 100 }], turbo: [{ t: 20, duty: 30 }, { t: 60, duty: 100 }], origin: { tag: 'extracted' as const } };
    expect(profileCurve('silent', stored, curves)).toEqual(curves.silent);
    expect(profileCurve('turbo', stored, null)).toEqual(stored);
    expect(profileCurve('full', stored, curves).every((p) => p.duty === 100)).toBe(true);
    for (const profile of ['standard', 'silent', 'turbo'] as const) {
      const c = profileCurve(profile, stored, curves);
      c.forEach((p, i) => { expect(p.duty).toBeLessThanOrEqual(100); if (i) expect(p.duty).toBeGreaterThanOrEqual(c[i - 1]!.duty); });
    }
  });
});

describe.each(BOARDS)('Q-Fan Control on %s', (id, fans, count) => {
  describe.skipIf(!hasImage(id))('with the image', () => {
    let shared: Driver;
    beforeAll(async () => { shared = new Driver(await loadModel(id), ck); });
    afterAll(() => shared.dispose());
    // Leaving without Apply puts every value back, so the tests share one board.
    const start = (): Driver => { shared.requests.length = 0; shared.key('F6'); return shared; };
    afterEach(() => { if (has(shared, 'qfan-window')) shared.key('Escape'); });

    it('opens with F6, lists the fans and closes with Esc', () => {
      const d = start();
      expect(d.requests).toEqual([]);
      if (has(d, 'fan-list')) {
        d.click('fan-list');
        expect(labels(d, 'option:').length).toBe(fans);
        d.key('Escape');
      } else expect(new Set(labels(d, 'fan:')).size).toBe(fans);
      expect(points(d).length).toBe(count);
      d.key('Escape');
      expect(has(d, 'qfan-window')).toBe(false);
    });

    it('changes a point by hand, takes it back, and keeps it only after Apply', () => {
      const d = start();
      const changes = (): number => d.session.changes().length;
      const none = changes();
      d.click('profile:manual');
      const before = points(d);
      expect(changes()).toBeGreaterThan(none);
      d.click('point:1:handle');
      d.key('ArrowUp', 'ArrowUp');
      expect(points(d)[1]![1]).toBe(before[1]![1]! + 2);
      d.click('undo');
      expect(changes()).toBe(none);

      d.click('profile:manual');
      d.key('Escape');
      expect(changes()).toBe(none);
    });

    it('keeps the points in order', () => {
      const d = start();
      d.click('profile:manual');
      const from = d.region('point:1:handle').rect;
      const plot = d.region('curve').rect;
      const base = points(d);
      d.view.pointer({ type: 'down', x: from.x + 4, y: from.y + 4, button: 0 });
      d.view.pointer({ type: 'move', x: plot.x + plot.width - 1, y: plot.y + plot.height - 1, button: 0 });
      d.view.pointer({ type: 'up', x: plot.x + plot.width - 1, y: plot.y + plot.height - 1, button: 0 });
      d.frame();
      expect(points(d)[1]).toEqual([base[2]![0], base[0]![1]]);
      const c = points(d);
      for (let i = 1; i < c.length; i++) expect([c[i]![0]! >= c[i - 1]![0]!, c[i]![1]! >= c[i - 1]![1]!]).toEqual([true, true]);
    });

    it('has Full Speed at 100 %', () => {
      const d = start();
      d.click('profile:full');
      expect(points(d).every((p) => p[1] === 100)).toBe(true);
    });

    it('keeps a choice after Apply', () => {
      const d = start();
      const none = d.session.changes().length;
      d.click('profile:manual');
      d.click('apply');
      d.click('exit');
      expect(has(d, 'qfan-window')).toBe(false);
      expect(d.session.changes().length).toBeGreaterThan(none);
    });
  });
});

describe.skipIf(!hasImage('asus-z890-apex-3402'))('numbers and lists of the Z890 page', () => {
  it('takes typed numbers and opens the settings of the fan', async () => {
    const d = new Driver(await loadModel('asus-z890-apex-3402'), ck);
    open.push(d);
    d.key('F6');
    expect(has(d, 'cell:duty:2')).toBe(false);
    d.click('profile:manual');
    d.click('cell:duty:2');
    d.key('3', '1', 'Enter');
    expect(points(d)[2]).toEqual([40, 31]);
    // The point before holds 26 %, so 5 % becomes 26 %.
    d.key('5', 'Enter');
    expect(points(d)[2]).toEqual([40, 26]);
    const rows = d.view.regions().filter((r) => r.id.startsWith('option-row:'));
    expect(rows.map((r) => r.label)).toEqual(['Auto Detect', 'CPU', 'Level 0', 'Level 0', '200 RPM']);
    d.click(rows[0]!.id);
    d.key('ArrowDown', 'Enter');
    expect(d.region(rows[0]!.id).label).not.toBe('Auto Detect');
  });
});

describe.skipIf(!hasImage('asus-m11-gene-1602'))('Qfan Tuning of XI GENE', () => {
  it('asks like tpu-67, from the page and from the menu', async () => {
    const d = new Driver(await loadModel('asus-m11-gene-1602'), ck);
    open.push(d);
    d.key('F6');
    d.click('tuning');
    expect(d.region('dialog').label).toMatch(/Click ok button to detect the lowest speed/);
    expect(d.region('dialog-button:0').label).toBe('Ok');
    d.key('Enter');
    expect(d.region('dialog').label).toMatch(/CPU Fan Min\. Duty Cycle \(%\): (\d+) -> \1/);
    d.key('Enter', 'Escape');
    expect(has(d, 'qfan-window')).toBe(false);

    d.tab('Monitor');
    const go = (re: RegExp): void => {
      for (let i = 0; i < 60 && (d.view.crumbFocus || !re.test(d.view.controller.focused?.prompt ?? '')); i++) d.key('ArrowDown');
      expect(d.view.controller.focused?.prompt).toMatch(re);
      d.key('Enter');
    };
    go(/^Q-?Fan Configuration/i);
    go(/^Q-?fan Tuning/i);
    expect(d.region('dialog').label).toMatch(/Click ok button to detect/);
    expect(d.requests).toEqual([]);
  });
});
