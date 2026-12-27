import type { CpuState, FanHeader, HardwareState, MemoryState } from '@aptio/contracts';

/** Values that follow from the state. They are computed, never stored, so they cannot disagree. */

export function cpuFrequencyMHz(cpu: CpuState): number {
  return cpu.currentRatio * cpu.bclkMHz;
}

export function cpuBaseFrequencyMHz(cpu: CpuState): number {
  return cpu.baseRatio * cpu.bclkMHz;
}

export function totalMemoryMB(memory: MemoryState): number {
  return memory.slots.reduce((sum, s) => sum + (s.populated ? s.capacityMB : 0), 0);
}

export function populatedChannels(memory: MemoryState): number {
  return new Set(memory.slots.filter((s) => s.populated).map((s) => s.channel)).size;
}

/** Duty in percent for a temperature: linear between points, flat outside. */
export function interpolateCurve(curve: readonly { t: number; duty: number }[], temperature: number): number {
  const first = curve[0];
  if (!first) return 100;
  if (temperature <= first.t) return first.duty;
  for (let i = 1; i < curve.length; i++) {
    const a = curve[i - 1]!;
    const b = curve[i]!;
    if (temperature <= b.t) return b.t === a.t ? b.duty : a.duty + ((b.duty - a.duty) * (temperature - a.t)) / (b.t - a.t);
  }
  return curve[curve.length - 1]!.duty;
}

export function fanDuty(fan: FanHeader, state: Pick<HardwareState, 'temperatures'>): number {
  return interpolateCurve(fan.curve, state.temperatures[fan.temperatureSource] ?? state.temperatures['cpu'] ?? 0);
}
