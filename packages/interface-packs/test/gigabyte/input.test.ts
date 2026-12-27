import type { FirmwareModel, HostRequest, PackView, SceneRegion } from '@aptio/contracts';
import { createRuntimeProvider } from '@aptio/bindings';
import { createSession } from '@aptio/form-engine';
import { createHardwareStore, presetsFor } from '@aptio/hardware-sim';
import { createRasterHost, loadCanvasKit } from '@aptio/renderer';
import { beforeAll, describe, expect, it } from 'vitest';
import { packs } from '../../src/gigabyte/index.ts';
import type { GigabyteView } from '../../src/gigabyte/view.ts';
import { hasImage, loadModel } from '../asus/drive.ts';

describe.skipIf(!hasImage('gb-x870-tachyon-f10'))('typing and buttons, X870 AORUS TACHYON ICE F10', () => {
  let model: FirmwareModel;
  let ck: unknown;
  beforeAll(async () => { [ck, model] = await Promise.all([loadCanvasKit(), loadModel('gb-x870-tachyon-f10')]); }, 60_000);

  function drive() {
    const size = { width: 1920, height: 1080 };
    const session = createSession(model);
    const presets = presetsFor(model.identity, model.variants);
    const hardware = createHardwareStore({ presets, ...(presets[0] ? { presetId: presets[0].id } : {}) });
    session.setRuntimeProvider(createRuntimeProvider(model, hardware));
    const requests: HostRequest[] = [];
    const host = createRasterHost({ canvasKit: ck as never, size });
    const view = packs[0]!.createView({
      session, hardware, resources: model.resources, identity: model.identity, interface: model.interface, canvasKit: ck, size,
      requestRedraw() {}, request: (r) => { requests.push(r); },
    }) as PackView as GigabyteView;
    const frame = (): void => { host.draw(view, 0); };
    frame();
    const c = view.controller;
    const find = (label: string): SceneRegion => {
      const r = view.regions().find((x) => x.role === 'row' && x.label === label);
      if (!r) throw new Error(`No row "${label}".`);
      return r;
    };
    return {
      requests, c,
      tab(title: string): void { c.selectTab(c.tabs.findIndex((t) => t.title === title)); frame(); },
      key(...keys: string[]): void { for (const key of keys) { view.key({ key, shift: false, ctrl: false, alt: false }); frame(); } },
      click(label: string): void {
        const { rect } = find(label);
        for (const type of ['down', 'up'] as const) view.pointer({ type, x: rect.x + 40, y: rect.y + 8, button: 0 });
        frame();
      },
      select(label: string): void { c.focus(c.rows.findIndex((r) => r.prompt.trim() === label)); frame(); },
      shown: (label: string): string => c.rows.find((r) => r.prompt.trim() === label)?.valueText ?? '?',
      labels: (role: string): string[] => view.regions().filter((r) => r.role === role).map((r) => r.label ?? ''),
      here: (): string => c.rows[c.list.index]?.prompt ?? '',
      end(): void { view.dispose(); host.dispose(); },
    };
  }

  it('takes voltages the way the board does', () => {
    const d = drive();
    d.tab('Tweaker');
    d.click('CPU Vcore');
    d.key('1', '.', '2', '5', 'Enter');
    expect(d.shown('CPU Vcore')).toBe('1.250V');
    d.key('5', 'Enter');
    expect(d.shown('CPU Vcore')).toBe('Auto');
    d.select('System Memory Multiplier');
    d.key('6', '5', '5', '3', '5', 'Enter');
    expect(d.shown('System Memory Multiplier')).toBe('Auto');
    d.end();
  });

  it('does not open a wrong page for buttons of the vendor', () => {
    const d = drive();
    d.tab('Tweaker');
    d.select('Advanced Memory Settings');
    d.key('Enter');
    const page = d.c.ref;
    d.select('SPD Info');
    d.key('Enter');
    expect(d.c.ref).toEqual(page);
    expect(d.labels('dialog')).toEqual(['SPD Info']);
    d.key('Escape');
    expect(d.labels('dialog')).toEqual([]);
    expect(d.requests).toEqual([]);
    d.end();
  });

  it('selects a row with the first click after going back', () => {
    const d = drive();
    d.tab('Tweaker');
    d.click('Advanced Memory Settings');
    d.key('Enter', 'Escape');
    d.click('CPU Vcore');
    expect(d.here()).toBe('CPU Vcore');
    d.end();
  });
});
