import type { Expr, FirmwareModel, HardwareState } from '@aptio/contracts';
import { cpuInfo } from '@aptio/hardware-sim';
import { cleanText, englishTable } from './rows.ts';

type Model = Pick<FirmwareModel, 'formSets' | 'stringTables' | 'varStores'>;
type Place = { varStoreId: string; offset: number };
type Feature = 'threads' | 'yes' | 'speed-shift' | 'sgx' | 'vt-d' | 'graphics' | 'unlocked' | 'e-cores' | 'l3' | 'gears' | 'ddr5' | 'avx-512' | 'channel-a' | 'channel-b' | 'overclocking';

/**
 * Setup variables that the drivers of Intel boards fill with what they find: AMI's own (`SetupCpuFeatures`, `NBPlatformData`,
 * `SetupVolatileData`), and MSI's (`OcInfoPassToSetup`, `CACHE`).
 */
const STORES = /^(?:SetupCpuFeatures|NBPlatformData|SetupVolatileData|OcInfoPassToSetup|CACHE|ASRockOcData|ProcMitAttrib|VARSTORE_OCMR_SETTINGS_NAME)$/;
/** Holds many bytes that stand for choices of the driver, not for the processor: only the names with this meaning count. */
const ASUS_STORE = 'VARSTORE_OCMR_SETTINGS_NAME';

/** What the name of a row says about the byte that hides it. Names that leave room for doubt (TXT, TPM, network chips) are not here. */
const NAMES: readonly [RegExp, Feature][] = [
  [/^(?:Intel ?(?:\(R\))? )?Hyper[- ]Threading(?: Technology)?$/i, 'threads'],
  [/^(?:AES|CPU AES Instructions|CPU C-states|X2APIC Opt Out|EIST|Intel ?(?:\(R\))? ?SpeedStep(?:\(tm\))?(?: Technology)?)$/i, 'yes'],
  [/^Intel (?:\(VMX\) )?Virtualization Tech(?:nology)?$/i, 'yes'],
  [/^(?:Turbo Mode|Intel Turbo Boost(?: Technology)?)$/i, 'yes'],
  [/^Intel ?(?:\(R\))? Speed Shift Technology$/i, 'speed-shift'],
  [/^(?:Software|SW) Guard Extensions \(SGX\)$/i, 'sgx'],
  [/^(?:VT-d|Intel VT-D Tech)$/i, 'vt-d'],
  [/^(?:GT Ratio|VCC GT Voltage Mode|CPU (?:GT|Graphics) Voltage(?: \(VAXG\))?|Max\. CPU Graphics Ratio|RC6 ?\(Render Standby\)|Share Memory|IGPU Multi-Monitor|(?:Integrated )?Graphics Configuration)$/i, 'graphics'],
  [/^(?:CPU Core Voltage|CPU Base Clock \(MHz\)|DRAM Reference Clock|CPU PLL SFR Voltage|CPU Ratio Apply Mode|CPU +(?:Cache +)?Ratio|Minimum CPU Cache Ratio|Intel 200S Boost|Long Duration Power Limit\(W\))$/i, 'unlocked'],
  [/^(?:(?:Active )?Processor E-Cores|Active E-Cores|Per E-Core Control)$/i, 'e-cores'],
  [/^HwP Lock$/, 'speed-shift'],
  [/^(?:Gear Mode|CPU IMC : DRAM Clock|SA GV)$/, 'gears'],
  [/^Refresh Cycle Time 2 \(tRFC2\)/, 'ddr5'],
  [/^(?:Target CPU @ AVX-512 Speed.*|Turbo Ratio Cores 0)$/, 'avx-512'],
  [/^RTL Init Value \(CHA\)$/, 'channel-a'],
  [/^RTL Init Value \(CHB\)$/, 'channel-b'],
  [/^(?:L3 Cache(?: Size)?|Cache L3)$/i, 'l3'],
];

/** MSI hides these by two bytes side by side, which are both 1 on a board and a processor made for overclocking. Which is which is not known. */
const PAIR = /^(?:Per P-Core Ratio Limit|CPU PLL SFR Voltage|NGU Ratio|CPU Ratio Offset When Running AVX)$/;

export interface FeatureByte extends Place { features: Feature[] }

/** Questions whose value 0 alone makes the condition true: "a = 0", or one side of an "or". */
function zeros(expr: Expr): number[] {
  return expr.flatMap((op, i) => (op.op === 'eqIdVal' && op.value === 0 && (i === expr.length - 1 || expr[i + 1]?.op === 'or' || (i === 0 && expr.at(-1)?.op === 'or' && expr.length === 3)) ? [op.questionId] : []));
}

/** Bytes that hide rows while they are 0 and that no row shows. Each needs a row that depends on it alone and has a clear name. */
export function findFeatureBytes(model: Model): FeatureByte[] {
  const stores = new Set(model.varStores.filter((v) => STORES.test(v.name ?? '')).map((v) => v.id));
  if (stores.size === 0) return [];
  const found = new Map<string, Place & { features: Set<Feature> }>();
  const unfit = new Set<string>();
  /** Rows hidden while a byte is 1. Where the same row is also hidden at 0, the byte chooses a copy, such as the one for Skylake-X. */
  const otherCopy = new Set<string>();
  const names: [key: string, prompt: string][] = [];
  const copied = new Set<string>();
  const shared: { places: Map<string, Place>; prompt: string }[] = [];
  const asus = new Set(model.varStores.filter((v) => v.name === ASUS_STORE).map((v) => v.id));
  const add = (key: string, place: Place, feature: Feature): void => {
    if (asus.has(place.varStoreId) && feature !== 'avx-512') return;
    const entry = found.get(key) ?? { varStoreId: place.varStoreId, offset: place.offset, features: new Set() };
    entry.features.add(feature);
    found.set(key, entry);
  };
  const at = (p: Place): string => `${p.varStoreId}+${p.offset}`;
  for (const formSet of model.formSets) {
    const text = englishTable(model, formSet);
    const items = formSet.forms.flatMap((f) => f.items);
    const places = new Map<number, Place>();
    for (const i of items) {
      if (i.kind === 'subtitle' || i.kind === 'text' || !i.storage || !stores.has(i.storage.varStoreId)) continue;
      places.set(i.questionId, i.storage);
      if (i.storage.width !== 1 || (text[i.promptId] ?? '').trim() !== '') unfit.add(at(i.storage));
    }
    if (places.size === 0) continue;
    for (const item of items) {
      const hiding = new Map<string, Place>();
      for (const expr of item.visibility.suppressIf) {
        for (const id of zeros(expr)) { const p = places.get(id); if (p) hiding.set(at(p), p); }
        // More than yes or no: a type or a count.
        for (const op of expr) {
          const p = op.op === 'eqIdVal' || op.op === 'eqIdValList' || op.op === 'questionRef1' ? places.get(op.questionId) : undefined;
          if (p && (op.op === 'questionRef1' || (op.op === 'eqIdVal' ? op.value > 1 : op.op === 'eqIdValList' && op.values.some((v) => v > 1)))) unfit.add(at(p));
        }
      }
      const prompt = cleanText(text[item.promptId] ?? '').trim();
      for (const expr of item.visibility.suppressIf) {
        const op = expr.length === 1 ? expr[0]! : null;
        const p = op?.op === 'eqIdVal' && op.value === 1 ? places.get(op.questionId) : undefined;
        if (p) otherCopy.add(`${at(p)} ${prompt}`);
      }
      if (hiding.size > 1) shared.push({ places: hiding, prompt });
      if (hiding.size !== 1) continue;
      const feature = NAMES.find(([re]) => re.test(prompt))?.[1];
      if (!feature) continue;
      const [[key, place]] = [...hiding] as [[string, Place]];
      add(key, place, feature);
      names.push([key, prompt]);
    }
  }
  for (const [key, prompt] of names) if (otherCopy.has(`${key} ${prompt}`)) copied.add(key);
  for (const key of copied) { const f = found.get(key)?.features ?? new Set(); for (const x of f) if (x !== 'avx-512') f.delete(x); }
  for (const { places, prompt } of shared) {
    // "CPU Ratio" needs the turbo and an unlocked processor; the first is known by its own row.
    const open = [...places].filter(([key]) => [...found.get(key)?.features ?? []].join() !== 'yes');
    const feature = NAMES.find(([re]) => re.test(prompt))?.[1];
    if (open.length === 1 && places.size === 2 && feature === 'unlocked') add(...open[0]!, feature);
    const bytes = [...places.values()];
    if (PAIR.test(prompt) && places.size === 2 && Math.abs(bytes[0]!.offset - bytes[1]!.offset) === 1) for (const [key, p] of places) add(key, p, 'overclocking');
  }
  return [...found].filter(([key, f]) => !unfit.has(key) && f.features.size > 0).map(([, f]) => ({ ...f, features: [...f.features] }));
}

function has(feature: Feature, state: HardwareState): boolean | null {
  const { cpu } = state;
  const id = Number.parseInt(cpu.cpuid, 16);
  const info = cpuInfo(cpu.model);
  const model = ((id >> 12) & 0xf0) | ((id >> 4) & 0xf);
  // Skylake and later, in the order of the market, not of the numbers.
  const sixth = [0x4e, 0x5e, 0x55, 0x8e, 0x9e, 0xa5, 0xa6, 0xa7].includes(model) || model >= 0x97;
  switch (feature) {
    case 'yes': return true;
    case 'threads': return cpu.threads > cpu.cores;
    case 'speed-shift': return sixth;
    case 'sgx': return [0x4e, 0x5e, 0x8e, 0x9e, 0xa5, 0xa6].includes(model);
    // Before, the unlocked desktop processors had none, except the 4790K and those for LGA2011.
    case 'vt-d': return sixth || /4790K|i7-[3-6]9\d\d|Xeon/.test(cpu.model) ? true : /i[57]-[234]\d{3}K\b/.test(cpu.model) ? false : null;
    case 'graphics': return info ? info.integratedGraphics !== undefined : null;
    // Base clock, ratios and voltages are locked on the other processors.
    case 'unlocked': return /\d(?:K[FS]?|XE?)\b/.test(cpu.model) ? true : null;
    case 'e-cores': return (cpu.efficiencyCores ?? 0) > 0;
    // Rocket Lake brought the memory ratio 1:2.
    case 'gears': return [0x97, 0x9a, 0xa7].includes(model) || model >= 0xb0;
    case 'ddr5': return state.memory.generation === 'DDR5';
    case 'avx-512': return model === 0x55;
    case 'channel-a': case 'channel-b': return state.memory.slots.some((s) => s.populated && s.channel.toLowerCase() === feature.slice(-1));
    case 'overclocking': return /\d(?:K[FS]?|XE?)\b/.test(cpu.model) && /^[ZX]\d/i.test(state.board.chipset) ? true : null;
    case 'l3': return cpu.cacheL3KB > 0;
  }
}

export interface CountByte extends Place { cores: 'performance' | 'efficient' }

/**
 * Numbers of cores, in `CpuSetup` and ASUS' own variable: "Active Efficient Cores" is hidden while one is 0, "Efficient 3-Core Ratio
 * Limit" while it is 0, 1 or 2, and other rows while it is greater than 8. Without them no setting of the efficiency cores shows.
 */
export function findCountBytes(model: Pick<FirmwareModel, 'formSets' | 'stringTables'>): CountByte[] {
  const out = new Map<string, CountByte>();
  for (const formSet of model.formSets) {
    const text = englishTable(model, formSet);
    const items = formSet.forms.flatMap((f) => f.items);
    const places = new Map<number, Place>();
    for (const i of items) if (i.kind === 'numeric' && i.storage?.width === 1 && (text[i.promptId] ?? '').trim() === '') places.set(i.questionId, i.storage);
    if (places.size === 0) continue;
    for (const item of items) {
      const prompt = cleanText(text[item.promptId] ?? '').trim();
      const active = /^Active (Performance|Efficient) Cores$/.exec(prompt);
      const limit = active ? null : /^(?:(Performance|Efficient) )?(\d)-Core Ratio Limit$/.exec(prompt);
      if (!active && !limit) continue;
      for (const expr of item.visibility.suppressIf) {
        const [op] = expr;
        if (expr.length !== 1 || !op) continue;
        const fits = active ? op.op === 'eqIdVal' && op.value === 0
          : op.op === 'eqIdValList' && op.values.length === Number(limit![2]) && op.values.length > 1 && op.values.every((v, n) => v === n);
        const p = fits && (op.op === 'eqIdVal' || op.op === 'eqIdValList') ? places.get(op.questionId) : undefined;
        if (p) out.set(`${p.varStoreId}+${p.offset}`, { varStoreId: p.varStoreId, offset: p.offset, cores: (active ?? limit)![1] === 'Efficient' ? 'efficient' : 'performance' });
      }
    }
  }
  return [...out.values()];
}

export function countValue(byte: CountByte, { cpu }: HardwareState): number | null {
  if (cpu.manufacturer !== 'Intel') return null;
  const efficient = cpu.efficiencyCores ?? 0;
  return byte.cores === 'efficient' ? efficient : cpu.cores - efficient;
}

export interface SlotByte extends Place { channel: number; slot: number; /** The page lists one slot for each channel. */ single: boolean }

/** AMI's memory page: "Size" and "Manufacturer" under "Channel 0 Slot 1" are hidden while the byte of that slot is 0. */
export function findSlotBytes(model: Pick<FirmwareModel, 'formSets' | 'stringTables'>): SlotByte[] {
  const out = new Map<string, SlotByte>();
  for (const formSet of model.formSets) {
    const text = englishTable(model, formSet);
    const places = new Map<number, Place>();
    for (const i of formSet.forms.flatMap((f) => f.items)) if (i.kind !== 'subtitle' && i.kind !== 'text' && i.storage?.width === 1 && (text[i.promptId] ?? '').trim() === '') places.set(i.questionId, i.storage);
    for (const form of formSet.forms) {
      let at: [number, number] | null = null;
      const here: SlotByte[] = [];
      for (const item of form.items) {
        const prompt = cleanText(text[item.promptId] ?? '').trim();
        const label = /^Channel ([0-3]) Slot ([01])$/.exec(prompt);
        if (label) { at = [Number(label[1]), Number(label[2])]; continue; }
        if (!at || prompt !== 'Size') continue;
        for (const expr of item.visibility.suppressIf) {
          const [op] = expr;
          const p = expr.length === 1 && op?.op === 'eqIdVal' && op.value === 0 ? places.get(op.questionId) : undefined;
          if (p) here.push({ varStoreId: p.varStoreId, offset: p.offset, channel: at[0], slot: at[1], single: false });
        }
      }
      for (const b of here) out.set(`${b.varStoreId}+${b.offset}`, { ...b, single: here.every((x) => x.slot === b.slot) });
    }
  }
  return [...out.values()];
}

export function slotValue(byte: SlotByte, { memory }: HardwareState): number {
  const own = memory.slots.filter((s) => s.channel === 'ABCD'[byte.channel]);
  return Number(byte.single ? own.some((s) => s.populated) : own[byte.slot]?.populated ?? false);
}

/** 1 or 0, or null when the names disagree or nothing is known: then the byte stays as the firmware has it. */
export function featureValue(byte: FeatureByte, state: HardwareState): number | null {
  if (state.cpu.manufacturer !== 'Intel') return null;
  // "overclocking" only adds: unknown there does not take away what another row says.
  const values = new Set(byte.features.filter((f) => f !== 'overclocking' || byte.features.length === 1 || has(f, state)).map((f) => has(f, state)));
  const [only] = values;
  return values.size === 1 && only !== null && only !== undefined ? Number(only) : null;
}
