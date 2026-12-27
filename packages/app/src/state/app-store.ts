import type { AnalysisResult } from '@aptio/contracts';
import { createStore, type StoreApi } from 'zustand/vanilla';
import type { LoggedFault } from '../report/export.ts';
import { DEFAULT_SETTINGS, EMPTY_BOARD, type AppStorage, type BoardState, type RecentEntry, type Settings } from '../storage/storage.ts';
import { startJob, type JobInput, type WorkerLike } from '../worker/client.ts';
import { flowReducer, type Flow, type FlowEvent } from './flow.ts';

export type OfflineStatus = 'off' | 'preparing' | 'ready' | 'failed';

export interface AppDeps {
  storage: AppStorage;
  createWorker(): WorkerLike;
  version: string;
  /** Fingerprint of the analysis code; results saved by other code are not reused. */
  analyser: string;
  now(): number;
  maxMillis?: number;
}

export interface AppState {
  flow: Flow;
  settings: Settings;
  recent: RecentEntry[];
  /** Choices for the open firmware file. */
  board: BoardState;
  offline: OfflineStatus;
  faults: LoggedFault[];
  /** Short message for the user, for example after deleting. */
  notice: string | null;
  openFile(file: JobInput & Partial<Blob>, zipEntry?: string): void;
  chooseEntry(path: string): void;
  close(): void;
  openRecent(sha256: string): Promise<void>;
  removeRecent(sha256: string): Promise<void>;
  launch(): void;
  showReport(): void;
  updateBoard(patch: Partial<BoardState>): void;
  setOverride(field: string, value: string | null): void;
  updateSettings(patch: Partial<Settings>): void;
  deleteEverything(): Promise<void>;
  setOffline(status: OfflineStatus): void;
  logFault(code: string, message: string): void;
  notify(message: string | null): void;
}

const MAX_FAULTS = 50;

export async function createAppStore(deps: AppDeps): Promise<StoreApi<AppState>> {
  const { storage } = deps;
  const [settings, recent] = await Promise.all([storage.settings(), storage.recent()]);
  let cancel: (() => void) | null = null;
  let current: (JobInput & Partial<Blob>) | null = null;
  let nextJob = 1;

  return createStore<AppState>()((set, get) => {
    const dispatch = (event: FlowEvent): void => set((s) => ({ flow: flowReducer(s.flow, event) }));
    const logFault = (code: string, message: string): void =>
      set((s) => ({ faults: [...s.faults, { at: new Date(deps.now()).toISOString(), code, message: message.slice(0, 300) }].slice(-MAX_FAULTS) }));
    /** Storage problems never stop the app; they are logged and shown once. */
    const keep = (work: Promise<unknown>): void => {
      work.catch((e: unknown) => {
        logFault('storage', e instanceof Error ? e.message : String(e));
        set({ notice: 'The browser could not store the data. It may be out of space.' });
      });
    };

    const finished = async (jobId: number, result: AnalysisResult): Promise<void> => {
      const { sha256 } = result.model;
      const board = await storage.board(sha256).catch(() => EMPTY_BOARD);
      const flow = get().flow;
      if (flow.step !== 'working' || flow.jobId !== jobId) return;
      const { file } = flow;
      set({ board });
      dispatch({ type: 'result', jobId, result });
      if (!get().settings.storeModels) return;
      const firmware = get().settings.storeFirmware && current instanceof Blob ? current : null;
      keep(storage.saveResult({
        sha256, fileName: file.name, size: file.size, level: result.model.level, openedAt: deps.now(), appVersion: deps.version, analyser: deps.analyser,
        board: result.model.identity.board.value, biosVersion: result.model.identity.biosVersion.value, hasFirmware: false,
      }, result, firmware).then(async () => set({ recent: await storage.recent() })));
    };

    return {
      flow: { step: 'start' }, settings, recent, board: EMPTY_BOARD, offline: 'off', faults: [], notice: null,

      openFile(file, zipEntry) {
        cancel?.();
        current = file;
        const jobId = nextJob++;
        set({ notice: null });
        dispatch({ type: 'open', jobId, file: { name: file.name, size: file.size }, now: deps.now() });
        cancel = startJob(jobId, file, { createWorker: deps.createWorker, maxMillis: deps.maxMillis, zipEntry }, (event) => {
          if (event.type === 'result') { void finished(event.jobId, event.result); return; }
          if (event.type === 'failed') logFault(event.code, event.message);
          dispatch(event);
        });
      },
      chooseEntry(path) { if (current) get().openFile(current, path); },
      close() {
        cancel?.();
        cancel = null;
        current = null;
        dispatch({ type: 'close' });
        set({ board: EMPTY_BOARD });
      },
      async openRecent(sha256) {
        const entry = get().recent.find((r) => r.sha256 === sha256);
        if (entry && entry.analyser !== deps.analyser) {
          const kept = await storage.loadFirmware(sha256);
          if (kept) { get().openFile(new File([kept], entry.fileName)); return; }
          set({ notice: `The app reads BIOS files better than when ${entry.fileName} was opened. Open the file again. Your settings and profiles for it are kept.` });
          return;
        }
        const result = entry ? await storage.loadResult(sha256) : null;
        if (!entry || !result) {
          set({ notice: 'The saved analysis could not be read. Open the firmware file again.' });
          return;
        }
        set({ board: await storage.board(sha256), notice: null });
        dispatch({ type: 'openStored', file: { name: entry.fileName, size: entry.size }, result });
      },
      async removeRecent(sha256) {
        await storage.removeResult(sha256);
        set({ recent: await storage.recent() });
      },
      launch() { dispatch({ type: 'launch' }); },
      showReport() { dispatch({ type: 'showReport' }); },
      updateBoard(patch) {
        const board = { ...get().board, ...patch };
        set({ board });
        const flow = get().flow;
        if ('result' in flow) keep(storage.saveBoard(flow.result.model.sha256, board));
      },
      setOverride(field, value) {
        const overrides = { ...get().board.overrides };
        if (value === null || value.trim() === '') delete overrides[field];
        else overrides[field] = value.trim();
        get().updateBoard({ overrides });
      },
      updateSettings(patch) {
        const next = { ...get().settings, ...patch };
        set({ settings: next });
        keep(storage.saveSettings(next));
      },
      async deleteEverything() {
        get().close();
        await storage.deleteAll();
        set({ settings: DEFAULT_SETTINGS, recent: [], faults: [], notice: 'All stored data was deleted.' });
      },
      setOffline(offline) { set({ offline }); },
      logFault,
      notify(notice) { set({ notice }); },
    };
  });
}
