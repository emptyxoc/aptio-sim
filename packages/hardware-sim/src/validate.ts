import type { HardwareState } from '@aptio/contracts';
import type { SimulatedBoard } from './board.ts';
import { cpuInfo } from './cpus.ts';

export interface HardwareIssue {
  /** Path in HardwareState, e.g. 'memory.slots.1.capacityMB'. */
  path: string;
  message: string;
}

export class HardwareValidationError extends Error {
  readonly issues: HardwareIssue[];
  constructor(issues: HardwareIssue[]) {
    super(issues.map((i) => i.message).join(' '));
    this.name = 'HardwareValidationError';
    this.issues = issues;
  }
}

const MODULE_SIZES_MB: Record<string, number[]> = {
  DDR3: [512, 1024, 2048, 4096, 8192, 16384],
  DDR4: [2048, 4096, 8192, 16384, 32768],
  DDR5: [8192, 16384, 24576, 32768, 49152, 65536],
};
const SPEED: Record<string, [number, number]> = { DDR3: [800, 3300], DDR4: [1333, 6000], DDR5: [3200, 12000] };
const MAX_TEXT = 128;
const MAC = /^([0-9A-F]{2}[-:]?){5}[0-9A-F]{2}$/i;

export function validateHardware(s: HardwareState): HardwareIssue[] {
  const issues: HardwareIssue[] = [];
  const bad = (path: string, message: string): void => { issues.push({ path, message }); };
  const range = (path: string, name: string, v: number, min: number, max: number, unit = '', whole = false): void => {
    if (!Number.isFinite(v) || v < min || v > max) bad(path, `${name} must be between ${min} and ${max}${unit}.`);
    else if (whole && !Number.isInteger(v)) bad(path, `${name} must be a whole number.`);
  };
  const text = (path: string, name: string, v: string): void => {
    if (typeof v !== 'string' || v.length > MAX_TEXT) bad(path, `${name} must be at most ${MAX_TEXT} characters long.`);
  };

  const c = s.cpu;
  // NO_HARDWARE: no cores and no threads means a processor that is not known, no slots the same for memory.
  text('cpu.model', 'Processor name', c.model);
  if (c.cores !== 0 || c.threads !== 0) checkCpu();
  if (s.memory.slots.length > 0 || s.memory.speedMTs !== 0) checkMemory();
  checkRest();
  return issues;

  function checkCpu(): void {
    range('cpu.cores', 'Cores', c.cores, 1, 128, '', true);
    range('cpu.threads', 'Threads', c.threads, 1, 256, '', true);
    const e = c.efficiencyCores ?? 0;
    range('cpu.efficiencyCores', 'Efficiency cores', e, 0, 64, '', true);
    if (e > c.cores) bad('cpu.efficiencyCores', 'There cannot be more efficiency cores than cores.');
    else {
      const p = c.cores - e;
      // Only performance cores can have two threads.
      if (c.threads !== c.cores && c.threads !== c.cores + p) {
        bad('cpu.threads', p === 0 || e === 0
          ? `${c.cores} cores have ${c.cores} or ${c.cores * 2} threads.`
          : `${p} performance and ${e} efficiency cores have ${c.cores} or ${c.cores + p} threads.`);
      }
    }
    range('cpu.baseRatio', 'Base ratio', c.baseRatio, 4, 100);
    range('cpu.currentRatio', 'CPU ratio', c.currentRatio, 4, 120);
    range('cpu.bclkMHz', 'Reference clock', c.bclkMHz, 40, 1000, ' MHz');
    range('cpu.cacheL2KB', 'L2 cache', c.cacheL2KB, 0, 1 << 20, ' KB');
    range('cpu.cacheL3KB', 'L3 cache', c.cacheL3KB, 0, 1 << 21, ' KB');
    const known = cpuInfo(c.model);
    if (known && known.manufacturer !== c.manufacturer) bad('cpu.manufacturer', `${c.model} is made by ${known.manufacturer}.`);
    if (!/^[0-9A-F]{1,8}$/i.test(c.cpuid)) bad('cpu.cpuid', 'CPUID must be 1 to 8 hexadecimal digits.');
  }

  function checkMemory(): void {
    const m = s.memory;
    if (!MODULE_SIZES_MB[m.generation]) bad('memory.generation', 'Unknown memory generation.');
    if (![1, 2, 4, 6, 8, 12, 16].includes(m.slots.length)) bad('memory.slots', 'A board has 1, 2, 4, 6, 8, 12 or 16 memory slots.');
    if (!m.slots.some((x) => x.populated)) bad('memory.slots', 'At least one memory slot must be populated.');
    const labels = new Set<string>();
    m.slots.forEach((slot, i) => {
      const path = `memory.slots.${i}`;
      if (labels.has(slot.label)) bad(`${path}.label`, `Slot name ${slot.label} is used twice.`);
      labels.add(slot.label);
      text(`${path}.part`, 'Part number', slot.part);
      text(`${path}.manufacturer`, 'Module manufacturer', slot.manufacturer);
      if (slot.populated && !(MODULE_SIZES_MB[m.generation] ?? []).includes(slot.capacityMB)) {
        bad(`${path}.capacityMB`, `${slot.label}: ${slot.capacityMB} MB is not a ${m.generation} module size.`);
      }
      if (slot.ranks !== 1 && slot.ranks !== 2) bad(`${path}.ranks`, `${slot.label}: a module has 1 or 2 ranks.`);
    });
    const [lo, hi] = SPEED[m.generation] ?? [0, 20000];
    range('memory.speedMTs', `${m.generation} speed`, m.speedMTs, lo, hi, ' MT/s');
    for (const [k, max] of [['cl', 80], ['rcd', 100], ['rp', 100], ['ras', 250]] as const) range(`memory.timings.${k}`, `Timing ${k.toUpperCase()}`, m.timings[k], 3, max, '', true);
    if (m.timings.cr !== 1 && m.timings.cr !== 2) bad('memory.timings.cr', 'Command rate must be 1 or 2.');
    if (m.activeProfile !== null && !m.profiles.some((p) => p.id === m.activeProfile)) bad('memory.activeProfile', 'The selected memory profile does not exist.');
  }

  function checkRest(): void {
    const ids = new Set<string>();
    const ports = new Set<string>();
    if (s.storage.length > 64) bad('storage', 'At most 64 drives are possible.');
    s.storage.slice(0, 64).forEach((d, i) => {
      const path = `storage.${i}`;
      if (ids.has(d.id)) bad(`${path}.id`, `Drive id ${d.id} is used twice.`);
      ids.add(d.id);
      if (d.port && ports.has(d.port)) bad(`${path}.port`, `Port ${d.port} is used twice.`);
      ports.add(d.port);
      text(`${path}.model`, 'Drive model', d.model);
      if (!d.model) bad(`${path}.model`, 'A drive needs a model name.');
      range(`${path}.capacityGB`, 'Capacity', d.capacityGB, 0, 1_000_000, ' GB');
      if (d.capacityGB === 0 && d.kind !== 'optical') bad(`${path}.capacityGB`, 'Only optical drives can have no capacity.');
      if (d.temperatureC !== undefined) range(`${path}.temperatureC`, 'Drive temperature', d.temperatureC, -40, 125, ' °C');
    });

    if (s.cooling.length > 32) bad('cooling', 'At most 32 fan headers are possible.');
    const fans = new Set<string>();
    s.cooling.slice(0, 32).forEach((f, i) => {
      const path = `cooling.${i}`;
      if (fans.has(f.id)) bad(`${path}.id`, `Fan id ${f.id} is used twice.`);
      fans.add(f.id);
      text(`${path}.label`, 'Fan name', f.label);
      range(`${path}.maxRpm`, 'Highest fan speed', f.maxRpm, 1, 30000, ' RPM');
      range(`${path}.rpm`, 'Fan speed', f.rpm, 0, 30000, ' RPM');
      if (!(f.temperatureSource in s.temperatures)) bad(`${path}.temperatureSource`, `${f.label}: there is no temperature sensor "${f.temperatureSource}".`);
      if (f.curve.length < 1 || f.curve.length > 32) bad(`${path}.curve`, `${f.label}: a fan curve has 1 to 32 points.`);
      f.curve.slice(0, 32).forEach((p, j) => {
        range(`${path}.curve.${j}.t`, 'Curve temperature', p.t, 0, 125, ' °C');
        range(`${path}.curve.${j}.duty`, 'Curve duty', p.duty, 0, 100, ' %');
        const prev = f.curve[j - 1];
        if (prev && p.t < prev.t) bad(`${path}.curve.${j}.t`, `${f.label}: curve temperatures must rise from point to point.`);
      });
    });

    for (const [k, v] of Object.entries(s.voltages)) range(`voltages.${k}`, `Voltage ${k}`, v, 0, 20, ' V');
    for (const [k, v] of Object.entries(s.temperatures)) range(`temperatures.${k}`, `Temperature ${k}`, v, -200, 150, ' °C');
    for (const k of ['manufacturer', 'model', 'revision', 'chipset', 'biosVersion', 'biosDate'] as const) text(`board.${k}`, 'Board text', s.board[k]);
    if (s.board.lanMac && !MAC.test(s.board.lanMac)) bad('board.lanMac', 'A MAC address has 12 hexadecimal digits.');
    for (const mac of (s.board as SimulatedBoard).lanMacs ?? []) if (!MAC.test(mac)) bad('board.lanMacs', 'A MAC address has 12 hexadecimal digits.');
    range('clockMs', 'Clock', s.clockMs, 0, 8.64e15);
  }
}
