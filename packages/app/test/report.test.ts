import type { AnalysisResult } from '@aptio/contracts';
import { describe, expect, it } from 'vitest';
import { buildContents, entryDetails, visibleRows } from '../src/report/contents.ts';
import { errorReportJson, reportJson, safeFileName } from '../src/report/export.ts';
import { applyOverrides, boardName, identityRows, languageLabel, preferredLanguage } from '../src/report/identity.ts';
import { scrubber } from '../src/report/private.ts';
import { demoResult } from './helpers.ts';

const app = { version: '1.2.3', now: new Date('2026-01-01T00:00:00Z') };
const file = { name: 'BOARD.CAP', size: 5 };

function withPrivate(): AnalysisResult {
  const result = demoResult();
  result.privateData = [
    { kind: 'mac', label: 'LAN MAC', value: 'A1:B2:C3:D4:E5:0F' }, { kind: 'uuid', label: 'UUID', value: '12345678-1234-1234-1234-123456789ABC' },
    { kind: 'serial', label: 'Serial', value: 'M7I-SERIAL-99' }, { kind: 'windows-key', label: 'Key', value: 'ABCDE-FGHIJ-KLMNO-PQRST-UVWXY' },
  ];
  result.model.warnings = [{ code: 'x', severity: 'info', message: 'Serial m7i-serial-99, MAC a1b2c3d4e50f and A1-B2-C3-D4-E5-0F, key ABCDE-FGHIJ-KLMNO-PQRST-UVWXY' }];
  result.tree = [{ id: 0, parentId: null, type: 'file', text: '12345678123412341234123456789abc', offset: 0, headerSize: 0, bodySize: 1, compressed: false }];
  return result;
}
const SECRETS = /M7I-SERIAL|A1B2C3D4E50F|A1[:-]B2|12345678-?1234|ABCDE-FGHIJ/i;

describe('exports', () => {
  it('leave out private values in every spelling', () => {
    const json = reportJson(file, withPrivate(), {}, app);
    expect(json).not.toMatch(SECRETS);
    expect(JSON.parse(json)).toMatchObject({ format: 'aptio-sim-report', note: expect.stringContaining('4 values') });
  });

  it('contain sizes instead of binary data', () => {
    const result = demoResult();
    result.model.varStores = [{ id: 'v', kind: 'buffer', name: 'Setup', guid: 'G', size: 3, defaults: { standard: new Uint8Array([1, 2, 3]), source: 's' } }];
    const parsed = JSON.parse(reportJson(file, result, {}, app));
    expect(parsed.varStores[0].defaults.standard).toEqual({ bytes: 3 });
    expect(parsed.formSets.length).toBe(result.model.formSets.length);
  });

  it('mark values the user entered', () => {
    const parsed = JSON.parse(reportJson(file, demoResult(), { board: 'MINE' }, app));
    expect(parsed.identity.find((r: { id: string }) => r.id === 'board')).toMatchObject({ value: 'MINE', enteredByUser: true });
  });

  it('error report holds no file name, hash, texts or private values', () => {
    const result = withPrivate();
    const json = errorReportJson({ step: 'report', file, result, stored: false }, [{ at: 'now', code: 'c', message: 'fault with M7I-SERIAL-99' }], app, { userAgent: 'UA', screen: '1x1', storage: true });
    expect(json).not.toMatch(SECRETS);
    expect(json).not.toContain('BOARD');
    expect(json).not.toContain(result.model.sha256);
    expect(JSON.parse(json)).toMatchObject({ step: 'report', file: { extension: '.CAP' }, analysis: { warnings: { x: 1 }, privateValuesFound: 4 } });
  });

  it('scrubber keeps text when nothing is private and ignores very short values', () => {
    expect(scrubber([])('abc')).toBe('abc');
    expect(scrubber([{ kind: 'asset', label: '', value: '1' }])('offset 0x10')).toBe('offset 0x10');
  });
});

describe('identity', () => {
  it('shows missing values as missing and marks corrections', () => {
    const { model } = demoResult();
    model.identity.board = { value: null, confidence: 'low', source: '', origin: { tag: 'inferred' } };
    const row = (o: Record<string, string>) => identityRows(model.identity, o).find((r) => r.id === 'board')!;
    expect(row({})).toMatchObject({ value: null, overridden: false });
    expect(row({ board: 'X' })).toMatchObject({ value: 'X', overridden: true, found: null, source: 'Entered by you' });
  });

  it('applies corrections to a copy', () => {
    const { model } = demoResult();
    const before = structuredClone(model.identity);
    const changed = applyOverrides(model, { board: 'X', cpuFamilies: 'A, B', nonsense: 'y' });
    expect(changed.identity.board).toMatchObject({ value: 'X', origin: { rule: 'user-override' } });
    expect(changed.identity.cpuFamilies.value).toEqual(['A', 'B']);
    expect(model.identity).toEqual(before);
    expect(applyOverrides(model, {})).toBe(model);
    expect(boardName({ ...demoResult(), model }, { board: 'X', manufacturer: 'Maker' })).toBe('Maker X');
  });

  it('names languages and prefers English', () => {
    expect(preferredLanguage(['de-DE', 'en-US', 'x-UEFI'])).toBe('en-US');
    expect(preferredLanguage(['x-UEFI', 'fr-FR'])).toBe('fr-FR');
    expect(languageLabel('x-UEFI')).toContain('internal');
    expect(languageLabel('bad code!')).toBe('bad code!');
  });
});

describe('contents tree', () => {
  const result = demoResult();
  result.tree = [
    { id: 0, parentId: null, type: 'volume', guid: 'VOL', offset: 0x100, headerSize: 1, bodySize: 2, compressed: false },
    { id: 1, parentId: 0, type: 'file', name: 'SetupTestNode', offset: null, headerSize: 1, bodySize: 2, compressed: true },
    { id: 2, parentId: 99, type: 'section', offset: 5, headerSize: 0, bodySize: 0, compressed: false },
  ];
  const entries = buildContents(result, 'en-US');

  it('holds every form set, form, item and firmware part once', () => {
    const { formSets } = result.model;
    const count = (kind: string): number => entries.filter((e) => e.kind === kind).length;
    expect(count('formset')).toBe(formSets.length);
    expect(count('form')).toBe(formSets.flatMap((f) => f.forms).length);
    expect(count('item')).toBe(formSets.flatMap((f) => f.forms.flatMap((x) => x.items)).length);
    expect(count('node')).toBe(3);
  });

  it('shows only open branches', () => {
    expect(visibleRows(entries, new Set(), '').map((i) => entries[i]!.kind)).toEqual(['group', 'group']);
    expect(visibleRows(entries, new Set([0]), '')).toHaveLength(2 + result.model.formSets.length);
  });

  it('finds by name and offset, with everything above the match', () => {
    const rows = visibleRows(entries, new Set(), 'setuptestnode').map((i) => entries[i]!.label);
    expect(rows).toEqual(['Firmware structure', 'VOL', 'SetupTestNode']);
    expect(visibleRows(entries, new Set(), '0x100').map((i) => entries[i]!.label)).toContain('VOL');
    expect(visibleRows(entries, new Set(), 'no such thing')).toEqual([]);
  });

  it('says what an offset is relative to, and survives an unknown parent', () => {
    const details = (label: string) => Object.fromEntries(entryDetails(entries.find((e) => e.label === label)!));
    expect(details('VOL').Offset).toBe('0x100 in the image');
    expect(details('SetupTestNode').Offset).toBe('inside compressed data');
    expect(entries.find((e) => e.label === 'section')).toMatchObject({ depth: 1 });
  });
});

it('makes safe file names', () => {
  expect(safeFileName('a/b\\ROG MAXIMUS: "X"')).toBe('a-b-ROG-MAXIMUS-X');
  expect(safeFileName('???')).toBe('aptio-sim');
});
