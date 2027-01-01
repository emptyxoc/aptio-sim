import type { FirmwareModel, HardwareState, MemorySlot, PageRow } from '@aptio/contracts';
import { cpuInfo } from '@aptio/hardware-sim';
import { COMPUTED, isUnknown } from './computed.ts';
import type { RowInfo } from './rows.ts';
import { englishTable } from './rows.ts';
import { memoryRatio, timingOf } from './timings.ts';

/**
 * Some setups keep the driver's printf template in the prompt itself: "The password must be %d to %d
 * characters long." (ASUS, AMI) and, on all five ASRock images, "CAS# Latency (tCL)" followed by "%d" for the
 * value in use. The driver always replaces them, so the template is never shown.
 */
const SPEC = /%\d*[adsSxXcu](?:\.%\d*[adsSxXcu])*/g;
/** Position and colour codes of ASRock: ESC { p200 # and ESC [ 1;37; m. They stay for whoever draws the row. */
const CODES = /\x1b(?:\{[^#\x1b]{0,12}#|\[[^m\x1b]{0,12}m)/g;
const NOT_KNOWN = '-';

type Values = (string | number | null)[];
interface Input { state: HardwareState; model: FirmwareModel; row: RowInfo; /** The prompt with its own spaces; `row` has them joined. */ raw?: string }

const hex = (s: string): string | null => s.replace(/^0+(?=.)/, '').toUpperCase() || null;
const l1Of = (state: HardwareState): number | null => { const c = cpuInfo(state.cpu.model); return c ? (c.l1DataKB + c.l1CodeKB) * c.cores : null; };
const FILL: readonly [needs: string, prompt: RegExp, values: (x: Input) => Values][] = [
  ['', /password must be %d to %d characters/i, (x) => [COMPUTED['password']!(x, 'min') as number | null, COMPUTED['password']!(x, 'max') as number | null]],
  ['cpu', /^Target CPU Speed: %d Mhz$/, (x) => [Math.round(COMPUTED['cpuMHz']!(x, '') as number)]],
  ['memory.', /^Target DRAM Speed: %d Mhz$/, ({ state }) => [state.memory.speedMTs]],
  ['', /^UEFI Version: %a %a$/, ({ state }) => [state.board.model, state.board.biosVersion]],
  ['cpu', /^Processor Type: %a$/, ({ state }) => [state.cpu.model]],
  ['', /^UEFI BIOS Version: %a %a$/, ({ state }) => [state.board.model, state.board.biosVersion]],
  ['cpu', /^Max Speed: %dMHz$/, (x) => [Math.round(COMPUTED['cpuMHz']!(x, '') as number)]],
  ['cpu', /^Cache Size: %dKB$/, ({ state }) => [state.cpu.cacheL3KB || state.cpu.cacheL2KB]],
  ['memory.', /^DDR\d_[A-D]\d[: ]*%s$/, ({ state, row }) => [module(slotAt(state, /_([A-D]\d)/.exec(row.prompt)![1]!), state)]],
  ['cpu', /^Processor Speed: %dMHz$/, (x) => [Math.round(COMPUTED['cpuMHz']!(x, '') as number)]],
  ['cpu', /^Microcode Update: %X\/%X$/, ({ state }) => [hex(state.cpu.cpuid), hex(state.cpu.microcode)]],
  ['totalMemory', /^Total Memory: %dMB$/, (x) => [COMPUTED['totalMemoryMB']!(x, '') as number]],
  ['totalMemory', /^Total Memory: %dGB$/, (x) => [(COMPUTED['totalMemoryMB']!(x, '') as number) / 1024]],
  ['memory.', /^DRAM Frequency ?DDR\d-%d$/, ({ state }) => [state.memory.speedMTs]],
  ['memory.', /^DRAM Frequency ?DDR\d-%d \(%d:%d\)$/, ({ state }) => [state.memory.speedMTs, ...memoryRatio(state.memory.speedMTs)]],
  ['memory.', /^DRAM Frequency ?%s$/, ({ state }) => [`${state.memory.generation}-${state.memory.speedMTs}`]],
  ['memory.', /^XMP %d\.%d Profile 1: DDR\d-%d %d-%d-%d-%d %d\.%dV$/, ({ state }) => {
    const p = state.memory.profiles.find((x) => x.kind === 'XMP');
    if (!p) return [];
    return [XMP[state.memory.generation], p.speedMTs, p.timings.cl, p.timings.rcd, p.timings.rp, p.timings.ras, p.voltage.toFixed(2)];
  }],
  ['memory.', /^XMP %d\.%d Profile 1$/, ({ state }) => [XMP[state.memory.generation]]],
  ['cpu', /^Processor Maximum Frequency %d MHz$/, (x) => [Math.round(COMPUTED['cpuMHz']!(x, '') as number)]],
  ['cpu', /^North Bridge Maximum Frequency %d MHz$/, (x) => [COMPUTED['northbridgeMHz']!(x, '') as number]],
  ['cpu', /^L1 Cache Size: %dKB$/, ({ state }) => [l1Of(state)]],
  ['cpu', /^L2 Cache Size: %dKB$/, ({ state }) => [state.cpu.cacheL2KB]],
  ['cpu', /^L3 Cache Size: %dKB$/, ({ state }) => [state.cpu.cacheL3KB]],
  ['cpu', /^Processor Maximum Voltage %d\.%d V$/, ({ state }) => (state.voltages['vcore'] ? [state.voltages['vcore'].toFixed(3)] : [])],
  ['cpu', /^Core \d+ Max Ratio \(%3d\/%3d\)$/, ({ state }) => [state.cpu.currentRatio, state.cpu.currentRatio]],
  ['memory.', /^CAS# Latency \(tCL\) ?%d$/, ({ state }) => [state.memory.timings.cl]],
  ['memory.', /^RAS# to CAS# Delay \(tRCD\) ?%d$/, ({ state }) => [state.memory.timings.rcd]],
  ['memory.', /^Row Precharge Time \(tRP\) ?%d$/, ({ state }) => [state.memory.timings.rp]],
  ['memory.', /^RAS# Active Time \(tRAS\) ?%d$/, ({ state }) => [state.memory.timings.ras]],
  ['memory.', /^Command Rate \(CR\) ?%dN$/, ({ state }) => [state.memory.timings.cr]],
];

const XMP: Record<HardwareState['memory']['generation'], string> = { DDR3: '1.3', DDR4: '2.0', DDR5: '3.0' };

/** Which reading a voltage setting belongs to. */
const RAILS: readonly [RegExp, string][] = [
  [/^DRAM VDDQ/i, 'dramvddq'], [/^DRAM VPP|^VPP/i, 'dramvpp'], [/^(?:DRAM|VDDIO|DDR)/i, 'dram'], [/^VCCSA|System Agent/i, 'vccsa'], [/^(?:VCCIO|VTT)/i, 'vccio'],
  [/^(?:CPU Input|VCCIN|Vccin)/i, 'vccin'], [/^(?:PCH|FCH|SB)/i, 'pch'], [/SOC|NB|North/i, 'soc'], [/^(?:CPU V?Core|CPU Voltage|Vcore|VDDCR_CPU|CPU Core)/i, 'vcore'], [/^VDDP/i, 'vddp'],
];
/** Supplies of AM3+ boards that the simulated hardware does not list: their usual values. */
const USUAL: readonly [RegExp, number][] = [[/^PCIE VDDA/i, 1.8], [/^CPU VDDA/i, 2.5], [/^HT Voltage/i, 1.2], [/Offset/i, 0]];
const railOf = (prompt: string, state: HardwareState): number | null => (
  USUAL.find(([re]) => re.test(prompt))?.[1] ?? state.voltages[RAILS.find(([re]) => re.test(prompt))?.[1] ?? ''] ?? null);

/** One spacing for all generations: older setups pad the label with spaces, newer ones use position codes. */
const plainOf = (prompt: string): string => prompt.replace(CODES, ' ').replace(/\s+/g, ' ').replace(/ ?:(?!%d\)) ?/g, ': ').trim();

/** Lines of ASRock's Main page before the 90 series: the file has the label with its colon, the driver adds the value. */
const AFTER_COLON: readonly [needs: string, label: RegExp, value: (x: Input, m: RegExpExecArray) => string | number | null][] = [
  ['', /^UEFI Version$/, ({ state }) => `${state.board.model} ${state.board.biosVersion}`],
  ['cpu', /^Processor Type$/, ({ state }) => state.cpu.model],
  ['cpu', /^Processor Speed$/, (x) => `${Math.round(COMPUTED['cpuMHz']!(x, '') as number)}MHz`],
  ['cpu', /^Microcode Update$/, ({ state }) => `${hex(state.cpu.cpuid)}/${hex(state.cpu.microcode)}`],
  ['cpu', /^L1 Cache Size$/, ({ state }) => { const kb = l1Of(state); return kb === null ? null : `${kb}KB`; }],
  ['cpu', /^L2 Cache Size$/, ({ state }) => `${state.cpu.cacheL2KB}KB`],
  ['cpu', /^(?:L3 )?Cache Size$/, ({ state }) => `${state.cpu.cacheL3KB || state.cpu.cacheL2KB}KB`],
  ['totalMemory', /^Total Memory$/, (x) => `${COMPUTED['totalMemoryMB']!(x, '') as number}MB`],
  ['memory.', /^DDR\d_([A-D]\d)$/, (x, m) => oldModule(listedSlot(x, m[1]!), x.state)],
  ['', /^SATA\w*_(\d+)$/, ({ state }, m) => { const d = state.storage.filter((x) => /sata|optical/.test(x.kind))[Number(m[1])]; return d ? d.model || d.name : 'Not Detected'; }],
];
const oldModule = (slot: MemorySlot | undefined, { memory }: HardwareState): string => (slot?.populated ? `${slot.capacityMB}MB(${memory.generation}-${memory.speedMTs})` : 'None');

/** On boards with one slot per channel the only slot holds the module, whichever slot the simulated kit uses. */
function listedSlot({ state, model, row }: Input, name: string): MemorySlot | undefined {
  const slot = slotAt(state, name);
  if (slot?.populated || !name.endsWith('1')) return slot;
  const formSet = model.formSets.find((s) => s.id === row.formSetId);
  if (!formSet || Object.values(englishTable(model, formSet)).some((t) => new RegExp(`DDR\\d_${name[0]}2`).test(t))) return slot;
  return state.memory.slots.find((s) => s.channel === name[0] && s.populated);
}

const channelMode = ({ memory }: HardwareState): string => `${new Set(memory.slots.filter((s) => s.populated).map((s) => s.channel)).size > 1 ? 'Dual' : 'Single'}-Channel Memory Mode`;

function afterColon(x: Input): string | null {
  const m = /^([^:]{3,40}?)(\s*):\s*(?:%s)?$/.exec(x.raw ?? x.row.prompt);
  if (x.model.interface.vendor !== 'asrock' || !m || (x.row.kind !== 'subtitle' && x.row.kind !== 'text' && x.row.kind !== 'ref')) return null;
  for (const [needs, label, value] of AFTER_COLON) {
    const hit = label.exec(m[1]!.trim());
    if (!hit) continue;
    const v = needs && isUnknown(x.state, needs) ? null : value(x, hit);
    return v === null ? null : `${m[1]}${m[2]}: ${v}`;
  }
  return null;
}

/**
 * X300M-STX has the same lines with an empty value of their own, which the setup driver writes with "%s %s", "%X/%X" and
 * "%4ld MB (DDR4-%d)". It changes the channel line when an even number of slots is filled.
 */
function besideLabel(x: Input, valueText: string): string | null {
  const { row, model, state } = x;
  if (model.interface.vendor !== 'asrock' || row.kind !== 'text' || row.formId !== model.rootMenu[0]?.formId) return null;
  if (valueText === 'Single-Channel Memory Mode') {
    return isUnknown(state, 'memory.') ? null : valueText.replace('Single', state.memory.slots.filter((s) => s.populated).length % 2 ? 'Single' : 'Dual');
  }
  if (valueText !== '' && valueText !== 'None') return null;
  const slot = /^DDR\d_([A-D]\d)$/.exec(row.prompt);
  if (slot) {
    const found = isUnknown(state, 'memory.') ? undefined : listedSlot(x, slot[1]!);
    return found?.populated ? `${String(found.capacityMB).padStart(4)} MB (${state.memory.generation}-${state.memory.speedMTs})` : null;
  }
  const line = /^(?:UEFI Version|Microcode Update)$/.test(row.prompt) ? AFTER_COLON.find(([, label]) => label.test(row.prompt)) : undefined;
  if (!line || (line[0] && isUnknown(state, line[0]))) return null;
  const value = line[2](x, /.*/.exec(row.prompt)!);
  return value === null ? null : String(value);
}

const slotAt = (state: HardwareState, name: string): MemorySlot | undefined => {
  const { slots } = state.memory;
  return slots.find((s) => s.label.toUpperCase().endsWith(name)) ?? slots['ABCD'.indexOf(name[0]!) * 2 + Number(name[1]) - 1];
};
const module = (slot: MemorySlot | undefined, { memory }: HardwareState): string => (
  slot?.populated ? `${slot.manufacturer} ${slot.capacityMB / 1024}GB (${memory.generation}-${memory.speedMTs})` : 'None');

/**
 * On ASRock's Main page the driver writes whole lines over "%s". Which line is which, and the words, come from
 * screens in ASRock's manuals: seven lines on the B660 Steel Legend, the four memory slots on the X870 Riptide.
 */
function asrockLine({ state, model, row, raw = row.prompt }: Input): string | null {
  if (model.interface.vendor !== 'asrock' || !row.prompt.startsWith('%s')) return null;
  if (row.kind === 'ref' && row.formTitle === 'Storage Configuration') return sataLine({ state, model, row });
  if (row.kind !== 'subtitle' || row.formId !== model.rootMenu[0]?.formId || isUnknown(state, 'memory.')) return null;
  const formSet = model.formSets.find((s) => s.id === row.formSetId);
  if (!formSet) return null;
  const words = englishTable(model, formSet);
  const lines = (formSet.forms.find((f) => f.formId === row.formId)?.items ?? []).filter((i) => i.kind === 'subtitle' && (words[i.promptId] ?? '').startsWith('%s'));
  const at = lines.findIndex((i) => i.key === row.key);
  const { memory } = state;
  const name = (n: number): string => `${'AB'[n >> 1]}${(n & 1) + 1}`;
  if (at < 0) return null;
  const pair = (i: { promptId: number }): boolean => /^%s\s*(?:\x1b\{p\d+#)?\s*: %s$/.test(words[i.promptId] ?? '');
  const pairs = lines.filter(pair);
  if (pairs.length === 2 || pairs.length === 4) {
    const n = pairs.findIndex((i) => i.key === row.key);
    if (n < 0) {
      // The lines in front are the last ones of: cache size, total memory, channel mode.
      const column = /%s(\x1b\{p\d+#)/.exec(words[pairs[0]!.promptId] ?? '')?.[1];
      const label = (name: string, text: string): string => (column ? `${name}${column}: ${text}` : `${name.padEnd(17)}: ${text}`);
      const before = lines.findIndex(pair) - at;
      if (before === 1) return `${' '.repeat(17)}${channelMode(state)}`;
      if (before === 2) return label('Total Memory', `${memory.slots.reduce((sum, x) => sum + (x.populated ? x.capacityMB : 0), 0)}MB`);
      return before === 3 && !isUnknown(state, 'cpu') ? label('Cache Size', `${state.cpu.cacheL3KB || state.cpu.cacheL2KB}KB`) : null;
    }
    const slot = pairs.length === 4 ? name(n) : `${'AB'[n]}1`;
    return raw.replace('%s', `${memory.generation}_${slot}`).replace('%s', oldModule(pairs.length === 4 ? slotAt(state, slot) : listedSlot({ state, model, row }, slot), state));
  }
  if (lines.length === 4) {
    const slot = slotAt(state, name(at));
    const text = slot?.populated ? `${memory.generation}-${memory.speedMTs}-${slot.capacityMB / 1024}GB @${memory.speedMTs}Mhz` : 'Not Present';
    return `${memory.generation}_${name(at)}: ${text}`;
  }
  if (lines.length !== 7) return null;
  const line = (label: string, text: string): string => `${label}\x1b{p90#${text}`;
  if (at === 0) return line('Cache Size', `: ${Math.round(state.cpu.cacheL3KB / 1024)}MB`);
  if (at === 1) return line('Total Memory', `: ${memory.slots.reduce((n, s) => n + (s.populated ? s.capacityMB : 0), 0) / 1024}GB`);
  const channels = new Set(memory.slots.filter((s) => s.populated).map((s) => s.channel)).size;
  if (at === 2) return line('', `  ${channels > 1 ? 'Dual' : 'Single'}-Channel Memory Mode`);
  return line(`${memory.generation}_${name(at - 3)}`, `: ${module(slotAt(state, name(at - 3)), state)}`);
}

/** "SATA3_0 : Not Detected", one link per port (B660 Steel Legend manual). The count is the file's own. */
function sataLine({ state, model, row }: Input): string | null {
  const formSet = model.formSets.find((s) => s.id === row.formSetId);
  if (!formSet) return null;
  const words = englishTable(model, formSet);
  // Each link has a string of its own, and all of them say "%s".
  const at = (formSet.forms.find((f) => f.formId === row.formId)?.items ?? []).filter((i) => i.kind === 'ref' && words[i.promptId]?.trim() === '%s').findIndex((i) => i.key === row.key);
  if (at < 0) return null;
  const drive = state.storage.filter((d) => d.kind === 'sata-hdd' || d.kind === 'sata-ssd' || d.kind === 'optical').find((d, n) => (/\d+$/.exec(d.port) ? Number(/\d+$/.exec(d.port)![0]) : n) === at);
  return `SATA3_${at}\x1b{p120#: ${drive ? drive.model || drive.name : 'Not Detected'}`;
}

/** The first rows of "OC Tweaker" are empty in the file; the driver writes what their help names, in yellow. */
function asrockTarget({ state, model, row }: Input, help: string): { prompt: string; valueText: string } | null {
  if (model.interface.vendor !== 'asrock' || row.kind !== 'text' || row.prompt !== '' || !/^Target [^\n]{3,60}$/.test(help)) return null;
  if (isUnknown(state, 'cpu') || isUnknown(state, 'memory.')) return null;
  const { cpu, memory } = state;
  const mhz = Math.round(COMPUTED['cpuMHz']!({ state, model, row }, '') as number);
  const values = help.slice(7).split('/').map((part) => {
    if (/memory|dram/i.test(part)) return `${memory.speedMTs} MHz`;
    if (/bclk/i.test(part)) return `${cpu.bclkMHz.toFixed(4)} MHz`;
    if (/e-core/i.test(part)) return cpu.efficiencyCores ? `${Math.round(mhz * 0.75 / 100) * 100} MHz` : 'N/A';
    if (/cache|ring/i.test(part)) return `${Math.round(mhz * 0.8 / 100) * 100} MHz`;
    return `${mhz} MHz`;
  });
  return { prompt: `\x1b[1;33;m${help}\x1b[;;m`, valueText: `\x1b[1;33;m${values.join(' / ')}\x1b[;;m` };
}

const hasSpec = (s: string): boolean => s.includes('%') && s.search(SPEC) >= 0;

/** The row's texts without templates, or null when it has none. `known` is false when a value is missing. */
export function fillPlaceholders(row: Pick<PageRow, 'prompt' | 'valueText' | 'help' | 'value'>, info: RowInfo, model: FirmwareModel, state: HardwareState, mode: () => string | null = () => null): { prompt?: string; valueText?: string; known: boolean } | null {
  // The driver prints ESC through %c: "%c[;44;mTarget CPU Speed : %d Mhz" (AM1M-A, F2A85-M).
  if (row.prompt.includes('%c[')) row = { ...row, prompt: row.prompt.replaceAll('%c[', '\x1b[') };
  // ASUS: "CPU %MODE% Voltage" is called after the setting above it, "Offset Mode" or "Manual Mode".
  if (row.prompt.includes('%MODE%')) return { prompt: row.prompt.replace('%MODE%', mode() ?? NOT_KNOWN), known: mode() !== null };
  const line = asrockLine({ state, model, row: info, raw: row.prompt });
  if (line !== null) return { prompt: line, known: true };
  const target = asrockTarget({ state, model, row: info }, row.help.trim());
  if (target) return { ...target, known: true };
  if (model.interface.vendor === 'asrock' && info.kind === 'subtitle' && info.formId === model.rootMenu[0]?.formId) {
    if (/Single-Channel Memory Mode/.test(row.prompt) && !isUnknown(state, 'memory.')) return { prompt: row.prompt.replace('Single-Channel Memory Mode', channelMode(state)), known: true };
    if (row.prompt === 'N/A') return { prompt: `UEFI Version : ${state.board.model} ${state.board.biosVersion}`, known: true };
  }
  const colon = afterColon({ state, model, row: info, raw: row.prompt });
  if (colon !== null) return { prompt: colon, known: true };
  const beside = besideLabel({ state, model, row: info, raw: row.prompt }, row.valueText);
  if (beside !== null) return { valueText: beside, known: true };
  const [inPrompt, inValue] = [hasSpec(row.prompt), hasSpec(row.valueText)];
  if (!inPrompt && !inValue) return null;
  let values: Values = [];
  if (inPrompt) {
    const plain = plainOf(row.prompt);
    const timing = /%\d*d[NT]?$/.test(plain) && !isUnknown(state, 'memory.') ? timingOf(plain, state) : null;
    const rail = /(?:%d\.%03dV|(?<=Voltage )%s)$/i.test(plain) ? railOf(plain, state) : null;
    const fill = FILL.find(([, prompt]) => prompt.test(plain));
    // The voltage in use, shown in front of its setting: the setting itself is the best guess there is.
    if (/%d\.%03dV$/.test(plain) && typeof row.value === 'number' && row.value > 0) values = [(row.value / 1000).toFixed(3)];
    else if (rail !== null) values = [/%s$/.test(plain) ? `${rail.toFixed(3)}V` : rail.toFixed(3)];
    else if (timing !== null) values = [timing];
    else if (fill && !(fill[0] && isUnknown(state, fill[0]))) values = fill[2]({ state, model, row: info });
  }
  let known = true;
  let at = 0;
  const print = (text: string): string => text.replace(SPEC, () => {
    const v = values[at++] ?? null;
    if (v === null) known = false;
    return v === null ? NOT_KNOWN : String(v);
  });
  const prompt = inPrompt ? print(row.prompt) : undefined;
  values = [];
  const valueText = inValue ? print(row.valueText) : undefined;
  return { ...(prompt === undefined ? {} : { prompt }), ...(valueText === undefined ? {} : { valueText }), known };
}
