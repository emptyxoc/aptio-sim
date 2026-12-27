/** One central virtual-hardware state. No BIOS page contains hard-coded hardware values. */
export interface HardwareState {
  presetId: string | null;
  cpu: CpuState;
  memory: MemoryState;
  storage: StorageDevice[];
  cooling: FanHeader[];
  board: BoardState;
  /** Volts by rail id: 'vcore', '3v3', '5v', '12v', 'dram', ... */
  voltages: Record<string, number>;
  /** Degrees Celsius by sensor id: 'cpu', 'board', 'vrm', 'chipset', ... */
  temperatures: Record<string, number>;
  /** Simulated clock, ms since epoch, advances while the simulator runs. */
  clockMs: number;
}

export interface CpuState {
  manufacturer: 'Intel' | 'AMD';
  /** Full brand string. */
  model: string;
  /** Matches Variant.cpuFamilies, e.g. 'Granite Ridge', 'Arrow Lake'. */
  family: string;
  cpuid: string;
  microcode: string;
  cores: number;
  threads: number;
  efficiencyCores?: number;
  baseRatio: number;
  currentRatio: number;
  bclkMHz: number;
  cacheL2KB: number;
  cacheL3KB: number;
}

export interface MemoryState {
  generation: 'DDR3' | 'DDR4' | 'DDR5';
  slots: MemorySlot[];
  speedMTs: number;
  timings: { cl: number; rcd: number; rp: number; ras: number; cr: 1 | 2 };
  profiles: MemoryProfile[];
  activeProfile: string | null;
}

export interface MemorySlot {
  label: string;
  channel: string;
  populated: boolean;
  capacityMB: number;
  manufacturer: string;
  part: string;
  ranks: 1 | 2;
}

export interface MemoryProfile {
  id: string;
  kind: 'JEDEC' | 'XMP' | 'EXPO' | 'DOCP';
  label: string;
  speedMTs: number;
  timings: { cl: number; rcd: number; rp: number; ras: number };
  voltage: number;
}

export interface StorageDevice {
  id: string;
  kind: 'sata-hdd' | 'sata-ssd' | 'nvme' | 'optical' | 'usb';
  name: string;
  manufacturer: string;
  model: string;
  capacityGB: number;
  port: string;
  temperatureC?: number;
  bootable: boolean;
  /** UEFI boot entry label, e.g. 'Windows Boot Manager'. */
  bootLabel?: string;
}

export interface FanHeader {
  id: string;
  label: string;
  kind: 'cpu' | 'chassis' | 'pump' | 'system';
  connected: boolean;
  rpm: number;
  maxRpm: number;
  mode: 'pwm' | 'dc' | 'auto';
  temperatureSource: string;
  /** Temperature °C → duty %. */
  curve: { t: number; duty: number }[];
}

export interface BoardState {
  manufacturer: string;
  model: string;
  revision: string;
  chipset: string;
  biosVersion: string;
  biosDate: string;
  lanMac?: string;
}

export interface HardwarePreset {
  id: string;
  label: string;
  /** Platforms it fits; compared with identity.chipset and variants. */
  sockets: string[];
  chipsets: RegExp[];
  state: Omit<HardwareState, 'presetId' | 'clockMs'>;
}

/** Implemented by hardware-sim. */
export interface HardwareStore {
  get(): HardwareState;
  update(patch: (draft: HardwareState) => void): void;
  loadPreset(id: string): void;
  /** Advance clock and sensors; deterministic for a given seed. */
  tick(ms: number): void;
  subscribe(listener: () => void): () => void;
}

/**
 * Binding rule as data. `match` fields are ANDed; `path` is read from HardwareState
 * and printed with `format`, e.g. '{v:0.000} V', '{v} MT/s'.
 */
export interface BindingRule {
  id: string;
  scope: 'generic' | 'vendor' | 'board';
  vendor?: string;
  board?: string;
  match: {
    moduleGuid?: string;
    formSetGuid?: string;
    formId?: number;
    formTitle?: string;
    /** Case-insensitive regular expression source, matched against the English prompt. */
    prompt?: string;
    varStore?: string;
    varOffset?: number;
  };
  value: { path: string; format: string } | { computed: string; format?: string };
}
