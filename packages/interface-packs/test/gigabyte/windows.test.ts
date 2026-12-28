import { describe, expect, it } from 'vitest';
import { FlashRun, flashDate, flashFileName } from '../../src/gigabyte-windows/flash.ts';
import { FanCurves, windowOf } from '../../src/gigabyte-windows/model.ts';
import { choosePack } from '../../src/index.ts';
import { hasImage, loadModel } from '../asus/drive.ts';
import { testWindows } from './windows.ts';

describe('Q-Flash without its look', () => {
  it('runs through its phases by the clock and never backwards out of a run', () => {
    const run = new FlashRun();
    run.choose('update');
    run.take();
    run.start();
    run.tick(1000);
    expect(run.back()).toBe(true);
    const seen = new Set<string>();
    for (let t = 1000; t < 12_000; t += 100) { run.tick(t); seen.add(run.phase); }
    expect([...seen]).toEqual(['reading', 'verifying', 'updating', 'done']);
    expect([run.step, run.progress]).toEqual([3, 100]);
  });

  it('names the file and the date as the maker does', () => {
    const identity = { board: { value: 'Z390 AORUS XTREME-CF' }, biosVersion: { value: 'F10' }, biosDate: { value: '2021-12-09' } } as never;
    expect([flashFileName(identity), flashDate(identity)]).toEqual(['Z390AORUSXTREME.F10', '12/09/2021']);
  });
});

it('knows the windows by the English name of their row', () => {
  expect(['SPD Info', 'Smart Fan 5 Settings', 'Smart Fan 6', 'Q-Flash', 'Boot'].map((t) => windowOf(t))).toEqual(['spd', 'fan', 'fan', 'flash', null]);
});

it('keeps the points of a hand-made curve in order', () => {
  const curves = new FanCurves(7);
  curves.move('CPU', 2, { t: 1000, duty: -5 });
  const points = curves.get('CPU', 'manual');
  points.forEach((q, i) => {
    expect(q.t >= 0 && q.t <= 100 && q.duty >= 0 && q.duty <= 100).toBe(true);
    if (i > 0) expect(q.t).toBeGreaterThanOrEqual(points[i - 1]!.t);
  });
});

testWindows([
  { id: 'gb-x870-tachyon-f10', fan: 'CPU_FAN', spd: true },
  { id: 'gb-x870-elite-f13g', fan: 'CPU_FAN', spd: true },
  { id: 'gb-z890-tachyon-f2', fan: 'CPU_FAN', spd: true },
  { id: 'gb-z890-master-f21b', fan: 'CPU_FAN', spd: true },
  { id: 'gb-x670e-master-f43', fan: 'CPU_FAN', spd: true },
]);

describe.skipIf(!hasImage('gb-z890-master-f21b'))('Z890 AORUS MASTER AI TOP F21b', () => {
  it('starts with the theme of 2023 its code asks for, not with one of 2025', async () => {
    const model = await loadModel('gb-z890-master-f21b');
    const first = model.resources.geometry.filter((g) => g.property === 'defaultTheme');
    expect(first.every((g) => g.origin.tag === 'extracted')).toBe(true);
    expect(first.filter((g) => g.value === 1).map((g) => g.page)).toEqual(['B242FB4E-D69F-4C3E-8866-10A137FA1946/advanced']);
    expect(choosePack(model.interface, model.identity).family).toBe('gigabyte-uc2');
  }, 60_000);
});
