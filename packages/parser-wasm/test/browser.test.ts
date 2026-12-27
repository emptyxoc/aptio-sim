// The wasm file in a real browser worker, through the Vite dev server and through a Vite build.
import { existsSync, readFileSync, rmSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { LOCAL_IMAGES, hasImage } from '@aptio/test-corpus';
import { chromium } from 'playwright';
import type { Browser } from 'playwright';
import { build, createServer, preview } from 'vite';
import type { InlineConfig } from 'vite';
import { createUnpackEngine, toFirmwareModules } from '../src/index.ts';

const ID = process.env.APTIO_BROWSER_IMAGE ?? 'asus-m7-impact-3503';
const root = fileURLToPath(new URL('./browser', import.meta.url));
const outDir = fileURLToPath(new URL('../../../.toolchain/tmp/wasm-builder/browser-dist', import.meta.url));
// The policy the app uses, without its development nonces
const policy = "default-src 'none'; script-src 'self' 'wasm-unsafe-eval'; worker-src 'self'; connect-src 'self'; img-src data:";
const config: InlineConfig = {
  configFile: false,
  cacheDir: `${outDir}-cache`,
  root,
  base: './',
  logLevel: 'warn',
  worker: { format: 'es' },
  build: { outDir, emptyOutDir: true, target: 'es2024', assetsInlineLimit: 0, modulePreload: { polyfill: false } },
};

function browserPath(): boolean {
  try { return existsSync(chromium.executablePath()); } catch { return false; }
}

describe.skipIf(!hasImage(ID) || !browserPath())(`browser worker: ${ID}`, () => {
  // The body runs even when the suite is skipped
  const image = hasImage(ID) ? new Uint8Array(readFileSync(LOCAL_IMAGES.find((i) => i.id === ID)!.path)) : new Uint8Array(0);
  let browser: Browser;
  let expected: { nodes: number; modules: string[]; sectionBytes: number };

  beforeAll(async () => {
    const result = (await createUnpackEngine()).unpack(image);
    const modules = toFirmwareModules(result);
    expected = {
      nodes: result.nodes.length,
      modules: modules.map((m) => m.id),
      sectionBytes: modules.reduce((sum, m) => sum + m.sections.reduce((n, s) => n + s.data.length, 0), 0),
    };
    result.dispose();
    browser = await chromium.launch();
  });
  afterAll(async () => {
    await browser?.close();
    rmSync(outDir, { recursive: true, force: true });
  });

  async function check(url: string): Promise<void> {
    const page = await browser.newPage();
    const faults: string[] = [];
    page.on('pageerror', (e) => faults.push(String(e)));
    page.on('console', (m) => { if (m.type() === 'error') faults.push(m.text()); });
    await page.route('**/image.bin', (route) => route.fulfill({ contentType: 'application/octet-stream', body: Buffer.from(image) }));
    await page.goto(url);
    await page.waitForFunction(() => 'unpackInWorker' in window);
    const answer = await page.evaluate(() => window.unpackInWorker('./image.bin'));
    expect(faults).toEqual([]);
    expect(answer).toMatchObject({ ok: true, ...expected });
    if (answer.ok) expect(answer.formTexts).toBeGreaterThan(0);
    if (answer.ok) console.log(url, `${(answer.stats.millis / 1000).toFixed(2)} s, wasm ${Math.round(answer.stats.wasmBytes / 1048576)} MB`);
    await page.close();
  }

  it('through the dev server', async () => {
    const server = await createServer({ ...config, server: { host: '127.0.0.1', port: 0 } });
    try {
      await server.listen();
      await check(server.resolvedUrls!.local[0]!);
    } finally { await server.close(); }
  });

  it('as a build, under the content security policy of the app', async () => {
    await build(config);
    const server = await preview({ ...config, preview: { host: '127.0.0.1', port: 0, headers: { 'Content-Security-Policy': policy } } });
    try {
      await check(server.resolvedUrls!.local[0]!);
    } finally { await server.close(); }
  });
});
