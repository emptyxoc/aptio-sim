import { existsSync, readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { FirmwareError } from '@aptio/contracts';
import { hasFixture, loadFixture, UNPACKED_ROOT } from '@aptio/test-corpus';
import { createIfrTextExtractor } from '../src/index.ts';

const SETUP = '899407D7-99FE-43D8-9A21-79EC328CAC21';

describe('without forms', () => {
  it('gives nothing for data without packages', async () => {
    const ifr = await createIfrTextExtractor();
    expect(ifr.extract(new Uint8Array(0))).toEqual([]);
    expect(ifr.extract(new Uint8Array(100_000).fill(0x41))).toEqual([]);
  });
});

/** Questions of an independent Python form dump: [kind, question id, offset in the variable]. */
function pythonQuestions(id: string): string[] | null {
  const path = `${UNPACKED_ROOT}/${id}/setup_ifr.json`;
  if (!existsSync(path)) return null;
  const list = JSON.parse(readFileSync(path, 'utf8')) as { k: string; qid: number; off: number }[];
  return list.filter((q) => ['oneof', 'numeric', 'checkbox'].includes(q.k)).map((q) => `${q.k} ${q.qid} ${q.off}`);
}

for (const id of ['M7I_3503', 'P8Z68V-3603', 'GB-Z890-TACHYON-F2']) {
  describe.skipIf(!hasFixture(id))(id, () => {
    // Older boards keep the forms in a freeform section beside the program, newer ones inside the program
    const sections = hasFixture(id) ? loadFixture(id).find((m) => m.guid === SETUP)!.sections : [];
    const data = (sections.find((s) => s.kind === 'freeform') ?? sections.find((s) => s.kind === 'pe32'))?.data ?? new Uint8Array(0);

    it('lists the same questions as the independent form dump', async () => {
      const python = pythonQuestions(id);
      if (!python) return;
      const texts = (await createIfrTextExtractor()).extract(data, { languages: ['en-US'] });
      // One string package per language, so one text per form package
      expect(new Set(texts.map((t) => t.formOffset)).size).toBe(texts.length);
      const mine: string[] = [];
      // Help texts can hold line breaks
      for (const { text } of texts) {
        for (const m of text.matchAll(/^\t*(OneOf|Numeric|CheckBox) Prompt: [\s\S]*?QuestionId: 0x([0-9A-F]+), VarStoreId: 0x[0-9A-F]+, VarOffset: 0x([0-9A-F]+)/gm)) {
          mine.push(`${m[1]!.toLowerCase()} ${parseInt(m[2]!, 16)} ${parseInt(m[3]!, 16)}`);
        }
      }
      expect(mine.length).toBeGreaterThan(300);
      const [a, b] = [new Set(mine), new Set(python)];
      expect([...a].filter((q) => !b.has(q)).slice(0, 10)).toEqual([]);
      expect([...b].filter((q) => !a.has(q)).slice(0, 10)).toEqual([]);
      expect(mine.length).toBe(python.length);
    });

    it('pairs every form package with every string package', async () => {
      const ifr = await createIfrTextExtractor();
      const all = ifr.extract(data);
      const forms = new Set(all.map((t) => t.formOffset)).size;
      const strings = new Set(all.map((t) => t.stringOffset)).size;
      expect(all.length).toBe(forms * strings);
      expect(all.every((t) => t.format === 'uefi')).toBe(true);
    });

    it('keeps its limits', async () => {
      const ifr = await createIfrTextExtractor();
      const code = (options: object): string => {
        try { ifr.extract(data, options); return 'ok'; } catch (e) { return e instanceof FirmwareError ? e.code : String(e); }
      };
      expect(code({ maxMillis: -1 })).toBe('timeout');
      expect(code({ maxTextBytes: 1000 })).toBe('output-limit');
      expect(code({})).toBe('ok');
    });

    it('fails only with a FirmwareError on damaged data', async () => {
      const ifr = await createIfrTextExtractor();
      let x = 7;
      for (let i = 0; i < 6; i++) {
        const copy = data.slice();
        for (let k = 0; k < 2000; k++) {
          x = (Math.imul(x, 1103515245) + 12345) & 0x7fffffff;
          copy[x % copy.length]! ^= 1 << (x >> 28);
        }
        try { ifr.extract(copy, { languages: ['en-US'], maxMillis: 10_000 }); } catch (e) { expect(e).toBeInstanceOf(FirmwareError); }
      }
    });
  });
}
