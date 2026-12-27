import { describe, expect, it } from 'vitest';
import { parseFormSets } from '../../src/forms/index.ts';
import { discoverPackages, newBudget } from '../../src/forms/packages.ts';
import { OTHER_GUID, VAR_GUID, dw, form, formPackage, formSet, moduleOf, noise, op, packageList, peWithHii, pkg, strings, ucs2, w } from './builder.ts';
import type { Bytes } from './builder.ts';

const discover = (b: Bytes | Uint8Array): ReturnType<typeof discoverPackages> => discoverPackages(b instanceof Uint8Array ? b : Uint8Array.from(b), newBudget());
const oneForm = (title: number, text: number): Bytes => formPackage(formSet([form(1, title, [op(0x02, [...w(text), ...w(0), 0])])], { title, help: 0 }));
const PAD = new Array<number>(37).fill(0xcc);

describe('package discovery', () => {
  it('finds loose packages between other data and groups those without a gap', () => {
    const data = [...PAD, ...oneForm(1, 2), ...PAD, ...strings('en-US', ['a', 'b']), ...strings('de-DE', ['c', 'd']), ...PAD];
    const r = discover(data);
    expect(r.groups.map((g) => [g.kind, g.packages.map((p) => p.type)])).toEqual([['run', [2]], ['run', [4, 4]]]);
    expect(r.packageCount).toBe(3);
    expect(r.problems).toEqual([]);
  });

  it('finds a package list by structure', () => {
    const list = packageList(OTHER_GUID, [oneForm(1, 2), strings('en-US', ['a', 'b']), pkg(0x07, [1, 2, 3])]);
    const r = discover([...PAD, ...list, ...PAD]);
    expect(r.groups).toHaveLength(1);
    expect(r.groups[0]).toMatchObject({ kind: 'list', via: 'scan', offset: PAD.length, listGuid: OTHER_GUID });
    expect(r.packageCount).toBe(3);
  });

  it('finds a package list through the PE resource directory, also when it starts with another type', () => {
    const list = packageList(OTHER_GUID, [pkg(0x07, [1, 2, 3]), strings('en-US', ['a', 'b']), oneForm(1, 2)]);
    const r = discover(peWithHii(list));
    expect(r.groups).toHaveLength(1);
    expect(r.groups[0]).toMatchObject({ kind: 'list', via: 'resource', packages: [{ type: 7 }, { type: 4 }, { type: 2 }] });
  });

  it('finds nothing in noise and raises no alarm', () => {
    for (let seed = 1; seed <= 4; seed++) {
      const r = discover(noise(4_000_000, seed));
      expect(r.groups).toEqual([]);
      expect(r.problems).toEqual([]);
    }
  });

  it('rejects form packages with a broken chain and says so', () => {
    const good = oneForm(1, 2);
    const missingEnd = [...good];
    missingEnd[missingEnd.length - 2] = 0x02;
    expect(discover(missingEnd)).toMatchObject({ groups: [], problems: [{ code: 'form-package-damaged' }] });
    const cut = good.slice(0, -3);
    expect(discover([...cut])).toMatchObject({ groups: [], problems: [{ code: 'form-package-truncated' }] });
  });

  it('recognises Framework packages', () => {
    const body = [...ucs2('eng'), ...ucs2('English'), ...ucs2('Title')];
    const hdr = 22 + 3 * 4;
    const fw = [...dw(hdr + body.length), ...w(2), ...dw(hdr), ...dw(hdr + 8), ...dw(3), ...dw(0), ...dw(hdr), ...dw(hdr + 8), ...dw(hdr + 24), ...body];
    expect(discover([...PAD, ...fw, ...PAD]).groups.map((g) => g.packages[0])).toEqual([{ format: 'framework', type: 2, offset: PAD.length, length: fw.length }]);
  });
});

describe('string pairing', () => {
  it('uses the table of the same package list even if a foreign table also fits', () => {
    const a = packageList(OTHER_GUID, [oneForm(1, 2), strings('en-US', ['Right', 'one'])]);
    const b = packageList(VAR_GUID, [oneForm(1, 3), strings('en-US', ['Wrong', 'two', 'three'])]);
    const r = parseFormSets({ modules: [moduleOf([...a, ...PAD, ...b])] });
    const title = (i: number): string | undefined => r.stringTables.find((t) => t.id === r.formSets[i]!.stringTableId)?.languages['en-US']?.[r.formSets[i]!.titleId];
    expect([title(0), title(1)]).toEqual(['Right', 'Wrong']);
    expect(r.formSets.map((f) => f.stringScore)).toEqual([1, 1]);
    expect(r.hiiPackageCount).toBe(4);
  });

  it('scores loose tables by the ids that resolve', () => {
    const small = strings('en-US', ['only']);
    const big = strings('en-US', ['Title', 'Sub']);
    const r = parseFormSets({ modules: [moduleOf([...small, ...PAD, ...oneForm(1, 2), ...PAD, ...big])] });
    expect(r.formSets[0]!.stringTableId).toBe(r.stringTables[1]!.id);
  });

  it('does not let a large foreign table win over the fitting one', () => {
    const foreign = strings('en-US', Array.from({ length: 200 }, (_, i) => `foreign ${i}`));
    const own = strings('en-US', ['Title', 'Sub']);
    const r = parseFormSets({ modules: [moduleOf([...oneForm(1, 2), ...PAD, ...foreign, ...PAD, ...own])] });
    expect(r.formSets[0]!.stringTableId).toBe(r.stringTables[1]!.id);
  });

  it('keeps all languages of a run in one table and starts a new one when a language repeats', () => {
    const r = parseFormSets({ modules: [moduleOf([...strings('en-US', ['a']), ...strings('fr-FR', ['b']), ...strings('en-US', ['c'])])] });
    expect(r.stringTables.map((t) => Object.keys(t.languages))).toEqual([['en-US', 'fr-FR'], ['en-US']]);
  });

  it('reports a form set without any strings', () => {
    const r = parseFormSets({ modules: [moduleOf(oneForm(1, 2))] });
    expect(r.formSets[0]).toMatchObject({ stringTableId: null, stringScore: 0 });
    expect(r.warnings.map((x) => x.code)).toEqual(['forms-without-strings']);
  });
});
