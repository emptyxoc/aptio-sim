import { FirmwareError, type WorkerRequest, type WorkerResponse } from '@aptio/contracts';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { startJob, type JobEvent } from '../src/worker/client.ts';
import { handleRequest } from '../src/worker/handler.ts';
import { demoResult, FakeWorker, file, settle } from './helpers.ts';

function start(input = file(), options: { maxInputBytes?: number; maxMillis?: number; zipEntry?: string } = {}) {
  const workers: FakeWorker[] = [];
  const events: JobEvent[] = [];
  const cancel = startJob(7, input, { createWorker: () => { const w = new FakeWorker(); workers.push(w); return w; }, ...options }, (e) => events.push(e));
  return { workers, events, cancel };
}

afterEach(() => { vi.useRealTimers(); });

describe('analysis job', () => {
  it('sends the file, reports progress, and terminates the worker after the result', async () => {
    const { workers, events } = start(file(64, 'X.F2'), { zipEntry: 'inner.rom' });
    await settle();
    const worker = workers[0]!;
    expect(worker.sent[0]).toMatchObject({ type: 'analyse', jobId: 7, fileName: 'X.F2', zipEntry: 'inner.rom' });
    worker.answer({ type: 'progress', jobId: 7, stage: 'unpack' });
    expect(worker.terminated).toBe(0);
    worker.answer({ type: 'result', jobId: 7, result: demoResult() });
    expect(worker.terminated).toBe(1);
    expect(events.map((e) => e.type)).toEqual(['progress', 'result']);
    worker.answer({ type: 'result', jobId: 7, result: demoResult() });
    expect(events).toHaveLength(2);
  });

  it('refuses an oversized file without reading it', async () => {
    const input = { ...file(101), arrayBuffer: vi.fn(async () => new ArrayBuffer(101)) };
    const { workers, events } = start(input, { maxInputBytes: 100 });
    await settle();
    expect(input.arrayBuffer).not.toHaveBeenCalled();
    expect(workers).toHaveLength(0);
    expect(events).toMatchObject([{ type: 'rejected', family: 'too-large' }]);
  });

  it('uses the 128 MB limit of the plan by default', async () => {
    const limit = 128 * 1024 * 1024;
    const { events } = start({ ...file(0), size: limit + 1 });
    await settle();
    expect(events).toMatchObject([{ type: 'rejected', family: 'too-large' }]);
  });

  it('stops after the time limit with a clear message', async () => {
    vi.useFakeTimers();
    const { workers, events } = start(file(10));
    await vi.advanceTimersByTimeAsync(59_000);
    expect(events).toHaveLength(0);
    await vi.advanceTimersByTimeAsync(1_100);
    expect(workers[0]!.terminated).toBe(1);
    expect(events).toMatchObject([{ type: 'failed', code: 'timeout', message: expect.stringContaining('60 seconds') }]);
  });

  it.each(['choose', 'rejected', 'error'] as const)('terminates after "%s"', async (type) => {
    const { workers } = start();
    await settle();
    workers[0]!.answer({ type, jobId: 7, candidates: [], family: 'award', title: '', explanation: '', code: 'c', message: 'm' });
    expect(workers[0]!.terminated).toBe(1);
  });

  it('reports a crash and an unreadable file', async () => {
    const crash = start();
    await settle();
    crash.workers[0]!.onerror?.({ message: 'boom', preventDefault() {} } as unknown as ErrorEvent);
    expect(crash.events).toMatchObject([{ type: 'failed', code: 'worker-crash' }]);
    expect(crash.workers[0]!.terminated).toBe(1);
    const gone = start({ ...file(), arrayBuffer: async () => { throw new Error('gone'); } });
    await settle();
    expect(gone.events).toMatchObject([{ type: 'failed', code: 'read-failed' }]);
  });

  it('is silent after cancel', async () => {
    const { workers, events, cancel } = start();
    await settle();
    cancel();
    expect(workers[0]!.terminated).toBe(1);
    await settle();
    expect(events).toHaveLength(0);
  });
});

describe('worker side', () => {
  const request: WorkerRequest = { type: 'analyse', jobId: 3, fileName: 'a', bytes: new ArrayBuffer(4) };
  const collect = async (analyse: Parameters<typeof handleRequest>[1]) => {
    const out: { response: WorkerResponse; transfer: Transferable[] }[] = [];
    await handleRequest(request, analyse, (response, transfer) => out.push({ response, transfer }));
    return out;
  };

  it('turns errors into messages', async () => {
    expect((await collect(async () => { throw new FirmwareError('too-deep', 'Too deep.'); }))[0]!.response).toEqual({ type: 'error', jobId: 3, code: 'too-deep', message: 'Too deep.' });
    expect((await collect(async () => { throw new RangeError('Array buffer allocation failed'); }))[0]!.response).toMatchObject({ code: 'out-of-memory' });
    expect((await collect(async () => { throw new TypeError('x is undefined'); }))[0]!.response).toMatchObject({ code: 'internal' });
  });

  it('gives picture bytes their own buffers and transfers them', async () => {
    const result = demoResult();
    const image = new Uint8Array(1000).fill(7);
    const origin = { tag: 'extracted' as const };
    result.model.resources = { ...result.model.resources, pictures: [{ id: 'p:0', packId: 'p', index: 0, format: 'png', width: 1, height: 1, bytes: image.subarray(100, 110), origin }], fonts: [] };
    const [out] = await collect(async () => ({ type: 'result', jobId: 3, result }));
    const bytes = result.model.resources.pictures[0]!.bytes;
    expect(bytes.buffer.byteLength).toBe(10);
    expect(out!.transfer).toContain(bytes.buffer);
    expect(structuredClone(out!.response, { transfer: out!.transfer as ArrayBuffer[] })).toMatchObject({ type: 'result' });
  });
});
