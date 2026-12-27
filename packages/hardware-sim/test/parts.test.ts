import { describe, expect, it } from 'vitest';
import { COOLERS, CPUS, createHardwareStore, fitCooler, fitKit, KITS, PRESETS } from '../src/index.ts';
import type { CoolerId, KitId } from '../src/index.ts';

const store = (id: string) => createHardwareStore({ presets: [...PRESETS], presetId: id });

describe('processors', () => {
  it('have ids and names of their own', () => {
    expect(new Set(CPUS.map((c) => c.id)).size).toBe(CPUS.length);
    expect(new Set(CPUS.map((c) => c.model)).size).toBe(CPUS.length);
  });
  it('count efficiency cores', () => {
    const count = (id: string): number | undefined => CPUS.find((c) => c.id === id)?.efficiencyCores;
    expect([count('13600k'), count('14700k'), count('265k'), count('12400'), count('5800x')]).toEqual([8, 12, 12, undefined, undefined]);
  });
  it('give every platform a choice of its own', () => {
    for (const p of PRESETS) expect(CPUS.some((c) => c.model === p.state.cpu.model && p.sockets.includes(c.socket)), p.id).toBe(true);
  });
});

describe('parts', () => {
  it('fits every kit of a generation in the slots in use', () => {
    for (const id of Object.keys(KITS) as KitId[]) {
      const kit = KITS[id];
      const s = store({ DDR3: 'z77-3770k', DDR4: 'z390-9900k', DDR5: 'z890-285k' }[kit.generation]);
      s.update((d) => { fitKit(d, id); });
      const { slots, speedMTs, activeProfile } = s.get().memory;
      expect(slots.filter((x) => x.part === kit.part), id).toHaveLength(2);
      expect(speedMTs).toBe(kit.profiles.at(-1)!.speedMTs);
      expect(activeProfile).toBe(kit.profiles.at(-1)!.id);
    }
  });
  it('fits every cooler', () => {
    for (const id of Object.keys(COOLERS) as CoolerId[]) {
      const s = store('z390-9900k');
      s.update((d) => { fitCooler(d, id); });
      const pump = s.get().cooling.find((f) => f.kind === 'pump')!;
      expect(pump.rpm > 0, id).toBe(COOLERS[id].pumpRpm > 0);
      expect(s.get().cooling.find((f) => f.kind === 'cpu')!.connected, id).toBe(id !== 'passive');
    }
  });
});
