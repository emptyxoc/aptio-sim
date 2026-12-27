import type { FirmwareModel, HostRequest, SceneRegion } from '@aptio/contracts';
import { createRuntimeProvider } from '@aptio/bindings';
import { createSession } from '@aptio/form-engine';
import { createHardwareStore, presetFromIdentity, presetsFor } from '@aptio/hardware-sim';
import { createRasterHost } from '@aptio/renderer';
import { packs } from '../../src/msi/index.ts';
import type { MsiView } from '../../src/msi/view.ts';

let ck: unknown;
export const useCanvasKit = (x: unknown): void => { ck = x; };
const open: { dispose(): void }[] = [];
export const closeAll = (): void => { for (const d of open.splice(0)) d.dispose(); };

export function drive(model: FirmwareModel) {
  const pack = packs[0]!;
  const size = pack.sizes[0]!;
  const session = createSession(model);
  const own = presetFromIdentity(model.identity, model.variants);
  const presets = [...(own ? [own] : []), ...presetsFor(model.identity, model.variants)];
  const hardware = createHardwareStore({ presets, ...(presets[0] ? { presetId: presets[0].id } : {}), clockMs: Date.UTC(2026, 11, 25, 12, 0, 0) });
  session.setRuntimeProvider(createRuntimeProvider(model, hardware));
  const host = createRasterHost({ canvasKit: ck as never, size });
  const requests: HostRequest[] = [];
  const view = pack.createView({
    session, hardware, resources: model.resources, identity: model.identity, interface: model.interface, canvasKit: ck, size,
    requestRedraw() {}, request: (r) => { requests.push(r); },
  }) as MsiView;
  const frame = (): void => { host.draw(view, 0); };
  frame();
  open.push(view, host);
  const find = (id: string): SceneRegion | undefined => view.regions().find((r) => r.id === id);
  const region = (id: string): SceneRegion => { const r = find(id); if (!r) throw new Error(`No region "${id}".`); return r; };
  const at = (id: string): { x: number; y: number } => { const { rect: r } = region(id); return { x: r.x + Math.floor(r.width / 2), y: r.y + Math.floor(r.height / 2) }; };
  return {
    view, requests, find, region,
    tabs: () => view.regions().filter((r) => r.id.startsWith('tab:')).map((r) => r.label),
    key: (...keys: string[]) => { for (const key of keys) { view.key({ key, shift: false, ctrl: false, alt: false }); frame(); } },
    move: (x: number, y: number) => { view.pointer({ type: 'move', x, y, button: 0 }); frame(); frame(); },
    click: (id: string) => { for (const type of ['move', 'down', 'up'] as const) view.pointer({ type, ...at(id), button: 0 }); frame(); },
  };
}
