import type { FirmwareModel, HostRequest, PackView, SceneRegion, SetupSession } from '@aptio/contracts';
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
  const session: SetupSession = createSession(model);
  const own = presetFromIdentity(model.identity, model.variants);
  const presets = [...(own ? [own] : []), ...presetsFor(model.identity, model.variants)];
  const hardware = createHardwareStore({ presets, ...(presets[0] ? { presetId: presets[0].id } : {}), clockMs: Date.UTC(2019, 6, 7, 7, 39, 0) });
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
  const all = (): SceneRegion[] => view.regions();
  const at = (x: number, y: number): void => { for (const type of ['move', 'down', 'up'] as const) { view.pointer({ type, x, y, button: 0 }); frame(); } };
  return {
    session, requests, all, at,
    find: (id: string): SceneRegion | undefined => all().find((r) => r.id === id),
    click(id: string): void {
      const r = all().find((x) => x.id === id)?.rect;
      if (!r) throw new Error(`No region "${id}".`);
      at(r.x + (r.width >> 1), r.y + (r.height >> 1));
    },
    key(...keys: string[]): void { for (const key of keys) { view.key({ key, shift: false, ctrl: false, alt: false }); frame(); } },
  };
}

/** One board of each look: the key that opens the simple page, and the beginning of the names of its parts. */
const PAGES: [string, string, RegExp][] = [
  ['asus-p8z77-v-2104', 'F7', /^ez:/],
  ['asus-z87-pro-2103', 'F7', /^ez:/],
  ['asus-c5f-z-2201', 'F7', /^ez:/],
  ['gb-z490-elite-f25a', 'F2', /^easy:/],
  ['asrock-z790-prors-1903', 'F6', /^easy:/],
];
for (const [id, key, parts] of PAGES) {
  describe.skipIf(!hasImage(id))(`simple page of ${id}`, () => {
    it('opens and closes with its key, stays on the screen and says nothing is missing', async () => {
      const d = drive(await loadModel(id));
      const has = (): boolean => d.all().some((r) => parts.test(r.id));
      const before = has();
      d.key(key);
      expect(has()).toBe(!before);
      if (before) d.key(key);
      const own = d.all().filter((r) => parts.test(r.id));
      expect(own.length).toBeGreaterThan(8);
      for (const { rect: r } of own) expect(r.x >= 0 && r.y >= 0).toBe(true);
      expect(d.requests).toEqual([]);
    });
  });
}

describe.skipIf(!hasImage('asus-p8z77-v-2104'))('EZ Mode of P8Z77-V', () => {
  it('has a way out to the menus and to a restart', async () => {
    const d = drive(await loadModel('asus-p8z77-v-2104'));
    d.key('F7');
    expect(d.find('ez:about')?.label).toMatch(/P8Z77-V/);
    d.click('ez:exit');
    const buttons = d.all().filter((r) => r.role === 'button').map((r) => r.label);
    expect(buttons).toEqual(expect.arrayContaining(['Save Changes & Reset', 'Exit Without Saving', 'Advanced Mode']));
    d.key('ArrowDown', 'ArrowDown', 'Enter');
    expect(d.find('ez')).toBeUndefined();
  });
});

describe.skipIf(!hasImage('gb-z77x-ud5h-f16j'))('3D BIOS of Z77X-UD5H', () => {
  it('reads what each part of the board opens from the Setup driver', async () => {
    const model = await loadModel('gb-z77x-ud5h-f16j');
    const table = model.resources.layouts!.find((l) => l.role === 'gigabyte-3d')!;
    const count = (kind: string): number => table.nodes.filter((n) => n.widgetClass === kind).length;
    expect([count('part'), count('tab')]).toEqual([7, 13]);
    expect(table.origin.tag).toBe('extracted');
  });

  it('opens the part under the pointer and changes a setting of the menus', async () => {
    const d = drive(await loadModel('gb-z77x-ud5h-f16j'));
    d.key('F1');
    // The middle of the processor; a point beside it opens nothing.
    d.at(560, 520);
    expect(d.find('3d:window')).toBeUndefined();
    d.at(430, 215);
    expect(d.all().filter((r) => r.role === 'tab').map((r) => r.label)).toEqual(['Frequency', 'Memory Timing', 'Voltage']);
    expect(d.all().filter((r) => r.id.startsWith('3d:name:')).map((r) => r.label)).toEqual(
      ['CPU Clock Ratio', 'CPU Frequency', 'CPU/PCIe Base Clock', 'Processor Graphics Clock', 'Extreme Memory Profile(X.M.P.)', 'System Memory Multiplier', 'Memory Frequency']);
    const field = d.all().find((r) => r.id.startsWith('3d:value:'))!;
    d.click(field.id);
    d.key('4', '2', 'Enter');
    expect(d.find(field.id)?.label).toBe('42');
    expect(d.session.getValue(field.rowKey!)).toBe(42);
    d.key('Escape');
    expect(d.find('3d:window')).toBeUndefined();
    d.click('3d:turn');
    d.at(430, 215);
    expect(d.requests).toEqual([]);
    d.key('Escape', 'Escape');
  });
});

describe.skipIf(!hasImage('asrock-z790-prors-1903'))('memory profiles of ASRock', () => {
  it('shows the setting of its own menus when the module has a profile', async () => {
    const d = drive(await loadModel('asrock-z790-prors-1903'));
    const { model } = d.session;
    const rows = model.formSets.flatMap((s) => s.forms.flatMap((f) => {
      const en = model.stringTables.find((t) => t.id === s.stringTableId)?.languages['en-US'] ?? {};
      return f.items.some((i) => /^load (xmp|expo) setting$/i.test((en[i.promptId] ?? '').trim())) ? d.session.page({ formSetId: s.id, formId: f.formId }).rows : [];
    }));
    expect(rows.some((r) => r.visible && /^load (xmp|expo) setting$/i.test(r.prompt.trim()))).toBe(true);
  });
});
