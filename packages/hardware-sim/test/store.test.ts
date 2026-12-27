import { describe, expect, it, vi } from 'vitest';
import type { HardwareState } from '@aptio/contracts';
import { cpuFrequencyMHz, createHardwareStore, fanDuty, HardwareValidationError, PRESETS, totalMemoryMB, validateHardware } from '../src/index.ts';

const run = (seed: number, steps: number[]): HardwareState => {
  const s = createHardwareStore({ seed, presetId: 'z890-285k' });
  for (const ms of steps) s.tick(ms);
  return s.get();
};

describe('determinism', () => {
  it('gives the same state for the same seed', () => {
    expect(run(7, [1000, 333, 5000])).toEqual(run(7, [1000, 333, 5000]));
  });
  it('gives different noise for another seed', () => {
    expect(run(7, [10000])).not.toEqual(run(8, [10000]));
  });
  it('does not depend on how time is divided', () => {
    expect(run(3, [2000])).toEqual(run(3, Array.from({ length: 20 }, () => 100)));
  });
  it('advances the clock exactly, also over a long gap, and stays fast', () => {
    const s = createHardwareStore({ seed: 1 });
    const t = s.get().clockMs;
    const started = performance.now();
    s.tick(86_400_000);
    expect(s.get().clockMs).toBe(t + 86_400_000);
    expect(performance.now() - started).toBeLessThan(1000);
    for (const bad of [NaN, Infinity, -5, 0]) s.tick(bad);
    expect(s.get().clockMs).toBe(t + 86_400_000);
  });
});

describe('sensors', () => {
  it('stay near the preset at idle', () => {
    for (const p of PRESETS) {
      const s = createHardwareStore({ presetId: p.id });
      s.tick(120_000);
      const now = s.get();
      for (const [k, v] of Object.entries(p.state.temperatures)) expect(Math.abs(now.temperatures[k]! - v), `${p.id} ${k}`).toBeLessThan(3);
      for (const [k, v] of Object.entries(p.state.voltages)) expect(Math.abs(now.voltages[k]! - v), `${p.id} ${k}`).toBeLessThan(0.06);
      for (const f of now.cooling) {
        if (!f.connected) expect(f.rpm).toBe(0);
        else expect(Math.abs(f.rpm - (f.maxRpm * fanDuty(f, now)) / 100), `${p.id} ${f.id}`).toBeLessThan(f.maxRpm * 0.05);
      }
    }
  });
  it('lag behind the load, and fans follow the temperature', () => {
    const s = createHardwareStore({ presetId: 'z790-14900k' });
    const before = s.get();
    s.setLoad(1);
    s.tick(1000);
    const early = s.get().temperatures['cpu']!;
    s.tick(60_000);
    const late = s.get();
    expect(early).toBeGreaterThan(before.temperatures['cpu']!);
    expect(late.temperatures['cpu']!).toBeGreaterThan(early + 10);
    expect(late.cooling[0]!.rpm).toBeGreaterThan(before.cooling[0]!.rpm * 1.2);
  });
  it('a higher ratio raises frequency and temperature', () => {
    const s = createHardwareStore({ presetId: 'z390-9900k' });
    s.tick(30_000);
    const cool = s.get().temperatures['cpu']!;
    s.update((d) => { d.cpu.currentRatio = 53; d.voltages['vcore'] = 1.38; });
    expect(cpuFrequencyMHz(s.get().cpu)).toBe(5300);
    s.tick(30_000);
    expect(s.get().temperatures['cpu']!).toBeGreaterThan(cool + 3);
  });
  it('keeps an edited temperature, voltage and fan curve', () => {
    const s = createHardwareStore({ presetId: 'z390-9900k' });
    s.update((d) => { d.temperatures['cpu'] = 60; d.voltages['12v'] = 11.8; d.cooling[2]!.curve = [{ t: 0, duty: 100 }, { t: 100, duty: 100 }]; });
    s.tick(60_000);
    expect(Math.abs(s.get().temperatures['cpu']! - 60)).toBeLessThan(3);
    expect(Math.abs(s.get().voltages['12v']! - 11.8)).toBeLessThan(0.06);
    expect(s.get().cooling[2]!.rpm).toBeGreaterThan(1400);
  });
});

describe('edits', () => {
  it('memory speed follows the profile, and a manual speed leaves it', () => {
    const s = createHardwareStore({ presetId: 'z890-285k' });
    expect(s.get().memory.speedMTs).toBe(8000);
    s.update((d) => { d.memory.activeProfile = 'jedec'; });
    expect(s.get().memory).toMatchObject({ speedMTs: 5600, activeProfile: 'jedec', timings: { cl: 46 } });
    expect(s.get().voltages['dram']).toBe(1.1);
    s.update((d) => { d.memory.speedMTs = 8400; });
    expect(s.get().memory).toMatchObject({ speedMTs: 8400, activeProfile: null });
  });
  it('total memory comes from the populated slots', () => {
    const s = createHardwareStore({ presetId: 'z890-285k' });
    expect(totalMemoryMB(s.get().memory)).toBe(32768);
    s.update((d) => { d.memory.slots.find((x) => x.populated)!.populated = false; });
    expect(totalMemoryMB(s.get().memory)).toBe(16384);
  });
  it('rejects bad values with a message and keeps the state', () => {
    const s = createHardwareStore({ presetId: 'z790-14900k' });
    const before = s.get();
    const cases: [string, (d: HardwareState) => void][] = [
      ['cpu.threads', (d) => { d.cpu.threads = 48; }],
      ['cpu.efficiencyCores', (d) => { d.cpu.efficiencyCores = 30; }],
      ['cpu.currentRatio', (d) => { d.cpu.currentRatio = 500; }],
      ['memory.slots.1.capacityMB', (d) => { d.memory.slots[1]!.capacityMB = 1000; }],
      ['memory.slots', (d) => { for (const x of d.memory.slots) x.populated = false; }],
      ['memory.activeProfile', (d) => { d.memory.activeProfile = 'nope'; }],
      ['storage.1.port', (d) => { d.storage[1]!.port = d.storage[0]!.port; }],
      ['cooling.0.curve.1.t', (d) => { d.cooling[0]!.curve[1]!.t = 1; }],
      ['cooling.0.temperatureSource', (d) => { d.cooling[0]!.temperatureSource = 'x'; }],
      ['voltages.vcore', (d) => { d.voltages['vcore'] = NaN; }],
      ['cpu.manufacturer', (d) => { d.cpu.manufacturer = 'AMD'; }],
    ];
    for (const [path, patch] of cases) {
      const r = s.tryUpdate(patch);
      expect(r.ok, path).toBe(false);
      if (!r.ok) expect(r.issues.map((i) => i.path), path).toContain(path);
      expect(() => s.update(patch)).toThrow(HardwareValidationError);
      expect(s.get()).toBe(before);
    }
  });
  it('allows Hyper-Threading off', () => {
    const s = createHardwareStore({ presetId: 'z790-14900k' });
    expect(s.tryUpdate((d) => { d.cpu.threads = 24; })).toEqual({ ok: true });
  });
  it('notifies, unsubscribes, and never hands out mutable state', () => {
    const s = createHardwareStore();
    const f = vi.fn();
    const off = s.subscribe(f);
    s.tick(250);
    s.loadPreset('x870e-9950x');
    expect(f).toHaveBeenCalledTimes(2);
    off();
    s.tick(250);
    expect(f).toHaveBeenCalledTimes(2);
    expect(() => { (s.get().cpu as { cores: number }).cores = 1; }).toThrow();
    expect(() => s.loadPreset('missing')).toThrow(/no hardware preset/);
  });
  it('every preset is valid as shipped', () => {
    for (const p of PRESETS) expect(validateHardware({ ...p.state, presetId: p.id, clockMs: 0 }), p.id).toEqual([]);
    expect(new Set(PRESETS.map((p) => p.id)).size).toBe(PRESETS.length);
  });
});
