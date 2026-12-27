/**
 * Capture sets below captures-local\ (git-ignored).
 *   node packages\fidelity-lab\tools\captures.ts import --from <folder> --id <set> --board <name> --bios <version> --cpu <text> --memory <text> [--date YYYY-MM-DD] [--bios-file <file>]
 *   node packages\fidelity-lab\tools\captures.ts check [<set>]
 *   node packages\fidelity-lab\tools\captures.ts list
 */
import { createHash } from 'node:crypto';
import { copyFileSync, existsSync, mkdirSync, readFileSync, readdirSync, statSync, writeFileSync } from 'node:fs';
import { basename, extname, join, resolve } from 'node:path';
import { parseArgs } from 'node:util';
import {
  LabError, captureFormat, checkManifest, decodeCapture, parsePageNotes, slug,
  type CaptureEntry, type CaptureManifest, type ManifestProblem, type PageNote,
} from '../src/index.ts';

const ROOT = resolve(import.meta.dirname, '../../..');
const sha256 = (bytes: Uint8Array): string => createHash('sha256').update(bytes).digest('hex');

export interface ImportOptions {
  from: string; id: string; board: string; bios: string; cpu: string; memory: string;
  date?: string; biosFile?: string; store?: string;
}

/** Copies the pictures, never changes the source folder. Existing entries of the set are kept. */
export function importCaptures(options: ImportOptions): { manifest: CaptureManifest; refused: string[]; added: number; skipped: number } {
  if (!/^[a-z0-9][a-z0-9-]*$/.test(options.id)) throw new LabError('bad-manifest', 'The set id may hold lower-case letters, digits and dashes.');
  const folder = join(options.store ?? join(ROOT, 'captures-local'), options.id);
  const images = join(folder, 'images');
  const manifestPath = join(folder, 'manifest.json');
  mkdirSync(images, { recursive: true });
  const manifest: CaptureManifest = existsSync(manifestPath)
    ? (JSON.parse(readFileSync(manifestPath, 'utf8')) as CaptureManifest)
    : {
      schemaVersion: 1, id: options.id, board: options.board, biosVersion: options.bios, cpu: options.cpu, memory: options.memory,
      otherHardware: '', takenOn: options.date ?? '', changedSettings: [], notes: '', captures: [],
      ...(options.biosFile ? { biosFileSha256: sha256(readFileSync(options.biosFile)) } : {}),
    };

  const files = readdirSync(options.from).filter((f) => statSync(join(options.from, f)).isFile()).sort();
  const notesFile = files.find((f) => f.toLowerCase() === 'pages.txt');
  const notes = new Map<string, PageNote>();
  if (notesFile) for (const n of parsePageNotes(readFileSync(join(options.from, notesFile), 'utf8'))) notes.set(n.file.toLowerCase(), n);
  const present = new Set(files.map((f) => f.toLowerCase()));
  const refused = [...notes.values()].filter((n) => !present.has(n.file.toLowerCase())).map((n) => `${n.file}: named in pages.txt, but not in the folder`);

  let added = 0; let skipped = 0;
  for (const file of files) {
    if (!/\.(png|bmp|jpe?g|webp|gif|heic|tiff?)$/i.test(file)) continue;
    const bytes = new Uint8Array(readFileSync(join(options.from, file)));
    try {
      const format = captureFormat(bytes);
      const { width, height } = decodeCapture(bytes);
      const hash = sha256(bytes);
      if (manifest.captures.some((c) => c.sha256 === hash)) { skipped++; continue; }
      const note = notes.get(file.toLowerCase());
      const base = slug(note ? `${note.page} ${note.state}${note.theme === 'default' ? '' : ` ${note.theme}`}` : basename(file, extname(file)));
      let id = base;
      for (let n = 2; manifest.captures.some((c) => c.id === id); n++) id = `${base}-${n}`;
      const stored = `${id}.${format}`;
      copyFileSync(join(options.from, file), join(images, stored));
      const entry: CaptureEntry = {
        id, file: stored, sha256: hash, format, width, height,
        page: note?.page ?? '', state: note?.state ?? '', theme: note?.theme ?? '', masks: [],
      };
      manifest.captures.push(entry);
      added++;
    } catch (error) {
      if (!(error instanceof LabError)) throw error;
      refused.push(`${file}: ${error.message}`);
    }
  }
  writeFileSync(manifestPath, `${JSON.stringify(manifest, null, 2)}\n`);
  return { manifest, refused, added, skipped };
}

/** Text check of the manifest, then every picture: present, same hash, same size, no stray files. */
export function checkSet(folder: string): { manifest: CaptureManifest | null; problems: ManifestProblem[] } {
  const path = join(folder, 'manifest.json');
  if (!existsSync(path)) return { manifest: null, problems: [{ level: 'error', where: folder, message: 'has no manifest.json' }] };
  let value: unknown;
  try { value = JSON.parse(readFileSync(path, 'utf8')); } catch (error) {
    return { manifest: null, problems: [{ level: 'error', where: path, message: `is not valid JSON: ${(error as Error).message}` }] };
  }
  const { manifest, problems } = checkManifest(value);
  if (!manifest) return { manifest, problems };
  if (manifest.id !== basename(folder)) problems.push({ level: 'error', where: 'id', message: `is "${manifest.id}", but the folder is "${basename(folder)}"` });
  if (!manifest.biosFileSha256) problems.push({ level: 'todo', where: 'biosFileSha256', message: 'is missing, so the firmware file of the set is not proven' });
  for (const capture of manifest.captures) {
    const file = join(folder, 'images', capture.file);
    if (!existsSync(file)) { problems.push({ level: 'error', where: capture.id, message: `file ${capture.file} is missing` }); continue; }
    const bytes = new Uint8Array(readFileSync(file));
    if (sha256(bytes) !== capture.sha256) { problems.push({ level: 'error', where: capture.id, message: 'the picture was changed after the import (hash differs)' }); continue; }
    try {
      const { width, height } = decodeCapture(bytes);
      if (width !== capture.width || height !== capture.height) problems.push({ level: 'error', where: capture.id, message: `is ${width} x ${height}, the manifest says ${capture.width} x ${capture.height}` });
    } catch (error) {
      problems.push({ level: 'error', where: capture.id, message: (error as Error).message });
    }
  }
  const listed = new Set(manifest.captures.map((c) => c.file));
  const images = join(folder, 'images');
  if (existsSync(images)) for (const f of readdirSync(images)) if (!listed.has(f)) problems.push({ level: 'todo', where: f, message: 'is in the images folder, but not in the manifest' });
  return { manifest, problems };
}

function main(): number {
  const { values, positionals } = parseArgs({
    allowPositionals: true,
    options: {
      from: { type: 'string' }, id: { type: 'string' }, board: { type: 'string' }, bios: { type: 'string' }, cpu: { type: 'string' },
      memory: { type: 'string' }, date: { type: 'string' }, 'bios-file': { type: 'string' }, store: { type: 'string' },
    },
  });
  const store = values.store ?? join(ROOT, 'captures-local');
  const [command, only] = positionals;
  if (command === 'import') {
    if (!values.from || !values.id) { console.error('Needed: --from <folder> --id <set>'); return 2; }
    const result = importCaptures({
      from: values.from, id: values.id, board: values.board ?? '', bios: values.bios ?? '', cpu: values.cpu ?? '', memory: values.memory ?? '',
      ...(values.date ? { date: values.date } : {}), ...(values['bios-file'] ? { biosFile: values['bios-file'] } : {}), store,
    });
    console.log(`${result.added} added, ${result.skipped} already there, ${result.refused.length} refused. Set: ${join(store, values.id)}`);
    for (const r of result.refused) console.log(`  refused  ${r}`);
    return result.refused.length ? 1 : 0;
  }
  // Folders without a manifest hold other reference material, for example pictures from reviews.
  const sets = existsSync(store) ? readdirSync(store).filter((d) => (only ? d === only : existsSync(join(store, d, 'manifest.json')))) : [];
  if (command === 'list' || command === 'check') {
    if (sets.length === 0) { console.log(only ? `There is no set "${only}".` : 'There are no capture sets yet. See docs\\capture-guide.md.'); return only ? 1 : 0; }
    let failed = false;
    for (const id of sets) {
      const { manifest, problems } = checkSet(join(store, id));
      const errors = problems.filter((p) => p.level === 'error');
      failed ||= errors.length > 0;
      console.log(`${errors.length ? 'BAD ' : 'ok  '} ${id}: ${manifest ? `${manifest.board}, BIOS ${manifest.biosVersion}, ${manifest.captures.length} captures` : 'unusable'}, ${errors.length} errors, ${problems.length - errors.length} open facts`);
      if (command === 'check') for (const p of problems) console.log(`  ${p.level.padEnd(5)} ${p.where}: ${p.message}`);
    }
    return failed ? 1 : 0;
  }
  console.error('Commands: import, check, list. See the top of this file.');
  return 2;
}

if (import.meta.main) {
  try { process.exitCode = main(); } catch (error) {
    if (!(error instanceof LabError)) throw error;
    console.error(error.message);
    process.exitCode = 1;
  }
}
