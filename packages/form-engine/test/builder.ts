import type { FirmwareModel, PageRow, SetupSession } from '@aptio/contracts';
import { createSession } from '../src/index.ts';
import { SyntheticForm, SyntheticFormSet, SyntheticModel, X } from '../src/synthetic.ts';

export { SyntheticForm, SyntheticFormSet, SyntheticModel, X };

export const GUID_A = 'A0000000-0000-4000-8000-00000000000A';
export const GUID_B = 'B0000000-0000-4000-8000-00000000000B';

/** One form set, one tab, one 64-byte store. */
export function small(languages = ['en-US']): { m: SyntheticModel; s: SyntheticFormSet; f: SyntheticForm; store: string } {
  const m = new SyntheticModel('Test', languages);
  const s = m.formSet(GUID_A, 'Set');
  const store = s.store('Setup', 64);
  const f = s.form(1, 'First');
  m.tab(f);
  return { m, s, f, store };
}

export function rowsOf(session: SetupSession, formId = 1, set = 0): PageRow[] {
  return session.page({ formSetId: session.model.formSets[set]!.id, formId }).rows;
}

export function rowNamed(session: SetupSession, prompt: string, formId = 1): PageRow | undefined {
  return rowsOf(session, formId).find((r) => r.prompt === prompt);
}

export function open(m: { build(): FirmwareModel }): SetupSession {
  return createSession(m.build());
}
