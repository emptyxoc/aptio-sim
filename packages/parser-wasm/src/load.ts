/** Compiles one of the committed wasm files: from disk in Node, by URL in a browser or worker. */
const files = {
  // Bundlers find the files through these literal `new URL` expressions.
  uefitool: () => new URL('../wasm/uefitool.wasm', import.meta.url),
  ifrextractor: () => new URL('../wasm/ifrextractor.wasm', import.meta.url),
};

export type WasmFile = keyof typeof files;
/** Replaces the committed file, for example with bytes a test or an app shell already holds. */
export type WasmSource = WebAssembly.Module | ArrayBuffer | Uint8Array<ArrayBuffer> | URL | string;

const compiled = new Map<WasmFile, Promise<WebAssembly.Module>>();

export function loadWasm(file: WasmFile, source?: WasmSource): Promise<WebAssembly.Module> {
  if (source !== undefined) return compile(source);
  let module = compiled.get(file);
  if (!module) {
    module = compile(files[file]());
    compiled.set(file, module);
    // A failed download must not stay cached
    module.catch(() => compiled.delete(file));
  }
  return module;
}

async function compile(source: WasmSource): Promise<WebAssembly.Module> {
  if (source instanceof WebAssembly.Module) return source;
  if (source instanceof ArrayBuffer || source instanceof Uint8Array) return WebAssembly.compile(source);
  const url = new URL(source, import.meta.url);
  if (url.protocol === 'file:') {
    // Resolved at run time, so that browser bundles do not pull in node:fs
    const fs = process.getBuiltinModule('node:fs');
    return WebAssembly.compile(new Uint8Array(fs.readFileSync(url)));
  }
  const response = await fetch(url);
  if (!response.ok) throw new Error(`${url.pathname}: HTTP ${response.status}`);
  if (response.headers.get('content-type')?.startsWith('application/wasm')) return WebAssembly.compileStreaming(response);
  return WebAssembly.compile(await response.arrayBuffer());
}
