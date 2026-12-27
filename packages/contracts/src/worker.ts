import type { FirmwareModel, RejectFamilyAlias } from './worker-types.ts';
import type { FirmwareNode } from './unpack.ts';

export type { RejectFamilyAlias } from './worker-types.ts';

/** App → analysis worker. The worker is terminated after each job or after `limits.maxMillis`. */
export type WorkerRequest = {
  type: 'analyse';
  jobId: number;
  fileName: string;
  bytes: ArrayBuffer;
  /** Set after the user picked one entry of a ZIP. */
  zipEntry?: string;
};

export type AnalysisStage =
  | 'detect' | 'unpack' | 'identify' | 'forms' | 'menus' | 'defaults' | 'resources' | 'done';

export type WorkerResponse =
  | { type: 'progress'; jobId: number; stage: AnalysisStage; detail?: string }
  | { type: 'choose'; jobId: number; candidates: { path: string; size: number; score: number }[] }
  | { type: 'rejected'; jobId: number; family: RejectFamilyAlias; title: string; explanation: string }
  | { type: 'result'; jobId: number; result: AnalysisResult }
  | { type: 'error'; jobId: number; code: string; message: string };

/** Structured-cloneable. */
export interface AnalysisResult {
  model: FirmwareModel;
  tree: FirmwareNode[];
  /** Values that can identify a machine; hidden by default and left out of exports. */
  privateData: { kind: 'serial' | 'uuid' | 'mac' | 'windows-key' | 'asset'; label: string; value: string }[];
  timings: Partial<Record<AnalysisStage, number>>;
}
