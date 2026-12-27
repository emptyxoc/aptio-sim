import type { HardwareState } from '@aptio/contracts';
import { expect, it } from 'vitest';
import { memoryRatio, timingOf } from '../src/timings.ts';

const state = { memory: { generation: 'DDR4', speedMTs: 3200, timings: { cl: 16, rcd: 18, rp: 18, ras: 38, cr: 2 } } } as unknown as HardwareState;

it('takes the timings of the kit and derives the others', () => {
  expect(['CAS# Latency (tCL)', 'RAS# Active Time (tRAS)', 'tRC', 'tWR', 'tFAW', 'TrdrdScL'].map((p) => timingOf(p, state))).toEqual([16, 38, 56, 24, 34, 4]);
  expect(['CPU Ratio', 'Memory Test', 'tSomething'].map((p) => timingOf(p, state))).toEqual([null, null, null]);
});

it('knows both memory references', () => {
  expect([memoryRatio(1600), memoryRatio(1400), memoryRatio(3200)]).toEqual([[1, 6], [1, 7], [1, 12]]);
});
