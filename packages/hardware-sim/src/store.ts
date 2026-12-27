import type { HardwarePreset, HardwareState, HardwareStore } from '@aptio/contracts';
import { cpuFrequencyMHz, fanDuty } from './derive.ts';
import { presetById, PRESETS } from './presets.ts';
import { HardwareValidationError, validateHardware } from './validate.ts';
import type { HardwareIssue } from './validate.ts';

export interface HardwareStoreOptions {
  seed?: number;
  presetId?: string;
  /** Additional presets, e.g. from presetFromIdentity. */
  presets?: readonly HardwarePreset[];
  /** Start of the simulated clock. The clock is read as local time without a zone. */
  clockMs?: number;
}

export interface SimulatedHardwareStore extends HardwareStore {
  presets(): readonly HardwarePreset[];
  addPreset(preset: HardwarePreset): void;
  /** Like update, but reports problems instead of throwing. Nothing changes on failure. */
  tryUpdate(patch: (draft: HardwareState) => void): { ok: true } | { ok: false; issues: HardwareIssue[] };
  /** Processor load 0..1. Setup itself runs one busy core, the default. */
  setLoad(load: number): void;
}

/** 1 January 2026, 12:00. Fixed, so that two runs with one seed are equal. */
export const DEFAULT_CLOCK_MS = Date.UTC(2026, 0, 1, 12, 0, 0);

const STEP_MS = 250;
/** After a long gap (sleeping tab) the sensors have settled anyway. */
const MAX_STEPS = 1200;
const AMBIENT = 24;
const IDLE_LOAD = 0.1;
const TAU_S: Record<string, number> = { cpu: 4, vrm: 20, chipset: 60, board: 90 };
const FAN_TAU_S = 2;

/** 32-bit generator with one word of state (mulberry32). */
function randomSource(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function deepFreeze<T>(value: T): T {
  if (value && typeof value === 'object' && !Object.isFrozen(value)) {
    Object.freeze(value);
    for (const v of Object.values(value)) deepFreeze(v);
  }
  return value;
}

/** What the sensors drift around. The visible state adds lag, noise and ADC steps to it. */
interface Model {
  tempBase: Record<string, number>;
  volts: Record<string, number>;
  temps: Record<string, number>;
  drives: Record<string, number>;
  rpm: Record<string, number>;
  /** Measured speed relative to the curve, so that a preset or an edit keeps its value. */
  fanGain: Record<string, number>;
}

export function createHardwareStore(options: HardwareStoreOptions = {}): SimulatedHardwareStore {
  const presets: HardwarePreset[] = [...(options.presets ?? []), ...PRESETS];
  const listeners = new Set<() => void>();
  let random = randomSource(options.seed ?? 1);
  let load = IDLE_LOAD;
  let rest = 0;
  let reference = { mhz: 1, vcore: 1, load: IDLE_LOAD };
  let model: Model;
  let state: HardwareState;

  const vcoreOf = (s: HardwareState, m?: Model): number => (m ? m.volts['vcore'] : s.voltages['vcore']) ?? 1;

  /** Heat relative to the moment the preset was loaded: frequency x voltage squared x load. */
  const heat = (s: HardwareState, m: Model): number =>
    (cpuFrequencyMHz(s.cpu) / reference.mhz) * (vcoreOf(s, m) / reference.vcore) ** 2 * ((0.7 + 3 * load) / (0.7 + 3 * reference.load));

  const share: Record<string, number> = { cpu: 1, vrm: 0.8, chipset: 0.05, board: 0.1 };
  const factor = (id: string, s: HardwareState, m: Model): number => 1 + (heat(s, m) - 1) * (share[id] ?? 0);

  function modelFrom(s: HardwareState): Model {
    reference = { mhz: Math.max(1, cpuFrequencyMHz(s.cpu)), vcore: Math.max(0.1, vcoreOf(s)), load: IDLE_LOAD };
    load = IDLE_LOAD;
    return {
      tempBase: { ...s.temperatures }, temps: { ...s.temperatures }, volts: { ...s.voltages },
      drives: Object.fromEntries(s.storage.filter((d) => d.temperatureC !== undefined).map((d) => [d.id, d.temperatureC!])),
      rpm: Object.fromEntries(s.cooling.map((f) => [f.id, f.rpm])),
      fanGain: Object.fromEntries(s.cooling.map((f) => [f.id, gain(f, s)])),
    };
  }

  function gain(f: HardwareState['cooling'][number], s: HardwareState): number {
    const expected = (f.maxRpm * fanDuty(f, s)) / 100;
    return f.connected && f.rpm > 0 && expected > 0 ? f.rpm / expected : 1;
  }

  const publish = (next: HardwareState): void => {
    state = deepFreeze(next);
    for (const l of [...listeners]) l();
  };

  /** Keeps dependent fields consistent after an edit. */
  function settle(draft: HardwareState, before: HardwareState): void {
    const m = draft.memory;
    const b = before.memory;
    const profile = m.profiles.find((p) => p.id === m.activeProfile);
    const speedEdited = m.speedMTs !== b.speedMTs || (['cl', 'rcd', 'rp', 'ras'] as const).some((k) => m.timings[k] !== b.timings[k]);
    const asProfile = profile !== undefined && m.speedMTs === profile.speedMTs && (['cl', 'rcd', 'rp', 'ras'] as const).every((k) => m.timings[k] === profile.timings[k]);
    if (profile && (m.activeProfile !== b.activeProfile || !speedEdited || asProfile)) {
      const was = b.profiles.find((p) => p.id === b.activeProfile);
      m.speedMTs = profile.speedMTs;
      m.timings = { ...m.timings, ...profile.timings };
      if (profile !== was && (m.activeProfile !== b.activeProfile || profile.voltage !== was?.voltage) && draft.voltages['dram'] === before.voltages['dram']) {
        draft.voltages['dram'] = profile.voltage;
      }
    } else if (speedEdited) {
      // A hand-set speed or timing is no longer the profile.
      m.activeProfile = null;
    }
    for (const slot of m.slots) {
      if (!slot.populated) { slot.capacityMB = 0; slot.manufacturer = ''; slot.part = ''; }
    }
    for (const f of draft.cooling) if (!f.connected) f.rpm = 0;
  }

  /** Moves the set points of everything the user edited, so that the edit stays. */
  function adopt(next: HardwareState, before: HardwareState): void {
    for (const [k, v] of Object.entries(next.voltages)) if (v !== before.voltages[k]) model.volts[k] = v;
    for (const k of Object.keys(model.volts)) if (!(k in next.voltages)) delete model.volts[k];
    for (const [k, v] of Object.entries(next.temperatures)) {
      if (v === before.temperatures[k]) continue;
      model.temps[k] = v;
      model.tempBase[k] = AMBIENT + (v - AMBIENT) / Math.max(0.05, factor(k, next, model));
    }
    for (const k of Object.keys(model.temps)) if (!(k in next.temperatures)) { delete model.temps[k]; delete model.tempBase[k]; }
    model.drives = Object.fromEntries(next.storage.filter((d) => d.temperatureC !== undefined).map((d) => {
      const old = before.storage.find((x) => x.id === d.id);
      return [d.id, old && old.temperatureC === d.temperatureC ? model.drives[d.id] ?? d.temperatureC! : d.temperatureC!];
    }));
    const rpm: Record<string, number> = {};
    const gains: Record<string, number> = {};
    for (const f of next.cooling) {
      const old = before.cooling.find((x) => x.id === f.id);
      const edited = !old || old.rpm !== f.rpm;
      rpm[f.id] = edited ? f.rpm : model.rpm[f.id] ?? f.rpm;
      gains[f.id] = edited ? gain(f, next) : model.fanGain[f.id] ?? 1;
    }
    model.rpm = rpm;
    model.fanGain = gains;
  }

  function step(s: HardwareState): void {
    const dt = STEP_MS / 1000;
    for (const id of Object.keys(model.temps)) {
      const base = model.tempBase[id]!;
      const target = Math.min(110, AMBIENT + (base - AMBIENT) * factor(id, s, model));
      const alpha = 1 - Math.exp(-dt / (TAU_S[id] ?? 30));
      model.temps[id] = model.temps[id]! + (target - model.temps[id]!) * alpha + (random() - 0.5) * (id === 'cpu' ? 0.5 : 0.05);
    }
    const live = { temperatures: model.temps };
    for (const f of s.cooling) {
      if (!f.connected) { model.rpm[f.id] = 0; continue; }
      const target = Math.min(f.maxRpm * 1.02, (f.maxRpm * fanDuty(f, live) * (model.fanGain[f.id] ?? 1)) / 100);
      const now = model.rpm[f.id] ?? 0;
      model.rpm[f.id] = Math.max(0, now + (target - now) * (1 - Math.exp(-dt / FAN_TAU_S)) + (target > 0 ? (random() - 0.5) * target * 0.004 : 0));
    }
  }

  function readSensors(draft: HardwareState): void {
    for (const id of Object.keys(draft.temperatures)) draft.temperatures[id] = Math.round((model.temps[id] ?? 0) * 10) / 10;
    for (const [id, set] of Object.entries(model.volts)) {
      // Super I/O chips read in steps of 8 mV; the 5 V and 12 V rails go through a divider.
      const lsb = id === '12v' ? 0.048 : id === '5v' ? 0.02 : 0.008;
      const ripple = Math.floor(random() * 3) - 1;
      draft.voltages[id] = Math.round((set + (random() < 0.3 ? ripple * lsb : 0)) * 1000) / 1000;
    }
    for (const f of draft.cooling) f.rpm = Math.round(model.rpm[f.id] ?? 0);
  }

  function load_(preset: HardwarePreset, clockMs: number): HardwareState {
    const next: HardwareState = { ...structuredClone(preset.state), presetId: preset.id, clockMs };
    model = modelFrom(next);
    rest = 0;
    return next;
  }

  function find(id: string): HardwarePreset {
    const preset = presets.find((p) => p.id === id) ?? presetById(id);
    if (!preset) throw new HardwareValidationError([{ path: 'presetId', message: `There is no hardware preset "${id}".` }]);
    return preset;
  }

  state = deepFreeze(load_(options.presetId ? find(options.presetId) : presets[0]!, options.clockMs ?? DEFAULT_CLOCK_MS));

  function tryUpdate(patch: (draft: HardwareState) => void): { ok: true } | { ok: false; issues: HardwareIssue[] } {
    const draft = structuredClone(state);
    patch(draft);
    settle(draft, state);
    const issues = validateHardware(draft);
    if (issues.length > 0) return { ok: false, issues };
    adopt(draft, state);
    publish(draft);
    return { ok: true };
  }

  return {
    get: () => state,
    update(patch) {
      const result = tryUpdate(patch);
      if (!result.ok) throw new HardwareValidationError(result.issues);
    },
    tryUpdate,
    loadPreset(id) {
      publish(load_(find(id), state.clockMs));
    },
    presets: () => presets,
    addPreset(preset) {
      const at = presets.findIndex((p) => p.id === preset.id);
      if (at >= 0) presets.splice(at, 1);
      presets.unshift(preset);
    },
    setLoad(value) {
      load = Math.min(1, Math.max(0, Number.isFinite(value) ? value : IDLE_LOAD));
    },
    tick(ms) {
      if (!Number.isFinite(ms) || ms <= 0) return;
      const draft = structuredClone(state);
      draft.clockMs = Math.min(8.64e15, draft.clockMs + ms);
      rest += ms;
      const due = Math.floor(rest / STEP_MS);
      rest -= due * STEP_MS;
      // One reading per step, so that tick(1000) and 4 x tick(250) end in the same state.
      for (let i = 0; i < Math.min(due, MAX_STEPS); i++) { step(draft); readSensors(draft); }
      publish(draft);
    },
    subscribe(listener) {
      listeners.add(listener);
      return () => { listeners.delete(listener); };
    },
  };
}
