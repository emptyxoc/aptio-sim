/**
 * node packages\fidelity-lab\tools\compare.ts <reference> <rendering> [--regions regions.json] [--mask x,y,w,h ...] [--out <folder>]
 * node packages\fidelity-lab\tools\compare.ts --capture <set>/<capture> <rendering> [...]   takes file and masks from the set
 * regions.json: [{ "id": "tab-bar", "rect": { "x": 0, "y": 0, "width": 100, "height": 20 } }]
 * Exit code: 0 passed, 1 failed, 2 not comparable.
 */
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { parseArgs } from 'node:util';
import type { Rect } from '@aptio/contracts';
import { LabError, compare, decodeCapture, differenceImage, encodePng, formatResult, heatMap, type NamedRect } from '../src/index.ts';
import { checkSet } from './captures.ts';

const ROOT = resolve(import.meta.dirname, '../../..');
const { values, positionals } = parseArgs({
  allowPositionals: true,
  options: { capture: { type: 'string' }, regions: { type: 'string' }, mask: { type: 'string', multiple: true }, out: { type: 'string' } },
});

try {
  const masks: Rect[] = (values.mask ?? []).map((text) => {
    const n = text.split(',').map(Number);
    if (n.length !== 4 || !n.every(Number.isInteger)) throw new LabError('bad-region', `Mask "${text}" must be x,y,width,height.`);
    return { x: n[0]!, y: n[1]!, width: n[2]!, height: n[3]! };
  });
  let referencePath = positionals[0];
  let candidatePath = positionals[1];
  if (values.capture) {
    const [set = '', id = ''] = values.capture.split('/');
    const folder = join(ROOT, 'captures-local', set);
    const { manifest, problems } = checkSet(folder);
    const capture = manifest?.captures.find((c) => c.id === id);
    const errors = problems.filter((p) => p.level === 'error');
    if (!capture || errors.length) throw new LabError('bad-manifest', errors[0] ? `${errors[0].where}: ${errors[0].message}` : `There is no capture "${values.capture}".`);
    masks.push(...capture.masks);
    referencePath = join(folder, 'images', capture.file);
    candidatePath = positionals[0];
  }
  if (!referencePath || !candidatePath) throw new LabError('nothing-to-compare', 'Give a capture and a rendering. See the top of this file.');
  const reference = decodeCapture(new Uint8Array(readFileSync(referencePath)));
  const candidate = decodeCapture(new Uint8Array(readFileSync(candidatePath)));
  const regions = values.regions ? (JSON.parse(readFileSync(values.regions, 'utf8')) as NamedRect[]) : [];
  const result = compare(reference, candidate, masks, { regions });
  console.log(formatResult(result));
  if (values.out) {
    mkdirSync(values.out, { recursive: true });
    writeFileSync(join(values.out, 'difference.png'), encodePng(differenceImage(result)));
    writeFileSync(join(values.out, 'heat.png'), encodePng(heatMap(reference, result)));
    console.log(`Pictures: ${resolve(values.out)}`);
  }
  process.exitCode = result.pass ? 0 : 1;
} catch (error) {
  if (!(error instanceof LabError)) throw error;
  console.error(`Not comparable: ${error.message}`);
  process.exitCode = 2;
}
