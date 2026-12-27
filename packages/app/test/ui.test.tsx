import { readdirSync, readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import { createAppStore } from '../src/state/app-store.ts';
import type { Flow } from '../src/state/flow.ts';
import { memoryStorage } from '../src/storage/storage.ts';
import { App } from '../src/ui/App.tsx';
import { regionAt } from '../src/ui/BiosStage.tsx';
import { AppContext } from '../src/ui/context.ts';
import { parseProfile } from '../src/ui/ProfilesPanel.tsx';
import { demoResult, FakeWorker } from './helpers.ts';

async function page(flow: Flow): Promise<string> {
  const storage = memoryStorage();
  const store = await createAppStore({ storage, version: '1', analyser: 'a1', now: () => 0, createWorker: () => new FakeWorker() });
  // Static rendering reads the state the store was made with.
  store.getInitialState = () => ({ ...store.getState(), flow });
  return renderToStaticMarkup(<AppContext value={{ store, storage, version: '1' }}><App /></AppContext>);
}
const file = { name: '<img src=x onerror=alert(1)>.cap', size: 1024 };
const EVIL = '<script>alert(1)</script>';

describe('pages', () => {
  it('start page has the file input and says that nothing is uploaded', async () => {
    const html = await page({ step: 'start' });
    expect(html).toMatch(/<input[^>]*data-testid="file-input"[^>]*type="file"/);
    expect(html).not.toMatch(/<input[^>]*accept=/);
    expect(html).toContain('It is not uploaded');
    expect(html).toContain('About and licences');
    expect(html).toContain('href="https://github.com/emptyxoc/aptio-sim"');
  });

  it('shows firmware text as text only', async () => {
    const result = demoResult();
    result.model.identity.board = { value: EVIL, confidence: 'high', source: EVIL, origin: { tag: 'extracted' } };
    result.model.warnings = [{ code: 'x', severity: 'warn', message: EVIL }];
    const html = await page({ step: 'report', file, result, stored: false });
    expect(html).not.toContain('<script>');
    expect(html).not.toContain('<img');
    expect(html).toContain('&lt;script&gt;');
    expect(html).toContain('data-level=');
  });

  it('report shows the label of the pack in use, not the claim of the analysis', async () => {
    const result = demoResult();
    result.model.interface = { ...result.model.interface, family: 'a-family-without-a-pack', fidelity: 'verified' };
    const html = await page({ step: 'report', file, result, stored: false });
    expect(html).not.toMatch(/Family match|Verified/);
    expect(html).toContain('fidelity-fallback');
  });

  it('hides private values until asked', async () => {
    const result = { ...demoResult(), privateData: [{ kind: 'serial' as const, label: 'Serial', value: 'SECRET-123' }] };
    const html = await page({ step: 'report', file, result, stored: false });
    expect(html).toContain('One value in this file');
    expect(html).not.toContain('SECRET-123');
  });

  it('offers no simulator at level 1', async () => {
    const result = demoResult();
    result.model.level = 1;
    expect(await page({ step: 'report', file, result, stored: false })).toMatch(/<button[^>]*data-testid="launch"[^>]*disabled/);
  });

  it('explains a rejected file, a failed analysis and a ZIP with several images', async () => {
    const rejected = await page({ step: 'rejected', file, family: 'insyde', title: 'Insyde firmware', explanation: 'Not AMI.' });
    expect(rejected).toContain('data-testid="reject"');
    expect(rejected).toContain('Insyde firmware');
    expect(await page({ step: 'failed', file, code: 'timeout', message: 'Stopped after 60 seconds.' })).toContain('data-testid="analysis-error"');
    expect(await page({ step: 'choose', jobId: 1, file, candidates: [{ path: 'a/b.rom', size: 9, score: 1 }] })).toContain('data-testid="zip-choice"');
  });
});

it('finds the most specific region', () => {
  const r = (id: string, x: number, width: number) => ({ id, role: 'region' as const, rect: { x, y: 0, width, height: 10 } });
  expect(regionAt([r('page', 0, 100), r('row', 10, 20), r('far', 90, 10)], 15, 5)?.id).toBe('row');
  expect(regionAt([r('page', 0, 100)], 100, 5)).toBeNull();
});

it('accepts only profile files', () => {
  const good = { format: 'aptio-sim-profile', version: 1, name: 'n', createdAt: '', firmware: {}, values: [{ formSetGuid: 'G', formId: 1, prompt: 'p', value: 1 }] };
  expect(parseProfile(JSON.stringify(good))?.name).toBe('n');
  for (const bad of ['', 'null', '[]', '{}', JSON.stringify({ ...good, version: 2 }), JSON.stringify({ ...good, values: [1] })]) expect(parseProfile(bad)).toBeNull();
});

it('source uses no raw HTML and no outside address', () => {
  const src = fileURLToPath(new URL('../src/', import.meta.url));
  for (const e of readdirSync(src, { recursive: true, withFileTypes: true })) {
    if (!e.isFile()) continue;
    // The one allowed address: a link the user clicks. The app itself never connects to it.
    const text = readFileSync(`${e.parentPath}/${e.name}`, 'utf8').replace('<a href="https://github.com/emptyxoc/aptio-sim"', '<a');
    expect(text, e.name).not.toMatch(/dangerouslySetInnerHTML|innerHTML|https?:\/\//);
  }
});
