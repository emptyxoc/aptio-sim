import type { FirmwareModel, HardwarePreset, HardwareState, HardwareStore, InterfacePack, Profile, RuntimeRowProvider, SetupSession } from '@aptio/contracts';
import { fidelityOf, type ShownFidelity } from '../report/fidelity.ts';
import { variantFor } from './variant.ts';

/** The parts a simulation is built from. The app passes the adapters, tests pass fakes. */
export interface SimulationParts {
  createSession(model: FirmwareModel): SetupSession;
  createHardwareStore(model: FirmwareModel, stored: HardwareState | null): HardwareStore;
  createRuntimeProvider(model: FirmwareModel, hardware: HardwareStore): RuntimeRowProvider;
  /** Connects settings and virtual hardware, both ways. Returns a function that ends it. */
  applySettingEffects(session: SetupSession, hardware: HardwareStore): () => void;
  presetsFor(model: FirmwareModel): HardwarePreset[];
  choosePack(model: FirmwareModel, chosenId: string | null): InterfacePack;
}

export interface SimulationInput {
  model: FirmwareModel;
  variables: Record<string, Uint8Array> | null;
  hardware: HardwareState | null;
  packId: string | null;
  variantId: string | null;
  language: string | null;
  /** Called with password bytes already removed. */
  onSaved(stores: Record<string, Uint8Array>): void;
  onHardware(state: HardwareState): void;
  onFault(code: string, message: string): void;
}

export interface Simulation {
  readonly model: FirmwareModel;
  readonly session: SetupSession;
  readonly hardware: HardwareStore;
  readonly presets: HardwarePreset[];
  readonly pack: InterfacePack;
  readonly fidelity: ShownFidelity;
  /** The variant the user picked, or null while the processor decides. */
  chosenVariant(): string | null;
  chooseVariant(id: string | null): void;
  saves(): number;
  /** Only changes of settings and saves, not the clock and sensors of the hardware. */
  subscribeSettings(listener: () => void): () => void;
  exportProfile(name: string): Profile;
  dispose(): void;
}

const passwords = (model: FirmwareModel) => model.formSets.flatMap((fs) => fs.forms.flatMap((f) => f.items.filter((i) => i.kind === 'password')));

/** Suffixes of the store ids in `SetupSession.snapshot()`; plain ids hold the saved values. */
const EDITED = '@edited';
const USER_DEFAULTS = '@user';

/** What survives switching the PC off: saved values and user defaults, but no unsaved edits. */
export function savedStores(snapshot: Record<string, Uint8Array>): Record<string, Uint8Array> {
  return Object.fromEntries(Object.entries(snapshot).filter(([id]) => !id.endsWith(EDITED)));
}

/** Passwords typed in the simulator are for show and are never stored (plan section 10). */
export function withoutPasswords(model: FirmwareModel, stores: Record<string, Uint8Array>): Record<string, Uint8Array> {
  const out: Record<string, Uint8Array> = {};
  for (const [id, bytes] of Object.entries(stores)) out[id] = new Uint8Array(bytes);
  for (const item of passwords(model)) {
    if (!('storage' in item) || !item.storage) continue;
    const { varStoreId, offset, width } = item.storage;
    // UCS-2 text of up to maxLength characters.
    const end = offset + Math.max(width, (item.maxLength ?? 0) * 2);
    for (const id of [varStoreId, `${varStoreId}${USER_DEFAULTS}`]) out[id]?.fill(0, offset, end);
  }
  return out;
}

export function withoutPasswordValues(model: FirmwareModel, profile: Profile): Profile {
  const secret = new Set(passwords(model).flatMap((i) => ('storage' in i && i.storage ? [`${i.storage.varStoreId}@${i.storage.offset}`] : [])));
  const names = new Set([...secret].map((s) => s.slice(s.lastIndexOf('/') + 1)));
  if (names.size === 0) return profile;
  const stores = new Map(model.varStores.map((v) => [v.name, v.id]));
  return {
    ...profile,
    values: profile.values.filter((v) => v.varStore === undefined || v.offset === undefined
      || !(secret.has(`${v.varStore}@${v.offset}`) || secret.has(`${stores.get(v.varStore) ?? ''}@${v.offset}`))),
  };
}

export function createSimulation(input: SimulationInput, parts: SimulationParts): Simulation {
  const { model } = input;
  const session = parts.createSession(model);
  if (input.language && session.languages().includes(input.language)) session.language = input.language;
  if (input.variables) {
    try {
      session.restore(input.variables);
    } catch (e) {
      input.onFault('restore', `The saved settings could not be loaded: ${e instanceof Error ? e.message : String(e)}`);
    }
  }
  const hardware = parts.createHardwareStore(model, input.hardware);
  let chosen = model.variants.some((v) => v.id === input.variantId) ? input.variantId : null;
  const applyVariant = (): void => { session.variantId = chosen ?? variantFor(model.variants, hardware.get().cpu.family); };
  applyVariant();
  session.setRuntimeProvider(parts.createRuntimeProvider(model, hardware));
  const offEffects = parts.applySettingEffects(session, hardware);
  const pack = parts.choosePack(model, input.packId);

  const listeners = new Set<() => void>();
  /** The provider reports hardware changes through the session too; those are left out here. */
  let fromHardware = false;
  const notify = (): void => { if (!fromHardware) for (const l of [...listeners]) l(); };
  let saves = 0;

  // The pack calls session.save() itself, so this is the only place that sees every save.
  const persist = (): void => input.onSaved(withoutPasswords(model, savedStores(session.snapshot())));
  const save = session.save.bind(session);
  session.save = () => {
    const result = save();
    if (result.ok) {
      saves++;
      persist();
      notify();
    }
    return result;
  };
  const saveUserDefaults = session.saveUserDefaults.bind(session);
  session.saveUserDefaults = () => { saveUserDefaults(); persist(); };

  let presetId = hardware.get().presetId;
  let edited = false;
  let ticking = false;
  const offHardware = hardware.subscribe(() => {
    const now = hardware.get();
    // The clock and sensor movement are not the user's changes.
    if (!ticking || now.presetId !== presetId) edited = true;
    presetId = now.presetId;
    if (!ticking) applyVariant();
    if (edited && !ticking) input.onHardware(structuredClone(now));
  });
  const offSession = session.subscribe(notify);

  let last = performance.now();
  const timer = setInterval(() => {
    const now = performance.now();
    ticking = true;
    fromHardware = true;
    try { hardware.tick(now - last); } finally { ticking = false; fromHardware = false; }
    last = now;
  }, 1000);

  return {
    model, session, hardware, pack,
    presets: parts.presetsFor(model),
    fidelity: fidelityOf(pack, model.interface, model.identity),
    chosenVariant: () => chosen,
    chooseVariant(id) { chosen = model.variants.some((v) => v.id === id) ? id : null; applyVariant(); },
    saves: () => saves,
    subscribeSettings(listener) { listeners.add(listener); return () => { listeners.delete(listener); }; },
    exportProfile: (name) => withoutPasswordValues(model, session.exportProfile(name)),
    dispose() {
      clearInterval(timer);
      offHardware();
      offSession();
      offEffects();
      session.setRuntimeProvider(null);
      listeners.clear();
    },
  };
}
