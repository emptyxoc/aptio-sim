import type { FirmwareModel } from '@aptio/contracts';
import { describe, expect, it } from 'vitest';
import { boardTableLines } from '../src/board-tables.ts';
import { makeModel } from './model.ts';
import type { Item } from './model.ts';

const text = (prompt: string, right = ''): Item => ({ kind: 'text', prompt, text: right });
const head = (prompt: string): Item => ({ kind: 'subtitle', prompt });
const page = (title: string, vendor: 'msi' | 'asus' = 'msi'): FirmwareModel => {
  const model = makeModel([{ id: 1, title, items: [
    head('System Information'), text('Product Name :', 'N/A'), text('UUID :', 'N/A'),
    head('Desktop Board Information'), text('Product Name :'), text('N/A'), text('Serial Number :'), text('N/A'),
    head('Chassis Information'), text('Asset Tag :', 'N/A'),
  ] }], { vendor });
  model.identity.boardTables = { value: { 'system.product': 'MS-7E07', 'board.product': 'PRO Z790-A WIFI (MS-7E07)', 'chassis.asset': 'Default string' }, confidence: 'high', origin: { tag: 'extracted' }, source: 'test' };
  return model;
};
const shown = (m: FirmwareModel): unknown[] => { const lines = boardTableLines(m); return m.formSets[0]!.forms[0]!.items.map((i) => lines.get(i.key) ?? null); };

describe('MSI DMI Information', () => {
  it('fills the right column, or the line below the name', () => {
    expect(shown(page('DMI Information'))).toEqual([
      null, { valueText: 'MS-7E07' }, null,
      // The serial number is not in the file, so it stays open.
      null, null, { prompt: 'PRO Z790-A WIFI (MS-7E07)' }, null, null,
      null, { valueText: 'Default string' },
    ]);
  });
  it('touches no other page and no other vendor', () => {
    expect(boardTableLines(page('Main')).size).toBe(0);
    expect(boardTableLines(page('DMI Information', 'asus')).size).toBe(0);
  });
});
