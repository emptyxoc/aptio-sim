import { createHash } from 'node:crypto';
import { readdirSync, readFileSync } from 'node:fs';
import { join, relative } from 'node:path';

/** Everything that decides what an analysis contains, relative to the project root. */
export const ANALYSER_PARTS = [
  'packages/contracts/src', 'packages/firmware-core/src', 'packages/interface-assets/src',
  'packages/parser-wasm/src', 'packages/parser-wasm/wasm', 'packages/app/src/worker', 'packages/app/src/adapters/analysis.ts',
];

export function analyserFiles(root: string, parts: readonly string[] = ANALYSER_PARTS): string[] {
  return parts.flatMap((part) => {
    const path = join(root, part);
    if (/\.\w+$/.test(part)) return [path];
    return readdirSync(path, { recursive: true, withFileTypes: true })
      .filter((e) => e.isFile()).map((e) => join(e.parentPath, e.name));
  }).sort();
}

/** Changes whenever one of the files changes, so nobody has to remember to raise a number. */
export function analyserVersion(root: string, files: readonly string[] = analyserFiles(root)): string {
  const hash = createHash('sha256');
  for (const f of files) {
    const bytes = readFileSync(f);
    hash.update(`${relative(root, f).replaceAll('\\', '/')}\0${bytes.length}\0`).update(bytes);
  }
  return hash.digest('hex').slice(0, 16);
}
