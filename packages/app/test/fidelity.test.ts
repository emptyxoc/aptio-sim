import type { Fidelity, FirmwareIdentity } from '@aptio/contracts';
import { describe, expect, it } from 'vitest';
import { allPacks, choosePack } from '../src/adapters/packs.ts';
import { reportJson } from '../src/report/export.ts';
import { FIDELITY, fidelityOf } from '../src/report/fidelity.ts';
import { demoResult, fakePack } from './helpers.ts';

const board = (value: string | null): Pick<FirmwareIdentity, 'board'> => ({ board: { value, confidence: 'high', source: '', origin: { tag: 'extracted' } } });
const info = { family: 'fam' };

describe('fidelity label', () => {
  it('never says "Family match" or "Verified" for an unfinished pack', () => {
    for (const family of ['fam', 'other', 'ami-text', 'unknown']) for (const verifiedBoards of [[], ['Board A']]) {
      const label = fidelityOf(fakePack({ family: 'fam', finished: false, verifiedBoards }), { family }, board('Board A'));
      expect(['unfinished', 'fallback']).toContain(label);
    }
  });

  it('holds for every pack of the app and every family that exists', () => {
    const families = ['unknown', 'asus-z890', 'gigabyte-uc2', ...allPacks().map((p) => p.family)];
    for (const pack of allPacks()) for (const family of families) for (const name of [null, 'X', ...pack.verifiedBoards]) {
      const label = fidelityOf(pack, { family }, board(name));
      if (!pack.finished) expect(['unfinished', 'fallback'], `${pack.id} for ${family}`).toContain(label);
      if (pack.family !== family) expect(label, `${pack.id} for ${family}`).toBe('fallback');
    }
  });

  it('follows plan 4.5 for finished packs', () => {
    const pack = fakePack({ family: 'fam', finished: true, verifiedBoards: ['Board A'] });
    expect(fidelityOf(pack, info, board('BOARD A'))).toBe('verified');
    expect(fidelityOf(pack, info, board('Board B'))).toBe('family');
    expect(fidelityOf(pack, info, board(null))).toBe('family');
    expect(fidelityOf(pack, { family: 'other' }, board('Board A'))).toBe('fallback');
  });

  it('calls the stock look a fallback, except on a stock AMI board', () => {
    const stock = fakePack({ family: 'ami-text', finished: false });
    expect(fidelityOf(stock, { family: 'asus-uefi-2014' }, board('X'))).toBe('fallback');
    expect(fidelityOf(stock, { family: 'ami-text' }, board('X'))).toBe('unfinished');
  });

  it.each(['family', 'verified'] as Fidelity[])('does not trust "%s" from the analysis, also not in the export', (claimed) => {
    const result = demoResult();
    result.model.interface = { ...result.model.interface, family: 'a-family-without-a-pack', fidelity: claimed };
    const pack = choosePack(result.model, null);
    expect(fidelityOf(pack, result.model.interface, result.model.identity)).toBe('fallback');
    const parsed = JSON.parse(reportJson({ name: 'a', size: 1 }, result, {}, { version: '1', now: new Date(0) }));
    expect(parsed.interface.fidelity).toBe('fallback');
    expect(parsed.interface.shownWith).toBe(pack.id);
  });

  it('has a text for every label', () => {
    for (const { label, meaning } of Object.values(FIDELITY)) expect(label.length * meaning.length).toBeGreaterThan(0);
  });
});
