import { DEFAULT_LIMITS, type WorkerRequest, type WorkerResponse } from '@aptio/contracts';
import type { FlowEvent } from '../state/flow.ts';

/** The part of `Worker` that is used, so tests can pass a fake. */
export interface WorkerLike {
  postMessage(message: unknown, transfer: Transferable[]): void;
  terminate(): void;
  onmessage: ((event: MessageEvent) => void) | null;
  onerror: ((event: ErrorEvent) => void) | null;
  onmessageerror: ((event: MessageEvent) => void) | null;
}

export interface JobInput { name: string; size: number; arrayBuffer(): Promise<ArrayBuffer> }

export interface JobOptions {
  createWorker(): WorkerLike;
  maxInputBytes?: number;
  maxMillis?: number;
  zipEntry?: string;
}

export type JobEvent = Extract<FlowEvent, { jobId: number }>;

const mb = (bytes: number): string => `${Math.ceil(bytes / 1024 / 1024)} MB`;

/**
 * Runs one analysis in its own worker. The worker is terminated after the first final answer,
 * after a crash, on cancel, and when the time limit is over. Returns the cancel function.
 */
export function startJob(jobId: number, input: JobInput, options: JobOptions, emit: (event: JobEvent) => void): () => void {
  const maxInput = options.maxInputBytes ?? DEFAULT_LIMITS.maxInputBytes;
  const maxMillis = options.maxMillis ?? DEFAULT_LIMITS.maxMillis;
  let worker: WorkerLike | null = null;
  let timer: ReturnType<typeof setTimeout> | undefined;
  let over = false;

  const stop = (): void => {
    over = true;
    clearTimeout(timer);
    if (worker) {
      worker.onmessage = worker.onerror = worker.onmessageerror = null;
      worker.terminate();
      worker = null;
    }
  };
  const finish = (event: JobEvent): void => {
    if (over) return;
    stop();
    emit(event);
  };
  const fail = (code: string, message: string): void => finish({ type: 'failed', jobId, code, message });

  const run = async (): Promise<void> => {
    if (input.size > maxInput) {
      finish({
        type: 'rejected', jobId, family: 'too-large', title: 'The file is too large',
        explanation: `The file has ${mb(input.size)}. The limit is ${mb(maxInput)}. Firmware files are 64 MB or smaller, so this is probably something else. The file was not read.`,
      });
      return;
    }
    if (input.size === 0) {
      finish({ type: 'rejected', jobId, family: 'not-firmware', title: 'The file is empty', explanation: 'The file has no content. Download it again.' });
      return;
    }
    let bytes: ArrayBuffer;
    try {
      bytes = await input.arrayBuffer();
    } catch {
      fail('read-failed', 'The browser could not read the file. It may have been moved or changed. Choose it again.');
      return;
    }
    if (over) return;
    try {
      worker = options.createWorker();
    } catch (e) {
      fail('worker-start', `The analysis could not start: ${e instanceof Error ? e.message : String(e)}`);
      return;
    }
    worker.onmessage = (message: MessageEvent): void => {
      const response = message.data as WorkerResponse;
      if (over || !response || response.jobId !== jobId) return;
      switch (response.type) {
        case 'progress': emit({ type: 'progress', jobId, stage: response.stage, detail: response.detail }); break;
        case 'choose': finish({ type: 'choose', jobId, candidates: response.candidates }); break;
        case 'rejected': finish({ type: 'rejected', jobId, family: response.family, title: response.title, explanation: response.explanation }); break;
        case 'result': finish({ type: 'result', jobId, result: response.result }); break;
        case 'error': fail(response.code, response.message); break;
      }
    };
    worker.onerror = (event: ErrorEvent): void => {
      event.preventDefault?.();
      fail('worker-crash', `The analysis stopped unexpectedly${event.message ? `: ${event.message}` : ''}. The file may be damaged, or the browser ran out of memory.`);
    };
    worker.onmessageerror = (): void => fail('worker-message', 'The result of the analysis could not be transferred.');
    timer = setTimeout(() => fail('timeout', `The analysis was stopped after ${Math.round(maxMillis / 1000)} seconds. The file may be damaged, or this computer is too slow for it.`), maxMillis);
    const request: WorkerRequest = { type: 'analyse', jobId, fileName: input.name, bytes, ...(options.zipEntry ? { zipEntry: options.zipEntry } : {}) };
    worker.postMessage(request, [bytes]);
  };
  void run();
  return stop;
}

export function createAnalysisWorker(): WorkerLike {
  return new Worker(new URL('./analysis.worker.ts', import.meta.url), { type: 'module', name: 'aptio-analysis' }) as WorkerLike;
}
