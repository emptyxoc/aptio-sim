import type { FirmwareModel } from '@aptio/contracts';
import { describe, expect, it } from 'vitest';
import { asrockSteps } from '../src/asrock-steps.ts';

function model(source: string[], marks: number): FirmwareModel {
  const texts = ['Fan Step Up', ...source, 'CPU Fan 1 Setting', ...Array<string>(marks).fill('%s'), 'end'];
  const first = source.length + 3;
  const question = (key: string, from: number): object => ({ kind: 'oneOf', key, promptId: 1, options: Array.from({ length: 10 }, (_x, value) => ({ value, textId: from + value })) });
  return {
    interface: { vendor: 'asrock' }, formSets: [{ id: 's', stringTableId: 't', forms: [{ formId: 1, items: [question('cpu', first), question('case', first + 10)] }] }],
    stringTables: [{ id: 't', languages: { 'en-US': Object.fromEntries(texts.map((t, i) => [i + 1, t])) } }],
  } as unknown as FirmwareModel;
}
const seconds = Array.from({ length: 20 }, (_x, i) => `${i / 2} Sec`);

describe('ASRock fan steps', () => {
  it('gives the CPU fan the first ten texts and the others the next ten', () => {
    const steps = asrockSteps(model(seconds, 20));
    expect([...steps.get('cpu')!.values()]).toEqual(seconds.slice(0, 10));
    expect(steps.get('case')!.get(0)).toBe('5 Sec');
  });
  it('fills nothing when the counts differ', () => {
    expect(asrockSteps(model(seconds.slice(1), 20)).size).toBe(0);
    expect(asrockSteps(model(seconds, 21)).size).toBe(0);
  });
});
