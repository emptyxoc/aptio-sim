import type { FirmwareModel, Profile, ProfileImportReport, Question, QuestionValue } from '@aptio/contracts';
import type { QuestionEntry } from './session.ts';

/** The parts of the session that profiles need. */
export interface ProfileHost {
  readonly model: FirmwareModel;
  profileEntries(): Iterable<QuestionEntry>;
  /** Set by the virtual hardware, not by the user. */
  isMachine(q: Question): boolean;
  read(q: Question): QuestionValue;
  write(q: Question, value: QuestionValue): void;
  check(entry: QuestionEntry, value: QuestionValue, strict?: boolean): string | null;
  failed(entry: QuestionEntry, kind: 'inconsistentIf' | 'noSubmitIf' | 'warningIf'): string | null;
}

type ProfileValue = Profile['values'][number];

const MAX_VALUES = 200_000;

export function exportProfile(host: ProfileHost, name: string): Profile {
  const names = new Map(host.model.varStores.map((v) => [v.id, v.name]));
  const values: ProfileValue[] = [];
  for (const { set, form, item } of host.profileEntries()) {
    // English prompts, so that a profile also fits a session in another language.
    const value: ProfileValue = { formSetGuid: set.formSet.guid, formId: form.formId, prompt: set.text(item.promptId, true), value: host.read(item) };
    const store = item.storage && names.get(item.storage.varStoreId);
    if (store !== undefined) { value.varStore = store; value.offset = item.storage!.offset; }
    values.push(value);
  }
  const { sha256, identity } = host.model;
  return {
    format: 'aptio-sim-profile', version: 1, name, createdAt: new Date().toISOString(),
    firmware: { sha256, board: identity.board.value, biosVersion: identity.biosVersion.value }, values,
  };
}

function isValue(v: unknown): v is QuestionValue {
  return v === null || typeof v === 'string' || typeof v === 'number' || typeof v === 'boolean'
    || (Array.isArray(v) && v.length <= 255 && v.every((n) => typeof n === 'number'));
}

function isEntry(v: unknown): v is ProfileValue {
  if (typeof v !== 'object' || v === null) return false;
  const e = v as Record<string, unknown>;
  return typeof e['formSetGuid'] === 'string' && typeof e['formId'] === 'number' && typeof e['prompt'] === 'string'
    && (e['varStore'] === undefined || typeof e['varStore'] === 'string') && (e['offset'] === undefined || typeof e['offset'] === 'number')
    && isValue(e['value']);
}

/** A group of settings with the same name, on both sides. */
interface Group<T> { all: T[] }

function push<T>(map: Map<string, Group<T>>, key: string, item: T): void {
  const g = map.get(key);
  if (g) g.all.push(item);
  else map.set(key, { all: [item] });
}

const byVariable = (guid: string, prompt: string, store: string | undefined): string => `${guid.toUpperCase()}\n${prompt}\n${store ?? ''}`;
const byPrompt = (guid: string, prompt: string): string => `${guid.toUpperCase()}\n${prompt}`;

export function importProfile(host: ProfileHost, profile: Profile): ProfileImportReport {
  const unmatched: ProfileImportReport['unmatched'] = [];
  const input = profile as unknown;
  const values = typeof input === 'object' && input !== null ? (input as { values?: unknown }).values : undefined;
  if (!Array.isArray(values) || profile.format !== 'aptio-sim-profile' || profile.version !== 1 || values.length > MAX_VALUES) {
    return { applied: 0, unmatched: [{ prompt: '', reason: 'This is not a settings profile of this app.' }] };
  }

  const names = new Map(host.model.varStores.map((v) => [v.id, v.name]));
  const hereVar = new Map<string, Group<QuestionEntry>>();
  const herePrompt = new Map<string, Group<QuestionEntry>>();
  for (const e of host.profileEntries()) {
    const prompt = e.set.text(e.item.promptId, true);
    push(hereVar, byVariable(e.set.formSet.guid, prompt, e.item.storage && names.get(e.item.storage.varStoreId)), e);
    push(herePrompt, byPrompt(e.set.formSet.guid, prompt), e);
  }
  const thereVar = new Map<string, Group<ProfileValue>>();
  const therePrompt = new Map<string, Group<ProfileValue>>();
  const entries: ProfileValue[] = [];
  for (const v of values as unknown[]) {
    if (!isEntry(v)) { unmatched.push({ prompt: '', reason: 'The entry is damaged.' }); continue; }
    entries.push(v);
    push(thereVar, byVariable(v.formSetGuid, v.prompt, v.varStore), v);
    push(therePrompt, byPrompt(v.formSetGuid, v.prompt), v);
  }

  const tried: { entry: QuestionEntry; before: QuestionValue; wanted: string; prompt: string; reason: string }[] = [];
  const written: typeof tried = [];
  const same = profile.firmware?.sha256 === host.model.sha256;
  for (const v of entries) {
    const found = pick(v, thereVar.get(byVariable(v.formSetGuid, v.prompt, v.varStore)), hereVar.get(byVariable(v.formSetGuid, v.prompt, v.varStore)), same)
      ?? pick(v, therePrompt.get(byPrompt(v.formSetGuid, v.prompt)), herePrompt.get(byPrompt(v.formSetGuid, v.prompt)), same);
    if (!found) { unmatched.push({ prompt: v.prompt, reason: 'This firmware has no such setting.' }); continue; }
    if (found === 'ambiguous') { unmatched.push({ prompt: v.prompt, reason: 'Several settings have this name, and their positions differ.' }); continue; }
    const before = host.read(found.item);
    // Values the board itself holds outside its limits stay legal when nothing changes.
    const unchanged = JSON.stringify(before) === JSON.stringify(v.value);
    const problem = unchanged ? null : host.isMachine(found.item) ? 'The hardware decides this value.' : host.check(found, v.value, false);
    const entry = { entry: found, before, wanted: JSON.stringify(v.value), prompt: v.prompt, reason: problem ?? 'Another setting in the same place has a different value.' };
    tried.push(entry);
    if (problem !== null) continue;
    // A checkbox reads any nonzero byte as true, and writing it would give 1: that would destroy the
    // value of a list on the same byte (AMD RAID, variable MyRCVirtDisks, offset 16).
    if (!unchanged) host.write(found.item, v.value);
    entry.wanted = JSON.stringify(host.read(found.item));
    written.push(entry);
  }

  // Conditions can depend on values that came later in the profile, so they are checked at the end.
  // Taking a value back can break another one: a few rounds are enough, and the count is bounded.
  let active = written;
  for (let round = 0; round < 4; round++) {
    const keep: typeof active = [];
    let undone = false;
    for (const a of active) {
      const now = host.read(a.entry.item);
      const untouched = JSON.stringify(now) === JSON.stringify(a.before);
      const problem = untouched ? null : host.check(a.entry, now) ?? host.failed(a.entry, 'inconsistentIf');
      if (problem === null) { keep.push(a); continue; }
      host.write(a.entry.item, a.before);
      a.reason = problem || 'The firmware does not accept this value together with the other settings.';
      undone = true;
    }
    active = keep;
    if (!undone) break;
  }
  // Settings can share bytes, so only the final values tell what really arrived.
  let applied = 0;
  for (const t of tried) {
    if (JSON.stringify(host.read(t.entry.item)) === t.wanted) applied++;
    else unmatched.push({ prompt: t.prompt, reason: t.reason });
  }
  return { applied, unmatched };
}

/**
 * Many settings share a prompt, for example one per memory channel. Offsets only identify them when
 * the whole group sits at the same offsets in both versions; otherwise a shifted layout would pair
 * neighbours. A single candidate in the same form is the other safe case.
 */
function pick(v: ProfileValue, there: Group<ProfileValue> | undefined, here: Group<QuestionEntry> | undefined, same: boolean): QuestionEntry | 'ambiguous' | null {
  if (!here || !there) return null;
  if (here.all.length === 1 && there.all.length === 1) return here.all[0]!;
  // The same file lists its settings in the same order.
  if (same && here.all.length === there.all.length) return here.all[there.all.indexOf(v)] ?? 'ambiguous';
  const offsetOf = (e: QuestionEntry): number => e.item.storage?.offset ?? -1;
  const offsets = (list: number[]): string => [...new Set(list)].sort((a, b) => a - b).join();
  if (same || offsets(there.all.map((x) => x.offset ?? -1)) === offsets(here.all.map(offsetOf))) {
    const hits = here.all.filter((e) => offsetOf(e) === (v.offset ?? -1));
    const inForm = hits.filter((e) => e.form.formId === v.formId);
    const hit = inForm[0] ?? hits[0];
    if (hit && (offsetOf(hit) >= 0 || hits.length === 1)) return hit;
  }
  const hereForm = here.all.filter((e) => e.form.formId === v.formId);
  const thereForm = there.all.filter((x) => x.formId === v.formId);
  return hereForm.length === 1 && thereForm.length === 1 ? hereForm[0]! : 'ambiguous';
}
