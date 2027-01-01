import type { FirmwareModel, HardwareState, MemorySlot, StorageDevice } from '@aptio/contracts';
import { cpuBaseFrequencyMHz, cpuFrequencyMHz, cpuInfo, totalMemoryMB } from '@aptio/hardware-sim';
import type { SimulatedBoard } from '@aptio/hardware-sim';
import type { RowInfo } from './rows.ts';
import { spdTiming } from './timings.ts';

/** The row keeps the text of the firmware, because that text is what the board shows in this state. */
export const KEEP = Symbol('keep');

export type ComputedValue = string | number | typeof KEEP | null;

export interface ComputedContext {
  state: HardwareState;
  model: Pick<FirmwareModel, 'identity' | 'formSets'> & { driverLines?: readonly string[] };
  row: RowInfo;
}

/** Computed values by name. `arg` is the part after the colon in a rule. Null means "no value". */
export type Computed = (ctx: ComputedContext, arg: string) => ComputedValue;

const two = (n: number): string => String(n).padStart(2, '0');
const DAYS = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];

/** Names and paths that say nothing while the processor or the memory is not known (NO_HARDWARE). */
const NEEDS_CPU = /^(?:cpu|msiSpec|graphics|vtx|vtd|hyperThreading|l1|l2)/;
const NEEDS_MEMORY = /^(?:totalMemory|timings|memory\.)/;
export function isUnknown(state: HardwareState, name: string): boolean {
  return (NEEDS_CPU.test(name) && state.cpu.cores === 0) || (NEEDS_MEMORY.test(name) && state.memory.speedMTs === 0);
}

const ISO_DATE = /^(\d{4})-(\d\d)-(\d\d)(?:[T ](\d\d:\d\d:\d\d))?/;
/** Setups print dates month first, as SMBIOS does ("%02d/%02d/%04d" in AMITSE). */
export function biosDate(text: string): string {
  const m = ISO_DATE.exec(text);
  return m ? `${m[2]}/${m[3]}/${m[1]}` : text;
}
/** "Thu 01/01/2015" from "01/01/2015", as on the Main page of the MB10-DS1 manual. */
export function withWeekday(text: string): string | null {
  const m = /^(\d\d)\/(\d\d)\/(\d{4})$/.exec(text.trim());
  return m ? `${DAYS[new Date(Date.UTC(Number(m[3]), Number(m[1]) - 1, Number(m[2]))).getUTCDay()]} ${text.trim()}` : null;
}

/** Size as drives report it: 1000 GB class is 1000.2 GB (IDEMA LBA1-03). */
export function reportedGB(capacityGB: number): number {
  if (capacityGB < 50 || capacityGB % 10 !== 0) return capacityGB;
  return Math.floor(((97_696_368 + 1_953_504 * (capacityGB - 50)) * 512) / 1e8) / 10;
}

const sizeGB = (d: StorageDevice): string => `${reportedGB(d.capacityGB).toFixed(1)}GB`;

/** Zero-based port. Names with an underscore or without a space count from 1, "Port 0" and "SATA3 0" from 0. */
export function sataPort(name: string): number | null {
  const m = /sata(?:6g|3g|3)?(?:_a|[ _]*port[ _]*|[ _]+)?(\d{1,2})/i.exec(name);
  if (!m) return null;
  const zeroBased = /port[ _]+\d/i.test(name) || /sata3 \d/i.test(name) || /\b0$/.test(m[0]);
  return Number(m[1]) - (zeroBased ? 0 : 1);
}

function sataDrive(state: HardwareState, port: number): StorageDevice | null {
  return state.storage.find((d) => (d.kind === 'sata-hdd' || d.kind === 'sata-ssd' || d.kind === 'optical') && sataPort(d.port) === port) ?? null;
}

/** Fan names of boards and rules reduced to one form: "Chassis Fan 1 Speed", "SYS_FAN1", "CHA_FAN1" -> "cha1". */
export function fanName(name: string): string {
  const s = name.toLowerCase().replace(/[^a-z0-9]/g, '');
  const n = /(\d)/.exec(s)?.[1] ?? '';
  if (/pump/.test(s) && !/fan\d/.test(s)) return `pump${n === '1' ? '' : n}`;
  if (/opt/.test(s) || /cpufan2/.test(s)) return 'opt';
  if (/cpu/.test(s)) return 'cpu';
  if (/^(sys|cha|case|chassis|system)/.test(s)) return `cha${n || '1'}`;
  return s;
}

export function slotByName(state: HardwareState, name: string): MemorySlot | null {
  const s = name.toUpperCase();
  const letter = /([A-H])\D{0,2}([12])\b/.exec(s);
  // MSI up to Z97 and FM2+ counts the sockets: DIMM1 and DIMM2 are the first channel.
  const nth = /^DIMM(\d)$/.exec(s);
  if (nth) return state.memory.slots[Number(nth[1]) - 1] ?? null;
  const id = letter ? `${letter[1]}${letter[2]}` : null;
  if (id) return state.memory.slots.find((x) => x.label.toUpperCase().endsWith(id)) ?? null;
  // "channel,slot" counted from 0, as in the Intel reference setup.
  const pair = /^(\d),(\d)$/.exec(s);
  if (!pair) return null;
  const channels = [...new Set(state.memory.slots.map((x) => x.channel))];
  return state.memory.slots.filter((x) => x.channel === channels[Number(pair[1])])[Number(pair[2])] ?? null;
}

const kindOf = (row: RowInfo): 'p' | 'e' | null =>
  (/performance|p-core/i.test(`${row.formTitle} ${row.section}`) ? 'p' : /efficien|e-core/i.test(`${row.formTitle} ${row.section}`) ? 'e' : null);

function cacheText(ctx: ComputedContext, level: 'l1d' | 'l1i' | 'l2'): string | null {
  const { cpu } = ctx.state;
  const info = cpuInfo(cpu.model);
  const e = cpu.efficiencyCores ?? 0;
  const p = cpu.cores - e;
  const kind = kindOf(ctx.row) ?? 'p';
  if (kind === 'e' && e === 0) return null;
  if (level !== 'l2') {
    const kb = level === 'l1d' ? (kind === 'e' ? info?.l1DataEKB : info?.l1DataKB) : (kind === 'e' ? info?.l1CodeEKB : info?.l1CodeKB);
    return kb ? `${kb} KB x ${kind === 'e' ? e : p}` : null;
  }
  if (e === 0) return `${cpu.cacheL2KB / cpu.cores} KB x ${cpu.cores}`;
  const cluster = info?.l2ClusterKB;
  if (!cluster || info.l2KB !== cpu.cacheL2KB) return null;
  return kind === 'e' ? `${cluster} KB x ${e / 4}` : `${(cpu.cacheL2KB - (cluster * e) / 4) / p} KB x ${p}`;
}

const L1 = (ctx: ComputedContext, which: 'l1DataKB' | 'l1CodeKB', eWhich: 'l1DataEKB' | 'l1CodeEKB'): number => {
  const info = cpuInfo(ctx.state.cpu.model);
  const e = ctx.state.cpu.efficiencyCores ?? 0;
  return info ? info[which] * (ctx.state.cpu.cores - e) + (info[eWhich] ?? 0) * e : 0;
};

/** Of the one processor per family that the virtual hardware has. */
const POWER_LIMITS: Record<string, { short: number; seconds: number; amps: number }> = {
  'Skylake-X': { short: 175, seconds: 1, amps: 190 },
  'Comet Lake': { short: 250, seconds: 56, amps: 245 },
  'Rocket Lake': { short: 251, seconds: 56, amps: 245 },
  'Alder Lake': { short: 241, seconds: 56, amps: 280 },
  'Raptor Lake': { short: 253, seconds: 56, amps: 307 },
  'Arrow Lake': { short: 250, seconds: 56, amps: 347 },
};

const celsiusFahrenheit = (c: number): string => {
  const sign = (n: number): string => (n < 0 ? String(n) : `+${n}`);
  return `${sign(Math.trunc(c))}°C / ${sign(Math.trunc((Math.trunc(c) * 9) / 5 + 32))}°F`;
};

const cpuidFamily = (cpuid: string): number => { const n = parseInt(cpuid, 16); const base = (n >>> 8) & 15; return base === 15 ? 15 + ((n >>> 20) & 255) : base; };

/** Features by the row's name. MSI tests the CPUID bits with a table in its setup (docs/bindings.md); these are the answers for the processors in the list. */
function hasFeature({ cpu }: HardwareState, name: string): boolean {
  const amd = cpu.manufacturer === 'AMD';
  const family = cpuidFamily(cpu.cpuid);
  switch (name) {
    case 'mmx': case 'sse': case 'sse2': case 'sse3': case 'sse4': case 'pat': case 'pse': return true;
    case '3dnow': return amd && (family === 16 || family === 18);
    case 'svm': return amd;
    case 'cpb': return amd && (family >= 21 || /X6/.test(cpu.model)) && !/Athlon|Sempron|E-\d/.test(cpu.model);
    case 'turbo': return !amd && !/Pentium|Celeron|Atom|i3-/.test(cpu.model);
    case 'ht': return !amd && cpu.threads > cpu.cores;
    // C1E, NX, TM2, VT, Intel 64 and EIST: every Intel processor in the list has them.
    default: return !amd;
  }
}

export const COMPUTED: Readonly<Record<string, Computed>> = {
  keep: () => KEEP,
  /** text:<words>: what the setup always writes here. */
  text: (_, arg) => arg,
  /** powerLimit:<long|short|time|current>. Intel's own limits; the setup writes "%d Watt", "%d Sec" and "%d.%d A", or "%d A" on X299. */
  powerLimit: ({ state }, arg) => {
    const tdp = cpuInfo(state.cpu.model)?.tdp;
    const own = POWER_LIMITS[state.cpu.family];
    if (tdp === undefined || !own) return KEEP;
    if (arg === 'long') return `${tdp} Watt`;
    if (arg === 'short') return `${own.short} Watt`;
    if (arg === 'time') return `${own.seconds} Sec`;
    return state.cpu.family === 'Skylake-X' ? `${own.amps} A` : `${own.amps}.0 A`;
  },
  cpuMHz: ({ state }) => cpuFrequencyMHz(state.cpu),
  cacheMHz: ({ state }) => Math.round(cpuFrequencyMHz(state.cpu) * 0.8 / 100) * 100,
  igpuMHz: () => 1200,
  fclkMHz: ({ state }) => Math.min(2000, state.memory.speedMTs / 2),
  northbridgeMHz: () => 2200,
  htLinkMHz: () => 2600,
  cpuBaseMHz: ({ state }) => cpuBaseFrequencyMHz(state.cpu),
  cpuMinMHz: ({ state }) => { const r = cpuInfo(state.cpu.model)?.minRatio; return r ? r * state.cpu.bclkMHz : null; },
  cpuMinRatio: ({ state }) => cpuInfo(state.cpu.model)?.minRatio ?? null,
  /** As numbers, because setups differ in the leading zeros. */
  cpuMicrocode: ({ state }) => parseInt(state.cpu.microcode, 16) || null,
  cpuidNumber: ({ state }) => parseInt(state.cpu.cpuid, 16) || null,
  cpuCoresThreads: ({ state, row }) => {
    const e = state.cpu.efficiencyCores ?? 0;
    const kind = kindOf(row) ?? (/efficien|e-core/i.test(row.prompt) ? 'e' : e > 0 && /performance|p-core/i.test(row.prompt) ? 'p' : null);
    const p = state.cpu.cores - e;
    if (kind === 'e') return `${e}Core(s) / ${e}Thread(s)`;
    return kind === 'p' ? `${p}Core(s) / ${state.cpu.threads - e}Thread(s)` : `${state.cpu.cores}Core(s) / ${state.cpu.threads}Thread(s)`;
  },
  cpuStepping: ({ state }) => cpuInfo(state.cpu.model)?.stepping ?? null,
  cpuSteppingId: ({ state }) => state.cpu.cpuid.slice(-1),
  /** cpuFeature:<name>. The setup writes "YES" and leaves "N/A" when the processor lacks the feature. */
  cpuFeature: ({ state }, arg) => (hasFeature(state, arg) ? 'YES' : KEEP),
  /** Letters for a free multiplier: K and X on Intel, every Ryzen, FX and K on AMD. */
  cpuUnlocked: ({ state: { cpu } }) => ((cpu.manufacturer === 'AMD' ? /Ryzen|FX|\dK\b|Black/ : /\d(?:K|KF|KS|X|XE)\b/).test(cpu.model) ? 'YES' : KEEP),
  /** "4.000 GHz" on Intel boards and up to FM2+, "4.00GHz" from AM4 on. */
  msiSpecClock: ({ state }) => {
    const mhz = Math.trunc(cpuFrequencyMHz(state.cpu));
    return state.cpu.manufacturer === 'AMD' && cpuidFamily(state.cpu.cpuid) >= 23 ? `${Math.trunc(mhz / 10) / 100}`.replace(/^(\d+)(?:\.(\d*))?$/, (_, a: string, b = '') => `${a}.${String(b).padEnd(2, '0')}GHz`) : `${Math.trunc(mhz / 1000)}.${String(mhz % 1000).padStart(3, '0')} GHz`;
  },
  /** msiSpecCache:<level>: all cores together. Boards for AM3+ write "KB", the others "K". */
  msiSpecCache: (ctx, arg) => {
    const { cpu } = ctx.state;
    const kb = arg === '1' ? L1(ctx, 'l1DataKB', 'l1DataEKB') + L1(ctx, 'l1CodeKB', 'l1CodeEKB') : arg === '2' ? cpu.cacheL2KB : cpu.cacheL3KB;
    return kb ? `${kb}${cpuInfo(cpu.model)?.socket === 'AM3+' ? 'KB' : 'K'}` : null;
  },
  /** cpuCluster:<p or e>:<l1, l2 or cores>: one kind of core of a processor that has two. */
  cpuCluster: ({ state: { cpu } }, arg) => {
    const [kind, what] = arg.split(':');
    const info = cpuInfo(cpu.model);
    const e = cpu.efficiencyCores ?? 0;
    const n = kind === 'e' ? e : cpu.cores - e;
    if (what === 'cores') return n;
    if (!info) return null;
    if (what === 'l1') return n * (kind === 'e' ? (info.l1DataEKB ?? 0) + (info.l1CodeEKB ?? 0) : info.l1DataKB + info.l1CodeKB);
    const small = Math.ceil(e / 4) * (info.l2ClusterKB ?? 0);
    return kind === 'e' ? small : cpu.cacheL2KB - small;
  },
  /** "1.42400V" from AM4 on, "1.344V" before. */
  msiSpecVid: ({ state }) => { const v = state.voltages['vcore']; return v ? `${v.toFixed(cpuidFamily(state.cpu.cpuid) >= 23 ? 5 : 3)}V` : null; },
  cpuSteppingNumber: ({ state }) => (parseInt(state.cpu.cpuid, 16) & 15),
  cpuRatio: ({ state: { cpu } }) => (cpu.manufacturer === 'AMD' ? cpu.currentRatio.toFixed(1) : String(Math.trunc(cpu.currentRatio))),
  ratioClock: ({ state }) => `${state.cpu.currentRatio} x ${state.cpu.bclkMHz.toFixed(2)} MHz`,
  cpuidMicrocode: ({ state }) => `${state.cpu.cpuid}/${state.cpu.microcode}`,
  graphics: ({ state }) => cpuInfo(state.cpu.model)?.integratedGraphics ?? null,
  /** SpeedStep: every Intel processor in the list has it. */
  eist: ({ state }) => (cpuInfo(state.cpu.model)?.manufacturer === 'Intel' ? 'Supported' : null),
  vtx: ({ state }) => (cpuInfo(state.cpu.model) ? 'Supported' : null),
  vtd: ({ state }) => { const i = cpuInfo(state.cpu.model); return i ? (i.noVtd ? 'Not Supported' : 'Supported') : null; },
  hyperThreading: ({ state }) => (state.cpu.threads > state.cpu.cores ? 'Supported' : 'Not Supported'),
  l1Data: (ctx) => cacheText(ctx, 'l1d'),
  l1Code: (ctx) => cacheText(ctx, 'l1i'),
  l1TotalKB: (ctx) => L1(ctx, 'l1DataKB', 'l1DataEKB') + L1(ctx, 'l1CodeKB', 'l1CodeEKB') || null,
  l2: (ctx) => cacheText(ctx, 'l2'),
  totalMemoryMB: ({ state }) => totalMemoryMB(state.memory),
  timings: ({ state: { memory: { timings: t } } }) => `${t.cl}-${t.rcd}-${t.rp}-${t.ras}`,

  /** slot:<field>:<A1 or channel,slot> */
  slot: ({ state }, arg) => {
    const [field = '', name = ''] = arg.split(':');
    const s = slotByName(state, name);
    if (!s) return null;
    if (field === 'status') return s.populated ? 'Populated & Enabled' : 'Not Populated / Disabled';
    if (!s.populated) return KEEP;
    switch (field) {
      case 'sizeMB': return s.capacityMB;
      case 'sizeType': return `${s.capacityMB} MB (${state.memory.generation})`;
      case 'ranks': return s.ranks;
      case 'manufacturer': return s.manufacturer || null;
      case 'part': return s.part || null;
      case 'type': return state.memory.generation;
      case 'text': return `${s.manufacturer} ${s.capacityMB}MB ${state.memory.speedMTs}MT/s`;
      default: return null;
    }
  },

  /** spd:<timing>:<socket>, "spd:bandwidth:DIMM2": what the memory holds, in the words of this board's setup. */
  spd: ({ state, model }, arg) => {
    const [what = '', name = ''] = arg.split(':');
    const s = slotByName(state, name);
    if (!s) return null;
    if (!s.populated) return KEEP;
    const { memory } = state;
    const profile = memory.profiles.find((x) => x.kind === 'JEDEC') ?? memory.profiles.find((x) => x.id === memory.activeProfile);
    if (!profile) return null;
    const lines = model.driverLines ?? [];
    if (what === 'bandwidth') {
      const unit = /\(%d(MHz|MT\/s)\)$/i.exec(lines.find((l) => /-%d\(%d/.test(l)) ?? '')?.[1] ?? 'MT/s';
      return `${memory.generation}-${profile.speedMTs}(${profile.speedMTs}${unit})`;
    }
    const t = spdTiming(what, memory, profile);
    if (!t) return null;
    const format = /^%(\d?)d\.%0(\d)dns\(%(\d?)dCLK\)$/.exec(lines.find((l) => l.includes('ns(')) ?? '');
    if (!format) return t.clocks;
    const digits = Number(format[2]);
    // Cut, not rounded: the setup divides whole numbers.
    const [whole = '', part = ''] = (Math.trunc(t.ns * 10 ** digits + 1e-6) / 10 ** digits).toFixed(digits).split('.');
    return `${whole.padStart(Number(format[1] || 0))}.${part}ns(${String(t.clocks).padStart(Number(format[3] || 0))}CLK)`;
  },

  /** sata:<port name>. An empty port keeps the firmware's own word, such as "Empty". */
  sata: ({ state }, arg) => {
    const port = sataPort(arg);
    if (port === null) return null;
    const d = sataDrive(state, port);
    // The Intel reference setup cuts the model to 14 characters.
    if (!d) return KEEP;
    return d.kind === 'optical' ? d.model.slice(0, 14).trim() : `${d.model.slice(0, 14).trim()} (${sizeGB(d)})`;
  },
  sataFull: ({ state }, arg) => {
    const port = sataPort(arg);
    if (port === null) return null;
    const d = sataDrive(state, port);
    return d ? (d.capacityGB > 0 ? `${d.model} (${sizeGB(d)})` : d.model) : KEEP;
  },
  /** nvme:<index>, or nvmeSize:<index>, counted from 0. */
  nvme: ({ state }, arg) => state.storage.filter((d) => d.kind === 'nvme')[Number(arg)]?.model ?? KEEP,
  nvmeSize: ({ state }, arg) => {
    const d = state.storage.filter((x) => x.kind === 'nvme')[Number(arg)];
    return d ? `${reportedGB(d.capacityGB).toFixed(1)} GB` : KEEP;
  },
  /** m2:<socket number>, counted from 1. */
  m2: ({ state }, arg) => {
    const d = state.storage.find((x) => x.kind === 'nvme' && Number(/(\d+)\D*$/.exec(x.port)?.[1]) === Number(arg));
    return d ? `${d.model} (${sizeGB(d)})` : KEEP;
  },

  /** fan:<name>. Nothing is connected to a header that the virtual hardware does not list. */
  fan: ({ state }, arg) => {
    const want = fanName(arg);
    const f = state.cooling.find((x) => fanName(x.id) === want || fanName(x.label) === want);
    return f ? (f.connected ? f.rpm : KEEP) : KEEP;
  },
  /** ASUS shows both scales, with whole degrees cut off: +42°C / +107°F. */
  tempCF: ({ state }, arg) => {
    // Older presets have no sensor at the voltage regulator; it runs a little above the processor.
    const c = state.temperatures[arg] ?? (arg === 'vrm' && state.temperatures['cpu'] !== undefined ? state.temperatures['cpu'] + 4 : undefined);
    return c === undefined ? null : celsiusFahrenheit(c);
  },
  /** dimmTempCF:<socket>: memory runs a few degrees above the board. */
  dimmTempCF: ({ state }, arg) => (slotByName(state, arg)?.populated ? celsiusFahrenheit((state.temperatures['board'] ?? 30) + 6) : KEEP),
  dateUS: ({ state }) => {
    const d = new Date(state.clockMs);
    return `${DAYS[d.getUTCDay()]} ${two(d.getUTCMonth() + 1)}/${two(d.getUTCDate())}/${d.getUTCFullYear()}`;
  },
  time: ({ state }) => {
    const d = new Date(state.clockMs);
    return `${two(d.getUTCHours())}:${two(d.getUTCMinutes())}:${two(d.getUTCSeconds())}`;
  },
  mac: ({ state }) => state.board.lanMac?.replace(/[^0-9a-f]/gi, '').match(/../g)?.join(':').toUpperCase() ?? null,
  /** macDash:<port>, counted from 1, as "02-00-5E-10-00-A0". */
  macDash: ({ state }, arg) => {
    const board = state.board as SimulatedBoard;
    const mac = board.lanMacs?.[Number(arg) - 1] ?? (arg === '1' ? board.lanMac : undefined);
    return mac?.replace(/[^0-9a-f]/gi, '').match(/../g)?.join('-').toUpperCase() ?? null;
  },
  biosDate: ({ state }) => biosDate(state.board.biosDate) || null,
  /** Only with a time: a date alone does not fill a "date and time" row. */
  biosDateTime: ({ state }) => {
    const time = ISO_DATE.exec(state.board.biosDate)?.[4];
    return time ? `${biosDate(state.board.biosDate)} ${time}` : null;
  },
  /** usb:Controllers is "1 EHCI, 1 XHCI", usb:Devices is "2 Keyboards, 3 Mice, 4 Hubs". */
  usb: ({ state }, arg) => {
    const usb = (state.board as SimulatedBoard).usb;
    if (!usb) return null;
    if (arg === 'Devices') return usb.devices ?? null;
    return [[usb.ehci, 'EHCI'] as const, [usb.xhci, 'XHCI'] as const].filter(([n]) => n > 0).map(([n, name]) => `${n} ${name}`).join(', ') || null;
  },
  /** identity:<field>: read from the firmware, not from the virtual hardware. */
  identity: ({ model }, arg) => {
    const found = (model.identity as unknown as Record<string, { value: unknown } | undefined>)[arg]?.value;
    return typeof found === 'string' && found !== '' ? found : null;
  },
  /** password:min or password:max, from the password questions of the form set. */
  password: ({ model, row }, arg) => {
    const formSet = model.formSets.find((f) => f.id === row.formSetId);
    for (const form of formSet?.forms ?? []) {
      for (const item of form.items) {
        if (item.kind !== 'password') continue;
        const n = arg === 'min' ? item.minLength : item.maxLength;
        if (n) return n;
      }
    }
    return null;
  },
};
