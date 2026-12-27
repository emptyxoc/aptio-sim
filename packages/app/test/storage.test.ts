import 'fake-indexeddb/auto';
import type { Profile } from '@aptio/contracts';
import { describe, expect, it } from 'vitest';
import { createAppStore } from '../src/state/app-store.ts';
import { DEFAULT_SETTINGS, EMPTY_BOARD, memoryStorage, openStorage, type AppStorage, type RecentEntry } from '../src/storage/storage.ts';
import { demoResult, FakeWorker, settle } from './helpers.ts';

const entry = (sha256: string, openedAt = 1): RecentEntry => ({ sha256, fileName: 'a.cap', size: 1, board: 'B', biosVersion: '1', level: 3, openedAt, appVersion: '0', hasFirmware: false });
const profile = (name: string): Profile => ({ format: 'aptio-sim-profile', version: 1, name, createdAt: '', firmware: { sha256: 's', board: null, biosVersion: null }, values: [] });
let n = 0;
const fresh = (): Promise<AppStorage> => openStorage(`test-${n++}`);

describe.each([['IndexedDB', fresh], ['memory', async () => memoryStorage()]] as const)('storage in %s', (kind, open) => {
  it('keeps settings, with defaults for new fields', async () => {
    const s = await open();
    expect(await s.settings()).toEqual(DEFAULT_SETTINGS);
    expect(DEFAULT_SETTINGS.storeFirmware).toBe(false);
    await s.saveSettings({ ...DEFAULT_SETTINGS, theme: 'light' });
    expect((await s.settings()).theme).toBe('light');
  });

  it('keeps results without private data, newest first', async () => {
    const s = await open();
    const result = { ...demoResult(), privateData: [{ kind: 'serial' as const, label: 'S', value: 'ABC12345' }] };
    await s.saveResult(entry('a', 1), result, null);
    await s.saveResult(entry('b', 2), result, null);
    expect((await s.recent()).map((r) => r.sha256)).toEqual(['b', 'a']);
    const back = await s.loadResult('a');
    expect(back?.privateData).toEqual([]);
    expect(back?.model.formSets.length).toBe(result.model.formSets.length);
    expect(await s.loadResult('missing')).toBeNull();
  });

  it('keeps variable stores, board choices and profiles per firmware', async () => {
    const s = await open();
    await s.saveVariables('a', { v: new Uint8Array([1, 2]) });
    expect([...(await s.variables('a'))!.v!]).toEqual([1, 2]);
    expect(await s.variables('b')).toBeNull();
    expect(await s.board('a')).toEqual(EMPTY_BOARD);
    await s.saveBoard('a', { ...EMPTY_BOARD, packId: 'x' });
    expect((await s.board('a')).packId).toBe('x');
    await s.saveProfile('a', profile('one'), 1);
    await s.saveProfile('a', profile('one'), 2);
    await s.saveProfile('a', profile('two'), 3);
    await s.saveProfile('b', profile('three'), 4);
    const list = await s.profiles('a');
    expect(list.map((p) => [p.name, p.savedAt])).toEqual([['one', 2], ['two', 3]]);
    await s.removeProfile(list[0]!.id);
    expect(await s.profiles('a')).toHaveLength(1);
  });

  it('removes one firmware completely, and everything with one call', async () => {
    const s = await open();
    for (const sha of ['a', 'b']) {
      await s.saveResult(entry(sha), demoResult(), null);
      await s.saveVariables(sha, {});
      await s.saveBoard(sha, EMPTY_BOARD);
      await s.saveProfile(sha, profile('p'), 1);
    }
    await s.removeResult('a');
    expect(await s.profiles('a')).toHaveLength(0);
    expect(await s.variables('a')).toBeNull();
    expect(await s.profiles('b')).toHaveLength(1);
    await s.saveSettings({ ...DEFAULT_SETTINGS, theme: 'dark' });
    await s.deleteAll();
    expect(await s.recent()).toEqual([]);
    expect(await s.profiles('b')).toEqual([]);
    expect(await s.settings()).toEqual(DEFAULT_SETTINGS);
    await s.saveVariables('c', {});
    expect(await s.variables('c')).toEqual({});
    expect(s.persistent).toBe(kind === 'IndexedDB');
  });
});

describe('app store', () => {
  async function app(settings = DEFAULT_SETTINGS, analyser = 'a1', kept?: AppStorage) {
    const storage = kept ?? await fresh();
    if (!kept) await storage.saveSettings(settings);
    const workers: FakeWorker[] = [];
    const store = await createAppStore({ storage, version: '1', analyser, now: () => 1000, createWorker: () => { const w = new FakeWorker(); workers.push(w); return w; } });
    return { storage, store, workers };
  }
  const firmware = (): File => new File([new Uint8Array(20)], 'BOARD.CAP');

  it('stores the analysis but not the firmware file', async () => {
    const { storage, store, workers } = await app();
    store.getState().openFile(firmware());
    await settle();
    const result = demoResult();
    workers[0]!.answer({ type: 'result', jobId: 1, result });
    await settle();
    expect(store.getState().flow.step).toBe('report');
    const [recent] = await storage.recent();
    expect(recent).toMatchObject({ fileName: 'BOARD.CAP', hasFirmware: false });
    store.getState().close();
    await store.getState().openRecent(result.model.sha256);
    expect(store.getState().flow).toMatchObject({ step: 'report', stored: true });
  });

  it('stores the firmware file only when the user switched it on', async () => {
    const { storage, store, workers } = await app({ ...DEFAULT_SETTINGS, storeFirmware: true });
    store.getState().openFile(firmware());
    await settle();
    workers[0]!.answer({ type: 'result', jobId: 1, result: demoResult() });
    await settle();
    expect((await storage.recent())[0]?.hasFirmware).toBe(true);
  });

  it('does not reuse an analysis made by other analysis code, and keeps settings and profiles', async () => {
    const first = await app();
    first.store.getState().openFile(firmware());
    await settle();
    const result = demoResult();
    const { sha256 } = result.model;
    first.workers[0]!.answer({ type: 'result', jobId: 1, result });
    await settle();
    await first.storage.saveProfile(sha256, profile('mine'), 1);
    await first.storage.saveVariables(sha256, { v: new Uint8Array([7]) });

    const updated = await app(DEFAULT_SETTINGS, 'a2', first.storage);
    await updated.store.getState().openRecent(sha256);
    expect(updated.store.getState().flow.step).toBe('start');
    expect(updated.store.getState().notice).toContain('Open the file again');
    updated.store.getState().openFile(firmware());
    await settle();
    updated.workers[0]!.answer({ type: 'result', jobId: 1, result: demoResult() });
    await settle();
    updated.store.getState().close();
    await updated.store.getState().openRecent(sha256);
    expect(updated.store.getState().flow).toMatchObject({ step: 'report', stored: true });
    expect(await first.storage.profiles(sha256)).toHaveLength(1);
    expect([...(await first.storage.variables(sha256))!.v!]).toEqual([7]);
  });

  it('analyses again by itself when the firmware file was kept', async () => {
    const first = await app({ ...DEFAULT_SETTINGS, storeFirmware: true });
    first.store.getState().openFile(firmware());
    await settle();
    const result = demoResult();
    first.workers[0]!.answer({ type: 'result', jobId: 1, result });
    await settle();
    const updated = await app(DEFAULT_SETTINGS, 'a2', first.storage);
    await updated.store.getState().openRecent(result.model.sha256);
    await settle();
    expect(updated.store.getState().flow).toMatchObject({ step: 'working', file: { name: 'BOARD.CAP', size: 20 } });
    expect(updated.workers).toHaveLength(1);
  });

  it('opens a ZIP entry with a second job and stops the first', async () => {
    const { store, workers } = await app();
    store.getState().openFile(firmware());
    await settle();
    workers[0]!.answer({ type: 'choose', jobId: 1, candidates: [{ path: 'x.rom', size: 1, score: 1 }] });
    expect(store.getState().flow.step).toBe('choose');
    store.getState().chooseEntry('x.rom');
    await settle();
    expect(workers).toHaveLength(2);
    expect(workers[1]!.sent[0]).toMatchObject({ zipEntry: 'x.rom', jobId: 2 });
  });

  it('keeps corrections per firmware and deletes everything', async () => {
    const { storage, store, workers } = await app();
    store.getState().openFile(firmware());
    await settle();
    const result = demoResult();
    workers[0]!.answer({ type: 'result', jobId: 1, result });
    await settle();
    store.getState().setOverride('board', ' MY BOARD ');
    expect(store.getState().board.overrides).toEqual({ board: 'MY BOARD' });
    await settle();
    expect((await storage.board(result.model.sha256)).overrides).toEqual({ board: 'MY BOARD' });
    store.getState().setOverride('board', '');
    expect(store.getState().board.overrides).toEqual({});
    await store.getState().deleteEverything();
    expect(store.getState()).toMatchObject({ flow: { step: 'start' }, recent: [] });
    expect(await storage.recent()).toEqual([]);
  });
});

it('repairs a database that lost its stores, instead of failing for good', async () => {
  await new Promise<void>((resolve) => { const r = indexedDB.open('broken', 1); r.onsuccess = () => { r.result.close(); resolve(); }; });
  const s = await openStorage('broken');
  expect(await s.recent()).toEqual([]);
  await s.saveSettings({ ...DEFAULT_SETTINGS, theme: 'dark' });
  expect((await (await openStorage('broken')).settings()).theme).toBe('dark');
});
