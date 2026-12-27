import type { FirmwareModel, HardwareState, Origin } from '@aptio/contracts';
import { isUnknown } from './computed.ts';
import { cleanText, englishTable } from './rows.ts';
import { timingOf } from './timings.ts';

export interface LineText { prompt?: string; valueText?: string; origin: Origin }
type Line = (s: HardwareState) => LineText | null;

const SIMULATED: Origin = { tag: 'simulated', rule: 'evga-driver-lines' };
const mhz = (s: HardwareState): number => Math.round(s.cpu.currentRatio * s.cpu.bclkMHz);
const value = (make: (s: HardwareState) => string): Line => (s) => ({ valueText: make(s), origin: SIMULATED });
/** Fans in the order of the driver's table (32910h in the Z590 Dark's Setup). */
const FANS = ['CPU_FAN1', 'CPU_FAN2', 'CHA_FAN', 'SYS_FAN', 'AUX_FAN', 'PWR_FAN', 'PUMP1', 'PUMP2'];
/** Pairs of temperatures on the three unnamed lines of the Z590 Dark: "CPU Die           38 C", "  SYS               30 C". */
const HEAT: readonly (readonly [string, string])[][] = [[['CPU Die', 'cpu'], ['  SYS', 'board']], [['CPU', 'cpu'], ['  ATX 6P', 'board']], [['PWM', 'vrm'], ['  VDIMM VRM', 'dram']]];
/** Named rails and temperatures of the monitor page. */
const RAILS: Record<string, string> = { '+12V': '12v', '+5V': '5v', VCC: '5v', VCC3: '3v3', '3VSB': '3v3' };
const SENSORS: Record<string, string> = { 'CPU Die Temperature': 'cpu', 'CPU Temperature': 'cpu', 'PWM Temperature': 'vrm', 'SYS Temperature': 'board' };
const degrees = (s: HardwareState, id: string): number => s.temperatures[id] ?? s.temperatures['board'] ?? 30;
/** "%s Speed                             %5d RPM": the reading ends in column 53 or, on the older board, 51. */
const reading = (name: string, text: string, end: number): string => name + text.padStart(end - name.length);
const fanText = (s: HardwareState, name: string): string => {
  const plain = (x: string): string => x.toUpperCase().replace(/[^A-Z0-9]/g, '');
  const kind = name.startsWith('CPU') ? 'cpu' : name.startsWith('PUMP') ? 'pump' : null;
  const fan = s.cooling.find((f) => plain(f.label) === plain(name)) ?? (kind && /1$/.test(name) ? s.cooling.find((f) => f.kind === kind) : name === 'CHA_FAN' || name === 'SYS1_FAN' ? s.cooling.find((f) => f.kind === 'chassis') : undefined);
  return fan?.connected && fan.rpm > 0 ? `${Math.round(fan.rpm)} RPM` : 'N/A';
};

/** "tCL   16   16": the numbers end under the ends of "CHA" and "CHB" in the line above them. */
const EDGES = [37, 51] as const;

const known = new WeakMap<object, Map<string, Line>>();

/**
 * Lines the setup driver of EVGA fills at start-up. Their form is on published screens of an X299 Dark: the processor's name as the first
 * heading, "2933 MHz", "XMP#1 Not Supported", timings under their channels, and the measured voltage at the right end of its name.
 */
export function evgaLines(model: Pick<FirmwareModel, 'formSets' | 'stringTables'>): Map<string, Line> {
  const have = known.get(model.formSets);
  if (have) return have;
  const out = new Map<string, Line>();
  known.set(model.formSets, out);
  for (const formSet of model.formSets) {
    const text = englishTable(model, formSet);
    for (const form of formSet.forms) {
      const of = (id: number): string => cleanText(text[id] ?? '');
      const names = form.items.map((i) => of(i.promptId));
      if (names.includes('Target CPU Frequency')) {
        form.items.forEach((i, n) => {
          if (i.kind === 'subtitle' && names[n] === 'N/A') out.set(i.key, (s) => (isUnknown(s, 'cpu') ? null : { prompt: s.cpu.model, origin: SIMULATED }));
          else if (i.kind !== 'text') return;
          else if (names[n] === 'Target CPU Frequency') out.set(i.key, value((s) => `${mhz(s)} MHz`));
          else if (names[n] === 'Current PEG/DMI Frequency') out.set(i.key, value(() => '100.00 MHz'));
          else if (names[n] === 'CPU Die Temperature') out.set(i.key, value((s) => `${Math.round(s.temperatures['cpu'] ?? 0)} C`));
        });
      }
      if (of(form.titleId) === 'H/W Monitor Configuration') {
        let heat = 0;
        let fan = 0;
        const last = names.lastIndexOf('VCC3');
        form.items.forEach((i, n) => {
          const name = names[n]!;
          if (i.kind === 'numeric') {
            const own = name === '' ? FANS[fan++] : name;
            if (own) out.set(i.key, (s) => ({ prompt: name === '' ? reading(`${own} Speed`, fanText(s, own), 53) : reading(own, fanText(s, own), 51), origin: SIMULATED }));
          } else if (i.kind !== 'text') return;
          else if (SENSORS[name]) out.set(i.key, value((s) => `${degrees(s, SENSORS[name]!).toFixed(1).padStart(7)} C`));
          else if (name === 'N/A' && n < last && HEAT[heat]) {
            const pair = HEAT[heat++]!;
            out.set(i.key, (s) => ({ prompt: pair.map(([label, id]) => label.padEnd(17) + String(Math.round(degrees(s, id))).padStart(3) + ' C   ').join('').trimEnd(), valueText: '', origin: SIMULATED }));
          } else if (RAILS[name]) out.set(i.key, (s) => ({ prompt: reading(name, `${(s.voltages[RAILS[name]!] ?? 0).toFixed(3)} V`, 51), origin: SIMULATED }));
          // Which voltages stand on the two unnamed lines is not known.
        });
      }
      if (!names.includes('Memory Information')) continue;
      const end = names.includes('Current PEG/DMI Frequency') || names.includes('Gear Mode') ? 53 : 51;
      let profile = 0;
      form.items.forEach((i, n) => {
        const name = names[n]!;
        if (/^\*?(?:DIMM|Channel \w+) Voltage$/.test(name) && i.kind === 'numeric') {
          out.set(i.key, (s) => ({ prompt: reading(name, `${(s.voltages['dram'] ?? 0).toFixed(3)} V`, end), origin: SIMULATED }));
        } else if (i.kind !== 'text') return;
        // Both lines are called "XMP#1" in the file.
        else if (/^XMP#1\s*$/.test(name)) {
          const at = profile++;
          out.set(i.key, (s) => {
            const p = s.memory.profiles.filter((x) => x.kind === 'XMP')[at];
            if (!p) return { prompt: `XMP#${at + 1} Not Supported`, origin: SIMULATED };
            const t = p.timings;
            return { prompt: `XMP#${at + 1} ${s.memory.generation}-${p.speedMTs} ${t.cl}-${t.rcd}-${t.rp}-${t.ras}-${p.voltage.toFixed(2)}V`, origin: SIMULATED };
          });
        } else if (name === 'Target Memory Frequency') out.set(i.key, value((s) => `${s.memory.speedMTs} MHz`));
        else if (/^(?:t[A-Z]|RTL|IOL)/.test(name)) {
          const key = name === 'tCL' ? 'CL' : name === 'tRCD/tRP' ? 'tRCD' : name === 'tCMD' ? 'CR' : name;
          out.set(i.key, (s) => {
            const v = timingOf(key, s);
            if (v === null) return null;
            const channels = new Set(s.memory.slots.filter((x) => x.populated).map((x) => x.channel)).size;
            let line = name.padEnd(20);
            for (const edge of EDGES.slice(0, channels)) line += `${v}${name === 'tCMD' ? 'N' : ''}`.padStart(edge - line.length);
            return { prompt: line, origin: SIMULATED };
          });
        }
      });
    }
  }
  return out;
}
