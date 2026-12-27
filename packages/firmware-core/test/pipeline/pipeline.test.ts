import { describe, expect, it } from 'vitest';
import { EMPTY_RESOURCES, FirmwareError } from '@aptio/contracts';
import type { FirmwareModule, UnpackEngine, WorkerResponse } from '@aptio/contracts';
import { analyse, analyseRequest } from '../../src/index.ts';
import type { AnalyseDeps } from '../../src/index.ts';
import { firmwareId, noise, volume, zip } from '../containers/builder.ts';

const mod = (guid: string, data: Uint8Array = new Uint8Array(0)): FirmwareModule => ({
  id: `${guid}#0`, guid, fileType: 'driver', volumeIndex: 0, imageOffset: null, sections: [{ kind: 'raw', data }],
});
const APTIO = [mod('B1DA0ADF-4F77-4070-A88E-BFFE1C60529A'), mod('3FD1D3A2-99F7-420B-BC69-8BB1D492A332', firmwareId())];

function fake(modules: FirmwareModule[] | Error, extra: Partial<AnalyseDeps> = {}): AnalyseDeps & { disposed: () => number } {
  let disposed = 0;
  const engine: UnpackEngine = {
    unpack() {
      if (modules instanceof Error) throw modules;
      return { nodes: [], messages: ['one'], report: '', header: () => new Uint8Array(0), body: () => new Uint8Array(0), dispose: () => { disposed++; } };
    },
  };
  return { engine, toModules: () => modules as FirmwareModule[], extractResources: () => structuredClone(EMPTY_RESOURCES), disposed: () => disposed, ...extra };
}
const input = { fileName: 'a.rom', bytes: volume(0x40000) };

describe('analyse', () => {
  it('gives level 1 with a reason when there are no forms', async () => {
    const deps = fake(APTIO);
    const stages: string[] = [];
    const r = await analyse(input, deps, (s) => stages.push(s));
    if ('status' in r) throw new Error('no result');
    expect(r.model).toMatchObject({ schemaVersion: 1, level: 1, fileName: 'a.rom', identity: { coreVersion: { value: '5.41' } }, interface: { family: 'ami-text' } });
    expect(r.model.warnings.some((w) => w.code === 'level')).toBe(true);
    expect(stages).toEqual(['detect', 'unpack', 'identify', 'forms', 'menus', 'defaults', 'resources', 'done']);
    expect(deps.disposed()).toBe(1);
  });
  it('goes on when one step fails', async () => {
    const r = await analyse(input, fake(APTIO, { extractResources: () => { throw new Error('broken pack'); } }));
    if ('status' in r) throw new Error('no result');
    expect(r.model.resources.pictures).toEqual([]);
    expect(r.model.warnings.find((w) => w.code === 'resources-failed')?.message).toContain('broken pack');
  });
  it('explains what it cannot open', async () => {
    const family = async (deps: AnalyseDeps, bytes = input.bytes): Promise<string> => {
      const r = await analyse({ fileName: 'x', bytes }, deps);
      return 'status' in r ? (r.status === 'reject' ? r.family : r.status) : 'result';
    };
    expect(await family(fake([mod('11111111-2222-3333-4444-555555555555')]), volume(0x40000, false))).toBe('apple-or-other-uefi');
    expect(await family(fake([]))).toBe('damaged');
    expect(await family(fake(new FirmwareError('timeout', 'Too slow.')))).toBe('too-large');
    expect(await family(fake(new FirmwareError('parser-stopped', 'Stopped.')))).toBe('damaged');
    expect(await family(fake(APTIO), noise(0x40000))).toBe('encrypted');
  });
  it('speaks the message format of the worker', async () => {
    const messages: WorkerResponse[] = [];
    const ask = (bytes: Uint8Array, zipEntry?: string): Promise<WorkerResponse> => analyseRequest(
      { type: 'analyse', jobId: 5, fileName: 'x', bytes: bytes.slice().buffer, ...(zipEntry ? { zipEntry } : {}) }, fake(APTIO), (m) => messages.push(m));
    const two = zip([{ path: 'a.rom', data: input.bytes }, { path: 'b.rom', data: input.bytes }]);
    expect(await ask(two)).toMatchObject({ type: 'choose', jobId: 5, candidates: [{}, {}] });
    expect(await ask(two, 'b.rom')).toMatchObject({ type: 'result', jobId: 5 });
    expect(await ask(noise(0x40000))).toMatchObject({ type: 'rejected', jobId: 5, family: 'encrypted' });
    expect(messages.every((m) => m.type === 'progress' && m.jobId === 5)).toBe(true);
  });
});
