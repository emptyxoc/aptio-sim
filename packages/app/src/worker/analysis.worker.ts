import type { WorkerRequest } from '@aptio/contracts';
import { analyseRequest } from '../adapters/analysis.ts';
import { handleRequest } from './handler.ts';

const scope = self as unknown as DedicatedWorkerGlobalScope;

scope.onmessage = (event: MessageEvent<WorkerRequest>): void => {
  void handleRequest(event.data, analyseRequest, (response, transfer) => scope.postMessage(response, transfer));
};
