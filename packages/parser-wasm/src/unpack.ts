import { DEFAULT_LIMITS, FirmwareError } from '@aptio/contracts';
import type { FirmwareNode, Limits, UnpackEngine, UnpackResult } from '@aptio/contracts';
import { loadWasm } from './load.ts';
import type { WasmSource } from './load.ts';

export interface UnpackEngineOptions {
  /** The wasm file, its bytes or its compiled module. Default: the committed file. */
  wasm?: WasmSource;
  /** Lines "GUID,name" (UEFITool's guids.csv). Named files then show the name instead of the GUID in `name`. */
  guidNames?: string;
}

export interface UnpackStats {
  millis: number;
  /** Peak size of the WebAssembly memory. It never shrinks, so this is also the current size. */
  wasmBytes: number;
  /** Bytes all decompressions produced. */
  outputBytes: number;
  maxDepth: number;
}

/** The contract's result plus what only this engine can tell. */
export interface EngineUnpackResult extends UnpackResult {
  /** Decompressed content of a compressed or GUID-defined section; empty for other nodes. Its children lie in it. */
  unpacked(nodeId: number): Uint8Array;
  tail(nodeId: number): Uint8Array;
  /** UEFITool's info text of the node: attributes, checksums, sizes. */
  info(nodeId: number): string;
  readonly stats: UnpackStats;
}

export interface WasmUnpackEngine extends UnpackEngine {
  unpack(image: Uint8Array, limits?: Partial<Limits>): EngineUnpackResult;
}

interface Exports {
  _initialize(): void;
  aptio_input(size: number): number;
  aptio_guid_names(text: number, size: number): void;
  aptio_alloc(size: number): number;
  aptio_free(block: number): void;
  aptio_parse(): number;
  aptio_status_text(status: number, size: number): number;
  aptio_nodes(count: number): number;
  aptio_strings(size: number): number;
  aptio_type_name(type: number, size: number): number;
  aptio_subtype_name(type: number, subtype: number, size: number): number;
  aptio_data(id: number, kind: number, size: number): number;
  aptio_info(id: number, size: number): number;
  aptio_messages(size: number): number;
  aptio_report(size: number): number;
  aptio_release_scratch(): void;
}

const PAGE = 65536;
/** Fixed at link time (build-uefitool.mjs): 32 MB to start with, 2 GB at most. */
const INITIAL_PAGES = 512;
const MAXIMUM_PAGES = 32768;

const HEADER = 0;
const BODY = 1;
const TAIL = 2;
const UNPACKED = 3;

const FLAG_IN_IMAGE = 1;
const FLAG_COMPRESSED = 2;
const FLAG_HAS_GUID = 4;
const NODE_WORDS = 16;

/**
 * The UEFITool engine. One engine can unpack any number of images; each gets an instance of its own, so nothing is
 * left over from the image before. Unpacking blocks the thread: use it in a worker.
 */
export async function createUnpackEngine(options: UnpackEngineOptions = {}): Promise<WasmUnpackEngine> {
  const module = await loadWasm('uefitool', options.wasm);
  return { unpack: (image, limits) => unpack(module, image, { ...DEFAULT_LIMITS, ...limits }, options) };
}

function unpack(module: WebAssembly.Module, image: Uint8Array, limits: Limits, options: UnpackEngineOptions): EngineUnpackResult {
  if (image.byteLength === 0) throw new FirmwareError('empty', 'The file is empty.');
  if (image.byteLength > limits.maxInputBytes) {
    throw new FirmwareError('too-large', `The file has ${mb(image.byteLength)}, more than the limit of ${mb(limits.maxInputBytes)}.`);
  }

  const started = performance.now();
  // A ratio alone would refuse small files with ordinary padding, so it only counts above 16 MB
  const maxOutput = Math.min(limits.maxTotalOutputBytes, Math.max(image.byteLength * limits.maxRatio, 16 * 1024 * 1024));
  let outputBytes = 0;
  const maximum = Math.max(INITIAL_PAGES, Math.min(MAXIMUM_PAGES, Math.floor(limits.maxWasmBytes / PAGE)));
  let memory = new WebAssembly.Memory({ initial: INITIAL_PAGES, maximum });

  // Errors thrown here unwind the WebAssembly stack without cleanup, which is fine as the instance ends with them
  let instance = new WebAssembly.Instance(module, {
    env: {
      memory,
      aptio_tick() {
        if (performance.now() - started > limits.maxMillis) {
          throw new FirmwareError('timeout', `Unpacking took longer than ${Math.round(limits.maxMillis / 1000)} seconds.`);
        }
      },
      aptio_output(size: number) {
        outputBytes += size >>> 0;
        if (outputBytes > maxOutput) {
          throw new FirmwareError('output-limit', `The file unpacks to more than ${mb(maxOutput)}.`);
        }
      },
      aptio_out_of_memory() {
        throw new FirmwareError('memory-limit', `Unpacking needs more than ${mb(maximum * PAGE)} of memory.`);
      },
      emscripten_notify_memory_growth() {},
    },
    wasi_snapshot_preview1: {
      fd_close: () => 0,
      environ_get: () => 0,
      environ_sizes_get(count: number, size: number) {
        const view = new DataView(memory.buffer);
        view.setUint32(count, 0, true);
        view.setUint32(size, 0, true);
        return 0;
      },
    },
  });
  let wasm = instance.exports as unknown as Exports;
  const run = <T>(work: () => T): T => {
    try {
      return work();
    } catch (error) {
      if (error instanceof FirmwareError) throw error;
      throw new FirmwareError('parser-stopped', `The parser stopped at damaged data (${error instanceof Error ? error.message : String(error)}).`);
    }
  };

  return run(() => {
    wasm._initialize();
    const sizeOut = wasm.aptio_alloc(4);
    /** Runs a function that returns an address and writes the size, and gives a view that the next call may move. */
    const view = (call: (size: number) => number): Uint8Array<ArrayBuffer> => {
      const address = call(sizeOut) >>> 0;
      return new Uint8Array(memory.buffer, address, new DataView(memory.buffer).getUint32(sizeOut, true));
    };
    const utf8 = new TextDecoder();
    const text = (call: (size: number) => number): string => utf8.decode(view(call));

    if (options.guidNames) {
      const names = new TextEncoder().encode(options.guidNames);
      const address = wasm.aptio_alloc(names.length) >>> 0;
      new Uint8Array(memory.buffer, address, names.length).set(names);
      wasm.aptio_guid_names(address, names.length);
      wasm.aptio_free(address);
    }

    const input = wasm.aptio_input(image.byteLength) >>> 0;
    new Uint8Array(memory.buffer, input, image.byteLength).set(image);
    const status = wasm.aptio_parse();

    const { nodes, maxDepth } = readNodes();
    if (maxDepth > limits.maxDepth) {
      throw new FirmwareError('too-deep', `The file nests ${maxDepth} levels deep, more than the limit of ${limits.maxDepth}.`);
    }
    const messages = text((s) => wasm.aptio_messages(s)).split('\0').slice(0, -1);
    if (status !== 0) {
      const reason = text((s) => wasm.aptio_status_text(status, s));
      if (nodes.length === 0) throw new FirmwareError('not-firmware', `The file could not be parsed: ${reason}.`);
      messages.push(`error: parsing ended early: ${reason}`);
    }
    const millis = performance.now() - started;

    let live = true;
    let wasmBytes = memory.buffer.byteLength;
    let report: string | undefined;
    const bytes = (nodeId: number, kind: number): Uint8Array => {
      if (!live) throw new Error('The unpack result was disposed.');
      if (!Number.isInteger(nodeId) || nodeId < 0 || nodeId >= nodes.length) throw new RangeError(`No node ${nodeId}`);
      return view((s) => wasm.aptio_data(nodeId, kind, s)).slice();
    };

    return {
      nodes,
      messages,
      get report() {
        // Made on demand: its checksums read every byte once per tree level
        if (report === undefined && live) {
          report = run(() => text((s) => wasm.aptio_report(s)));
          wasm.aptio_release_scratch();
        }
        return report ?? '';
      },
      get stats() {
        if (live) wasmBytes = memory.buffer.byteLength;
        return { millis, wasmBytes, outputBytes, maxDepth };
      },
      header: (id) => bytes(id, HEADER),
      body: (id) => bytes(id, BODY),
      tail: (id) => bytes(id, TAIL),
      unpacked: (id) => bytes(id, UNPACKED),
      info: (id) => (live ? run(() => text((s) => wasm.aptio_info(id, s))) : ''),
      dispose() {
        // The memory is freed with the last reference to the instance, and these are all there are
        live = false;
        memory = instance = wasm = undefined!;
      },
    };

    function readNodes(): { nodes: FirmwareNode[]; maxDepth: number } {
      const address = wasm.aptio_nodes(sizeOut) >>> 0;
      const count = new DataView(memory.buffer).getUint32(sizeOut, true);
      // Copies, because the calls for the type names below can grow the memory
      const words = new Uint32Array(memory.buffer, address, count * NODE_WORDS).slice();
      const guids = new Uint8Array(words.buffer);
      const pool = view((s) => wasm.aptio_strings(s)).slice();
      const poolText = utf8.decode(pool);
      // Offsets count bytes. In plain ASCII, the usual case, they count characters too
      const ascii = poolText.length === pool.length;
      const slice = (offset: number, size: number): string =>
        ascii ? poolText.slice(offset, offset + size) : utf8.decode(pool.subarray(offset, offset + size));

      const typeNames = new Map<number, string>();
      const subtypeNames = new Map<number, string>();
      const list: FirmwareNode[] = new Array(count);
      const depths = new Uint8Array(count);
      let deepest = 0;
      for (let id = 0; id < count; id++) {
        const at = id * NODE_WORDS;
        const word = (n: number): number => words[at + n]!;
        const types = word(3);
        const type = types & 0xff;
        let typeName = typeNames.get(type);
        if (typeName === undefined) typeNames.set(type, (typeName = text((s) => wasm.aptio_type_name(type, s)).toLowerCase()));
        let subtypeName = subtypeNames.get(types);
        if (subtypeName === undefined) subtypeNames.set(types, (subtypeName = text((s) => wasm.aptio_subtype_name(type, types >>> 8, s))));

        const parent = word(0);
        const depth = parent === 0xffffffff ? 1 : depths[parent]! + 1;
        depths[id] = depth;
        if (depth > deepest) deepest = depth;
        const flags = word(2);
        const node: FirmwareNode = {
          id,
          parentId: parent === 0xffffffff ? null : parent,
          type: typeName,
          offset: flags & FLAG_IN_IMAGE ? word(1) : null,
          headerSize: word(4),
          bodySize: word(5),
          compressed: (flags & FLAG_COMPRESSED) !== 0,
        };
        if (subtypeName) node.subtype = subtypeName;
        if (flags & FLAG_HAS_GUID) node.guid = guidText(guids, at * 4 + 32);
        if (word(13)) node.name = slice(word(12), word(13));
        if (word(15)) node.text = slice(word(14), word(15));
        if (word(6)) node.tailSize = word(6);
        list[id] = node;
      }
      return { nodes: list, maxDepth: deepest };
    }
  });
}

const HEX = Array.from({ length: 256 }, (_, i) => i.toString(16).toUpperCase().padStart(2, '0'));

/** The mixed-endian text form of a 16-byte GUID. */
export function guidText(bytes: Uint8Array, offset = 0): string {
  const h = (i: number): string => HEX[bytes[offset + i]!]!;
  return `${h(3)}${h(2)}${h(1)}${h(0)}-${h(5)}${h(4)}-${h(7)}${h(6)}-${h(8)}${h(9)}-${h(10)}${h(11)}${h(12)}${h(13)}${h(14)}${h(15)}`;
}

function mb(bytes: number): string {
  return `${Math.round(bytes / 1024 / 102.4) / 10} MB`;
}
