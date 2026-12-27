import { FirmwareError, type AnalysisResult, type WorkerRequest, type WorkerResponse } from '@aptio/contracts';

export type AnalyseFn = (request: WorkerRequest, report: (response: WorkerResponse) => void) => Promise<WorkerResponse>;

/** Gives every byte array its own buffer, so the unpacked image itself is not cloned along. */
export function compactResult(result: AnalysisResult): Transferable[] {
  const transfer: Transferable[] = [];
  const own = (bytes: Uint8Array): Uint8Array => {
    const copy = new Uint8Array(bytes);
    transfer.push(copy.buffer);
    return copy;
  };
  const { resources, varStores } = result.model;
  for (const p of resources.pictures) p.bytes = own(p.bytes);
  for (const f of resources.fonts) f.bytes = own(f.bytes);
  for (const v of varStores) {
    if (v.defaults?.standard) v.defaults.standard = own(v.defaults.standard);
    if (v.defaults?.manufacturing) v.defaults.manufacturing = own(v.defaults.manufacturing);
  }
  return transfer;
}

export function toErrorResponse(jobId: number, error: unknown): WorkerResponse {
  if (error instanceof FirmwareError || (error instanceof Error && error.name === 'FirmwareError')) {
    return { type: 'error', jobId, code: (error as FirmwareError).code, message: error.message };
  }
  const message = error instanceof Error ? error.message : String(error);
  const memory = error instanceof RangeError || /memory|allocation/i.test(message);
  return {
    type: 'error', jobId, code: memory ? 'out-of-memory' : 'internal',
    message: memory ? 'The browser did not have enough memory for this file. Close other tabs and try again.' : `The analysis stopped because of a fault in the app: ${message}`,
  };
}

/** Message handling of the worker, separate from the worker scope so it can be tested. */
export async function handleRequest(request: WorkerRequest, analyse: AnalyseFn, post: (response: WorkerResponse, transfer: Transferable[]) => void): Promise<void> {
  if (request?.type !== 'analyse') return;
  try {
    const answer = await analyse(request, (r) => post(r, []));
    post(answer, answer.type === 'result' ? compactResult(answer.result) : []);
  } catch (error) {
    post(toErrorResponse(request.jobId, error), []);
  }
}
