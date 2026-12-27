import { existsSync, readFileSync, readdirSync, statSync } from 'node:fs';
import { join } from 'node:path';
import type { FirmwareModel, HostRequest, KeyInput, PageRow, SceneRegion, SetupSession } from '@aptio/contracts';
import { createRuntimeProvider } from '@aptio/bindings';
import { analyse } from '@aptio/firmware-core';
import { createSession } from '@aptio/form-engine';
import { createHardwareStore, presetFromIdentity, presetsFor } from '@aptio/hardware-sim';
import { createUnpackEngine } from '@aptio/parser-wasm';
import { createRasterHost } from '@aptio/renderer';
import { LOCAL_IMAGES } from '@aptio/test-corpus';
import { packs } from '../../src/asus/index.ts';
import type { AsusView } from '../../src/asus/view.ts';

/** Downloaded images are not in the list of local ones: corpus-local/<id>/image. */
function downloaded(id: string): string {
  const dir = join(import.meta.dirname, '../../../../corpus-local', id, 'image');
  const names = existsSync(dir) ? readdirSync(dir) : [];
  const file = names.find((f) => /\.cap$/i.test(f)) ?? names.sort((p, q) => statSync(join(dir, q)).size - statSync(join(dir, p)).size)[0];
  return file === undefined ? '' : join(dir, file);
}
const path = (id: string): string => LOCAL_IMAGES.find((i) => i.id === id)?.path ?? downloaded(id);
export const hasImage = (id: string): boolean => path(id) !== '' && existsSync(path(id));

export async function loadModel(id: string): Promise<FirmwareModel> {
  const r = await analyse({ fileName: `${id}.bin`, bytes: new Uint8Array(readFileSync(path(id))) }, await createUnpackEngine());
  if (!('model' in r)) throw new Error(`No model for ${id}.`);
  return r.model;
}

const input = (key: string): KeyInput => ({ key, shift: false, ctrl: false, alt: false });

/** One view on a raster surface, driven like the app does it. */
export class Driver {
  readonly view: AsusView;
  readonly session: SetupSession;
  readonly requests: HostRequest[] = [];
  readonly host: ReturnType<typeof createRasterHost>;

  constructor(model: FirmwareModel, canvasKit: unknown, family = model.interface.family) {
    const pack = packs.find((p) => p.family === family) ?? packs[0]!;
    const size = pack.sizes[0]!;
    const session = createSession(model);
    this.session = session;
    const own = presetFromIdentity(model.identity, model.variants);
    const presets = [...(own ? [own] : []), ...presetsFor(model.identity, model.variants)];
    const hardware = createHardwareStore({ presets, ...(presets[0] ? { presetId: presets[0].id } : {}), clockMs: Date.UTC(2019, 6, 7, 7, 39, 0) });
    session.setRuntimeProvider(createRuntimeProvider(model, hardware));
    this.host = createRasterHost({ canvasKit: canvasKit as never, size });
    this.view = pack.createView({
      session, hardware, resources: model.resources, identity: model.identity, interface: model.interface, canvasKit, size,
      requestRedraw() {}, request: (r) => { this.requests.push(r); },
    }) as AsusView;
    this.frame();
  }

  frame(): void { this.host.draw(this.view, 0); }
  key(...keys: string[]): void { for (const k of keys) { this.view.key(input(k)); this.frame(); } }
  region(id: string): SceneRegion {
    const r = this.view.regions().find((x) => x.id === id);
    if (!r) throw new Error(`No region "${id}".`);
    return r;
  }
  click(id: string): void {
    const { rect } = this.region(id);
    const at = { x: rect.x + Math.floor(rect.width / 2), y: rect.y + Math.floor(rect.height / 2), button: 0 as const };
    for (const type of ['move', 'down', 'up'] as const) this.view.pointer({ type, ...at });
    this.frame();
  }
  tab(title: string): void {
    this.view.controller.selectTab(this.view.controller.tabs.findIndex((t) => t.title === title));
    this.frame();
  }
  row(prompt: string): PageRow {
    const r = this.view.controller.rows.find((x) => x.prompt.trim() === prompt);
    if (!r) throw new Error(`No row "${prompt}".`);
    return r;
  }
  dispose(): void { this.view.dispose(); this.host.dispose(); }
}
