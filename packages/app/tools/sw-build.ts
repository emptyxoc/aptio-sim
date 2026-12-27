import { createHash } from 'node:crypto';
import { readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join, relative, sep } from 'node:path';
import { headersFile } from './csp.ts';

/** Files that hosts read or that must not cache themselves. */
const NOT_PRECACHED = new Set(['sw.js', '_headers']);

/** Every file of the build below `dir`, with forward slashes, sorted. */
export function listBuildFiles(dir: string): string[] {
  return readdirSync(dir, { recursive: true, withFileTypes: true })
    .filter((e) => e.isFile())
    .map((e) => relative(dir, join(e.parentPath, e.name)).split(sep).join('/'))
    .filter((f) => !NOT_PRECACHED.has(f) && !f.endsWith('.map'))
    .sort();
}

/** Puts the file list and a version into the service worker source. */
export function renderServiceWorker(source: string, files: string[], version: string): string {
  const list = files.map((f) => JSON.stringify(f)).join(',\n  ');
  const out = source
    .replace("'__APTIO_VERSION__'", () => JSON.stringify(version))
    .replace("'__APTIO_FILES__'", () => `\n  ${list},\n`);
  if (out.includes('__APTIO_')) throw new Error('service worker placeholder left over');
  return out;
}

/** Runs after the bundle is on disk, so files from `public` and WebAssembly are included. */
export function writeOfflineFiles(distDir: string, swSource: string): { files: string[]; version: string } {
  const files = listBuildFiles(distDir);
  const hash = createHash('sha256');
  for (const f of files) hash.update(f).update('\0').update(readFileSync(join(distDir, f)));
  const version = hash.digest('hex').slice(0, 16);
  writeFileSync(join(distDir, 'sw.js'), renderServiceWorker(swSource, files, version));
  writeFileSync(join(distDir, '_headers'), headersFile());
  return { files, version };
}
