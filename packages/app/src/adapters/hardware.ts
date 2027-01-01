import type { CpuState, FirmwareModel, HardwarePreset, HardwareState, HardwareStore, RuntimeRowProvider, StorageDevice } from '@aptio/contracts';
import { createRuntimeProvider as provide } from '@aptio/bindings';
export { applySettingEffects } from '@aptio/bindings';
export { fitCooler, fitKit } from '@aptio/hardware-sim';
import {
  COOLERS, createHardwareStore as create, CPUS, cpuState, DRIVES, HardwareValidationError, KITS, platformOf, presetsFromIdentity,
  type CoolerId, type DriveId, type KitId,
} from '@aptio/hardware-sim';
import { familyNames } from '../sim/variant.ts';

/** Every system sits on the board of the file, so its name, BIOS version and date stay the same. */
export function presetsFor(model: FirmwareModel): HardwarePreset[] {
  return presetsFromIdentity(model.identity, model.variants);
}

export function platformName(model: FirmwareModel): string | null {
  return platformOf(model.identity).chipset;
}

/** False when no preset is made for this board's platform, so the first preset is only an example. */
export function hardwareFits(model: FirmwareModel): boolean {
  if (platformOf(model.identity).chipset !== null) return true;
  const families = familyNames(model.identity.cpuFamilies.value ?? []);
  return presetsFor(model).some((p) => families.includes(p.state.cpu.family.toLowerCase()));
}

/** The simulated clock is read without a time zone, so it starts at the local wall time. */
const localNow = (): number => { const d = new Date(); return d.getTime() - d.getTimezoneOffset() * 60_000; };

export function createHardwareStore(model: FirmwareModel, stored: HardwareState | null): HardwareStore {
  const presets = presetsFor(model);
  const store = create({ presets, presetId: presets[0]?.id, clockMs: localNow() });
  if (stored) {
    const { clockMs: _old, ...rest } = structuredClone(stored);
    // The board always comes from the file; only its network address can be edited.
    const lanMac = rest.board?.lanMac;
    store.update((draft) => { const { board } = draft; Object.assign(draft, rest, { board: { ...board, ...(lanMac !== undefined && { lanMac }) } }); });
  }
  return store;
}

export const createRuntimeProvider = (model: FirmwareModel, hardware: HardwareStore): RuntimeRowProvider => provide(model, hardware);

/** Applies an edit. Returns what is wrong with it, or null. */
export function editHardware(store: HardwareStore, patch: (draft: HardwareState) => void): string | null {
  try {
    store.update(patch);
    return null;
  } catch (e) {
    if (e instanceof HardwareValidationError) return e.issues.map((i) => i.message).join(' ');
    throw e;
  }
}

/** Processors for the same socket as the current one, plus the current one itself. */
export function cpuChoices(presets: HardwarePreset[], current: string): { id: string; label: string }[] {
  const sockets = new Set(presets.flatMap((p) => p.sockets));
  const own = CPUS.find((c) => c.model === current);
  if (own) sockets.add(own.socket);
  return CPUS.filter((c) => sockets.has(c.socket)).map((c) => ({ id: c.id, label: `${c.model.replace(/\((R|TM)\)/g, '').replace(/ CPU| Processor/g, '')} (${c.family})` }));
}
export const cpuIdOf = (model: string): string => CPUS.find((c) => c.model === model)?.id ?? '';
export const newCpu = (id: string): CpuState => cpuState(id);

/** Kits of one memory generation, slowest first. The parts of a kit are its modules, so their number is left out. */
export function kitChoices(generation: HardwareState['memory']['generation']): { id: KitId; label: string }[] {
  const speed = (id: KitId): number => KITS[id].profiles.at(-1)!.speedMTs;
  return (Object.keys(KITS) as KitId[]).filter((id) => KITS[id].generation === generation).sort((a, b) => speed(a) - speed(b)).map((id) => {
    const k = KITS[id];
    const p = k.profiles.at(-1)!;
    return { id, label: `${k.manufacturer} ${k.generation}-${p.speedMTs} CL${p.timings.cl}, ${k.moduleMB / 1024} GB modules` };
  });
}
export const kitIdOf = (part: string): KitId | '' => (Object.keys(KITS) as KitId[]).find((id) => KITS[id].part === part) ?? '';
export const COOLER_CHOICES = (Object.keys(COOLERS) as CoolerId[]).map((id) => ({ id, label: COOLERS[id].label }));

export const DRIVE_CHOICES = (Object.keys(DRIVES) as DriveId[]).map((id) => ({ id, label: DRIVES[id].name, kind: DRIVES[id].kind }));

export function newDrive(part: DriveId, existing: readonly StorageDevice[]): StorageDevice {
  const kind = DRIVES[part].kind;
  let n = 1;
  while (existing.some((d) => d.id === `user-${n}`)) n++;
  const taken = new Set(existing.map((d) => d.port));
  const names = kind === 'nvme' ? (i: number) => `M2_${i}` : kind === 'usb' ? (i: number) => `USB${i}` : (i: number) => `SATA6G_${i}`;
  let port = 1;
  while (taken.has(names(port))) port++;
  return { id: `user-${n}`, port: names(port), ...DRIVES[part] };
}

export const MODULE_SIZES_GB: Record<HardwareState['memory']['generation'], number[]> = {
  DDR3: [1, 2, 4, 8, 16], DDR4: [4, 8, 16, 32], DDR5: [8, 16, 24, 32, 48, 64],
};
