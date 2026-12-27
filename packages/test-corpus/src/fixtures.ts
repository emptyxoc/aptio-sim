import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import type { FirmwareModule, ModuleSection } from '@aptio/contracts';
import { CORPUS_ROOT, UNPACKED_ROOT } from './local-paths.ts';

/**
 * Modules unpacked earlier by a Python tool. A stopgap for development without the
 * WebAssembly unpacker. Limits: a GUID that occurs twice is stored once, and `volumeIndex` is a
 * running number of the distinct volume GUIDs. Use the real unpacker for anything final.
 */
const FIXTURE_ROOT = UNPACKED_ROOT;
/** The same tool's output for the downloaded images; the fixture id is the image id. */
const DOWNLOAD_ROOT = join(CORPUS_ROOT, '_unpacked');

const listRoot = (root: string): string[] =>
  existsSync(root) ? readdirSync(root).filter((d) => existsSync(join(root, d, 'files.json'))) : [];
const rootOf = (id: string): string =>
  (existsSync(join(DOWNLOAD_ROOT, id, 'files.json')) ? DOWNLOAD_ROOT : FIXTURE_ROOT);

export const FIXTURE_IDS: string[] = [...listRoot(FIXTURE_ROOT), ...listRoot(DOWNLOAD_ROOT)];

export function hasFixture(id: string): boolean {
  return existsSync(join(rootOf(id), id, 'files.json'));
}

/** Distinct file GUIDs of a fixture without loading any module. Pad files are left out. */
export function fixtureGuids(id: string): string[] {
  const { files } = JSON.parse(readFileSync(join(rootOf(id), id, 'files.json'), 'utf8')) as { files: RawFile[] };
  return [...new Set(files.filter((f) => f.type !== 'PAD').map((f) => f.guid.toUpperCase()))];
}

interface RawFile { guid: string; type: string; size: number; off: number | null; path: string; fv: string; name: string; sections: string[] }

export function loadFixture(id: string): FirmwareModule[] {
  const dir = join(rootOf(id), id);
  const files = (JSON.parse(readFileSync(join(dir, 'files.json'), 'utf8')) as { files: RawFile[] }).files;
  const byGuid = (sub: string): Map<string, string[]> => {
    const map = new Map<string, string[]>();
    const full = join(dir, sub);
    if (!existsSync(full)) return map;
    for (const f of readdirSync(full)) {
      // Later analysis left other files here, such as "..._CmlComp.te.dis.pkl".
      if (!/\.(efi|te|bin)$/i.test(f)) continue;
      const guid = f.slice(0, 36).toUpperCase();
      const list = map.get(guid);
      if (list) list.push(join(full, f));
      else map.set(guid, [join(full, f)]);
    }
    return map;
  };
  const pe = byGuid('pe');
  const raw = byGuid('raw');
  const bodies = byGuid('bodies');
  const seen = new Set<string>();
  const volumes: string[] = [];
  const out: FirmwareModule[] = [];
  for (const f of files) {
    const guid = f.guid.toUpperCase();
    if (seen.has(guid)) continue;
    seen.add(guid);
    let volumeIndex = volumes.indexOf(f.fv);
    if (volumeIndex < 0) volumeIndex = volumes.push(f.fv) - 1;
    const sections: ModuleSection[] = [];
    for (const p of pe.get(guid) ?? []) sections.push({ kind: 'pe32', data: new Uint8Array(readFileSync(p)) });
    const rawFiles = (raw.get(guid) ?? []).map((p) => ({ p, n: Number(/_(\d+)_/.exec(p.slice(p.toUpperCase().lastIndexOf(guid) + 36))?.[1] ?? 0) }));
    rawFiles.sort((a, b) => a.n - b.n);
    for (const { p } of rawFiles) sections.push({ kind: p.includes('FREEFORM') ? 'freeform' : 'raw', data: new Uint8Array(readFileSync(p)) });
    if (sections.length === 0) {
      for (const p of bodies.get(guid) ?? []) sections.push({ kind: 'other', data: new Uint8Array(readFileSync(p)) });
    }
    out.push({
      id: `${guid}#0`, guid, ...(f.name ? { name: f.name } : {}), fileType: f.type.toLowerCase(),
      volumeGuid: f.fv, volumeIndex, imageOffset: f.off, sections,
    });
  }
  return out;
}
