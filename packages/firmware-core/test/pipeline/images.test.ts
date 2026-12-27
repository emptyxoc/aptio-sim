/** Real files of this machine. Skipped where they are absent. Private values are only counted. */
import { existsSync, readFileSync } from 'node:fs';
import { beforeAll, describe, expect, it } from 'vitest';
import type { UnpackEngine } from '@aptio/contracts';
import { createUnpackEngine } from '@aptio/parser-wasm';
import { LOCAL_IMAGES, SERVER_ZIP } from '@aptio/test-corpus';
import { analyse, detect } from '../../src/index.ts';
import { random } from '../containers/builder.ts';

const path = (id: string): string => LOCAL_IMAGES.find((i) => i.id === id)?.path ?? '';
const read = (file: string): Uint8Array => new Uint8Array(readFileSync(file));
let engine: UnpackEngine;
beforeAll(async () => { engine = await createUnpackEngine(); });

interface Expected { family: string; core: string; tag: string; board: string; version: string; date: string }
/** Core and tag as in docs/census.md; versions and dates as the vendors list them, or as in the file name. */
const EXPECTED: Record<string, Expected> = {
  'gb-x870-tachyon-f10': { family: 'gigabyte-uc2', core: '5.41', tag: '8ARPL322', board: 'X870 AORUS TACHYON ICE', version: 'F10', date: '2026-12-07' },
  'asus-m11-gene-1602': { family: 'asus-z97', core: '5.13', tag: 'A4822', board: 'ROG MAXIMUS XI GENE', version: '1602', date: '2020-06-04' },
  'msi-x870-tomahawk-a94': { family: 'msi-clickx', core: '5.41', tag: '1AYGF41', board: 'MAG X870 TOMAHAWK WIFI (MS-7E51)', version: '1.A94', date: '2026-11-27' },
  'asrock-x870e-taichi-470': { family: 'asrock-current', core: '5.41', tag: 'A3256414', board: 'X870E Taichi', version: '4.70', date: '2026-11-12' },
  'gb-mb10-ds1-f11': { family: 'ami-text', core: '5.11', tag: '0ACFK021', board: 'MB10-DS0', version: 'F11', date: '2019-05-24' },
};

describe('real images', () => {
  for (const [id, want] of Object.entries(EXPECTED)) {
    it.skipIf(!existsSync(path(id)))(id, async () => {
      const r = await analyse({ fileName: id, bytes: read(path(id)) }, engine);
      if ('status' in r) throw new Error(`${id}: ${r.status}`);
      const { identity: i, interface: f, level, rootMenu } = r.model;
      expect({ family: f.family, core: i.coreVersion.value, tag: i.biosTag.value, board: i.board.value, version: i.biosVersion.value, date: i.biosDate.value }).toEqual(want);
      expect(level).toBe(3);
      // Which tabs these are is tested with the AMI menu data.
      expect(rootMenu.length).toBeGreaterThan(0);
      expect(f.fidelity).toBe('family');
      expect(r.privateData.length).toBe(0);
    });
  }

  it.skipIf(!existsSync(path('asus-r3e-1502-legacy')))('AMIBIOS 8 goes to its own reader', () => {
    expect(detect('x', read(path('asus-r3e-1502-legacy')))).toMatchObject({ status: 'ok', containers: [{ kind: 'amibios8' }] });
  });

  it.skipIf(!existsSync(SERVER_ZIP))('a server download offers its three images, none of its DOS tools', async () => {
    const bytes = read(SERVER_ZIP);
    const r = detect('server.zip', bytes);
    expect(r.status === 'choose' && r.candidates.map((c) => c.path).sort()).toEqual(['RBU/image.RBU', 'SPI_UPD/image.bin', 'flashabl.ROM']);
    const chosen = await analyse({ fileName: 'server.zip', bytes, zipEntry: 'SPI_UPD/image.bin' }, engine);
    expect('model' in chosen && [chosen.model.level, chosen.model.interface.family, chosen.model.fileName]).toEqual([3, 'ami-text', 'image.bin']);
  });
});

describe.skipIf(!existsSync(path('gb-mb10-ds1-f11')))('damaged real image', () => {
  const answer = async (bytes: Uint8Array): Promise<string> => {
    const r = await analyse({ fileName: 'x', bytes }, engine);
    return 'status' in r ? r.status : `level ${r.model.level}`;
  };
  it('cut at any place: an answer, never an exception', async () => {
    const full = read(path('gb-mb10-ds1-f11'));
    for (const part of [0.05, 0.3, 0.5, 0.75, 0.99]) expect(await answer(full.subarray(0, full.length * part))).toMatch(/^(reject|level [123])$/);
  });
  it('garbage in it: an answer, never an exception', async () => {
    const full = read(path('gb-mb10-ds1-f11'));
    const next = random(5);
    for (let i = 0; i < 8; i++) {
      const b = full.slice();
      for (let k = 0; k < 10 ** (1 + (i % 4)); k++) b[Math.floor(next() * b.length)] = Math.floor(next() * 256);
      expect(await answer(b)).toMatch(/^(reject|level [123])$/);
    }
  });
});
