import { mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, describe, expect, it } from 'vitest';
import { checkManifest, createImage, encodeBmp, encodePng, exportLayout, parsePageNotes } from '../src/index.ts';
import { checkSet, importCaptures } from '../tools/captures.ts';

const work = mkdtempSync(join(tmpdir(), 'aptio-captures-'));
afterAll(() => rmSync(work, { recursive: true, force: true }));

const picture = (shade: number) => {
  const image = createImage(8, 4);
  image.data.fill(shade);
  for (let i = 3; i < image.data.length; i += 4) image.data[i] = 255;
  return image;
};

describe('capture sets', () => {
  const usb = mkdtempSync(join(work, 'usb-'));
  const store = join(work, 'captures-local');
  writeFileSync(join(usb, '250101000000.BMP'), encodeBmp(picture(10)));
  writeFileSync(join(usb, '250101000001.BMP'), encodeBmp(picture(20)));
  writeFileSync(join(usb, 'shot.png'), encodePng(picture(30)));
  writeFileSync(join(usb, 'phone.jpg'), new Uint8Array([0xff, 0xd8, 0xff, 0xe0, 0, 0]));
  writeFileSync(join(usb, 'pages.txt'), '# file | page | state | theme\r\n250101000000.bmp | Main | normal\r\n250101000001.BMP | Advanced > CPU Configuration | option list open | Dark\r\ngone.bmp | Exit\r\n');
  const options = { from: usb, id: 'm7i-3503', board: 'MAXIMUS VII IMPACT', bios: '3503', cpu: 'i7-4790K', memory: '2 x 8 GB', date: '2026-12-24', store };

  it('imports lossless pictures with their notes and refuses the rest with a reason', () => {
    const before = readdirSync(usb);
    const { manifest, refused, added } = importCaptures(options);
    expect(added).toBe(3);
    expect(refused.join('\n')).toMatch(/gone\.bmp[\s\S]*phone\.jpg: JPEG/);
    expect(manifest.captures.map((c) => [c.id, c.page, c.state, c.theme, c.width, c.height])).toEqual([
      ['main-normal', 'Main', 'normal', 'default', 8, 4],
      ['advanced-cpu-configuration-option-list-open-dark', 'Advanced > CPU Configuration', 'option list open', 'Dark', 8, 4],
      ['shot', '', '', '', 8, 4],
    ]);
    expect(readdirSync(usb)).toEqual(before);
  });

  it('does not add the same picture twice', () => {
    expect(importCaptures(options)).toMatchObject({ added: 0, skipped: 3 });
  });

  it('checks files against the manifest', () => {
    const folder = join(store, 'm7i-3503');
    const first = checkSet(folder);
    expect(first.manifest).not.toBeNull();
    expect(first.problems.filter((p) => p.level === 'error')).toEqual([]);
    expect(first.problems.some((p) => p.where === 'shot' && p.message === 'page is empty')).toBe(true);
    writeFileSync(join(folder, 'images', 'main-normal.bmp'), encodeBmp(picture(11)));
    expect(checkSet(folder).problems.some((p) => p.level === 'error' && p.where === 'main-normal' && p.message.includes('hash'))).toBe(true);
  });

  it('allows masks only for clock, animation and pointer, inside the picture', () => {
    const value = JSON.parse(readFileSync(join(store, 'm7i-3503', 'manifest.json'), 'utf8')) as { captures: { masks: unknown[] }[] };
    const errors = (mask: unknown): string[] => {
      value.captures[0]!.masks = [mask];
      return checkManifest(value).problems.filter((p) => p.level === 'error').map((p) => p.message);
    };
    expect(errors({ x: 0, y: 0, width: 2, height: 2, reason: 'clock' })).toEqual([]);
    expect(errors({ x: 0, y: 0, width: 2, height: 2, reason: 'temperature' })[0]).toMatch(/reason/);
    expect(errors({ x: 7, y: 0, width: 2, height: 2, reason: 'clock' })[0]).toMatch(/outside/);
  });

  it('never throws on a broken manifest', () => {
    for (const value of [null, 1, 'x', [], {}, { captures: [null, { masks: [null] }] }, { schemaVersion: 1, captures: {} }]) {
      expect(checkManifest(value).manifest).toBeNull();
    }
    expect(() => parsePageNotes('only-a-file.bmp')).toThrow(/line 1/);
  });
});

it('exports measured rectangles as a layout file', () => {
  const source = exportLayout('m7i-3503/main-normal', [{ id: 'tab-bar', rect: { x: 1, y: 2, width: 3, height: 4 } }]);
  expect(source).toContain('"tab-bar": { rect: { x: 1, y: 2, width: 3, height: 4 }, origin: measured },');
  expect(source).toContain("{ tag: 'measured', rule: \"m7i-3503/main-normal\" }");
  expect(() => exportLayout('a', [{ id: 'x', rect: { x: 0.5, y: 0, width: 1, height: 1 } }])).toThrow(/whole pixels/);
});
