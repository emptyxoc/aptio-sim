import type { FirmwareModel, HostRequest, InterfacePack, PackView, PointerInput, SceneRegion } from '@aptio/contracts';
import { createRuntimeProvider } from '@aptio/bindings';
import { createSession } from '@aptio/form-engine';
import { createHardwareStore, presetFromIdentity, presetsFor } from '@aptio/hardware-sim';
import { createRasterHost } from '@aptio/renderer';

/** One view of any pack on a raster surface, driven like the app does it. */
export function drive<V extends PackView>(model: FirmwareModel, pack: InterfacePack, canvasKit: unknown, sizeIndex = 0) {
  const size = pack.sizes[sizeIndex]!;
  const session = createSession(model);
  const own = presetFromIdentity(model.identity, model.variants);
  const presets = [...(own ? [own] : []), ...presetsFor(model.identity, model.variants)];
  const hardware = createHardwareStore({ presets, ...(presets[0] ? { presetId: presets[0].id } : {}), clockMs: Date.UTC(2026, 11, 25, 12, 0, 0) });
  session.setRuntimeProvider(createRuntimeProvider(model, hardware));
  const host = createRasterHost({ canvasKit: canvasKit as never, size });
  const requests: HostRequest[] = [];
  const view = pack.createView({
    session, hardware, resources: model.resources, identity: model.identity, interface: model.interface, canvasKit, size,
    requestRedraw() {}, request: (r) => { requests.push(r); },
  }) as V;
  const frame = (): void => { host.draw(view, 0); };
  frame();
  const find = (id: string): SceneRegion | undefined => view.regions().find((r) => r.id === id);
  const region = (id: string): SceneRegion => { const r = find(id); if (!r) throw new Error(`No region "${id}".`); return r; };
  return {
    view, session, requests, find, region, size,
    labels: (prefix: string) => view.regions().filter((r) => r.id.startsWith(prefix)).map((r) => r.label),
    key: (...keys: string[]) => { for (const key of keys) { view.key({ key, shift: false, ctrl: false, alt: false }); frame(); } },
    click: (id: string, button: PointerInput['button'] = 0) => {
      const { rect: r } = region(id);
      for (const type of ['move', 'down', 'up'] as const) view.pointer({ type, x: r.x + (r.width >> 1), y: r.y + (r.height >> 1), button });
      frame();
    },
    dispose: () => { view.dispose(); host.dispose(); },
  };
}
