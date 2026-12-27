import type { Rect } from '@aptio/contracts';
import type { CaptureFormat } from './decode.ts';
import { LabError } from './image.ts';

/** Plan 4.1 names exactly these three. Sensor values are not masked: the hardware preset must match them. */
export const MASK_REASONS = ['clock', 'animation', 'pointer'] as const;
export type MaskReason = (typeof MASK_REASONS)[number];

export interface CaptureMask extends Rect { reason: MaskReason }

export interface ChangedSetting { page: string; setting: string; value: string }

export interface CaptureEntry {
  /** Unique in the set, lower case with dashes. `measured` origins refer to `<set id>/<capture id>`. */
  id: string;
  /** File name inside the set's `images` folder. */
  file: string;
  sha256: string;
  format: CaptureFormat;
  width: number;
  height: number;
  /** Path as on screen, e.g. "Advanced > CPU Configuration". Empty = still to be filled in. */
  page: string;
  /** What is special about the picture: "normal", "focus on row 3", "option list open", "save dialog". */
  state: string;
  theme: string;
  language?: string;
  masks: CaptureMask[];
  /** Settings that differ from the set's `changedSettings` in this picture only. */
  changedSettings?: ChangedSetting[];
}

/** captures-local\<id>\manifest.json */
export interface CaptureManifest {
  schemaVersion: 1;
  id: string;
  board: string;
  biosVersion: string;
  /** SHA-256 of the vendor's BIOS file, so that capture and rendering use the same firmware. */
  biosFileSha256?: string;
  cpu: string;
  memory: string;
  /** Drives, fans and other parts that appear on screen. */
  otherHardware: string;
  /** ISO date. */
  takenOn: string;
  /** Everything that differs from "Load Optimized Defaults". */
  changedSettings: ChangedSetting[];
  notes: string;
  captures: CaptureEntry[];
}

export interface ManifestProblem { level: 'error' | 'todo'; where: string; message: string }

const isObject = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v);

/** Checks the text of a manifest. `error` makes the set unusable, `todo` marks facts still missing. */
export function checkManifest(value: unknown): { manifest: CaptureManifest | null; problems: ManifestProblem[] } {
  const problems: ManifestProblem[] = [];
  const add = (level: ManifestProblem['level'], where: string, message: string): void => { problems.push({ level, where, message }); };
  if (!isObject(value)) return { manifest: null, problems: [{ level: 'error', where: 'manifest', message: 'is not an object' }] };
  if (value['schemaVersion'] !== 1) add('error', 'schemaVersion', 'must be 1');
  if (typeof value['id'] !== 'string' || !/^[a-z0-9][a-z0-9-]*$/.test(value['id'])) add('error', 'id', 'use lower-case letters, digits and dashes');
  for (const key of ['board', 'biosVersion', 'cpu', 'memory', 'takenOn'] as const) {
    if (typeof value[key] !== 'string') add('error', key, 'must be text');
    else if (value[key].trim() === '') add('todo', key, 'is empty');
  }
  for (const key of ['otherHardware', 'notes'] as const) if (typeof value[key] !== 'string') add('error', key, 'must be text');
  if (typeof value['takenOn'] === 'string' && value['takenOn'] !== '' && !/^\d{4}-\d\d-\d\d$/.test(value['takenOn'])) add('error', 'takenOn', 'write the date as YYYY-MM-DD');
  checkSettings(value['changedSettings'], 'changedSettings', add);

  const captures = value['captures'];
  if (!Array.isArray(captures)) add('error', 'captures', 'must be a list');
  else {
    const ids = new Set<string>();
    const seen = new Map<string, string>();
    captures.forEach((entry: unknown, i) => {
      const name = isObject(entry) && typeof entry['id'] === 'string' ? entry['id'] : `captures[${i}]`;
      if (!isObject(entry)) { add('error', name, 'is not an object'); return; }
      if (typeof entry['id'] !== 'string' || !/^[a-z0-9][a-z0-9-]*$/.test(entry['id'])) add('error', name, 'id: use lower-case letters, digits and dashes');
      else if (ids.has(entry['id'])) add('error', name, 'id is used twice');
      else ids.add(entry['id']);
      if (typeof entry['file'] !== 'string' || entry['file'] === '' || /[\\/]/.test(entry['file'])) add('error', name, 'file must be a plain file name');
      if (typeof entry['sha256'] !== 'string' || !/^[0-9a-f]{64}$/.test(entry['sha256'])) add('error', name, 'sha256 must be 64 hex digits');
      if (entry['format'] !== 'png' && entry['format'] !== 'bmp') add('error', name, 'format must be png or bmp');
      const { width, height } = entry;
      const sized = Number.isInteger(width) && Number.isInteger(height) && (width as number) > 0 && (height as number) > 0;
      if (!sized) add('error', name, 'width and height must be whole numbers');
      for (const key of ['page', 'state', 'theme'] as const) {
        if (typeof entry[key] !== 'string') add('error', name, `${key} must be text`);
        else if (entry[key].trim() === '') add('todo', name, `${key} is empty`);
      }
      const label = [entry['page'], entry['state'], entry['theme'], entry['language'] ?? ''].join(' | ');
      if (typeof entry['page'] === 'string' && entry['page'].trim() !== '') {
        const twin = seen.get(label);
        if (twin) add('todo', name, `has the same page, state and theme as ${twin}`);
        else seen.set(label, name);
      }
      if (entry['changedSettings'] !== undefined) checkSettings(entry['changedSettings'], `${name}.changedSettings`, add);
      if (!Array.isArray(entry['masks'])) add('error', name, 'masks must be a list');
      else entry['masks'].forEach((mask: unknown, n) => {
        const at = `${name}.masks[${n}]`;
        if (!isObject(mask)) { add('error', at, 'is not an object'); return; }
        const numbers = [mask['x'], mask['y'], mask['width'], mask['height']];
        if (!numbers.every((v) => Number.isInteger(v))) add('error', at, 'x, y, width and height must be whole numbers');
        else {
          const [x, y, w, h] = numbers as [number, number, number, number];
          if (x < 0 || y < 0 || w < 1 || h < 1 || (sized && (x + w > (width as number) || y + h > (height as number)))) add('error', at, 'lies outside the picture');
        }
        if (!MASK_REASONS.includes(mask['reason'] as MaskReason)) add('error', at, `reason must be one of: ${MASK_REASONS.join(', ')}`);
      });
    });
  }
  return { manifest: problems.some((p) => p.level === 'error') ? null : (value as unknown as CaptureManifest), problems };
}

function checkSettings(value: unknown, where: string, add: (level: 'error', where: string, message: string) => void): void {
  const ok = Array.isArray(value) && value.every((s) => isObject(s) && ['page', 'setting', 'value'].every((k) => typeof s[k] === 'string'));
  if (!ok) add('error', where, 'must be a list of { page, setting, value }');
}

export interface PageNote { file: string; page: string; state: string; theme: string }

/** `pages.txt` that the owner writes next to the pictures: `file | page | state | theme`, one per line. */
export function parsePageNotes(text: string): PageNote[] {
  const notes: PageNote[] = [];
  text.replace(/^\uFEFF/, '').split(/\r?\n/).forEach((line, i) => {
    const trimmed = line.trim();
    if (trimmed === '' || trimmed.startsWith('#')) return;
    const parts = trimmed.split('|').map((p) => p.trim());
    if (parts.length < 2 || parts.length > 4 || !parts[0] || !parts[1]) {
      throw new LabError('bad-manifest', `pages.txt line ${i + 1}: write "file | page | state | theme".`);
    }
    notes.push({ file: parts[0], page: parts[1], state: parts[2] || 'normal', theme: parts[3] || 'default' });
  });
  return notes;
}

export function slug(text: string): string {
  return text.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '') || 'capture';
}
