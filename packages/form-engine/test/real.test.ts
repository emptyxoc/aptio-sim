import { existsSync, readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import type { FirmwareModel } from '@aptio/contracts';
import { describe, expect, it } from 'vitest';
import { createSession } from '../src/index.ts';

/** Parsed firmware files of this machine. They are not part of the repository. */
const DIR = join(import.meta.dirname, '../../../extracted-local/models');
const files = existsSync(DIR) ? readdirSync(DIR).filter((f) => f.endsWith('.json')) : [];

function load(file: string): FirmwareModel {
  return JSON.parse(readFileSync(join(DIR, file), 'utf8'), (_key, value: unknown) => {
    const hex = typeof value === 'object' && value !== null ? (value as { $hex?: unknown }).$hex : undefined;
    return typeof hex === 'string' ? new Uint8Array(Buffer.from(hex, 'hex')) : value;
  }) as FirmwareModel;
}

const X870 = 'gb-x870-tachyon-f10.json';
describe.skipIf(!files.includes(X870))('Gigabyte X870 Tachyon', () => {
  it('shows the CBS menu of the processor that the hardware reports', () => {
    const model = load(X870);
    const s = createSession(model);
    const set = model.formSets.find((x) => x.moduleId.startsWith('899407D7-99FE-43D8-9A21-79EC328CAC21'))!;
    const items = set.forms.flatMap((f) => f.items);
    const cpu = items.find((i) => 'questionId' in i && i.questionId === 658)!;
    const place = 'storage' in cpu ? cpu.storage! : null!;
    const menus = (): (string | undefined)[] => set.forms.flatMap((f) => s.page({ formSetId: set.id, formId: f.formId }).rows)
      .filter((r) => r.prompt.trim() === 'AMD CBS' && r.kind === 'ref').map((r) => model.formSets.find((x) => x.id === r.target?.formSetId)?.guid.slice(0, 8));
    expect(menus()).toEqual([]);
    for (const [type, guid] of [[2, 'C03209ED'], [3, 'BFB68FED'], [4, '550DE0A0']] as const) {
      expect(s.setMachineBytes!(place.varStoreId, place.offset, Uint8Array.of(type))).toBe(true);
      expect(new Set(menus())).toEqual(new Set([guid]));
    }
    expect(s.changes()).toEqual([]);
  });
});

describe.skipIf(files.length === 0)('real firmware', () => {
  it.each(files)('%s: every form gives a page, and settings survive a round trip', (file) => {
    const model = load(file);
    const s = createSession(model);
    expect(s.tabs().length).toBeGreaterThan(3);
    expect(s.tabs().every((t) => t.title.trim() !== '')).toBe(true);
    const times: number[] = [];
    let uncertain = 0;
    for (const mode of ['as-shipped', 'show-hidden'] as const) {
      s.viewMode = mode;
      for (const set of model.formSets) {
        for (const form of set.forms) {
          const start = performance.now();
          const view = s.page({ formSetId: set.id, formId: form.formId });
          times.push(performance.now() - start);
          if (mode === 'show-hidden') expect(view.rows.length).toBe(form.items.length);
          else expect(view.rows.every((r) => r.visible)).toBe(true);
          for (const r of view.rows) if (r.uncertain) uncertain++;
        }
      }
    }
    // No image uses an opcode or a question that the engine does not know.
    expect(uncertain).toBe(0);
    times.sort((a, b) => a - b);
    expect(times[Math.floor(times.length * 0.99)]!).toBeLessThan(5);

    s.search('warm up');
    const start = performance.now();
    s.search('voltage');
    expect(performance.now() - start).toBeLessThan(100);

    const keys = model.formSets.flatMap((x) => x.forms.flatMap((f) => f.items)).filter((i) => i.kind === 'oneOf' || i.kind === 'numeric').map((i) => i.key);
    let edits = 0;
    for (let i = 0; i < keys.length; i += 97) if (s.step(keys[i]!, 1).ok) edits++;
    expect(edits).toBeGreaterThan(3);
    const profile = s.exportProfile('x');
    const other = createSession(model);
    const report = other.importProfile(profile);
    // The language belongs to the user, not to a profile, so its row may differ.
    const language = new Set(model.varStores.filter((v) => v.name === 'PlatformLang').map((v) => v.id));
    const languageKeys = new Set(model.formSets.flatMap((x) => x.forms.flatMap((f) => f.items)).filter((i) => 'storage' in i && language.has(i.storage?.varStoreId ?? '')).map((i) => i.key));
    const differing = keys.filter((k) => !languageKeys.has(k) && other.getValue(k) !== s.getValue(k));
    expect(report.unmatched).toEqual([]);
    expect(differing).toEqual([]);
    s.discard();
    expect(s.changes()).toEqual([]);
  });
});
