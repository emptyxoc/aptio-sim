import type { FirmwareModel, HardwareState } from '@aptio/contracts';
import { describe, expect, it } from 'vitest';
import { alternativeValue, amdFamily, findAlternatives, findFamilyBytes } from '../src/alternatives.ts';

const cpu = (c: object): HardwareState => ({ cpu: { manufacturer: 'Intel', model: 'i7-3770K', currentRatio: 35, cpuid: '306A9', ...c } }) as unknown as HardwareState;
const setting = (questionId: number, suppressIf: object[][]): object => ({ kind: 'oneOf', questionId, promptId: 1, storage: { varStoreId: 's/1', offset: 92, width: 1 }, defaults: { standard: 0 }, visibility: { suppressIf, grayOutIf: [] } });
const byte = { kind: 'numeric', questionId: 9, promptId: 2, storage: { varStoreId: 's/2', offset: 4, width: 1 }, visibility: { suppressIf: [], grayOutIf: [] } };
const model = (items: object[]): Pick<FirmwareModel, 'formSets' | 'stringTables'> => ({
  formSets: [{ id: 's', stringTableId: 't', forms: [{ formId: 1, items }] }],
  stringTables: [{ id: 't', languages: { 'en-US': { 1: 'Adjust CPU Ratio', 2: '' } } }],
}) as unknown as Pick<FirmwareModel, 'formSets' | 'stringTables'>;
const unless = (value: number): object[][] => [[{ op: 'questionRef1', questionId: 9 }, { op: 'uint', value }, { op: 'notEqual' }]];

describe('settings that a form holds several times', () => {
  const ratios = model([byte, ...[30, 35, 40, 63].map((v, i) => setting(20 + i, unless(v)))]);
  it('finds the byte that leaves one of them', () => {
    // With 0 all four are hidden, so nothing has to be decided.
    expect(findAlternatives(ratios)).toEqual([]);
    const shown = model([byte, ...[30, 35, 40, 63].map((v, i) => setting(20 + i, [[{ op: 'eqIdValList', questionId: 9, values: [30, 35, 40, 63].filter((x) => x !== v) }]]))]);
    const [a] = findAlternatives(shown);
    expect(a).toEqual({ varStoreId: 's/2', offset: 4, values: [30, 35, 40, 63], ratio: true });
    expect([alternativeValue(a!, cpu({})), alternativeValue(a!, cpu({ model: 'i5-3570' })), alternativeValue(a!, cpu({ model: 'i3', currentRatio: 38 }))]).toEqual([63, 35, 40]);
  });
  it('leaves two settings that always show alone', () => {
    expect(findAlternatives(model([byte, setting(1, []), setting(2, [])]))).toEqual([]);
  });
});

it('knows bytes with the AMD family', () => {
  const m = model([byte, setting(1, [[{ op: 'eqIdVal', questionId: 9, value: 16 }]]), setting(2, [[{ op: 'eqIdVal', questionId: 9, value: 21 }]])]);
  expect(findFamilyBytes(m)).toEqual([{ varStoreId: 's/2', offset: 4 }]);
  expect([amdFamily(cpu({ manufacturer: 'AMD', cpuid: '00600F20' })), amdFamily(cpu({}))]).toEqual([21, null]);
});
