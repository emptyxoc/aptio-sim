import type { AnalysisResult, HardwareState, Profile } from '@aptio/contracts';
import { deleteDB, openDB, type DBSchema, type IDBPDatabase } from 'idb';

export const DB_NAME = 'aptio-sim';
const DB_VERSION = 1;

export interface Settings {
  theme: 'system' | 'dark' | 'light';
  /** Keep the firmware file itself. Off by default (plan section 3). */
  storeFirmware: boolean;
  /** Keep the parsed result, so a file can be opened again without the file. */
  storeModels: boolean;
  scale: 'fit' | 'integer';
  keyBar: boolean;
}

export const DEFAULT_SETTINGS: Settings = { theme: 'system', storeFirmware: false, storeModels: true, scale: 'fit', keyBar: true };

/** What the start page lists, without loading the large result. */
export interface RecentEntry {
  sha256: string;
  fileName: string;
  size: number;
  board: string | null;
  biosVersion: string | null;
  level: number;
  openedAt: number;
  appVersion: string;
  /** Fingerprint of the analysis code. Entries from before it existed have none. */
  analyser?: string;
  hasFirmware: boolean;
}

export type IdentityOverrides = Record<string, string>;

export interface StoredProfile { id: number; sha256: string; name: string; savedAt: number; profile: Profile }

/** Choices per firmware file. */
export interface BoardState {
  overrides: IdentityOverrides;
  packId: string | null;
  variantId: string | null;
  language: string | null;
  /** Set only after the user changed the hardware. */
  hardware: HardwareState | null;
}

export const EMPTY_BOARD: BoardState = { overrides: {}, packId: null, variantId: null, language: null, hardware: null };

interface Schema extends DBSchema {
  settings: { key: string; value: unknown };
  recent: { key: string; value: RecentEntry };
  models: { key: string; value: AnalysisResult };
  firmware: { key: string; value: Blob };
  variables: { key: string; value: Record<string, Uint8Array> };
  boards: { key: string; value: BoardState };
  profiles: { key: number; value: Omit<StoredProfile, 'id'> & { id?: number }; indexes: { sha256: string } };
}

export interface AppStorage {
  /** False when the browser refused storage: everything works, nothing is kept. */
  readonly persistent: boolean;
  settings(): Promise<Settings>;
  saveSettings(settings: Settings): Promise<void>;
  recent(): Promise<RecentEntry[]>;
  saveResult(entry: RecentEntry, result: AnalysisResult, firmware: Blob | null): Promise<void>;
  loadResult(sha256: string): Promise<AnalysisResult | null>;
  /** The firmware file itself, if the user chose to keep it. */
  loadFirmware(sha256: string): Promise<Blob | null>;
  removeResult(sha256: string): Promise<void>;
  variables(sha256: string): Promise<Record<string, Uint8Array> | null>;
  saveVariables(sha256: string, stores: Record<string, Uint8Array>): Promise<void>;
  board(sha256: string): Promise<BoardState>;
  saveBoard(sha256: string, state: BoardState): Promise<void>;
  profiles(sha256: string): Promise<StoredProfile[]>;
  saveProfile(sha256: string, profile: Profile, now: number): Promise<void>;
  removeProfile(id: number): Promise<void>;
  deleteAll(): Promise<void>;
}

const upgrade = (db: IDBPDatabase<Schema>): void => {
  db.createObjectStore('settings');
  db.createObjectStore('recent', { keyPath: 'sha256' });
  db.createObjectStore('models');
  db.createObjectStore('firmware');
  db.createObjectStore('variables');
  db.createObjectStore('boards');
  db.createObjectStore('profiles', { keyPath: 'id', autoIncrement: true }).createIndex('sha256', 'sha256');
};

/** Values that can identify a machine are never stored. */
export function withoutPrivateData(result: AnalysisResult): AnalysisResult {
  return result.privateData.length === 0 ? result : { ...result, privateData: [] };
}

export async function openStorage(name = DB_NAME): Promise<AppStorage> {
  const connect = async (repair = true): Promise<IDBPDatabase<Schema>> => {
    const opened = await openDB<Schema>(name, DB_VERSION, {
      upgrade,
      // Another tab wants to delete or upgrade: let it.
      blocking: (_current, _blocked, event) => (event.target as IDBDatabase).close(),
    });
    // A database of this version without its stores never gets them, and every access would fail.
    if (opened.objectStoreNames.contains('profiles') || !repair) return opened;
    opened.close();
    await deleteDB(name);
    return connect(false);
  };
  let db = connect();
  await db;

  return {
    persistent: true,
    async settings() {
      const stored = await (await db).get('settings', 'app') as Partial<Settings> | undefined;
      return { ...DEFAULT_SETTINGS, ...stored };
    },
    async saveSettings(settings) { await (await db).put('settings', settings, 'app'); },
    async recent() {
      return (await (await db).getAll('recent')).sort((a, b) => b.openedAt - a.openedAt);
    },
    async saveResult(entry, result, firmware) {
      const tx = (await db).transaction(['recent', 'models', 'firmware'], 'readwrite');
      await Promise.all([
        tx.objectStore('recent').put({ ...entry, hasFirmware: firmware !== null }),
        tx.objectStore('models').put(withoutPrivateData(result), entry.sha256),
        firmware ? tx.objectStore('firmware').put(firmware, entry.sha256) : tx.objectStore('firmware').delete(entry.sha256),
        tx.done,
      ]);
    },
    async loadResult(sha256) {
      const result = await (await db).get('models', sha256);
      return result && result.model.schemaVersion === 1 ? result : null;
    },
    async loadFirmware(sha256) { return (await (await db).get('firmware', sha256)) ?? null; },
    async removeResult(sha256) {
      const tx = (await db).transaction(['recent', 'models', 'firmware', 'variables', 'boards', 'profiles'], 'readwrite');
      const keys = await tx.objectStore('profiles').index('sha256').getAllKeys(sha256);
      await Promise.all([
        ...(['recent', 'models', 'firmware', 'variables', 'boards'] as const).map((s) => tx.objectStore(s).delete(sha256)),
        ...keys.map((k) => tx.objectStore('profiles').delete(k)),
        tx.done,
      ]);
    },
    async variables(sha256) { return (await (await db).get('variables', sha256)) ?? null; },
    async saveVariables(sha256, stores) { await (await db).put('variables', stores, sha256); },
    async board(sha256) { return { ...EMPTY_BOARD, ...(await (await db).get('boards', sha256)) }; },
    async saveBoard(sha256, state) { await (await db).put('boards', state, sha256); },
    async profiles(sha256) {
      const rows = await (await db).getAllFromIndex('profiles', 'sha256', sha256);
      return (rows as StoredProfile[]).sort((a, b) => a.name.localeCompare(b.name));
    },
    async saveProfile(sha256, profile, now) {
      const tx = (await db).transaction('profiles', 'readwrite');
      const same = (await tx.store.index('sha256').getAll(sha256)).find((p) => p.name === profile.name);
      await Promise.all([
        tx.store.put({ ...(same?.id === undefined ? {} : { id: same.id }), sha256, name: profile.name, savedAt: now, profile }),
        tx.done,
      ]);
    },
    async removeProfile(id) { await (await db).delete('profiles', id); },
    async deleteAll() {
      (await db).close();
      await deleteDB(name);
      db = connect();
      await db;
    },
  };
}

/** Used when IndexedDB is not available, for example in some private windows. */
export function memoryStorage(): AppStorage {
  let settings = DEFAULT_SETTINGS;
  let recent = new Map<string, RecentEntry>();
  let models = new Map<string, AnalysisResult>();
  let variables = new Map<string, Record<string, Uint8Array>>();
  let boards = new Map<string, BoardState>();
  let profiles: StoredProfile[] = [];
  let nextId = 1;
  return {
    persistent: false,
    async settings() { return settings; },
    async saveSettings(s) { settings = s; },
    async recent() { return [...recent.values()].sort((a, b) => b.openedAt - a.openedAt); },
    async saveResult(entry, result) {
      recent.set(entry.sha256, { ...entry, hasFirmware: false });
      models.set(entry.sha256, withoutPrivateData(result));
    },
    async loadResult(sha) { return models.get(sha) ?? null; },
    async loadFirmware() { return null; },
    async removeResult(sha) {
      for (const m of [recent, models, variables, boards]) m.delete(sha);
      profiles = profiles.filter((p) => p.sha256 !== sha);
    },
    async variables(sha) { return variables.get(sha) ?? null; },
    async saveVariables(sha, stores) { variables.set(sha, stores); },
    async board(sha) { return { ...EMPTY_BOARD, ...boards.get(sha) }; },
    async saveBoard(sha, state) { boards.set(sha, state); },
    async profiles(sha) { return profiles.filter((p) => p.sha256 === sha).sort((a, b) => a.name.localeCompare(b.name)); },
    async saveProfile(sha, profile, now) {
      const same = profiles.find((p) => p.sha256 === sha && p.name === profile.name);
      profiles = profiles.filter((p) => p !== same);
      profiles.push({ id: same?.id ?? nextId++, sha256: sha, name: profile.name, savedAt: now, profile });
    },
    async removeProfile(id) { profiles = profiles.filter((p) => p.id !== id); },
    async deleteAll() {
      settings = DEFAULT_SETTINGS;
      recent = new Map(); models = new Map(); variables = new Map(); boards = new Map(); profiles = [];
    },
  };
}
