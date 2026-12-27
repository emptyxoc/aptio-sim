// The production build in a real browser, with real images from this machine. Skips without them.
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { hasImage, LOCAL_IMAGES } from '@aptio/test-corpus';
import { zipSync } from 'fflate';
import { chromium, type Browser, type BrowserContext, type Page } from 'playwright';
import { build, preview, type PreviewServer } from 'vite';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

const STOCK = 'gb-mb10-ds1-f11';
/** AMIBIOS 8 by its mark, but without the modules a setup needs. */
const BROKEN = Buffer.alloc(0x80000, 0x20);
BROKEN.write('AMIBIOSC0800', 0x20000, 'latin1');
const OTHERS = [
  { id: 'asus-m11-gene-1602', board: 'ROG MAXIMUS XI GENE', tabs: ['My Favorites', 'Main', 'Extreme Tweaker', 'Advanced', 'Monitor', 'Boot', 'Tool', 'Exit'] },
  { id: 'gb-x870-tachyon-f10', board: 'X870 AORUS TACHYON ICE', tabs: ['Favorites (F11)', 'Tweaker', 'Settings', 'System Info', 'Boot', 'Save & Exit'] },
  { id: 'msi-z790-a-aj', board: 'Z790-A', tabs: ['Settings', 'Overclocking', 'M-Flash'] },
  { id: 'msi-z87-g45-gaming-19', board: 'Z87-G45', tabs: ['Settings', 'M-Flash'] },
  { id: 'msi-b450-tomahawk-jb', board: 'B450 TOMAHAWK', tabs: ['System Status', 'Security', 'Save & Exit'] },
  { id: 'msi-x870-tomahawk-a94', board: 'MAG X870 TOMAHAWK WIFI', tabs: ['System Status', 'Advanced', 'Security', 'Boot', 'Save & Exit', 'Overclocking'] },
];
/** Set APTIO_SHOTS to a folder outside the repository to look at the pages. */
const shots = process.env.APTIO_SHOTS;

const bytesOf = (id: string): Buffer => readFileSync(LOCAL_IMAGES.find((i) => i.id === id)!.path);
function browserInstalled(): boolean {
  try { return existsSync(chromium.executablePath()); } catch { return false; }
}

describe.skipIf(!browserInstalled() || !hasImage(STOCK))('built app in a browser', () => {
  let dir: string;
  let server: PreviewServer;
  let browser: Browser;
  let url: string;

  beforeAll(async () => {
    dir = mkdtempSync(join(tmpdir(), 'aptio-e2e-'));
    if (shots) mkdirSync(shots, { recursive: true });
    const root = fileURLToPath(new URL('../', import.meta.url));
    const configFile = join(root, 'vite.config.ts');
    await build({ configFile, root, logLevel: 'error', build: { outDir: dir, emptyOutDir: true } });
    server = await preview({ configFile, root, logLevel: 'error', build: { outDir: dir }, preview: { port: 5187, strictPort: false } });
    url = server.resolvedUrls!.local[0]!;
    browser = await chromium.launch();
  }, 120_000);
  afterAll(async () => {
    await browser?.close();
    await server?.close().catch(() => undefined);
    rmSync(dir, { recursive: true, force: true });
  });

  async function open(): Promise<{ context: BrowserContext; page: Page; faults: string[] }> {
    const context = await browser.newContext({ viewport: { width: 1440, height: 900 }, colorScheme: 'dark' });
    const page = await context.newPage();
    const faults: string[] = [];
    page.on('pageerror', (e) => faults.push(String(e)));
    page.on('console', (m) => { if (m.type() === 'error') faults.push(m.text()); });
    await page.goto(url);
    return { context, page, faults };
  }
  const id = (page: Page, name: string) => page.getByTestId(name);
  const load = (page: Page, name: string, buffer: Buffer) => id(page, 'file-input').setInputFiles({ name, mimeType: 'application/octet-stream', buffer });
  const shot = async (page: Page, name: string): Promise<void> => { if (shots) await page.screenshot({ path: join(shots, `${name}.png`) }); };
  const ready = (page: Page) => page.locator('[data-testid="bios-screen"][data-ready="true"]').waitFor({ timeout: 30_000 });
  const changed = async (page: Page): Promise<number> => Number(await id(page, 'bios-screen').getAttribute('data-changed'));
  const start = async (page: Page): Promise<void> => {
    await id(page, 'launch').click();
    await ready(page);
    await id(page, 'bios-screen').focus();
  };
  const toBoot = async (page: Page): Promise<void> => { for (let i = 0; i < 5; i++) await page.keyboard.press('ArrowRight'); };
  /** Two frames later, so the picture shows the last key. */
  const picture = async (page: Page): Promise<Buffer> => {
    await page.evaluate(() => new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r))));
    return id(page, 'bios-screen').screenshot();
  };

  it('keeps settings and profiles, works without a server, and deletes everything', async () => {
    const { context, page, faults } = await open();
    await load(page, 'flashabl.ROM', bytesOf(STOCK));
    await id(page, 'report').waitFor({ timeout: 60_000 });
    expect(await id(page, 'report').getAttribute('data-level')).toBe('3');
    expect(await page.locator('.launch-label').innerText()).toContain('In work, not checked');
    await start(page);
    await shot(page, 'stock-main');

    await toBoot(page);
    const before = await picture(page);
    let row = 0;
    for (; row < 12 && await changed(page) === 0; row++) {
      if (row > 0) await page.keyboard.press('ArrowDown');
      await page.keyboard.press('+');
    }
    expect(await changed(page)).toBeGreaterThan(0);
    const edited = await picture(page);
    expect(edited.equals(before)).toBe(false);
    await shot(page, 'stock-boot-changed');

    await id(page, 'panel-profiles').click();
    await id(page, 'profile-name').fill('My profile');
    await id(page, 'profile-save').click();
    await id(page, 'profile-item').waitFor();
    await shot(page, 'panel-profiles');
    await id(page, 'panel-profiles').click();

    // The legend of this board says F10: Save & Exit.
    await id(page, 'bios-screen').focus();
    await page.keyboard.press('F10');
    await shot(page, 'stock-save-dialog');
    await page.keyboard.press('Enter');
    await id(page, 'setup-closed').waitFor();
    expect(await id(page, 'setup-closed').innerText()).toContain('were saved');

    // The simulator hides the header with the label.
    await id(page, 'offline-ready').waitFor({ state: 'attached', timeout: 30_000 });
    await server.close();
    await context.setOffline(true);
    await expect(fetch(url)).rejects.toThrow();
    await page.reload();
    await id(page, 'offline-ready').waitFor({ timeout: 30_000 });

    await id(page, 'about').click();
    await expect.poll(() => id(page, 'licences').innerText()).toContain('UEFITool');
    await shot(page, 'about');
    await page.keyboard.press('Escape');

    await page.locator('.recent-open').click();
    await id(page, 'report').waitFor();
    await start(page);
    expect(await changed(page)).toBe(0);
    await id(page, 'panel-profiles').click();
    expect(await id(page, 'profile-item').innerText()).toContain('My profile');
    await id(page, 'panel-profiles').click();
    await id(page, 'bios-screen').focus();
    await toBoot(page);
    expect((await picture(page)).equals(before)).toBe(false);
    await shot(page, 'stock-boot-after-reload');

    await page.locator('#sim-back').click();
    await id(page, 'settings').click();
    await shot(page, 'settings');
    await id(page, 'delete-all').click();
    await id(page, 'delete-all-confirm').click();
    await page.getByText('All stored data was deleted.').waitFor();
    const left = await page.evaluate(() => new Promise<Record<string, number>>((resolve, reject) => {
      const request = indexedDB.open('aptio-sim');
      request.onerror = () => reject(request.error);
      request.onsuccess = () => {
        const db = request.result;
        const names = [...db.objectStoreNames];
        if (names.length === 0) { resolve({}); return; }
        const out: Record<string, number> = {};
        const tx = db.transaction(names);
        for (const n of names) { const c = tx.objectStore(n).count(); c.onsuccess = () => { out[n] = c.result; }; }
        tx.oncomplete = () => { db.close(); resolve(out); };
      };
    }));
    expect(Object.entries(left).filter(([, n]) => n > 0)).toEqual([]);
    expect(await page.locator('.recent-open').count()).toBe(0);
    await page.reload();
    expect(await page.locator('.recent-open').count()).toBe(0);
    expect(faults).toEqual([]);
    await context.close();

    server = await preview({ configFile: fileURLToPath(new URL('../vite.config.ts', import.meta.url)), logLevel: 'error', build: { outDir: dir }, preview: { port: 5187, strictPort: false } });
    url = server.resolvedUrls!.local[0]!;
  }, 180_000);

  for (const image of OTHERS) {
    it.skipIf(!hasImage(image.id))(`${image.id}: report, honest label, simulator`, async () => {
      const { context, page, faults } = await open();
      await load(page, 'image.bin', bytesOf(image.id));
      await id(page, 'report').waitFor({ timeout: 60_000 });
      expect(await id(page, 'report').getAttribute('data-level')).toBe('3');
      const report = await id(page, 'report').innerText();
      expect(report).toContain(image.board);
      for (const tab of image.tabs) expect(report).toContain(tab);
      expect(await page.locator('.launch-label').innerText()).toContain(/^(asus|asrock-(?!z68)|gb|msi)/.test(image.id) ? 'In work, not checked' : "Not this board's interface");
      expect(report).not.toMatch(/Family match|Verified/);
      await start(page);
      if (report.includes('Setup variants')) expect(await page.getByLabel('Variant').locator('option:checked').innerText()).toMatch(/-b450-/.test(image.id) ? /^By processor: .*Vermeer/ : /^By processor: .*Granite Ridge/);
      await shot(page, `${image.id}-1`);
      await page.keyboard.press('ArrowRight');
      await picture(page);
      await shot(page, `${image.id}-2`);
      await id(page, 'panel-hardware').click();
      await shot(page, `${image.id}-hardware`);
      await id(page, 'panel-origins').click();
      await expect.poll(() => page.locator('.origin-layer .mark').count()).toBeGreaterThan(5);
      await shot(page, `${image.id}-origins`);
      expect(faults).toEqual([]);
      await context.close();
    }, 120_000);
  }

  it('asks which image of a ZIP, and explains files it cannot use', async () => {
    const { context, page, faults } = await open();
    const image = new Uint8Array(bytesOf(STOCK));
    await load(page, 'two.zip', Buffer.from(zipSync({ 'a/ONE.ROM': image, 'b/TWO.ROM': image }, { level: 1 })));
    await id(page, 'zip-choice').first().waitFor({ timeout: 60_000 });
    expect(await id(page, 'zip-choice').count()).toBe(2);
    await shot(page, 'zip-choice');
    await id(page, 'zip-choice').first().click();
    await id(page, 'report').waitFor({ timeout: 60_000 });

    await page.getByRole('button', { name: 'Open another file' }).last().click();
    await load(page, 'broken.rom', BROKEN);
    await id(page, 'reject').waitFor({ timeout: 60_000 });
    await shot(page, 'reject');
    await page.reload();
    const data = await page.evaluateHandle(() => { const d = new DataTransfer(); d.items.add(new File([new Uint8Array(4096).fill(7)], 'noise.bin')); return d; });
    await page.dispatchEvent('main', 'drop', { dataTransfer: data });
    await page.locator('[data-testid="reject"], [data-testid="analysis-error"]').waitFor({ timeout: 60_000 });
    await shot(page, 'noise');
    expect(faults).toEqual([]);
    await context.close();
  }, 120_000);

  it('asks for a wider window below 1100 pixels, and has a light look', async () => {
    const { context, page } = await open();
    await page.emulateMedia({ colorScheme: 'light' });
    await shot(page, 'start-light');
    expect(await page.locator('.too-narrow').isVisible()).toBe(false);
    await page.setViewportSize({ width: 1000, height: 800 });
    expect(await page.locator('.too-narrow').isVisible()).toBe(true);
    expect(await page.locator('.app').isVisible()).toBe(false);
    await context.close();
  });
});
