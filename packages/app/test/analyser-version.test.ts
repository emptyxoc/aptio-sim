import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterEach, expect, it } from 'vitest';
import { analyserFiles, analyserVersion } from '../tools/analyser-version.ts';

const dirs: string[] = [];
afterEach(() => { for (const d of dirs.splice(0)) rmSync(d, { recursive: true, force: true }); });

it('changes with the content and the names of the files, and only then', () => {
  const root = mkdtempSync(join(tmpdir(), 'aptio-stamp-'));
  dirs.push(root);
  mkdirSync(join(root, 'src/deep'), { recursive: true });
  writeFileSync(join(root, 'src/deep/a.ts'), 'one');
  const stamp = (): string => analyserVersion(root, analyserFiles(root, ['src']));
  const first = stamp();
  writeFileSync(join(root, 'src/deep/a.ts'), 'one');
  expect(stamp()).toBe(first);
  writeFileSync(join(root, 'src/deep/a.ts'), 'two');
  const second = stamp();
  expect(second).not.toBe(first);
  writeFileSync(join(root, 'src/b.ts'), '');
  expect(stamp()).not.toBe(second);
});

it('covers the form parser and both WebAssembly modules', () => {
  const files = analyserFiles(fileURLToPath(new URL('../../../', import.meta.url)));
  expect(files.filter((f) => f.endsWith('.wasm')).length).toBeGreaterThanOrEqual(2);
  expect(files.some((f) => /firmware-core.src.pipeline\.ts$/.test(f))).toBe(true);
});
