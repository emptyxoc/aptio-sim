import type { Profile, SetupSession } from '@aptio/contracts';
import { describe, expect, it } from 'vitest';
import { buildDemoModel, createSession } from '../src/index.ts';
import { GUID_A, SyntheticModel, X, open, small } from './builder.ts';

const range = { min: 0, max: 255, step: 1 };
const travel = (p: Profile): Profile => JSON.parse(JSON.stringify(p)) as Profile;

describe('profiles', () => {
  it('a round trip through JSON gives the same settings', () => {
    const model = buildDemoModel();
    const a = createSession(model);
    const keys = model.formSets.flatMap((s) => s.forms.flatMap((f) => f.items)).filter((i) => 'questionId' in i).map((i) => i.key);
    const editable = keys.filter((k) => a.step(k, 1).ok);
    expect(editable.length).toBeGreaterThan(40);
    a.language = 'de-DE';
    const profile = travel(a.exportProfile('Mine'));
    expect(profile).toMatchObject({ format: 'aptio-sim-profile', version: 1, name: 'Mine', firmware: { sha256: model.sha256, board: 'Synthetic test firmware' } });
    const b = createSession(model);
    const report = b.importProfile(profile);
    expect(report.unmatched).toEqual([]);
    expect(report.applied).toBe(profile.values.length);
    const clock = new Set(['date', 'time']);
    const values = (s: SetupSession): unknown[] => model.formSets.flatMap((x) => x.forms.flatMap((f) => f.items)).filter((i) => !clock.has(i.kind)).map((i) => s.getValue(i.key));
    expect(values(b)).toEqual(values(a));
  });

  /** Two versions of one BIOS: offsets moved, one setting is gone, one lost an option, one got a smaller range. */
  function version(v: 1 | 2): { s: SetupSession; keys: Record<string, string> } {
    const m = new SyntheticModel(`V${v}`);
    m.model.sha256 = String(v).repeat(64);
    const set = m.formSet(GUID_A, 'Setup');
    const store = set.store('Setup', 64);
    const moved = v === 1 ? 0 : 1;
    const f = set.form(1, 'First');
    const g = set.form(2, 'Second');
    m.tab(f);
    const at = (offset: number): { store: string; offset: number; standard: number } => ({ store, offset: offset + moved, standard: 1 });
    const keys: Record<string, string> = {
      kept: f.numeric('Kept', range, at(0)).key,
      small: f.numeric('Range', v === 1 ? range : { min: 0, max: 10, step: 1 }, at(1)).key,
      option: f.oneOf('Option', v === 1 ? [[1, 'One'], [2, 'Two']] : [[1, 'One']], at(2)).key,
      twinA: f.numeric('Twin', range, at(10)).key,
      twinB: f.numeric('Twin', range, at(11)).key,
      perForm: f.numeric('Per form', range, at(20)).key,
      perForm2: g.numeric('Per form', range, at(21)).key,
      store: f.numeric('Other variable', range, { ...at(0), store: set.store(v === 1 ? 'Old' : 'New', 8) }).key,
    };
    if (v === 1) keys['gone'] = f.numeric('Gone', range, at(30)).key;
    return { s: open(m), keys };
  }

  it('fits another BIOS version by name and variable, and lists the rest', () => {
    const a = version(1);
    for (const [name, value] of [['kept', 77], ['small', 200], ['option', 2], ['twinA', 5], ['twinB', 6], ['perForm', 7], ['perForm2', 8], ['store', 9], ['gone', 3]] as const) {
      expect(a.s.setValue(a.keys[name]!, value).ok).toBe(true);
    }
    const b = version(2);
    const report = b.s.importProfile(travel(a.s.exportProfile('x')));
    const get = (name: string): unknown => b.s.getValue(b.keys[name]!);
    expect([get('kept'), get('perForm'), get('perForm2'), get('store')]).toEqual([77, 7, 8, 9]);
    // Neighbours with one name and moved offsets are not guessed.
    expect([get('twinA'), get('twinB'), get('small'), get('option')]).toEqual([1, 1, 1, 1]);
    expect(report.applied).toBe(4);
    expect(report.unmatched.map((u) => u.prompt).sort()).toEqual(['Gone', 'Option', 'Range', 'Twin', 'Twin']);
    expect(report.unmatched.find((u) => u.prompt === 'Range')!.reason).toBe('Enter a value from 0 to 10.');
    expect(report.unmatched.every((u) => u.reason !== '')).toBe(true);
  });

  it('takes back values that do not fit together', () => {
    const build = (): { s: SetupSession; mode: string; dependent: string } => {
      const { m, f, store } = small();
      const dependent = f.oneOf('Dependent', [[0, 'Off'], [1, 'On', [X.eq(9, 0)]]], { id: 8, store, offset: 0, standard: 0 });
      const mode = f.oneOf('Mode', [[0, 'A'], [1, 'B']], { id: 9, store, offset: 1, standard: 0 });
      return { s: open(m), mode: mode.key, dependent: dependent.key };
    };
    const a = build();
    a.s.setValue(a.mode, 1);
    a.s.setValue(a.dependent, 1);
    const good = travel(a.s.exportProfile('x'));
    const b = build();
    // The dependent value comes first in the profile, before the setting that allows it.
    expect(b.s.importProfile(good)).toEqual({ applied: 2, unmatched: [] });
    expect(b.s.getValue(b.dependent)).toBe(1);
    const bad = travel(good);
    bad.values.find((v) => v.prompt === 'Mode')!.value = 0;
    const c = build();
    expect(c.s.importProfile(bad)).toEqual({ applied: 1, unmatched: [{ prompt: 'Dependent', reason: 'This option is not available at the moment.' }] });
    expect(c.s.getValue(c.dependent)).toBe(0);
  });

  it('settings on the same bytes do not destroy each other, and a lost value is reported', () => {
    const build = (): { s: SetupSession; keys: string[] } => {
      const { m, f, store } = small();
      const list = f.oneOf('List', [[1, 'One'], [2, 'Two']], { store, offset: 0, standard: 1 });
      const flag = f.checkbox('Flag', { store, offset: 0 });
      const byte = f.numeric('Byte', range, { store, offset: 4, standard: 1 });
      const word = f.numeric('Word', { min: 0, max: 65535, step: 1 }, { store, offset: 4, width: 2 });
      return { s: open(m), keys: [list.key, flag.key, byte.key, word.key] };
    };
    const a = build();
    a.s.setValue(a.keys[0]!, 2);
    const profile = travel(a.s.exportProfile('x'));
    const b = build();
    expect(b.s.importProfile(profile)).toEqual({ applied: 4, unmatched: [] });
    expect(b.keys.map((k) => b.s.getValue(k))).toEqual([2, true, 1, 1]);
    profile.values.find((v) => v.prompt === 'Byte')!.value = 5;
    profile.values.find((v) => v.prompt === 'Word')!.value = 0x0107;
    const c = build();
    expect(c.s.importProfile(profile)).toEqual({ applied: 3, unmatched: [{ prompt: 'Byte', reason: 'Another setting in the same place has a different value.' }] });
  });

  it('holds no passwords, clock or language', () => {
    const { m, s: set, f } = small();
    f.password('Password', 0, 8);
    f.question('date', 'Date');
    f.oneOf('Language', [[0, '']], { store: set.store('PlatformLang', 2), width: 2, standard: 0 });
    f.numeric('Number', range);
    expect(open(m).exportProfile('x').values.map((v) => v.prompt)).toEqual(['Number']);
  });

  it('refuses files that are no profile and skips damaged entries', () => {
    const { m, f } = small();
    const n = f.numeric('Number', range);
    const s = open(m);
    for (const bad of [null, 5, 'x', {}, { format: 'aptio-sim-profile', version: 2, values: [] }, { format: 'other', version: 1, values: [] }]) {
      expect(s.importProfile(bad as never)).toMatchObject({ applied: 0, unmatched: [{ prompt: '' }] });
    }
    const p = s.exportProfile('x') as unknown as { values: unknown[]; firmware: unknown };
    const good = { ...(p.values[0] as object), value: 9 };
    const report = s.importProfile({ ...p, firmware: null, values: [null, 7, { prompt: 'x' }, { ...good, value: { a: 1 } }, good] } as never);
    expect(report.applied).toBe(1);
    expect(report.unmatched).toHaveLength(4);
    expect(s.getValue(n.key)).toBe(9);
  });
});
