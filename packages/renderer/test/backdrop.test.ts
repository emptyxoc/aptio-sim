import type { Canvas, CanvasKit, Image } from 'canvaskit-wasm';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import type { Painter, Picture, RasterHost } from '../src/index.ts';
import { Scene, createRasterHost, loadCanvasKit } from '../src/index.ts';

const W = 320;
const H = 240;
let ck: CanvasKit;
let host: RasterHost;
let scene: Scene;
beforeAll(async () => { ck = await loadCanvasKit(); host = createRasterHost({ canvasKit: ck, size: { width: W, height: H } }); });
beforeEach(() => { scene = new Scene(ck, () => {}); });
afterAll(() => host.dispose());

/** A see-through picture of one pattern; `seed` changes its colours. */
function veil(seed: number, width = W, height = H): Picture {
  const px = new Uint8Array(width * height * 4);
  for (let i = 0; i < px.length; i += 4) { px[i] = (i * seed) & 255; px[i + 1] = (i >> 8) & 255; px[i + 2] = seed; px[i + 3] = (i >> 4) % 251; }
  const image = ck.MakeImage({ width, height, colorType: ck.ColorType.RGBA_8888, alphaType: ck.AlphaType.Unpremul, colorSpace: ck.ColorSpace.SRGB }, px, width * 4)!;
  return { image, width, height } as Picture;
}

/** One frame, and how often pictures of this size were really drawn. */
function frame(draw: (p: Painter) => void): { bytes: Uint8Array; blends: number } {
  let blends = 0;
  const bytes = host.paint((c: Canvas) => {
    const own = c.drawImageRectOptions.bind(c);
    c.drawImageRectOptions = (...a) => { blends++; own(...a); };
    try { scene.frame(c, 0, draw); } finally { c.drawImageRectOptions = own; }
  });
  return { bytes, blends };
}
function fresh(draw: (p: Painter) => void): Uint8Array {
  const other = new Scene(ck, () => {});
  const bytes = host.paint((c: Canvas) => other.frame(c, 0, draw));
  other.dispose();
  return bytes;
}

describe('the kept backdrop', () => {
  it('blends a repeated backdrop twice, then reuses it with the same pixels', () => {
    const [a, b] = [veil(3), veil(7)];
    const draw = (p: Painter): void => { p.clear(0xff203040); p.picture(a, 0, 0); p.picture(b, 0, 0); p.rect({ x: 5, y: 5, width: 9, height: 9 }, 0xffffffff); };
    const frames = [1, 2, 3, 4].map(() => frame(draw));
    expect(frames.map((f) => f.blends)).toEqual([2, 2, 0, 0]);
    for (const f of frames) expect(Buffer.compare(f.bytes, fresh(draw))).toBe(0);
  });

  it('draws again when anything below changed', () => {
    const [a, b] = [veil(3), veil(7)];
    const run = (ground: number, first: Picture, box: number | null) => (p: Painter): void => {
      p.clear(ground); p.picture(first, 0, 0);
      if (box !== null) p.rect({ x: box, y: 100, width: 20, height: 20 }, 0xff00ff00);
      p.picture(b, 0, 0);
    };
    for (let i = 0; i < 3; i++) frame(run(0xff000000, a, null));
    for (const draw of [run(0xff400000, a, null), run(0xff000000, b, null), run(0xff000000, a, 30), run(0xff000000, a, 90), run(0xff000000, a, null)]) {
      expect(Buffer.compare(frame(draw).bytes, fresh(draw))).toBe(0);
    }
  });

  it('leaves text, clips and fades above and below it alone', () => {
    const a = veil(5);
    const draw = (p: Painter): void => {
      p.clear(0xff101010);
      p.clip({ x: 10, y: 10, width: 100, height: 100 }, () => { p.picture(a, 0, 0); });
      p.fade(0.5, () => { p.picture(a, 0, 0); });
      p.circle(160, 120, 30, 0xffff0000);
      p.picture(a, 0, 0);
    };
    for (let i = 0; i < 4; i++) expect(Buffer.compare(frame(draw).bytes, fresh(draw))).toBe(0);
  });

  it('frees what it kept', () => {
    const a = veil(9);
    const kept: Image[] = [];
    const make = ck.MakeImage.bind(ck);
    ck.MakeImage = (...x) => { const image = make(...x); if (image) kept.push(image); return image; };
    try { for (let i = 0; i < 3; i++) frame((p) => { p.clear(0xff000000); p.picture(a, 0, 0); }); } finally { ck.MakeImage = make; }
    expect(kept).toHaveLength(1);
    scene.dispose();
    expect(kept[0]!.isDeleted()).toBe(true);
  });
});
