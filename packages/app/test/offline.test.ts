import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import vm from 'node:vm';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { cspDirectives, cspText, headersFile } from '../tools/csp.ts';
import { listBuildFiles, renderServiceWorker, writeOfflineFiles } from '../tools/sw-build.ts';

const SOURCE = readFileSync(fileURLToPath(new URL('../tools/sw-source.js', import.meta.url)), 'utf8');

describe('content security policy', () => {
  it('allows the own origin and WebAssembly only', () => {
    for (const target of ['header', 'meta'] as const) {
      const all = Object.values(cspDirectives(target)).flat();
      expect(new Set(all)).toEqual(new Set(["'none'", "'self'", "'wasm-unsafe-eval'"]));
      expect(cspDirectives(target)['connect-src']).toEqual(["'self'"]);
      expect(cspDirectives(target)['worker-src']).toEqual(["'self'"]);
    }
    expect(cspText('meta')).not.toContain('frame-ancestors');
    expect(cspText('header')).toContain("frame-ancestors 'none'");
  });
  it('differs in development only by a nonce', () => {
    expect(cspText('dev').replaceAll(" 'nonce-aptio-dev'", '')).toBe(cspText('header'));
  });
  it('is written to _headers for all paths', () => {
    expect(headersFile()).toContain(`/*\n  Content-Security-Policy: ${cspText('header')}\n`);
  });
});

describe('service worker', () => {
  let dir: string;
  beforeAll(() => {
    dir = mkdtempSync(join(tmpdir(), 'aptio-sw-'));
    mkdirSync(join(dir, 'assets'));
    for (const f of ['index.html', 'assets/a.js', 'assets/b.wasm', 'assets/a.js.map', 'sw.js', '_headers']) writeFileSync(join(dir, f), f);
  });
  afterAll(() => rmSync(dir, { recursive: true, force: true }));

  it('lists every file of the build except itself and the header file', () => {
    expect(listBuildFiles(dir)).toEqual(['assets/a.js', 'assets/b.wasm', 'index.html']);
  });

  it('gets a new version when any file changes', () => {
    const first = writeOfflineFiles(dir, SOURCE);
    expect(writeOfflineFiles(dir, SOURCE).version).toBe(first.version);
    writeFileSync(join(dir, 'assets/a.js'), 'changed');
    expect(writeOfflineFiles(dir, SOURCE).version).not.toBe(first.version);
    expect(readFileSync(join(dir, 'sw.js'), 'utf8')).toContain('"assets/b.wasm"');
  });

  it('refuses a source without the placeholders replaced', () => {
    expect(() => renderServiceWorker(`${SOURCE}\n// __APTIO_OTHER__`, [], 'v')).toThrow();
  });

  /** Runs the real worker code with a small cache and records network use. */
  function boot(files: string[], active = false) {
    const handlers: Record<string, (e: unknown) => void> = {};
    const stores = new Map<string, Map<string, string>>([['aptio-sim-app-old', new Map()], ['other', new Map()]]);
    const network: string[] = [];
    let skipped = 0;
    const cacheOf = (name: string) => {
      const map = stores.get(name) ?? stores.set(name, new Map()).get(name)!;
      return { addAll: async (rs: { url: string }[]) => { for (const r of rs) map.set(r.url, `cached ${r.url}`); }, match: async (k: string) => map.get(k), keys: async () => [...map.keys()] };
    };
    const scope = {
      registration: { scope: 'https://app.test/sim/', active: active ? {} : null }, location: { origin: 'https://app.test' },
      addEventListener: (name: string, fn: (e: unknown) => void) => { handlers[name] = fn; },
      skipWaiting: () => { skipped++; }, clients: { claim: async () => {} },
    };
    vm.runInNewContext(renderServiceWorker(SOURCE, files, 'v1'), {
      self: scope, URL, Promise, Request: class { url: string; constructor(url: string) { this.url = url; } },
      caches: { open: async (n: string) => cacheOf(n), keys: async () => [...stores.keys()], delete: async (n: string) => stores.delete(n) },
      fetch: async (r: { url: string }) => { network.push(r.url); return 'network'; },
    });
    const wait = async (name: string): Promise<void> => { let p: Promise<unknown> = Promise.resolve(); handlers[name]!({ waitUntil: (x: Promise<unknown>) => { p = x; } }); await p; };
    const get = async (url: string, extra: object = {}): Promise<unknown> => {
      let p: unknown = 'not handled';
      handlers.fetch!({ request: { method: 'GET', url, mode: 'no-cors', ...extra }, respondWith: (x: unknown) => { p = x; } });
      return p;
    };
    return { wait, get, stores, network, skips: () => skipped };
  }

  it('answers the whole app from the cache without the network', async () => {
    const sw = boot(['index.html', 'assets/a.js']);
    await sw.wait('install');
    await sw.wait('activate');
    expect([...sw.stores.keys()].sort()).toEqual(['aptio-sim-app-v1', 'other']);
    expect(await sw.get('https://app.test/sim/', { mode: 'navigate' })).toBe('cached https://app.test/sim/index.html');
    expect(await sw.get('https://app.test/sim/assets/a.js?x=1')).toBe('cached https://app.test/sim/assets/a.js');
    expect(sw.network).toEqual([]);
    expect(sw.skips()).toBe(1);
  });

  it('leaves other origins and uploads alone', async () => {
    const sw = boot(['index.html']);
    expect(await sw.get('https://elsewhere.test/x')).toBe('not handled');
    expect(await sw.get('https://app.test/sim/x', { method: 'POST' })).toBe('not handled');
  });

  it('lets an update wait while the old version is open', async () => {
    const sw = boot(['index.html'], true);
    await sw.wait('install');
    expect(sw.skips()).toBe(0);
  });
});
