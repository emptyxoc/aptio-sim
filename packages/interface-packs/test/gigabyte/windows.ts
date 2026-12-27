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

export function drive(model: FirmwareModel) {
  const pack = choosePack(model.interface, model.identity);
  const size = pack.sizes[0]!;
  const session = createSession(model);
  const own = presetFromIdentity(model.identity, model.variants);
  const presets = [...(own ? [own] : []), ...presetsFor(model.identity, model.variants)];
  const hardware = createHardwareStore({ presets, ...(presets[0] ? { presetId: presets[0].id } : {}), clockMs: Date.UTC(2026, 0, 2, 3, 4, 0) });
  session.setRuntimeProvider(createRuntimeProvider(model, hardware));
  applySettingEffects(session, hardware);
  const requests: HostRequest[] = [];
  const host = createRasterHost({ canvasKit: ck as never, size });
  const view: PackView = pack.createView({
    session, hardware, resources: model.resources, identity: model.identity, interface: model.interface, canvasKit: ck, size,
    requestRedraw() {}, request: (r) => { requests.push(r); },
  });
  const frame = (time = 0): void => { host.draw(view, time); };
  open.push({ dispose() { view.dispose(); host.dispose(); } });
  frame();
  const find = (id: string): SceneRegion | undefined => view.regions().find((r) => r.id === id);
  const point = (id: string, type: 'down' | 'up' | 'move', button: number): void => {
    const { rect } = find(id)!;
    view.pointer({ type, x: rect.x + (rect.width >> 1), y: rect.y + (rect.height >> 1), button } as never);
  };
  return {
    session, hardware, requests, frame, find, size,
    key(...keys: string[]): void { for (const key of keys) { view.key({ key: key.replace('^', ''), shift: false, ctrl: key.startsWith('^'), alt: false }); frame(); } },
    click(id: string, button = 0): void { for (const type of ['move', 'down', 'up'] as const) point(id, type, button); frame(); },
    /** What leaves the screen. The side panel of the older boards does so on purpose. */
    outside: (): string[] => view.regions().filter((r) => !/outside|^info-panel|^panel:/.test(r.id) && (r.rect.x < 0 || r.rect.y < 0 || r.rect.x + r.rect.width > size.width || r.rect.y + r.rect.height > size.height)).map((r) => r.id),
  };
}

/** Fans are those the image names; `spd` is false where the setup has no SPD window. */
export interface Board { id: string; fan: string; spd: boolean }

export function testWindows(boards: Board[]): void {
  for (const board of boards) {
    describe.skipIf(!hasImage(board.id))(`windows of ${board.id}`, () => {
      let model: FirmwareModel;
      beforeAll(async () => { model = await loadModel(board.id); }, 60_000);

      it('F6 opens the fans of the image, and right click or Esc closes them', () => {
        const d = drive(model);
        d.key('F6');
        expect(d.find('fan-window')).toBeDefined();
        expect(d.outside()).toEqual([]);
        expect((d.find('fan:0') ?? d.find('fan'))?.label).toContain(board.fan);
        expect(d.find('point:1')).toBeDefined();
        d.click('fan-window', 2);
        if (d.find('fan-window')) d.key('Escape');
        expect(d.find('fan-window')).toBeUndefined();
        expect(d.requests).toEqual([]);
      });

      it(board.spd ? 'Ctrl+S shows the modules' : 'has no SPD window', () => {
        const d = drive(model);
        d.key('^s');
        expect(d.find('spd-window') !== undefined).toBe(board.spd);
        if (!board.spd) return;
        expect(d.outside()).toEqual([]);
        const slots = d.hardware.get().memory.slots;
        const filled = slots.findIndex((s) => s !== null && s !== undefined && JSON.stringify(s).length > 20);
        d.key(String(filled + 1));
        expect(d.find(`slot:${filled}`)?.focused).toBe(true);
        d.key('Escape');
        expect(d.find('spd-window')).toBeUndefined();
      });

      it('Q-Flash runs to the end and asks for a restart', () => {
        const d = drive(model);
        d.key('F8');
        expect(d.find('flash-window')?.origin?.tag).toBe('simulated');
        d.click('flash-update');
        d.click('flash-file');
        if (d.find('flash-fast') && !d.find('flash-start')) d.click('flash-fast');
        d.click('flash-start');
        for (let t = 0; t < 12_000; t += 250) d.frame(t);
        expect(d.outside()).toEqual([]);
        expect(d.requests).toEqual([]);
        d.click('flash-reboot');
        expect(d.requests).toEqual([{ type: 'reset', saved: false }]);
      });
    });
  }
}
