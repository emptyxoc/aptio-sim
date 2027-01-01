import type { FirmwareModel, HostRequest, PackView, SceneRegion } from '@aptio/contracts';
import { applySettingEffects, createRuntimeProvider } from '@aptio/bindings';
import { createSession } from '@aptio/form-engine';
import { createHardwareStore, presetFromIdentity, presetsFor } from '@aptio/hardware-sim';
import { createRasterHost, loadCanvasKit } from '@aptio/renderer';
import { afterEach, beforeAll, describe, expect, it } from 'vitest';
import { choosePack } from '../../src/index.ts';
import { hasImage, loadModel } from '../asus/drive.ts';

let ck: unknown;
beforeAll(async () => { ck = await loadCanvasKit(); });
const open: { dispose(): void }[] = [];
afterEach(() => { for (const d of open.splice(0)) d.dispose(); });

function drive(model: FirmwareModel) {
  const pack = choosePack(model.interface, model.identity);
  const size = pack.sizes[0]!;
  const session = createSession(model, { now: () => new Date(2013, 0, 23, 19, 27, 8).getTime() });
  const own = presetFromIdentity(model.identity, model.variants);
  const presets = [...(own ? [own] : []), ...presetsFor(model.identity, model.variants)];
  const hardware = createHardwareStore({ presets, ...(presets[0] ? { presetId: presets[0].id } : {}), clockMs: Date.UTC(2013, 0, 23, 19, 27, 8) });
  session.setRuntimeProvider(createRuntimeProvider(model, hardware));
  applySettingEffects(session, hardware);
  const requests: HostRequest[] = [];
  const host = createRasterHost({ canvasKit: ck as never, size });
  const view: PackView = pack.createView({
    session, hardware, resources: model.resources, identity: model.identity, interface: model.interface, canvasKit: ck, size,
    requestRedraw() {}, request: (r) => { requests.push(r); },
  });
  const frame = (): void => { host.draw(view, 0); };
  open.push({ dispose() { view.dispose(); host.dispose(); } });
  frame();
  return {
    pack, requests,
    all: (): SceneRegion[] => view.regions(),
    labels: (role: string): string[] => view.regions().filter((r) => r.role === role).map((r) => r.label ?? ''),
    value(prompt: string): string | undefined {
      const row = view.regions().find((r) => r.role === 'row' && r.label === prompt);
      return view.regions().find((r) => r.id === `value:${row?.rowKey}`)?.label;
    },
    key(...keys: string[]): void { for (const key of keys) { view.key({ key, shift: false, ctrl: false, alt: false }); frame(); } },
  };
}

const TABS = ['M.I.T.', 'System', 'BIOS Features', 'Peripherals', 'Power Management', 'Save & Exit'];
for (const [id, family, second, other] of [['gb-z77x-up7-f5', 'gigabyte-z77', 'System', 'F1'], ['gb-soc-force-x04', 'gigabyte-z97', 'System Information', 'F2']] as const) {
  describe.skipIf(!hasImage(id))(id, () => {
    it('is drawn with its picture skin', async () => {
      const d = drive(await loadModel(id));
      expect(d.pack.family).toBe(family);
      expect(d.labels('tab')).toEqual(TABS.map((t) => (t === 'System' ? second : t)));
      expect(d.all().find((r) => r.id === 'version')?.label).toMatch(/^Copyright \(C\) 201[14] American Megatrends, Inc\.$/);
      expect(d.all().filter((r) => r.id.startsWith('legend:')).map((r) => r.label)).toContain('ESC/Right Click: Exit');
      const { width, height } = d.pack.sizes[0]!;
      for (const { rect: r } of d.all()) expect(r.x >= 0 && r.y >= 0 && r.x + r.width <= width && r.y + r.height <= height).toBe(true);
    });

    it('opens a submenu with its path and every tab without a crash', async () => {
      const d = drive(await loadModel(id));
      d.key('ArrowDown', 'Enter');
      expect(d.all().find((r) => r.id === 'path')?.label).toBe('M.I.T.\\Advanced Frequency Settings');
      d.key('Escape');
      for (let i = 0; i < 6; i++) d.key('ArrowRight', 'ArrowDown', 'End', 'PageUp', 'Home');
      // The other mode is drawn, or the board says that it is not.
      d.key(other);
      expect(d.requests.some((r) => r.type === 'blocked-function') || d.all().some((r) => r.id === '3d')).toBe(true);
    });
  });
}

describe.skipIf(!hasImage('gb-z77x-up7-f5'))('gb-z77x-up7-f5 against F12 pictures of a real board', () => {
  it('prints the System page the same way', async () => {
    const d = drive(await loadModel('gb-z77x-up7-f5'));
    d.key('ArrowRight');
    expect(['Model Name', 'BIOS Version', 'BIOS Date', 'BIOS ID'].map((p) => d.value(p))).toEqual(['Z77X-UP7', 'F5', '11/22/2012', '8A21AG01']);
    expect(d.value('System Date')).toBe('[Wednesday 01/23/2013]');
    expect(d.value('System Time')).toBe('[19:27:08]');
  });
});

for (const [id, family] of [['gb-z790-elite-fp', 'gigabyte-uc'], ['gb-z490-elite-f25a', 'gigabyte-classic'], ['gb-z170x-soc-force-f20k', 'gigabyte-edge']] as const) {
  describe.skipIf(!hasImage(id))(id, () => {
    it('is drawn by its own pack, and every tab opens', async () => {
      const d = drive(await loadModel(id));
      expect(d.pack.family).toBe(family);
      expect(d.labels('tab').length).toBeGreaterThan(4);
      // The newer two start on an empty list of favourites.
      d.key('ArrowRight');
      expect(d.labels('row').length).toBeGreaterThan(3);
      for (let i = 0; i < 8; i++) d.key('ArrowRight', 'ArrowDown', 'Enter', 'Escape', 'Home');
    });
  });
}

describe.skipIf(!hasImage('gb-z77x-up7-f5'))('rows that need an unlocked processor on gb-z77x-up7-f5', () => {
  it('shows one turbo ratio for each core and one memory profile row', async () => {
    const d = drive(await loadModel('gb-z77x-up7-f5'));
    d.key('ArrowDown', 'Enter');
    expect(d.labels('row')).toContain('CPU/PCIe Base Clock');
    d.key('ArrowDown', 'ArrowDown', 'ArrowDown', 'Enter');
    expect(d.labels('row').filter((l) => l.trim().startsWith('Turbo Ratio')).map((l) => l.trim())).toEqual([1, 2, 3, 4].map((n) => `Turbo Ratio (${n}-Core Active)`));
    d.key('Escape', 'Escape', 'ArrowDown', 'Enter');
    expect(d.labels('row').filter((l) => l.startsWith('Extreme Memory Profile'))).toHaveLength(1);
  });

  it('writes the names of the 3D Power settings instead of 255', async () => {
    const d = drive(await loadModel('gb-z77x-up7-f5'));
    d.key('ArrowDown', 'ArrowDown', 'ArrowDown', 'Enter', 'Enter');
    expect(d.value('PWM Phase Control')).toBe('Auto');
    expect(d.all().filter((r) => r.id.startsWith('value:') && /^(?:255|65535)$/.test(r.label ?? ''))).toEqual([]);
  });
});

describe.skipIf(!hasImage('gb-soc-force-x04'))('gb-soc-force-x04 against a picture of a review', () => {
  it('has the rows of the frequency page', async () => {
    const d = drive(await loadModel('gb-soc-force-x04'));
    d.key('ArrowDown', 'Enter');
    expect(d.labels('row').filter((l) => l.trim() !== '')).toEqual([
      'Performance Upgrade', 'CPU Base Clock', 'Spread Spectrum Control', 'Host Clock Value', 'Processor Graphics Clock', 'CPU Upgrade', 'CPU Clock Ratio',
      'CPU Frequency', 'Advanced CPU Core Settings', 'Extreme Memory Profile(X.M.P.)', 'System Memory Multiplier', 'Memory Frequency(MHz)',
    ]);
    expect(d.value('Spread Spectrum Control')).toBe('Auto');
  });
});

describe.skipIf(!hasImage('gb-x670e-master-f43'))('X670E AORUS MASTER F43: a theme of 2023 in the engine of 2025', () => {
  it('has the tabs, buttons and mode tabs of that theme', async () => {
    const d = drive(await loadModel('gb-x670e-master-f43'));
    expect(d.pack.family).toBe('gigabyte-uc2');
    expect(d.labels('tab')).toEqual(['Favorites (F11)', 'Tweaker', 'Settings', 'System Info', 'Boot', 'Save & Exit']);
    expect(d.all().filter((r) => r.role === 'tab').map((r) => r.rect.x)).toEqual([40, 352, 664, 976, 1288, 1600]);
    expect(d.all().filter((r) => r.id.startsWith('button:')).map((r) => r.label)).toEqual(['Smart Fan 6 [F6]', 'Q-Flash [F8]', 'Help (F1)', 'Search']);
    expect(d.all().some((r) => r.id.startsWith('icon:'))).toBe(false);
    expect(d.all().find((r) => r.id === 'mode:easy')?.rect.x).toBe(876);
    expect(d.all().find((r) => r.id === 'back')).toBeUndefined();
    d.key('F2');
    expect(d.all().some((r) => r.id === 'easy')).toBe(true);
  }, 60_000);

  it('shows the way back in a submenu', async () => {
    const d = drive(await loadModel('gb-x670e-master-f43'));
    d.key('ArrowRight', 'ArrowRight', 'ArrowDown', 'Enter');
    expect(d.all().find((r) => r.id === 'path')?.label).toBe('Settings \\ IO Ports');
    expect(d.all().find((r) => r.id === 'back')?.label).toBe('Back');
    d.key('Escape');
    expect(d.all().find((r) => r.id === 'back')).toBeUndefined();
  }, 60_000);
});

// The order comes from the table of the drawing module, not from AMITSE's list of pages.
for (const [id, family, tabs] of [
  ['h170n-wifi-f4', 'gigabyte-flat', ['M.I.T.', 'System', 'BIOS', 'Peripherals', 'Chipset', 'Power', 'Save & Exit']],
  ['ax370-gaming3-f21', 'gigabyte-edge', ['M.I.T.', 'System', 'BIOS', 'Peripherals', 'Chipset', 'Power', 'Save & Exit']],
] as const) {
  describe.skipIf(!hasImage(id))(id, () => {
    it('has the tabs of its own table, and every one opens', async () => {
      const d = drive(await loadModel(id));
      expect(d.pack.family).toBe(family);
      expect(d.labels('tab')).toEqual(tabs);
      for (let i = 0; i < 8; i++) d.key('ArrowRight', 'ArrowDown', 'Enter', 'Escape', 'Home');
      const { width, height } = d.pack.sizes[0]!;
      for (const { rect: r } of d.all()) expect(r.x >= 0 && r.y >= 0 && r.x + r.width <= width && r.y + r.height <= height).toBe(true);
    });
  });
}
