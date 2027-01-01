import type { FirmwareIdentity, Sourced } from '@aptio/contracts';
import { expect, it } from 'vitest';
import { presetFromIdentity, presetsFor, presetsFromIdentity } from '../src/index.ts';

const s = <T>(value: T | null): Sourced<T> => ({ value, confidence: 'high', origin: { tag: 'extracted' }, source: 'test' });
const identity = {
  manufacturer: s('Gigabyte Technology Co., Ltd.'), board: s('X670E AORUS MASTER'), biosVersion: s('F43'), biosDate: s('2026-12-07'), buildTime: s('2026-12-07 14:15:56'),
  chipset: s('X670E'), cpuFamilies: s(['Granite Ridge', 'Raphael']),
} as unknown as FirmwareIdentity;

it('keeps the board of the file with every system that can be chosen', () => {
  const all = presetsFromIdentity(identity);
  expect(all.length).toBe(presetsFor(identity).length);
  expect(all.length).toBeGreaterThan(1);
  expect(new Set(all.map((p) => `${p.state.board.model} ${p.state.board.biosVersion} ${p.state.board.biosDate}`))).toEqual(new Set(['X670E AORUS MASTER F43 2026-12-07 14:15:56']));
  expect(new Set(all.map((p) => p.id)).size).toBe(all.length);
  expect(all[0]).toEqual(presetFromIdentity(identity));
});
