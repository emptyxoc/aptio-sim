import type { HardwareState } from '@aptio/contracts';

/** What a line "Target ...: " is about. Rows and drivers use different words for the same thing: "Target iGPU Speed", "Target CPU Graphics Frequency". */
function subject(line: string): string | null {
  const text = line.trim();
  if (!/^Target\s/i.test(text)) return null;
  for (const [re, name] of SUBJECTS) if (re.test(text)) return name;
  return null;
}
const SUBJECTS: readonly [RegExp, string][] = [
  [/iGPU|\bGPU\b|CPU Graphics/i, 'graphics'], [/Cache/i, 'cache'], [/DMI/i, 'dmi'], [/FCLK/i, 'fclk'], [/DRAM/i, 'dram'], [/Efficient/i, 'e-cores'],
  [/@ AVX-512/i, 'avx-512'], [/@ AVX/i, 'avx'], [/^Target CPU/i, 'cpu'],
];

/** Highest ratio with one core active (Intel's specification); the simulated processor holds the one with all cores. */
const ONE_CORE: readonly [RegExp, number][] = [[/Ultra 9 285K/, 57], [/Ultra 7 265K/, 55], [/Ultra 5 245K/, 52]];

/**
 * The driver's own line for a row that says "N/A". Drivers with two lines for the processor write "Turbo-Mode" while the
 * turbo of the processor is on, its default. The Z890 Apex writes two speeds, "%dMHz / %dMHz": with one core active and with all.
 */
export function asusTargetLines(lines: readonly string[]): (row: string, speed: string, state: HardwareState) => string | null {
  const own = new Map<string, string>();
  for (const l of lines) {
    const s = subject(l);
    if (s !== null && (!own.has(s) || /Turbo-Mode/i.test(l))) own.set(s, l);
  }
  return (row, speed, state) => {
    const s = subject(row);
    const line = s === null ? undefined : own.get(s);
    const m = line === undefined ? null : /^(.*?)%dMHz( \/ %dMHz)?\s*$/i.exec(line);
    if (!m) return null;
    const turbo = s === 'cpu' ? ONE_CORE.find(([re]) => re.test(state.cpu.model))?.[1] : undefined;
    const first = turbo === undefined ? speed : `${Math.round(Math.max(turbo, state.cpu.currentRatio) * state.cpu.bclkMHz)}MHz`;
    return m[1]! + (m[2] ? `${first} / ${speed}` : speed);
  };
}
