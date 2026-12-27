import type { FanHeader, HardwareState, MemoryProfile, MemorySlot, StorageDevice } from '@aptio/contracts';
import { interpolateCurve } from './derive.ts';

interface Timings { cl: number; rcd: number; rp: number; ras: number }

export interface MemoryKit {
  generation: 'DDR3' | 'DDR4' | 'DDR5';
  manufacturer: string;
  part: string;
  moduleMB: number;
  ranks: 1 | 2;
  profiles: MemoryProfile[];
}

function kit(
  generation: MemoryKit['generation'], manufacturer: string, part: string, moduleGB: number, ranks: 1 | 2,
  jedec: [number, number, number, number, number], oc?: [number, number, number, number, number, number], ocKind: MemoryProfile['kind'] = 'XMP',
): MemoryKit {
  const t = (a: readonly number[]): Timings => ({ cl: a[1]!, rcd: a[2]!, rp: a[3]!, ras: a[4]! });
  const jedecVolts = generation === 'DDR3' ? 1.5 : generation === 'DDR4' ? 1.2 : 1.1;
  return {
    generation, manufacturer, part, moduleMB: moduleGB * 1024, ranks,
    profiles: [
      { id: 'jedec', kind: 'JEDEC', label: `DDR${generation.slice(3)}-${jedec[0]}`, speedMTs: jedec[0], timings: t(jedec), voltage: jedecVolts },
      ...(oc ? [{ id: 'oc1', kind: ocKind, label: `${ocKind} 1`, speedMTs: oc[0], timings: t(oc), voltage: oc[5] }] : []),
    ],
  };
}

/** Speeds and timings: MT/s, CL-tRCD-tRP-tRAS, volts. */
export const KITS = {
  ddr3_1600: kit('DDR3', 'G.Skill', 'F3-12800CL9D-8GBXL', 4, 2, [1333, 9, 9, 9, 24], [1600, 9, 9, 9, 24, 1.5]),
  ddr3_2133: kit('DDR3', 'G.Skill', 'F3-17000CL9Q-16GBZH', 4, 1, [1333, 9, 9, 9, 24], [2133, 9, 11, 10, 28, 1.65]),
  ddr3_2400: kit('DDR3', 'G.Skill', 'F3-2400C10D-16GTX', 8, 2, [1600, 11, 11, 11, 28], [2400, 10, 12, 12, 31, 1.65]),
  ddr4_2133r: kit('DDR4', 'Samsung', 'M393A1G43DB0-CPB', 8, 2, [2133, 15, 15, 15, 36]),
  ddr4_3000q: kit('DDR4', 'G.Skill', 'F4-3000C15Q-16GRR', 4, 1, [2133, 15, 15, 15, 36], [3000, 15, 15, 15, 35, 1.35]),
  ddr4_3200q: kit('DDR4', 'G.Skill', 'F4-3200C14Q-32GTZR', 8, 1, [2133, 15, 15, 15, 36], [3200, 14, 14, 14, 34, 1.35]),
  ddr4_3200: kit('DDR4', 'G.Skill', 'F4-3200C16D-16GVK', 8, 1, [2133, 15, 15, 15, 36], [3200, 16, 18, 18, 38, 1.35]),
  ddr4_3200c14: kit('DDR4', 'G.Skill', 'F4-3200C14D-16GTZR', 8, 1, [2133, 15, 15, 15, 36], [3200, 14, 14, 14, 34, 1.35]),
  ddr4_3600: kit('DDR4', 'Corsair', 'CMK32GX4M2D3600C18', 16, 2, [2133, 15, 15, 15, 36], [3600, 18, 22, 22, 42, 1.35]),
  ddr4_3600n: kit('DDR4', 'G.Skill', 'F4-3600C16D-32GTZNC', 16, 2, [2133, 15, 15, 15, 36], [3600, 16, 19, 19, 39, 1.35]),
  ddr5_6000: kit('DDR5', 'G.Skill', 'F5-6000J3636F16GX2-TZ5RK', 16, 1, [4800, 40, 40, 40, 77], [6000, 36, 36, 36, 96, 1.35]),
  ddr5_7200: kit('DDR5', 'G.Skill', 'F5-7200J3445G16GX2-TZ5RK', 16, 1, [5600, 46, 45, 45, 90], [7200, 34, 45, 45, 115, 1.4]),
  ddr5_8000: kit('DDR5', 'G.Skill', 'F5-8000J3848H16GX2-TZ5RK', 16, 1, [5600, 46, 45, 45, 90], [8000, 38, 48, 48, 128, 1.45]),
  ddr5_6000n: kit('DDR5', 'G.Skill', 'F5-6000J3038F16GX2-TZ5NR', 16, 1, [4800, 40, 40, 40, 77], [6000, 30, 38, 38, 96, 1.35], 'EXPO'),
  ddr3_1333: kit('DDR3', 'Kingston', 'KVR13N9S8/4', 4, 1, [1333, 9, 9, 9, 24]),
  ddr3_1600lp: kit('DDR3', 'Crucial', 'CT102464BD160B.C16F', 8, 2, [1600, 11, 11, 11, 28]),
  ddr3_1866: kit('DDR3', 'Corsair', 'CMZ8GX3M2A1866C9', 4, 2, [1333, 9, 9, 9, 24], [1866, 9, 10, 9, 27, 1.5]),
  ddr3_2666: kit('DDR3', 'G.Skill', 'F3-2666C11D-8GTXD', 4, 1, [1600, 11, 11, 11, 28], [2666, 11, 13, 13, 35, 1.65]),
  ddr4_2133: kit('DDR4', 'Kingston', 'KVR21N15S8/8', 8, 1, [2133, 15, 15, 15, 36]),
  ddr4_2400: kit('DDR4', 'Crucial', 'CT8G4DFS824A.C8FBD1', 8, 1, [2400, 17, 17, 17, 39]),
  ddr4_2666: kit('DDR4', 'Corsair', 'CMK16GX4M2A2666C16', 8, 1, [2133, 15, 15, 15, 36], [2666, 16, 18, 18, 35, 1.2]),
  ddr4_3000: kit('DDR4', 'Corsair', 'CMK16GX4M2B3000C15', 8, 1, [2133, 15, 15, 15, 36], [3000, 15, 17, 17, 35, 1.35]),
  ddr4_3200j: kit('DDR4', 'Kingston', 'KVR32N22S8/16', 16, 1, [3200, 22, 22, 22, 52]),
  ddr4_3600b: kit('DDR4', 'G.Skill', 'F4-3600C15D-16GTZ', 8, 1, [2133, 15, 15, 15, 36], [3600, 15, 15, 15, 35, 1.35]),
  ddr4_4000: kit('DDR4', 'G.Skill', 'F4-4000C17D-32GTZRB', 16, 2, [2133, 15, 15, 15, 36], [4000, 17, 18, 18, 38, 1.4]),
  ddr4_4266: kit('DDR4', 'G.Skill', 'F4-4266C17D-16GTZR', 8, 1, [2133, 15, 15, 15, 36], [4266, 17, 18, 18, 38, 1.45]),
  ddr4_2666r: kit('DDR4', 'Samsung', 'M393A2K40BB2-CTD', 16, 1, [2666, 19, 19, 19, 43]),
  ddr4_3200r: kit('DDR4', 'Samsung', 'M393A4K40DB3-CWE', 32, 2, [3200, 22, 22, 22, 52]),
  ddr5_4800: kit('DDR5', 'Kingston', 'KVR48U40BS8-16', 16, 1, [4800, 40, 39, 39, 77]),
  ddr5_4800r: kit('DDR5', 'Samsung', 'M321R4GA3BB6-CQK', 32, 2, [4800, 40, 39, 39, 77]),
  ddr5_5200: kit('DDR5', 'Corsair', 'CMK32GX5M2B5200C40', 16, 1, [4800, 40, 40, 40, 77], [5200, 40, 40, 40, 77, 1.25]),
  ddr5_5600: kit('DDR5', 'Kingston', 'KF556C36BBEK2-32', 16, 1, [4800, 40, 39, 39, 77], [5600, 36, 38, 38, 80, 1.25]),
  ddr5_6400: kit('DDR5', 'G.Skill', 'F5-6400J3239G16GX2-TZ5RK', 16, 1, [4800, 40, 40, 40, 77], [6400, 32, 39, 39, 102, 1.4]),
  ddr5_6400d: kit('DDR5', 'Corsair', 'CMH48GX5M2B6400C36', 24, 1, [5600, 46, 45, 45, 90], [6400, 36, 48, 48, 104, 1.35]),
  ddr5_6000h: kit('DDR5', 'G.Skill', 'F5-6000J3040G32GX2-TZ5NR', 32, 2, [4800, 40, 40, 40, 77], [6000, 30, 40, 40, 96, 1.4], 'EXPO'),
} as const satisfies Record<string, MemoryKit>;

export type KitId = keyof typeof KITS;

/** 2, 4, 6 (three channels) or 8 slots. Slot 2 of each channel is filled first, as board manuals ask. */
export function slots(kitId: KitId, slotCount: 2 | 4 | 6 | 8, modules: number, labelPrefix = 'DIMM_'): MemorySlot[] {
  const k = KITS[kitId];
  const channels = slotCount === 8 ? ['A', 'B', 'C', 'D'] : slotCount === 6 ? ['A', 'B', 'C'] : ['A', 'B'];
  const perChannel = slotCount / channels.length;
  const order: string[] = [];
  for (let n = perChannel; n >= 1; n--) for (const c of channels) order.push(`${c}${n}`);
  if (perChannel === 2 && slotCount >= 6) {
    // Boards with 6 or 8 slots recommend slot 1 of each channel for a kit with one module per channel.
    order.sort((a, b) => a[1]!.localeCompare(b[1]!) || a[0]!.localeCompare(b[0]!));
  }
  const filled = new Set(order.slice(0, modules));
  return channels.flatMap((channel) => Array.from({ length: perChannel }, (_, i): MemorySlot => {
    const id = `${channel}${i + 1}`;
    const populated = filled.has(id);
    return {
      label: `${labelPrefix}${id}`, channel, populated,
      capacityMB: populated ? k.moduleMB : 0, manufacturer: populated ? k.manufacturer : '', part: populated ? k.part : '', ranks: k.ranks,
    };
  }));
}

/** Puts modules of another kit in the slots that are in use, at the speed of its fastest profile. */
export function fitKit(draft: HardwareState, id: KitId): void {
  const kit = KITS[id];
  const active = kit.profiles.at(-1)!;
  for (const s of draft.memory.slots) if (s.populated) Object.assign(s, { capacityMB: kit.moduleMB, manufacturer: kit.manufacturer, part: kit.part, ranks: kit.ranks });
  Object.assign(draft.memory, {
    generation: kit.generation, profiles: structuredClone(kit.profiles), activeProfile: active.id, speedMTs: active.speedMTs, timings: { ...active.timings, cr: draft.memory.timings.cr },
  });
  draft.voltages['dram'] = active.voltage;
}

/** Example coolers: speed of the CPU fan at full duty, pump, and idle temperature of the CPU. */
export const COOLERS = {
  stock: { label: 'Boxed cooler', fanRpm: 2800, pumpRpm: 0, cpuC: 42 },
  tower: { label: 'Tower cooler, one fan', fanRpm: 1500, pumpRpm: 0, cpuC: 35 },
  dualTower: { label: 'Large tower cooler, two fans', fanRpm: 1500, pumpRpm: 0, cpuC: 32, second: true },
  aio: { label: 'Water cooler, 240 mm', fanRpm: 2000, pumpRpm: 2800, cpuC: 30, second: true },
  loop: { label: 'Custom water loop', fanRpm: 1200, pumpRpm: 4500, cpuC: 27, second: true },
  passive: { label: 'No fan', fanRpm: 0, pumpRpm: 0, cpuC: 48 },
} as const satisfies Record<string, { label: string; fanRpm: number; pumpRpm: number; cpuC: number; second?: boolean }>;
export type CoolerId = keyof typeof COOLERS;

export function fitCooler(draft: HardwareState, id: CoolerId): void {
  const c: { fanRpm: number; pumpRpm: number; cpuC: number; second?: boolean } = COOLERS[id];
  draft.temperatures['cpu'] = c.cpuC;
  let first = true;
  for (const f of draft.cooling) {
    if (f.kind !== 'cpu' && f.kind !== 'pump') continue;
    const max = f.kind === 'pump' ? c.pumpRpm : c.fanRpm;
    f.connected = max > 0 && (f.kind === 'pump' || first || c.second === true);
    if (f.kind === 'cpu') first = false;
    if (max > 0) f.maxRpm = max;
    f.rpm = f.connected ? Math.round((f.maxRpm * interpolateCurve(f.curve, draft.temperatures[f.temperatureSource] ?? c.cpuC)) / 100) : 0;
  }
}

type Drive = Omit<StorageDevice, 'id' | 'port'>;

/** `model` is the identification string the drive itself reports. */
export const DRIVES = {
  samsung840pro: { kind: 'sata-ssd', name: 'Samsung SSD 840 PRO', manufacturer: 'Samsung', model: 'Samsung SSD 840 PRO Series', capacityGB: 256, temperatureC: 31, bootable: true },
  samsung850evo: { kind: 'sata-ssd', name: 'Samsung SSD 850 EVO', manufacturer: 'Samsung', model: 'Samsung SSD 850 EVO 500GB', capacityGB: 500, temperatureC: 31, bootable: true },
  samsung870evo: { kind: 'sata-ssd', name: 'Samsung SSD 870 EVO', manufacturer: 'Samsung', model: 'Samsung SSD 870 EVO 1TB', capacityGB: 1000, temperatureC: 30, bootable: true },
  wdBlue1tb: { kind: 'sata-hdd', name: 'WD Blue 1TB', manufacturer: 'Western Digital', model: 'WDC WD10EZEX-08WN4A0', capacityGB: 1000, temperatureC: 33, bootable: true },
  seagate4tb: { kind: 'sata-hdd', name: 'Seagate BarraCuda 4TB', manufacturer: 'Seagate', model: 'ST4000DM004-2CV104', capacityGB: 4000, temperatureC: 34, bootable: true },
  asusDvd: { kind: 'optical', name: 'ASUS DVD writer', manufacturer: 'ASUS', model: 'ASUS DRW-24B1ST a', capacityGB: 0, bootable: true },
  samsung950pro: { kind: 'nvme', name: 'Samsung SSD 950 PRO', manufacturer: 'Samsung', model: 'Samsung SSD 950 PRO 512GB', capacityGB: 512, temperatureC: 38, bootable: true },
  samsung970evo: { kind: 'nvme', name: 'Samsung SSD 970 EVO', manufacturer: 'Samsung', model: 'Samsung SSD 970 EVO 500GB', capacityGB: 500, temperatureC: 39, bootable: true },
  samsung980pro: { kind: 'nvme', name: 'Samsung SSD 980 PRO', manufacturer: 'Samsung', model: 'Samsung SSD 980 PRO 1TB', capacityGB: 1000, temperatureC: 40, bootable: true },
  samsung990pro: { kind: 'nvme', name: 'Samsung SSD 990 PRO', manufacturer: 'Samsung', model: 'Samsung SSD 990 PRO 2TB', capacityGB: 2000, temperatureC: 41, bootable: true },
  wdSn850x: { kind: 'nvme', name: 'WD_BLACK SN850X', manufacturer: 'Western Digital', model: 'WD_BLACK SN850X 1000GB', capacityGB: 1000, temperatureC: 40, bootable: true },
  crucialT705: { kind: 'nvme', name: 'Crucial T705', manufacturer: 'Crucial', model: 'CT2000T705SSD3', capacityGB: 2000, temperatureC: 45, bootable: true },
  kingstonUsb: { kind: 'usb', name: 'Kingston DataTraveler 3.0', manufacturer: 'Kingston', model: 'KingstonDataTraveler 3.0PMAP', capacityGB: 32, bootable: true },
  sandiskUsb: { kind: 'usb', name: 'SanDisk Ultra', manufacturer: 'SanDisk', model: 'SanDisk Ultra 1.00', capacityGB: 64, bootable: true },
  intel530: { kind: 'sata-ssd', name: 'Intel SSD 530', manufacturer: 'Intel', model: 'INTEL SSDSC2BW240A4', capacityGB: 240, temperatureC: 30, bootable: true },
  crucialMx100: { kind: 'sata-ssd', name: 'Crucial MX100', manufacturer: 'Crucial', model: 'Crucial_CT256MX100SSD1', capacityGB: 256, temperatureC: 31, bootable: true },
  crucialMx500: { kind: 'sata-ssd', name: 'Crucial MX500', manufacturer: 'Crucial', model: 'CT1000MX500SSD1', capacityGB: 1000, temperatureC: 31, bootable: true },
  samsungPm883: { kind: 'sata-ssd', name: 'Samsung PM883', manufacturer: 'Samsung', model: 'SAMSUNG MZ7LH480HAHQ-00005', capacityGB: 480, temperatureC: 32, bootable: true },
  wdBlack1tb: { kind: 'sata-hdd', name: 'WD Black 1TB', manufacturer: 'Western Digital', model: 'WDC WD1002FAEX-00Z3A0', capacityGB: 1000, temperatureC: 35, bootable: true },
  wdRed4tb: { kind: 'sata-hdd', name: 'WD Red 4TB', manufacturer: 'Western Digital', model: 'WDC WD40EFRX-68WT0N0', capacityGB: 4000, temperatureC: 33, bootable: true },
  seagate2tb: { kind: 'sata-hdd', name: 'Seagate Barracuda 2TB', manufacturer: 'Seagate', model: 'ST2000DM001-1ER164', capacityGB: 2000, temperatureC: 34, bootable: true },
  toshiba8tb: { kind: 'sata-hdd', name: 'Toshiba N300 8TB', manufacturer: 'Toshiba', model: 'TOSHIBA HDWN180', capacityGB: 8000, temperatureC: 36, bootable: true },
  lgDvd: { kind: 'optical', name: 'LG DVD writer', manufacturer: 'LG', model: 'HL-DT-ST DVDRAM GH24NSC0', capacityGB: 0, bootable: true },
  lgBluray: { kind: 'optical', name: 'LG Blu-ray writer', manufacturer: 'LG', model: 'HL-DT-ST BD-RE WH16NS40', capacityGB: 0, bootable: true },
  intel660p: { kind: 'nvme', name: 'Intel SSD 660p', manufacturer: 'Intel', model: 'INTEL SSDPEKNW010T8', capacityGB: 1000, temperatureC: 38, bootable: true },
  kingstonKc3000: { kind: 'nvme', name: 'Kingston KC3000', manufacturer: 'Kingston', model: 'KINGSTON SKC3000S1024G', capacityGB: 1000, temperatureC: 40, bootable: true },
  optane905p: { kind: 'nvme', name: 'Intel Optane 905P', manufacturer: 'Intel', model: 'INTEL SSDPE21D480GA', capacityGB: 480, temperatureC: 42, bootable: true },
  samsungT7: { kind: 'usb', name: 'Samsung T7', manufacturer: 'Samsung', model: 'Samsung PSSD T7 0', capacityGB: 1000, bootable: true },
} as const satisfies Record<string, Drive>;

export type DriveId = keyof typeof DRIVES;

export function drive(id: string, part: DriveId, port: string, bootLabel?: string): StorageDevice {
  // A data drive and an empty optical drive are not boot options.
  return { id, port, ...DRIVES[part], bootable: bootLabel !== undefined || DRIVES[part].kind === 'usb', ...(bootLabel ? { bootLabel } : {}) };
}

export function fan(
  id: string, label: string, kind: FanHeader['kind'], connected: boolean, maxRpm: number,
  temperatureSource: string, temperature: number, mode: FanHeader['mode'] = 'pwm',
): FanHeader {
  const curve = kind === 'pump'
    ? [{ t: 0, duty: 100 }, { t: 100, duty: 100 }]
    : [{ t: 20, duty: 25 }, { t: 45, duty: 45 }, { t: 65, duty: 70 }, { t: 75, duty: 100 }];
  const rpm = connected ? Math.round((maxRpm * interpolateCurve(curve, temperature)) / 100) : 0;
  return { id, label, kind, connected, rpm, maxRpm, mode, temperatureSource, curve };
}
