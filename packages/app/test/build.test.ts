import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { build } from 'vite';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { cspText } from '../tools/csp.ts';
import { listBuildFiles } from '../tools/sw-build.ts';

describe('production build', () => {
  let dir: string;
  let files: string[];
  const read = (f: string): string => readFileSync(join(dir, f), 'utf8');
  beforeAll(async () => {
    dir = mkdtempSync(join(tmpdir(), 'aptio-build-'));
    await build({ configFile: fileURLToPath(new URL('../vite.config.ts', import.meta.url)), root: fileURLToPath(new URL('../', import.meta.url)), logLevel: 'error', build: { outDir: dir, emptyOutDir: true } });
    files = listBuildFiles(dir);
  }, 120_000);
  afterAll(() => rmSync(dir, { recursive: true, force: true }));

  it('has no development route, demo data or test corpus', () => {
    for (const f of files.filter((x) => /\.(js|html|css)$/.test(x))) {
      expect(read(f), f).not.toMatch(/__dev|dev-image|dev-demo|DEMO DATA|LOCAL_IMAGES|local-paths|[A-Z]:\\Users/);
    }
  });

  it('carries the policy and no inline script or style', () => {
    const html = read('index.html');
    expect(html.replaceAll('&#39;', "'")).toContain(`content="${cspText('meta')}"`);
    expect(html).not.toMatch(/<script(?![^>]*\bsrc=)[^>]*>|<style|\son\w+=|nonce/);
    expect(html).not.toMatch(/(src|href)="(https?:)?\/\//);
  });

  it('caches every file for offline use, WebAssembly and licences included', () => {
    const sw = read('sw.js');
    for (const f of files) expect(sw, f).toContain(f);
    expect(files.filter((f) => f.endsWith('.wasm')).length).toBeGreaterThanOrEqual(2);
    expect(files.some((f) => f.endsWith('index.html'))).toBe(true);
    expect(files.some((f) => f.endsWith('licences.txt'))).toBe(true);
    expect(read('_headers')).toContain(cspText('header'));
  });

  it('ships the notices of everything inside it', () => {
    const notices = read('licences.txt');
    for (const name of ['UEFITool', 'IFRExtractor-RS', 'canvaskit-wasm', 'react ', 'react-dom', 'scheduler', 'zustand', 'idb', 'fflate', 'nom-', 'Emscripten', 'musl', 'libc++']) expect(notices, name).toContain(name);
    expect(notices.match(/Redistribution and use in source and binary forms/gi)!.length).toBeGreaterThanOrEqual(3);
  });
});
