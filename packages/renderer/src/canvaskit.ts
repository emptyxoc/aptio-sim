import type { CanvasKit, CanvasKitInitOptions } from 'canvaskit-wasm';

export type { CanvasKit, Canvas, Font, Image, Paint } from 'canvaskit-wasm';

export interface LoadCanvasKitOptions {
  /**
   * Browser: address of canvaskit.wasm, from the app's own origin. Without it the bundler's
   * copy is used (`canvaskit-wasm/bin/canvaskit.wasm?url`, handled by Vite).
   */
  wasmUrl?: string;
  /** The module's bytes, when the app has them already. Wins over `wasmUrl`. */
  wasmBinary?: ArrayBuffer;
}

type Init = (opts?: CanvasKitInitOptions & { wasmBinary?: ArrayBuffer }) => Promise<CanvasKit>;

let loaded: Promise<CanvasKit> | null = null;

/** Loads CanvasKit once per realm. Later calls return the same instance and ignore the options. */
export function loadCanvasKit(options: LoadCanvasKitOptions = {}): Promise<CanvasKit> {
  loaded ??= load(options).catch((e: unknown) => {
    loaded = null;
    throw e;
  });
  return loaded;
}

async function load(options: LoadCanvasKitOptions): Promise<CanvasKit> {
  const mod = (await import('canvaskit-wasm')) as unknown as { default: Init | { default: Init } };
  const init: Init = typeof mod.default === 'function' ? mod.default : mod.default.default;
  if (options.wasmBinary) return init({ locateFile: (f) => f, wasmBinary: options.wasmBinary });
  if (isNode()) {
    const { createRequire } = await import(/* @vite-ignore */ nodeModule('module')) as typeof import('node:module');
    const { dirname, join } = await import(/* @vite-ignore */ nodeModule('path')) as typeof import('node:path');
    const dir = dirname(createRequire(import.meta.url).resolve('canvaskit-wasm'));
    return init({ locateFile: (f) => join(dir, f) });
  }
  const url = options.wasmUrl
    ?? ((await import('canvaskit-wasm/bin/canvaskit.wasm?url')) as { default: string }).default;
  if (new URL(url, globalThis.location.href).origin !== globalThis.location.origin) {
    throw new Error('canvaskit.wasm must come from the app\'s own origin.');
  }
  return init({ locateFile: () => url });
}

function isNode(): boolean {
  const p = (globalThis as { process?: { versions?: { node?: string } } }).process;
  return typeof p?.versions?.node === 'string' && typeof (globalThis as { window?: unknown }).window === 'undefined';
}

/** Kept out of static analysis, so a browser build does not try to bundle Node modules. */
function nodeModule(name: string): string {
  return `node:${name}`;
}
