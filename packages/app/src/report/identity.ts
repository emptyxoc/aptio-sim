import type { AnalysisResult, Confidence, FirmwareIdentity, FirmwareModel, Origin } from '@aptio/contracts';

export type IdentityField = Exclude<keyof FirmwareIdentity, 'boardTables'>;

export const IDENTITY_FIELDS: { id: IdentityField; label: string }[] = [
  { id: 'manufacturer', label: 'Board manufacturer' },
  { id: 'board', label: 'Board model' },
  { id: 'biosVersion', label: 'BIOS version' },
  { id: 'biosDate', label: 'BIOS date' },
  { id: 'chipset', label: 'Chipset' },
  { id: 'cpuFamilies', label: 'CPU families' },
  { id: 'coreVersion', label: 'AMI core version' },
  { id: 'projectVersion', label: 'Project version' },
  { id: 'biosTag', label: 'BIOS tag' },
  { id: 'buildTime', label: 'Build time' },
  { id: 'signOn', label: 'Sign-on text' },
  { id: 'uefiVersion', label: 'UEFI version' },
  { id: 'meVersion', label: 'Management Engine' },
  { id: 'agesaVersion', label: 'AGESA version' },
];

export interface IdentityRow {
  id: IdentityField;
  label: string;
  /** null = "not found". */
  value: string | null;
  confidence: Confidence;
  source: string;
  origin: Origin;
  /** The user typed this value; `found` is what the firmware says. */
  overridden: boolean;
  found: string | null;
}

const asText = (value: string | string[] | null): string | null => {
  const text = Array.isArray(value) ? value.join(', ') : value;
  return text === null || text === undefined || text.trim() === '' ? null : text;
};

export function identityRows(identity: FirmwareIdentity, overrides: Record<string, string>): IdentityRow[] {
  // Intel files have no AGESA and AMD files no Management Engine: no line for what cannot be there.
  return IDENTITY_FIELDS.filter(({ id }) => identity[id] !== undefined || (id !== 'meVersion' && id !== 'agesaVersion')).map(({ id, label }) => {
    const entry = identity[id] ?? { value: null, confidence: 'low' as const, origin: { tag: 'extracted' as const }, source: 'Not found' };
    const found = asText(entry.value);
    const own = overrides[id];
    const overridden = own !== undefined && own !== '';
    return {
      id, label, found, overridden, value: overridden ? own : found,
      confidence: entry.confidence, origin: entry.origin,
      source: overridden ? 'Entered by you' : entry.source,
    };
  });
}

/** The model with the user's values in place, for the simulator. The original stays unchanged. */
export function applyOverrides(model: FirmwareModel, overrides: Record<string, string>): FirmwareModel {
  const entries = Object.entries(overrides).filter(([id, v]) => v !== '' && id in model.identity);
  if (entries.length === 0) return model;
  const identity = { ...model.identity } as Record<string, unknown>;
  for (const [id, value] of entries) {
    identity[id] = {
      value: id === 'cpuFamilies' ? value.split(',').map((s) => s.trim()).filter(Boolean) : value,
      confidence: 'high', source: 'Entered by you', origin: { tag: 'inferred', rule: 'user-override' },
    };
  }
  return { ...model, identity: identity as unknown as FirmwareIdentity };
}

export const LEVELS: Record<0 | 1 | 2 | 3, { label: string; meaning: string }> = {
  0: { label: 'Not usable', meaning: 'Not an AMI Aptio firmware, or encrypted or damaged.' },
  1: { label: 'Report only', meaning: 'The volumes were read, but no setup forms were found. There is nothing to simulate.' },
  2: { label: 'Forms only', meaning: 'Setup forms were found, but no AMI menu data. The tabs are inferred, and it is unknown which items the real board hides.' },
  3: { label: 'Complete', meaning: 'Forms, AMI menu data and default values were found.' },
};

export function languagesOf(model: FirmwareModel): string[] {
  const all = new Set<string>();
  for (const table of model.stringTables) for (const code of Object.keys(table.languages)) all.add(code);
  return [...all].sort();
}

const names = typeof Intl !== 'undefined' && 'DisplayNames' in Intl ? new Intl.DisplayNames(['en'], { type: 'language', fallback: 'none' }) : null;

/** "English (en-US)". Unknown vendor codes such as "x-AMI" stay as they are. */
export function languageLabel(code: string): string {
  if (/^x-/i.test(code)) return `${code} (internal)`;
  try {
    const name = names?.of(code);
    return name ? `${name} (${code})` : code;
  } catch {
    return code;
  }
}

/** English first, then the first real language, then whatever is there. */
export function preferredLanguage(languages: string[]): string {
  return languages.find((l) => /^en(-|$)/i.test(l)) ?? languages.find((l) => /^eng$/i.test(l)) ?? languages.find((l) => !/^x-/i.test(l)) ?? languages[0] ?? 'en-US';
}

export function boardName(result: AnalysisResult, overrides: Record<string, string> = {}): string {
  const rows = identityRows(result.model.identity, overrides);
  const get = (id: IdentityField): string | null => rows.find((r) => r.id === id)?.value ?? null;
  const maker = get('manufacturer');
  const board = get('board');
  if (!board) return maker ? `${maker}, model not found` : 'Board not found';
  return maker && !board.toLowerCase().startsWith(maker.toLowerCase()) ? `${maker} ${board}` : board;
}
