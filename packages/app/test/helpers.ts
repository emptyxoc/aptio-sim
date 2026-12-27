import type { AnalysisResult, FirmwareModel, InterfacePack } from '@aptio/contracts';
import { buildDemoModel } from '@aptio/form-engine';
import type { WorkerLike } from '../src/worker/client.ts';

/** Worker stand-in: tests push the messages. */
export class FakeWorker implements WorkerLike {
  onmessage: ((event: MessageEvent) => void) | null = null;
  onerror: ((event: ErrorEvent) => void) | null = null;
  onmessageerror: ((event: MessageEvent) => void) | null = null;
  terminated = 0;
  sent: unknown[] = [];
  postMessage(message: unknown): void { this.sent.push(message); }
  terminate(): void { this.terminated++; }
  answer(data: unknown): void { this.onmessage?.({ data } as MessageEvent); }
}

export const file = (size = 1000, name = 'BOARD.1E0'): { name: string; size: number; arrayBuffer(): Promise<ArrayBuffer> } => ({
  name, size, arrayBuffer: async () => new ArrayBuffer(size),
});

export function demoResult(patch: Partial<FirmwareModel> = {}): AnalysisResult {
  return { model: { ...buildDemoModel(), ...patch }, tree: [], privateData: [], timings: {} };
}

export function fakePack(patch: Partial<InterfacePack> = {}): InterfacePack {
  return {
    id: 'fake', family: 'fake', label: 'Fake', sizes: [{ width: 800, height: 600 }], match: () => 1, finished: false, verifiedBoards: [], keyBar: [],
    createView: () => { throw new Error('not drawn in tests'); }, ...patch,
  };
}

export const settle = async (): Promise<void> => { for (let i = 0; i < 20; i++) await new Promise((r) => setTimeout(r, 0)); };
