import type { FirmwareModel, FormItem, HardwareState, Origin, PageRow, StorageDevice } from '@aptio/contracts';
import { cpuInfo } from '@aptio/hardware-sim';
import { isUnknown, reportedGB, sataPort } from './computed.ts';
import { englishTable } from './rows.ts';
import { timingOf } from './timings.ts';

/**
 * What the setup code of AMIBIOS 8 writes at run time. The labels are in the file; the values have the form that this setup
 * has on published screens and in board manuals, with words that stand in the module ("Not Detected", "MultiWord DMA-", "GHz").
 */
export interface A8Text { prompt?: string; valueText?: string; hidden?: boolean; origin: Origin }
type Line = (s: HardwareState, row: PageRow) => A8Text | null;

const SIMULATED: Origin = { tag: 'simulated', rule: 'amibios8-lines' };
const NOT_USED: Origin = { tag: 'inferred', rule: 'amibios8-row-without-device' };
/** Blank figures: the place that a label keeps for a reading. */
const SLOT = /\u2007+/;
const HIDE: A8Text = { hidden: true, origin: NOT_USED };

/** A reading stands in the place kept for it, or behind the label. */
const show = (row: PageRow, text: string): A8Text => (SLOT.test(row.prompt)
  ? { prompt: row.prompt.replace(SLOT, (blank) => text.padEnd(blank.length)), origin: SIMULATED } : { valueText: text, origin: SIMULATED });
const line = (make: (s: HardwareState) => string | null): Line => (s, row) => { const text = make(s); return text === null ? null : show(row, text); };
const cpuLine = (make: (s: HardwareState) => string): Line => line((s) => (isUnknown(s, 'cpu') ? null : make(s)));
const fixed = (text: string): Line => line(() => text);

const mhz = (s: HardwareState): number => Math.round(s.cpu.currentRatio * s.cpu.bclkMHz);
const brand = (s: HardwareState): string => s.cpu.model.replace(/\s+/g, ' ');
/** A name of 39 characters and more goes on in the next line, from the last blank before the 40th. */
const brandPart = (s: HardwareState, second: boolean): string => {
  const name = brand(s);
  if (name.length < 39) return second ? '' : name;
  const blank = name.lastIndexOf(' ', 39);
  const cut = blank < 0 ? 39 : blank;
  return second ? name.slice(cut + 1) : name.slice(0, cut);
};
const cores = (s: HardwareState): number => Math.max(1, s.cpu.cores);
const l1 = (s: HardwareState): number => { const i = cpuInfo(s.cpu.model); return i ? (i.l1CodeKB + i.l1DataKB) * cores(s) : 0; };
const minRatio = (s: HardwareState): number => cpuInfo(s.cpu.model)?.minRatio ?? 12;
const degrees = (c: number): string => `${Math.round(c)}°C/${Math.round(c * 1.8 + 32)}°F`;
const heat = (s: HardwareState, ...ids: string[]): number | undefined => ids.map((id) => s.temperatures[id]).find((t) => t !== undefined);
const total = (s: HardwareState): number => s.memory.slots.reduce((n, x) => n + (x.populated ? x.capacityMB : 0), 0);

const SENSORS: readonly (readonly [RegExp, string[]])[] = [[/^CPU/i, ['cpu']], [/^(?:MB|M\/B|System|Lower)/i, ['board']], [/^(?:IOH|NB|North)/i, ['ioh', 'chipset']], [/^(?:ICH|SB|South)/i, ['chipset']]];
const RAILS: readonly (readonly [RegExp, string])[] = [
  [/^CPU PLL/i, 'pll'], [/^(?:QPI|VTT|CPU VTT|FSB Term)/i, 'vccio'], [/^(?:CPU|VCORE)/i, 'vcore'], [/^IOH PCIE/i, 'ioh_pcie'], [/^IOH/i, 'ioh'], [/^ICH PCIE/i, 'ich_pcie'], [/^ICH|^SB|^South Bridge/i, 'pch'],
  [/^DRAM VTT/i, 'dram_vtt'], [/^(?:DRAM|DDR)/i, 'dram'], [/^\+?3\.3/i, '3v3'], [/^\+?5V/i, '5v'], [/^\+?12V/i, '12v'], [/^NB|^North Bridge/i, 'soc'],
];
const volts = (s: HardwareState, name: string): string | null => {
  const rail = RAILS.find(([re]) => re.test(name));
  // Memory boards make this one as half of the memory voltage.
  const v = rail?.[1] === 'dram_vtt' ? (s.voltages['dram'] === undefined ? undefined : s.voltages['dram'] / 2) : rail ? s.voltages[rail[1]] : undefined;
  // "South Bridge 1.5 Voltage": a chip with two supplies names the voltage of each.
  const nominal = Number(/\b(\d\.\d\d?) Voltage/.exec(name)?.[1] ?? NaN);
  if (v !== undefined && Math.abs(v - nominal) > nominal * 0.1) return nominal.toFixed(3);
  return v === undefined ? null : v.toFixed(3);
};
const temperature = (s: HardwareState, name: string): string => {
  const sensor = SENSORS.find(([re]) => re.test(name));
  const t = sensor ? heat(s, ...sensor[1]) : undefined;
  return t === undefined ? 'N/A' : degrees(t);
};
const fanSpeed = (s: HardwareState, name: string): string => {
  const kind = /^CPU/i.test(name) ? 'cpu' : /^(?:Chassis|CHA|System)/i.test(name) ? 'chassis' : null;
  const n = Number(/(\d)\s*(?:Fan)?\s*Speed/i.exec(name)?.[1] ?? 1);
  const fan = kind ? s.cooling.filter((f) => f.kind === kind)[n - 1] : undefined;
  return fan?.connected && fan.rpm > 0 ? `${Math.round(fan.rpm)}RPM` : 'N/A';
};
/** A row whose second option is the reading of its sensor. */
const monitor = (name: string): Line => (s, row) => {
  if (row.value !== 1) return null;
  const v = volts(s, name);
  const text = /Temp/i.test(name) ? temperature(s, name) : /Fan/i.test(name) ? fanSpeed(s, name) : v === null ? 'N/A' : `${v}V`;
  return { valueText: text, origin: SIMULATED };
};

// ----- drives

/** Channel names in the order of the ports; the module holds them as "PM- PS- SM- SS- 3M- 3S- 4M- ...". */
const CHANNELS = ['PM', 'SM', 'PS', 'SS', '3M', '4M', '3S', '4S'];
const isSata = (d: StorageDevice): boolean => d.kind === 'sata-hdd' || d.kind === 'sata-ssd' || d.kind === 'optical';
const atPort = (s: HardwareState, n: number): StorageDevice | undefined => s.storage.find((d) => isSata(d) && sataPort(d.port) === n - 1);
const place = (d: StorageDevice): string => (d.kind === 'usb' ? 'USB:' : `${d.kind === 'optical' ? 'CDROM' : 'SATA'}:${CHANNELS[sataPort(d.port) ?? 0] ?? 'PM'}-`);
const driveName = (d: StorageDevice): string => place(d) + d.model;
/** Port number in "SATA 3", "SATA3G_2", "SATA Port4" or "SATA6G_1", however the name is written. */
const portOf = (name: string): number | null => { const m = /^(?:Serial ATA|SATA)\s*(?:[36]G)?[_ ]*(?:Port)?\s*(\d)\s*:?$/i.exec(name.trim()); return m ? Number(m[1]) : null; };

const DRIVE: Record<string, (d: StorageDevice) => string> = {
  Vendor: (d) => d.model, Size: (d) => (d.kind === 'optical' ? '' : `${reportedGB(d.capacityGB).toFixed(1)}GB`), 'LBA Mode': () => 'Supported',
  'Block Mode': (d) => (d.kind === 'optical' ? 'Not Supported' : '16Sectors'), 'PIO Mode': () => '4', 'Async DMA': () => 'MultiWord DMA-2',
  'Ultra DMA': (d) => (d.kind === 'optical' ? 'Ultra DMA-5' : 'Ultra DMA-6'), 'SMART Monitoring': (d) => (d.kind === 'optical' ? 'Not Supported' : 'Supported'),
};
const driveLine = (name: string, port: number): Line => (s, row) => {
  const d = atPort(s, port);
  if (name === 'Device') return show(row, !d ? 'Not Detected' : d.kind === 'optical' ? 'ATAPI CDROM' : 'Hard Disk');
  // Without a drive only "Device: Not Detected" stands on the page.
  const text = d ? DRIVE[name]!(d) : '';
  return text === '' ? HIDE : show(row, text);
};

type List = 'priority' | 'disk' | 'optical' | 'removable';
const kindOfList = (title: string): List | null => (/Boot Device Priority/i.test(title) ? 'priority' : /Hard Disk/i.test(title) ? 'disk' : /CD-?ROM|Optical/i.test(title) ? 'optical' : /Removable|Floppy/i.test(title) ? 'removable' : null);
function members(s: HardwareState, list: List): StorageDevice[] {
  const disks = s.storage.filter((d) => d.kind === 'sata-hdd' || d.kind === 'sata-ssd' || d.kind === 'usb');
  const optical = s.storage.filter((d) => d.kind === 'optical');
  return list === 'disk' ? disks : list === 'optical' ? optical : list === 'removable' ? [] : [...disks.slice(0, 1), ...optical.slice(0, 1)];
}

// ----- all lines of a file

export interface A8Rows {
  text(row: PageRow): A8Text | null;
  /** Boot lists: as many rows as there are drives. */
  rowsFor(formId: number, rows: PageRow[]): { afterKey: string | null; rows: PageRow[] }[];
}

/** "(Min:00, Max:63)" is the pattern in the handler. */
const two = (n: number): string => String(Math.floor(n)).padStart(2, '0');
const ratios = cpuLine((s) => `(Min:${two(minRatio(s))}, Max:${two(s.cpu.currentRatio)})`);
const LINES: Record<string, Line> = {
  'Target CPU Frequency': cpuLine((s) => `${mhz(s)}MHz`), 'Target DRAM Frequency': line((s) => (s.memory.speedMTs ? `${s.memory.speedMTs}MHz` : null)),
  'LN2 Mode': fixed('Disabled'), 'QPI Loadline Calibration': fixed('Disabled'),
  'CPU Ratio Status': ratios, 'Ratio Status': ratios,
  'Ratio Actual Value': cpuLine((s) => String(s.cpu.currentRatio)),
  Manufacturer: cpuLine((s) => s.cpu.manufacturer), 'Brand String': cpuLine(brand), CPUID: cpuLine((s) => s.cpu.cpuid.replace(/^0+/, '')),
  Frequency: cpuLine((s) => `${(mhz(s) / 1000).toFixed(2)}GHz`), 'BCLK Speed': cpuLine((s) => `${Math.floor(s.cpu.bclkMHz)}MHz`), 'FSB Speed': cpuLine((s) => `${Math.floor(s.cpu.bclkMHz * 4)}MHz`),
  'Cache L1': cpuLine((s) => (l1(s) ? `${l1(s)} KB` : '')), 'Cache L2': cpuLine((s) => `${s.cpu.cacheL2KB} KB`), 'Cache L3': cpuLine((s) => (s.cpu.cacheL3KB ? `${s.cpu.cacheL3KB} KB` : 'N/A')),
  Revision: cpuLine((s) => cpuInfo(s.cpu.model)?.stepping ?? ''), 'Current FSB Multiplier': cpuLine((s) => `${s.cpu.currentRatio}x`), 'Maximum FSB Multiplier': cpuLine((s) => `${s.cpu.baseRatio}x`),
  'Able to Change Freq.': fixed('Yes'), 'uCode Patch Level': cpuLine((s) => `0x${s.cpu.microcode}`),
  Version: line((s) => s.board.biosVersion || null), 'Build Date': line((s) => { const m = /^(\d{4})-(\d\d)-(\d\d)/.exec(s.board.biosDate); return m ? `${m[2]}/${m[3]}/${m[1]!.slice(2)}` : s.board.biosDate.slice(0, 10) || null; }),
  Type: cpuLine(brand), Speed: cpuLine((s) => `${mhz(s)}MHz`),
  'Installed Size': line((s) => (total(s) ? `${total(s)}MB` : null)), 'Usable Size': line((s) => (total(s) ? `${total(s)}MB` : null)),
  'CPU temp.': line((s) => temperature(s, 'CPU')), 'IOH temp.': line((s) => temperature(s, 'IOH')), 'ICH temp.': line((s) => temperature(s, 'ICH')),
  'Profile Info': line((s) => { const p = s.memory.profiles.find((x) => x.kind === 'XMP'); return p ? `DDR3-${p.speedMTs} ${p.timings.cl}-${p.timings.rcd}-${p.timings.rp}-${p.timings.ras}-${p.voltage.toFixed(2)}V` : 'N/A'; }),
  'Now BIOS status': fixed('BIOS1'), 'BIOS Boot Selection': fixed('BIOS Menu'), Count: cpuLine(() => '1'),
  'Profile Information': line((s) => { const p = s.memory.profiles.find((x) => x.kind === 'XMP'); return p ? `${p.speedMTs}MHz-${p.timings.cl}-${p.timings.rcd}-${p.timings.rp}-${p.timings.ras}-${s.memory.timings.cr}N-${p.voltage.toFixed(2)}V` : 'Invalid Profile!'; }),
  'Supervisor Password': fixed('Not Installed'), 'User Password': fixed('Not Installed'),
};
/** The three lines of numbers above the timings, in the order of the settings below them. */
const TIMINGS: Record<string, readonly (string | number)[]> = {
  '1st': ['CL', 'tRCD', 'tRP', 'tRAS', 'tRRD', 'tRFC', 'tWR', 'tRTP', 'tFAW', 4], '2nd': ['CR', 55, 55, 55], '3rd': [6, 6, 17, 8, 8, 8, 7, 6, 4, 7, 7, 4],
};
/** The same lines of X38, X48 and P45 boards, which have eight, seven and five settings. The gaps are usual ones for DDR3-1333. */
const TIMINGS_FSB: typeof TIMINGS = { '1st': ['CL', 'tRCD', 'tRP', 'tRAS', 'tRRD', 'tRFC', 'tWR', 'tRTP'], '2nd': [8, 3, 5, 4, 6, 4, 6], '3rd': [14, 5, 1, 6, 6] };
const timings = (which: string, table: typeof TIMINGS): Line => line((s) => {
  if (!s.memory.speedMTs) return null;
  return table[which]!.map((n) => (typeof n === 'number' ? n : `${timingOf(n, s) ?? 0}${n === 'CR' ? 'N' : ''}`)).join('-');
});
/** Phases of a memory channel: a table in the handler by bus (1066, 800, 1333, 1600) and memory speed (667, 800, 1066, 1333, 1600). */
const PHASES: Record<number, readonly number[]> = { 1066: [4, 2, 2, 0, 0], 800: [3, 2, 0, 0, 0], 1333: [4, 5, 5, 2, 0], 1600: [0, 3, 3, 2, 2] };
const phases = (s: HardwareState): number => PHASES[Math.floor(s.cpu.bclkMHz * 4 + 0.5)]?.[[667, 800, 1066, 1333, 1600].findIndex((v) => Math.abs(v - s.memory.speedMTs) < 3)] ?? 0;
const phaseLine = (each: (channel: string, n: number) => string): Line => line((s) => {
  const n = phases(s);
  if (n === 0) return null;
  const used = [...new Set(s.memory.slots.filter((x) => x.populated).map((x) => x.channel))];
  return ' ' + used.map((c) => Array.from({ length: n }, (_, i) => each(c, i + 1)).join(' ')).join(' | ');
});
const usbDevices: Line = line((s) => {
  const drives = s.storage.filter((d) => d.kind === 'usb').length;
  return `1 Keyboard, 1 Mouse${drives > 0 ? `, ${drives} Drive${drives > 1 ? 's' : ''}` : ''}`;
});

export function createAmibios8Rows(model: FirmwareModel, state: () => HardwareState): A8Rows {
  const lines = new Map<string, Line>();
  const lists = new Map<number, List>();
  const formSet = model.formSets[0];
  const text = formSet ? englishTable(model, formSet) : {};
  const label = (id: number): string => (text[id] ?? '').replace(/\u2007/g, ' ').trim().replace(/\s*[:-]\s*$/, '').trim();
  const known = new Map(model.resources.geometry.filter((g) => g.page === 'amibios8' && g.widget === 'fixed').map((g) => [`${formSet?.id}/o${g.property}`, g]));
  const isLive = (i: FormItem): boolean => 'origin' in i && i.origin.rule === 'amibios8-live-reading';
  const isOrder = (i: FormItem): boolean => i.origin.rule === 'amibios8-order-list';

  for (const form of formSet?.forms ?? []) {
    const list = form.items.some(isOrder) ? kindOfList(text[form.titleId] ?? '') : null;
    if (list) lists.set(form.formId, list);
  }
  for (const form of formSet?.forms ?? []) {
    const names = form.items.map((i) => label(i.promptId));
    const port = portOf(label(form.titleId)) ?? names.map(portOf).find((n) => n !== null) ?? null;
    const isCpu = names.includes('Cache L1');
    const seen = new Set<string>();
    form.items.forEach((i, n) => {
      const name = names[n]!;
      const set = (l: Line): void => { if (!lines.has(i.key)) lines.set(i.key, l); };
      if (isOrder(i)) { if (lists.has(form.formId)) set(() => HIDE); return; }
      if (isLive(i)) { set(monitor(name)); return; }
      const device = /^Device #(\d+)$/.exec(name);
      if (device) {
        const at = Number(device[1]) - 1;
        const stick = (s: HardwareState): StorageDevice | undefined => s.storage.filter((d) => d.kind === 'usb')[at];
        set((s, row) => { const d = stick(s); return d ? show(row, d.model) : HIDE; });
        const next = form.items[n + 1];
        if (next?.kind === 'oneOf') lines.set(next.key, (s) => (stick(s) ? null : HIDE));
        return;
      }
      if (i.kind === 'ref') {
        const target = form.items[n]!;
        const list = 'target' in target && target.target ? lists.get(target.target.formId) : undefined;
        const own = portOf(name);
        if (list && list !== 'priority') set((s) => (members(s, list).length > 0 ? null : HIDE));
        // Some ports have a page for IDE and one for AHCI, and only one of them is used.
        else if (own !== null && seen.has(name)) set(() => HIDE);
        else if (own !== null) set((s) => ({ valueText: atPort(s, own)?.model ?? 'Not Detected', origin: SIMULATED }));
        // Drives of a remote management console: the manuals show no such row.
        else if (/^IDER /.test(name)) set(() => HIDE);
        seen.add(name);
        return;
      }
      // Overclocking values are typed; the label keeps a place for what is measured now.
      if (i.kind === 'string' && SLOT.test(text[i.promptId] ?? '')) { set((s, row) => { const v = volts(s, name); return v === null ? null : { ...show(row, v), ...(row.valueText === '' ? { valueText: 'Auto' } : {}) }; }); return; }
      // Geometry of a drive counts for a type entered by hand, which these lists do not offer; the manuals show no such rows.
      if (port !== null && names.includes('Cylinder') && (/^(?:Cylinder|Head|Sector)$/.test(name) || name === 'Size' && names[n - 1] === 'Sector')) { set(() => HIDE); return; }
      // The setup asks the processor and the chipset whether they have this at all.
      if (/^(?:Hyper.?Threading Technology|Intel\(R\) HT Technology)$/i.test(name)) set((s) => (!isUnknown(s, 'cpu') && s.cpu.threads <= s.cpu.cores ? HIDE : null));
      else if (name === 'L3 Cache') set((s) => (!isUnknown(s, 'cpu') && !s.cpu.cacheL3KB ? HIDE : null));
      else if (name === 'Internal Graphics Mode Select') set((s) => (/^[XP]\d/.test(s.board.chipset) ? HIDE : null));
      // The start-up code writes the clock of the processor here.
      else if (name === 'FSB Frequency' && i.kind === 'numeric') set((s, row) => (row.changed || isUnknown(s, 'cpu') ? null : { valueText: String(Math.floor(s.cpu.bclkMHz)), origin: SIMULATED }));
      if (i.kind !== 'text') return;
      // Only shown when a drive was plugged in while the setup is open.
      if (/^A new device has been detected/.test(name)) { set(() => HIDE); return; }
      if (/^\d-\d$/.test(name)) {
        // The cable test of the network chips has not run. The first pair of each chip names it.
        const chip = names.slice(0, n).filter((x) => x === '1-2').length;
        set(fixed(name === '1-2' ? `N/A     Marvell Controller  ${chip}` : 'N/A'));
        return;
      }
      if (port !== null && (name === 'Device' || DRIVE[name])) { set(driveLine(name, port)); return; }
      const own = known.get(i.key);
      if (own?.text) { set(() => ({ valueText: own.text!, origin: own.origin })); return; }
      const isBrand = (at: number): boolean => names[at] === 'Brand String' || names[at] === 'Type';
      if (isBrand(n) && names[n + 1] === '' && form.items[n + 1]?.kind === 'text') { set(cpuLine((s) => brandPart(s, false))); return; }
      if (name === '' && isBrand(n - 1)) { set(cpuLine((s) => brandPart(s, true))); return; }
      const info = /^(1st|2nd|3rd) Information$/.exec(name);
      if (info) set(timings(info[1]!, names.includes('ALL PRE to ACT Delay') ? TIMINGS_FSB : TIMINGS));
      else if (name === 'C/P') set(phaseLine((c, k) => `${c}${k}`));
      else if (name === 'LVL') set(phaseLine(() => '08'));
      else if (/^O\.C\. Profile \d Status$/.test(name)) set(fixed('Not Installed'));
      else if (LINES[name]) set(isCpu && name === 'Speed' ? cpuLine((s) => `${mhz(s)}MHz`) : LINES[name]!);
      // The line without a label below "USB Devices Enabled" and the processor's name on AMD boards.
      else if (name === '' && /USB Devices Enabled/i.test(names[n - 1] ?? '')) set(usbDevices);
      else if (name === '' && isCpu && names[n + 1] === 'Revision') set(cpuLine(brand));
    });
  }

  return {
    text: (row) => lines.get(row.key)?.(state(), row) ?? null,
    rowsFor(formId, rows) {
      const list = lists.get(formId);
      const form = formSet?.forms.find((f) => f.formId === formId);
      if (!list || !form) return [];
      const s = state();
      const drives = members(s, list);
      const options = [...drives.map((d, value) => ({ value, text: driveName(d) })), { value: drives.length, text: 'Disabled' }];
      const made = form.items.filter(isOrder).slice(0, drives.length).map((i, n): PageRow => ({
        key: `${formSet!.id}/order${formId}~${n + 1}`, kind: 'oneOf', prompt: text[i.promptId] ?? '', help: 'helpId' in i ? text[i.helpId] ?? '' : '', value: n, valueText: options[n]!.text, options,
        visible: true, hiddenReasons: [], grayed: false, uncertain: false, selectable: true, changed: false, origin: i.origin, valueOrigin: { tag: 'simulated', rule: 'boot-list' },
      }));
      return [{ afterKey: rows.at(-1)?.key ?? null, rows: made }];
    },
  };
}
