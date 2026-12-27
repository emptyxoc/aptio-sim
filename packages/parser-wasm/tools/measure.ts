// node packages/parser-wasm/tools/measure.ts [image id ...]
// Unpacks local images one after another and prints time, memory and counts.
import { readFileSync } from 'node:fs';
import { performance } from 'node:perf_hooks';
import { LOCAL_IMAGES, hasImage } from '@aptio/test-corpus';
import { FirmwareError } from '@aptio/contracts';
import { createUnpackEngine, toFirmwareModules } from '../src/index.ts';

const ids = process.argv.slice(2);
const engine = await createUnpackEngine();
const row = (...cells: (string | number)[]): void => console.log(cells.map((c, i) => String(c).padEnd(i ? 9 : 28)).join(' '));
row('image', 'MB', 'parse s', 'wasm MB', 'out MB', 'nodes', 'depth', 'report s', 'modules', 'flat s', 'messages');
for (const image of LOCAL_IMAGES) {
  if (!hasImage(image.id) || (ids.length > 0 && !ids.includes(image.id))) continue;
  const bytes = new Uint8Array(readFileSync(image.path));
  try {
    const result = engine.unpack(bytes);
    const { stats } = result;
    let t = performance.now();
    const modules = toFirmwareModules(result);
    const flat = performance.now() - t;
    t = performance.now();
    void result.report;
    const report = performance.now() - t;
    const s = (ms: number): string => (ms / 1000).toFixed(2);
    const mb = (b: number): string => (b / 1048576).toFixed(0);
    row(image.id, mb(bytes.length), s(stats.millis), `${mb(stats.wasmBytes)}/${mb(result.stats.wasmBytes)}`, mb(stats.outputBytes), result.nodes.length, stats.maxDepth, s(report), modules.length, s(flat), result.messages.length);
    result.dispose();
  } catch (error) {
    row(image.id, (bytes.length / 1048576).toFixed(0), error instanceof FirmwareError ? `${error.code}: ${error.message}` : String((error as Error).stack));
  }
}
