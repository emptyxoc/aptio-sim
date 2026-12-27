import type { FirmwareModel, Profile, Question } from '@aptio/contracts';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { applySettingEffects, createHardwareStore, createRuntimeProvider, editHardware, newDrive, presetsFor } from '../src/adapters/hardware.ts';
import { createSession } from '../src/adapters/session.ts';
import { createSimulation, savedStores, withoutPasswords, withoutPasswordValues, type SimulationInput } from '../src/sim/simulation.ts';
import { familyNames, variantFor } from '../src/sim/variant.ts';
import { demoResult, fakePack } from './helpers.ts';

const parts = { createSession, createHardwareStore, presetsFor, createRuntimeProvider, applySettingEffects, choosePack: () => fakePack() };

function start(patch: Partial<SimulationInput> = {}, model: FirmwareModel = demoResult().model) {
  const input = {
    model, variables: null, hardware: null, packId: null, variantId: null, language: null,
    onSaved: vi.fn<SimulationInput['onSaved']>(), onHardware: vi.fn<SimulationInput['onHardware']>(), onFault: vi.fn<SimulationInput['onFault']>(), ...patch,
  };
  return { input, simulation: createSimulation(input, parts) };
}

/** Changes the first question of the demo model that can be changed. */
function changeOne(simulation: ReturnType<typeof start>['simulation']): string {
  const questions = simulation.model.formSets.flatMap((fs) => fs.forms.flatMap((f) => f.items)).filter((i): i is Question => i.kind === 'oneOf' || i.kind === 'numeric' || i.kind === 'checkbox');
  for (const q of questions) {
    simulation.session.step(q.key, 1);
    if (simulation.session.changes().length > 0) return q.key;
  }
  throw new Error('the demo model has no question that can be changed');
}

beforeEach(() => { vi.useFakeTimers(); });
afterEach(() => { vi.useRealTimers(); });

describe('simulation', () => {
  it('stores settings only when the BIOS saves, and finds them again', () => {
    const { input, simulation } = start();
    const key = changeOne(simulation);
    expect(input.onSaved).not.toHaveBeenCalled();
    expect(simulation.session.save()).toMatchObject({ ok: true });
    expect(simulation.saves()).toBe(1);
    const stores = vi.mocked(input.onSaved).mock.calls[0]![0];
    expect(Object.keys(stores).some((id) => id.endsWith('@edited'))).toBe(false);
    const value = simulation.session.getValue(key);
    simulation.dispose();
    const again = start({ variables: stores }).simulation;
    expect(again.session.getValue(key)).toEqual(value);
    expect(again.session.changes()).toHaveLength(0);
    again.dispose();
  });

  it('loses unsaved changes like a PC that is switched off', () => {
    const { simulation } = start();
    const key = changeOne(simulation);
    const edited = simulation.session.getValue(key);
    const kept = savedStores(simulation.session.snapshot());
    simulation.dispose();
    const again = start({ variables: kept }).simulation;
    expect(again.session.getValue(key)).not.toEqual(edited);
    again.dispose();
  });

  it('reports hardware edits, but not the clock and the sensors', () => {
    const { input, simulation } = start();
    const settings = vi.fn();
    simulation.subscribeSettings(settings);
    vi.advanceTimersByTime(3000);
    expect(input.onHardware).not.toHaveBeenCalled();
    expect(settings).not.toHaveBeenCalled();
    expect(editHardware(simulation.hardware, (d) => { d.storage.push(newDrive('kingstonUsb', d.storage)); })).toBeNull();
    expect(input.onHardware).toHaveBeenCalledTimes(1);
    simulation.dispose();
  });

  it('restores edited hardware with the current time', () => {
    const first = start();
    editHardware(first.simulation.hardware, (d) => { d.cpu.model = 'My CPU'; d.clockMs = 1000; });
    const stored = vi.mocked(first.input.onHardware).mock.calls[0]![0];
    first.simulation.dispose();
    const { simulation } = start({ hardware: stored });
    expect(simulation.hardware.get().cpu.model).toBe('My CPU');
    expect(simulation.hardware.get().clockMs).toBeGreaterThan(1000);
    simulation.dispose();
  });

  it('refuses impossible hardware with a reason', () => {
    const { simulation } = start();
    const before = simulation.hardware.get();
    expect(editHardware(simulation.hardware, (d) => { d.cpu.cores = -1; })).toMatch(/cores/i);
    expect(simulation.hardware.get()).toEqual(before);
    simulation.dispose();
  });

  it('starts even when stored settings are damaged', () => {
    const { input, simulation } = start({ variables: { nonsense: new Uint8Array(1) } });
    expect(simulation.session.tabs().length).toBeGreaterThan(0);
    expect(vi.mocked(input.onFault).mock.calls.length).toBeLessThanOrEqual(1);
    simulation.dispose();
  });
});

describe('setup variants', () => {
  const variants = [
    { id: 'gnr', label: 'A', cpuFamilies: ['Raphael (Zen 4)', 'Granite Ridge (Zen 5)'], formSetIds: [] },
    { id: 'phx', label: 'B', cpuFamilies: ['Phoenix (Zen 4)'], formSetIds: [] },
  ];

  it('belong to a processor only when the family is certain', () => {
    expect(familyNames(['Kaby Lake / Coffee Lake', ' '])).toEqual(['kaby lake', 'coffee lake']);
    expect(variantFor(variants, 'Granite Ridge')).toBe('gnr');
    expect(variantFor(variants, 'Phoenix')).toBe('phx');
    expect(variantFor(variants, 'Phoenix 2')).toBeNull();
    expect(variantFor(variants, '')).toBeNull();
    expect(variantFor([...variants, { ...variants[1]!, id: 'other' }], 'Phoenix')).toBeNull();
  });

  it('follow the processor until the user picks one', () => {
    const { model } = demoResult();
    const { simulation } = start({}, { ...model, variants });
    const cpu = (family: string) => editHardware(simulation.hardware, (d) => { d.cpu.family = family; });
    cpu('Granite Ridge');
    expect(simulation.session.variantId).toBe('gnr');
    cpu('Phoenix');
    expect(simulation.session.variantId).toBe('phx');
    simulation.chooseVariant('gnr');
    cpu('Phoenix 2');
    expect(simulation.session.variantId).toBe('gnr');
    simulation.chooseVariant(null);
    expect(simulation.session.variantId).toBeNull();
    simulation.dispose();
    const again = start({ variantId: 'phx' }, { ...model, variants }).simulation;
    expect(again.session.variantId).toBe('phx');
    again.dispose();
  });
});

describe('passwords', () => {
  const { model } = demoResult();
  const formSet = model.formSets[0]!;
  const store = model.varStores.find((v) => v.id.startsWith(formSet.id)) ?? model.varStores[0]!;
  const password = {
    key: 'pw', kind: 'password', promptId: 0, helpId: 0, questionId: 0xeee, visibility: { suppressIf: [], grayOutIf: [], disableIf: [] }, origin: { tag: 'extracted' },
    storage: { varStoreId: store.id, offset: 4, width: 2 }, maxLength: 3, flags: { interactive: false, readOnly: false, resetRequired: false, raw: 0 },
    defaults: { source: 'none', candidates: [] }, validators: [],
  } as unknown as Question;
  const secret: FirmwareModel = { ...model, formSets: [{ ...formSet, forms: [{ ...formSet.forms[0]!, items: [password] }] }] };

  it('are never stored', () => {
    const full = new Uint8Array(16).fill(1);
    const out = withoutPasswords(secret, { [store.id]: full, [`${store.id}@user`]: full });
    for (const id of [store.id, `${store.id}@user`]) expect([...out[id]!]).toEqual([1, 1, 1, 1, 0, 0, 0, 0, 0, 0, 1, 1, 1, 1, 1, 1]);
    expect(full[4]).toBe(1);
  });

  it('are left out of profiles', () => {
    const value = { formSetGuid: 'G', formId: 1, prompt: 'p', varStore: store.name, value: 1 };
    const profile = { format: 'aptio-sim-profile', version: 1, name: '', createdAt: '', firmware: { sha256: '', board: null, biosVersion: null }, values: [{ ...value, offset: 4 }, { ...value, offset: 0 }] } as unknown as Profile;
    expect(withoutPasswordValues(secret, profile).values.map((v) => v.offset)).toEqual([0]);
  });
});
