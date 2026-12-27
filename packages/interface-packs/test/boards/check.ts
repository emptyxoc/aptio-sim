import { loadCanvasKit } from '@aptio/renderer';
import { beforeAll, describe, expect, it } from 'vitest';
import { hasImage } from '../asus/drive.ts';
import { look } from './look.ts';

/** What a board shows after it was opened: pack, tabs as on screen, and the version line where the pack draws one. */
export type Board = readonly [id: string, pack: string, tabs: string, version?: string];

/** One board per maker and generation. A board without its file is skipped. */
export function checkBoards(boards: readonly Board[]): void {
  let ck: unknown;
  beforeAll(async () => { ck = await loadCanvasKit(); });
  for (const [id, pack, tabs, version] of boards) {
    describe.skipIf(!hasImage(id))(id, () => {
      it('opens in its own design, with its own tabs', async () => {
        const got = await look(id, ck);
        expect([got.pack, got.tabs]).toEqual([pack, tabs]);
        if (version !== undefined) expect(got.version).toContain(version);
        expect(got.rows.filter((r) => /%[dscxu]|\[;?\d*;\d+;?m/.test(r))).toEqual([]);
      }, 60_000);
    });
  }
}
