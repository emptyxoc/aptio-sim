import type { WorkerRequest, WorkerResponse } from '@aptio/contracts';
import { analyseRequest as analyse } from '@aptio/firmware-core';
import { createUnpackEngine } from '@aptio/parser-wasm';

/** Runs in the worker only. */
export async function analyseRequest(request: WorkerRequest, report: (r: WorkerResponse) => void): Promise<WorkerResponse> {
  return analyse(request, await createUnpackEngine(), report);
}