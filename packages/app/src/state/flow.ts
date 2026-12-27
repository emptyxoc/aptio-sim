import type { AnalysisResult, AnalysisStage, RejectFamily } from '@aptio/contracts';

export interface FileInfo { name: string; size: number }
export interface ZipCandidate { path: string; size: number; score: number }

export type WorkStage = 'read' | AnalysisStage;
export const WORK_STAGES: { id: WorkStage; label: string }[] = [
  { id: 'read', label: 'Read the file' },
  { id: 'detect', label: 'Look at the container' },
  { id: 'unpack', label: 'Unpack volumes and modules' },
  { id: 'identify', label: 'Identify board and firmware' },
  { id: 'forms', label: 'Read forms and strings' },
  { id: 'menus', label: 'Read the AMI menu data' },
  { id: 'defaults', label: 'Look up default values' },
  { id: 'resources', label: 'Collect pictures, fonts and colours' },
];

/** Where the user is. One value, so impossible combinations cannot occur. */
export type Flow =
  | { step: 'start' }
  | { step: 'working'; jobId: number; file: FileInfo; stage: WorkStage; detail?: string; startedAt: number; reached: WorkStage[] }
  | { step: 'choose'; jobId: number; file: FileInfo; candidates: ZipCandidate[] }
  | { step: 'rejected'; file: FileInfo; family: RejectFamily; title: string; explanation: string }
  | { step: 'failed'; file: FileInfo; code: string; message: string }
  | { step: 'report'; file: FileInfo; result: AnalysisResult; stored: boolean }
  | { step: 'simulator'; file: FileInfo; result: AnalysisResult; stored: boolean };

export type FlowEvent =
  | { type: 'open'; jobId: number; file: FileInfo; now: number }
  | { type: 'progress'; jobId: number; stage: WorkStage; detail?: string }
  | { type: 'choose'; jobId: number; candidates: ZipCandidate[] }
  | { type: 'rejected'; jobId: number; family: RejectFamily; title: string; explanation: string }
  | { type: 'failed'; jobId: number; code: string; message: string }
  | { type: 'result'; jobId: number; result: AnalysisResult }
  | { type: 'openStored'; file: FileInfo; result: AnalysisResult }
  | { type: 'launch' }
  | { type: 'showReport' }
  | { type: 'close' };

const ORDER = WORK_STAGES.map((s) => s.id);

export function flowReducer(state: Flow, event: FlowEvent): Flow {
  switch (event.type) {
    case 'open':
      return { step: 'working', jobId: event.jobId, file: event.file, stage: 'read', startedAt: event.now, reached: ['read'] };
    case 'openStored':
      return { step: 'report', file: event.file, result: event.result, stored: true };
    case 'close':
      return { step: 'start' };
    case 'launch':
      // Levels 0 and 1 have nothing to simulate (rule R2).
      return state.step === 'report' && state.result.model.level >= 2 ? { ...state, step: 'simulator' } : state;
    case 'showReport':
      return state.step === 'simulator' ? { ...state, step: 'report' } : state;
    case 'progress':
    case 'choose':
    case 'rejected':
    case 'failed':
    case 'result':
      break;
  }
  // Messages of a cancelled or replaced job are ignored.
  if (state.step !== 'working' || state.jobId !== event.jobId) return state;
  const { file, jobId } = state;
  switch (event.type) {
    case 'progress': {
      if (event.stage === 'done') return state;
      // Stages may be skipped but never run backwards on screen.
      const forward = ORDER.indexOf(event.stage) >= ORDER.indexOf(state.stage);
      if (!forward) return state;
      return {
        ...state, stage: event.stage, detail: event.detail,
        reached: state.reached.includes(event.stage) ? state.reached : [...state.reached, event.stage],
      };
    }
    case 'choose': return { step: 'choose', jobId, file, candidates: event.candidates };
    case 'rejected': return { step: 'rejected', file, family: event.family, title: event.title, explanation: event.explanation };
    case 'failed': return { step: 'failed', file, code: event.code, message: event.message };
    case 'result': return { step: 'report', file, result: event.result, stored: false };
  }
}
