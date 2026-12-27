import { describe, expect, it } from 'vitest';
import { flowReducer, type Flow, type FlowEvent } from '../src/state/flow.ts';
import { demoResult } from './helpers.ts';

const file = { name: 'a.cap', size: 10 };
const working = flowReducer({ step: 'start' }, { type: 'open', jobId: 1, file, now: 5 });
const run = (state: Flow, ...events: FlowEvent[]): Flow => events.reduce(flowReducer, state);

describe('flow', () => {
  it('goes from file to report to simulator and back', () => {
    const report = run(working, { type: 'progress', jobId: 1, stage: 'unpack' }, { type: 'result', jobId: 1, result: demoResult({ level: 3 }) });
    expect(report.step).toBe('report');
    const sim = run(report, { type: 'launch' });
    expect(sim.step).toBe('simulator');
    expect(run(sim, { type: 'showReport' }).step).toBe('report');
    expect(run(sim, { type: 'close' })).toEqual({ step: 'start' });
  });

  it.each([0, 1] as const)('does not start a simulator at level %i', (level) => {
    const report = run(working, { type: 'result', jobId: 1, result: demoResult({ level }) });
    expect(run(report, { type: 'launch' })).toBe(report);
  });

  it('starts at level 2', () => {
    expect(run(working, { type: 'result', jobId: 1, result: demoResult({ level: 2 }) }, { type: 'launch' }).step).toBe('simulator');
  });

  it('ignores messages of an older job', () => {
    const second = run(working, { type: 'open', jobId: 2, file, now: 6 });
    expect(run(second, { type: 'result', jobId: 1, result: demoResult() })).toBe(second);
    expect(run({ step: 'start' }, { type: 'failed', jobId: 1, code: 'x', message: 'y' })).toEqual({ step: 'start' });
  });

  it('shows progress forwards only', () => {
    const forms = run(working, { type: 'progress', jobId: 1, stage: 'forms', detail: 'x' });
    expect(forms).toMatchObject({ stage: 'forms', reached: ['read', 'forms'] });
    expect(run(forms, { type: 'progress', jobId: 1, stage: 'detect' })).toBe(forms);
    expect(run(forms, { type: 'progress', jobId: 1, stage: 'done' })).toBe(forms);
  });

  it('keeps the file name on the reject, fail and choose pages', () => {
    expect(run(working, { type: 'rejected', jobId: 1, family: 'insyde', title: 'Insyde', explanation: 'no' })).toMatchObject({ step: 'rejected', file, title: 'Insyde' });
    expect(run(working, { type: 'failed', jobId: 1, code: 'timeout', message: 'm' })).toMatchObject({ step: 'failed', file, code: 'timeout' });
    expect(run(working, { type: 'choose', jobId: 1, candidates: [{ path: 'a', size: 1, score: 1 }] })).toMatchObject({ step: 'choose', file });
  });
});
