import type { FirmwareModel, HostRequest, PackView, SceneRegion } from '@aptio/contracts';
import { createRuntimeProvider } from '@aptio/bindings';
import { buildDemoModel, createSession } from '@aptio/form-engine';
import { createHardwareStore, presetFromIdentity, presetsFor } from '@aptio/hardware-sim';
import { createRasterHost, loadCanvasKit } from '@aptio/renderer';
import { afterEach, beforeAll, describe, expect, it } from 'vitest';
import { packs } from '../../src/gigabyte/index.ts';
import { splitCardValue } from '../../src/gigabyte/view.ts';
import { readLineMetrics } from '../../src/gigabyte/page.ts';
import type { GigabyteView } from '../../src/gigabyte/view.ts';
import { choosePack } from '../../src/index.ts';
import { hasImage, loadModel } from '../asus/drive.ts';

let ck: unknown;
beforeAll(async () => { ck = await loadCanvasKit(); });
const open: { dispose(): void }[] = [];
afterEach(() => { for (const d of open.splice(0)) d.dispose(); });

function drive(model: FirmwareModel, language?: string) {
  const size = { width: 1920, height: 1080 };
  const session = createSession(model);
  if (language) session.language = language;
  const own = presetFromIdentity(model.identity, model.variants);
  const presets = [...(own ? [own] : []), ...presetsFor(model.identity, model.variants)];
  const hardware = createHardwareStore({ presets, ...(presets[0] ? { presetId: presets[0].id } : {}), clockMs: Date.UTC(2026, 0, 2, 3, 4, 0) });
  session.setRuntimeProvider(createRuntimeProvider(model, hardware));
  const requests: HostRequest[] = [];
  const host = createRasterHost({ canvasKit: ck as never, size });
  const view = packs[0]!.createView({
    session, hardware, resources: model.resources, identity: model.identity, interface: model.interface, canvasKit: ck, size,
    requestRedraw() {}, request: (r) => { requests.push(r); },
  }) as PackView as GigabyteView;
  const frame = (): void => { host.draw(view, 0); };
  const region = (id: string): SceneRegion => {
    const r = view.regions().find((x) => x.id === id);
    if (!r) throw new Error(`No region "${id}".`);
    return r;
  };
  const d = {
    view, requests, session, region,
    at: (id: string): number[] => { const { x, y, width, height } = region(id).rect; return [x, y, width, height]; },
    key(...keys: string[]): void { for (const key of keys) { view.key({ key, shift: false, ctrl: false, alt: false }); frame(); } },
    click(id: string): void {
      const { rect } = region(id);
      const at = { x: rect.x + (rect.width >> 1), y: rect.y + (rect.height >> 1), button: 0 as const };
      for (const type of ['move', 'down', 'up'] as const) view.pointer({ type, ...at });
      frame();
    },
    tab(title: string): void { view.controller.selectTab(view.controller.tabs.findIndex((t) => t.title === title)); frame(); },
    dispose(): void { view.dispose(); host.dispose(); },
  };
  open.push(d);
  frame();
  return d;
}

describe('without a Gigabyte image', () => {
  it('says so when the file gave no page layout', () => {
    const d = drive(buildDemoModel());
    expect(d.region('no-layout').label).toMatch(/No page layout/);
    d.key('ArrowRight', 'ArrowDown', 'Enter', 'Escape', 'F10');
  });

  it('is not declared finished', () => { expect([packs[0]!.finished, packs[0]!.verifiedBoards]).toEqual([false, []]); });

  it('splits the value of a card the way the setup does', () => {
    expect(splitCardValue('5100.00MHz')).toEqual({ number: '5100.00', unit: 'MHz', extra: '' });
    expect(splitCardValue('5.1GHz|x51')).toEqual({ number: '5.1', unit: 'GHz', extra: 'x51' });
    expect(splitCardValue('-')).toEqual({ number: '-', unit: '', extra: '' });
  });

  it('rejects broken font files', () => {
    expect(readLineMetrics(new Uint8Array(4))).toBeNull();
    const lying = new Uint8Array(64);
    lying.set([0, 1, 0, 0, 0xff, 0xff]);
    lying.set([0x68, 0x68, 0x65, 0x61, 0, 0, 0, 0, 0xff, 0xff, 0xff, 0xff], 12);
    expect(readLineMetrics(lying)).toBeNull();
  });
});

describe.skipIf(!hasImage('gb-x870-tachyon-f10'))('X870 AORUS TACHYON ICE F10', () => {
  let model: FirmwareModel;
  beforeAll(async () => { model = await loadModel('gb-x870-tachyon-f10'); }, 60_000);

  it('is chosen, and puts the parts where the code puts them', () => {
    expect(choosePack(model.interface, model.identity).id).toBe('gigabyte-uc2');
    const d = drive(model);
    d.tab('Tweaker');
    expect(d.at('menu')).toEqual([45, 202, 1355, 708]);
    expect(d.at('info-panel')).toEqual([1402, 172, 472, 768]);
    expect(d.at('help')).toEqual([45, 910, 1240, 140]);
    expect([d.at('button:A100C103'), d.at('button:A100C104')]).toEqual([[1664, 952, 200, 44], [1456, 952, 200, 44]]);
    expect(d.at('tab:0').slice(0, 2)).toEqual([40, 122]);
    const rows = d.view.regions().filter((r) => r.role === 'row');
    expect(rows.slice(0, 3).map((r) => [r.rect.x, r.rect.y, r.rect.height])).toEqual([[47, 202, 32], [47, 234, 32], [47, 266, 32]]);
  });

  it('names the buttons as the image does, in any language', () => {
    expect([drive(model).region('button:A100C104').label, drive(model).region('button:A100C103').label]).toEqual(['Smart Fan 6 [F6]', 'Q-Flash [F8]']);
    expect(drive(model, 'de-DE').region('button:A100C103').label).toBe('Q-Flash [F8]');
  });

  it('shows values without brackets and changes them', () => {
    const d = drive(model);
    d.tab('Tweaker');
    const mode = d.view.controller.rows.find((r) => r.prompt.trim() === 'CPU Ratio Mode')!;
    expect(d.region(`value:${mode.key}`).label).toBe('All cores');
    d.key('Enter', 'ArrowDown', 'Enter');
    expect(d.region(`value:${mode.key}`).label).toBe('Per CCX');
    d.key('F10');
    expect(d.view.regions().filter((r) => r.id.startsWith('button:') && r.focused !== undefined).length).toBeGreaterThan(1);
    d.key('Escape');
    expect(d.view.controller.overlay).toBeNull();
  });

  it('opens the windows behind the buttons', () => {
    const d = drive(model);
    for (const [button, dialog] of [['button:A100C103', 'flash-window'], ['button:A100C104', 'fan-window']] as const) {
      d.click(button);
      expect(d.region(dialog).role).toBe('dialog');
      d.key('Escape');
    }
    d.click('language');
    expect(d.view.controller.overlay?.kind).toBe('options');
    expect(d.requests).toEqual([]);
  });

  it('fills the information panel from the form the setup uses', () => {
    const d = drive(model);
    expect(d.region('info-panel').origin?.tag).toBe('extracted');
    const cards = d.view.regions().filter((r) => r.id.startsWith('panel:') && r.label !== '');
    expect(cards.map((r) => r.label!.split(':')[0])).toEqual(
      ['CPU', 'Frequency', 'Temperature', 'BCLK', 'Voltage', 'Memory', 'Frequency', 'Size', 'Voltage', 'PM VCC18', '+5V', '+12V']);
    // Two cards side by side, the next pair 70 below; the heading takes 36.
    expect(cards.slice(0, 4).map((r) => [r.rect.x, r.rect.y])).toEqual([[1434, 212], [1434, 248], [1690, 248], [1434, 318]]);
    expect(cards[2]!.label).toMatch(/°C$/);
    expect(cards[3]!.label).toMatch(/^BCLK: \d{2,3}\.\d+MHz$/);
  });

  it('writes "Auto" for the settings the overclocking service lists', () => {
    const d = drive(model);
    d.tab('Tweaker');
    const row = (prompt: string) => d.view.controller.rows.find((r) => r.prompt.trim() === prompt)!;
    expect([row('CPU Vcore').valueText, row('CPU Vcore').valueOrigin.tag]).toEqual(['Auto', 'extracted']);
    // Whether this one has an "Auto" entry is set at run time, so it stays marked as a guess.
    expect([row('CPU Clock Ratio').valueText, row('CPU Clock Ratio').valueOrigin.tag]).toEqual(['Auto', 'inferred']);
    d.session.setValue(row('CPU Vcore').key, 1);
    expect(row('CPU Vcore').valueText).toBe('Normal');
  });

  it('jumps to the tab that names its key', () => {
    const d = drive(model);
    d.tab('Boot');
    d.key('F11');
    expect(d.view.controller.tabBar.index).toBe(0);
  });

  it('keeps the clock out of comparisons', () => {
    const d = drive(model);
    expect(d.view.masks()).toContainEqual(d.region('clock').rect);
  });
});

describe.skipIf(!hasImage('gb-x870-elite-f13g'))('X870 AORUS ELITE F13g', () => {
  it('writes "Auto" for both kinds of overclocking settings', async () => {
    const d = drive(await loadModel('gb-x870-elite-f13g'));
    d.tab('Tweaker');
    for (const prompt of ['CPU Clock Ratio', 'System Memory Multiplier', 'CPU Vcore']) {
      expect(d.view.controller.rows.find((r) => r.prompt.trim() === prompt)?.valueText, prompt).toBe('Auto');
    }
  }, 60_000);
});

describe.skipIf(!hasImage('gb-z890-tachyon-f2'))('Z890 AORUS TACHYON ICE F2', () => {
  it('draws with the same code', async () => {
    const d = drive(await loadModel('gb-z890-tachyon-f2'));
    expect(d.region('button:A100C104').label).toBe('Smart Fan 6 [F6]');
    d.tab('Tweaker');
    // The table names no prompt for these two, only their place in the settings.
    for (const prompt of ['Performance CPU Clock Ratio', 'Max Ring Ratio', 'Min Ring Ratio', 'CPU VNNAON']) {
      expect(d.view.controller.rows.find((r) => r.prompt.trim() === prompt)?.valueText, prompt).toBe('Auto');
    }
    for (let i = 0; i < d.view.controller.tabs.length; i++) d.key('ArrowRight');
    expect(d.view.regions().some((r) => r.role === 'tab')).toBe(true);
  }, 60_000);
});
