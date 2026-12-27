import { DEFAULT_LIMITS, FirmwareError } from '@aptio/contracts';
import type { IfrTextExtractor } from '@aptio/contracts';
import { loadWasm } from './load.ts';
import type { WasmSource } from './load.ts';

export interface IfrExtractOptions {
  /** Only string packages in these languages, such as `['en-US', 'eng']`. Default: all. */
  languages?: string[];
  /** Adds the offset and the raw bytes to each opcode. */
  verbose?: boolean;
  maxMillis?: number;
  /** Limit for all texts of one module together. */
  maxTextBytes?: number;
}

export interface IfrText {
  text: string;
  formOffset: number;
  stringOffset: number;
  language: string;
  /** Framework is the older form format, with languages such as `eng`. */
  format: 'uefi' | 'framework';
}

/** The contract's extractor with options. */
export interface WasmIfrTextExtractor extends IfrTextExtractor {
  extract(module: Uint8Array, options?: IfrExtractOptions): IfrText[];
}

interface Exports {
  memory: WebAssembly.Memory;
  ifr_alloc(size: number): number;
  ifr_free(address: number, size: number): void;
  ifr_open(address: number, size: number): void;
  ifr_form_count(framework: number): number;
  ifr_form_offset(framework: number, index: number): number;
  ifr_string_count(framework: number): number;
  ifr_string_offset(framework: number, index: number): number;
  ifr_language(framework: number, index: number, result: number): void;
  ifr_extract(framework: number, form: number, string: number, verbose: number, result: number): void;
}

const DEFAULT_TEXT_BYTES = 256 * 1024 * 1024;

/**
 * IFRExtractor-RS. It pairs every form package with every string package, as the original tool does with `all`:
 * a module with several packages also gives texts with the wrong strings. Compare offsets to pick a pair.
 */
export async function createIfrTextExtractor(options: { wasm?: WasmSource } = {}): Promise<WasmIfrTextExtractor> {
  const module = await loadWasm('ifrextractor', options.wasm);
  return { extract: (bytes, extractOptions) => extract(module, bytes, extractOptions ?? {}) };
}

function extract(module: WebAssembly.Module, bytes: Uint8Array, options: IfrExtractOptions): IfrText[] {
  if (bytes.byteLength > DEFAULT_LIMITS.maxInputBytes) throw new FirmwareError('too-large', 'The module is too large.');
  if (bytes.byteLength === 0) return [];
  const maxMillis = options.maxMillis ?? DEFAULT_LIMITS.maxMillis;
  const maxTextBytes = options.maxTextBytes ?? DEFAULT_TEXT_BYTES;
  const started = performance.now();
  const checkTime = (): void => {
    if (performance.now() - started > maxMillis) {
      throw new FirmwareError('timeout', `Reading the forms took longer than ${Math.round(maxMillis / 1000)} seconds.`);
    }
  };

  const wasm = new WebAssembly.Instance(module, { env: { aptio_tick: checkTime } }).exports as unknown as Exports;
  try {
    const utf8 = new TextDecoder();
    const pair = wasm.ifr_alloc(8) >>> 0;
    const readPair = (): [number, number] => {
      const view = new DataView(wasm.memory.buffer);
      return [view.getUint32(pair, true), view.getUint32(pair + 4, true)];
    };
    const input = wasm.ifr_alloc(bytes.byteLength) >>> 0;
    new Uint8Array(wasm.memory.buffer, input, bytes.byteLength).set(bytes);
    wasm.ifr_open(input, bytes.byteLength);

    const texts: IfrText[] = [];
    let total = 0;
    for (const framework of [0, 1]) {
      const forms = wasm.ifr_form_count(framework);
      const strings = wasm.ifr_string_count(framework);
      for (let form = 0; form < forms; form++) {
        for (let string = 0; string < strings; string++) {
          wasm.ifr_language(framework, string, pair);
          const language = utf8.decode(new Uint8Array(wasm.memory.buffer, ...readPair()));
          if (options.languages && !options.languages.includes(language)) continue;
          checkTime();
          wasm.ifr_extract(framework, form, string, options.verbose ? 1 : 0, pair);
          const [address, size] = readPair();
          total += size;
          if (total > maxTextBytes) throw new FirmwareError('output-limit', 'The forms give more text than the limit allows.');
          texts.push({
            text: utf8.decode(new Uint8Array(wasm.memory.buffer, address, size)),
            formOffset: wasm.ifr_form_offset(framework, form),
            stringOffset: wasm.ifr_string_offset(framework, string),
            language,
            format: framework ? 'framework' : 'uefi',
          });
          wasm.ifr_free(address, size);
        }
      }
    }
    return texts;
  } catch (error) {
    if (error instanceof FirmwareError) throw error;
    throw new FirmwareError('parser-stopped', `The form extractor stopped at damaged data (${error instanceof Error ? error.message : String(error)}).`);
  }
}
