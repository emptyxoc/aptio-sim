import { createHash } from 'node:crypto';
import type { PointerInput } from '@aptio/contracts';
import type { Canvas, CanvasKit } from 'canvaskit-wasm';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { Painter, Picture, RasterHost } from '../src/index.ts';
import { BitmapFont, DoubleClick, PictureFont, Scene, consoleFontData, createRasterHost, loadCanvasKit } from '../src/index.ts';

const W = 64;
const H = 48;
let ck: CanvasKit;
let host: RasterHost;
beforeAll(async () => { ck = await loadCanvasKit(); host = createRasterHost({ canvasKit: ck, size: { width: W, height: H } }); });
afterAll(() => host.dispose());

const hash = (b: Uint8Array): string => createHash('sha256').update(b).digest('hex').slice(0, 16);

function paint(draw: (p: Painter) => void): { at: (x: number, y: number) => string; bytes: Uint8Array } {
  const scene = new Scene(ck, () => {});
  const bytes = host.paint((c: Canvas) => scene.frame(c, 0, draw));
  scene.dispose();
  return { bytes, at: (x, y) => [0, 1, 2].map((i) => bytes[(y * W + x) * 4 + i]!.toString(16).padStart(2, '0')).join('') };
}

/** A picture from rows of colour letters. */
function picture(rows: string[]): Picture {
  const colours: Record<string, number[]> = { r: [255, 0, 0, 255], g: [0, 255, 0, 255], b: [0, 0, 255, 255], '.': [0, 0, 0, 0] };
  const width = rows[0]!.length;
  const height = rows.length;
  const image = ck.MakeImage({ width, height, colorType: ck.ColorType.RGBA_8888, alphaType: ck.AlphaType.Unpremul, colorSpace: ck.ColorSpace.SRGB },
    Uint8Array.from(rows.flatMap((r) => [...r].flatMap((c) => colours[c]!))), width * 4)!;
  return { image, width, height } as Picture;
}

const ONE = { left: 1, top: 1, right: 1, bottom: 1 };

describe('Painter', () => {
  it('fills whole pixels only', () => {
    const { at } = paint((p) => { p.clear(0xff000098); p.rect({ x: 3, y: 4, width: 2, height: 1 }, 0xff989898); });
    expect([at(2, 4), at(3, 4), at(4, 4), at(5, 4), at(3, 3), at(3, 5)]).toEqual(['000098', '989898', '989898', '000098', '000098', '000098']);
  });

  it('keeps the corners of a nine-patch and stretches the rest', () => {
    const pic = picture(['rgr', 'gbg', 'rgr']);
    const { at } = paint((p) => { expect(p.ninePatch(pic, { x: 10, y: 10, width: 20, height: 12 }, ONE)).toBe(true); });
    expect([at(10, 10), at(29, 10), at(10, 21), at(29, 21)]).toEqual(Array(4).fill('ff0000'));
    expect([at(11, 10), at(28, 10), at(10, 15), at(29, 20)]).toEqual(Array(4).fill('00ff00'));
    expect([at(11, 11), at(28, 20), at(9, 10), at(30, 21)]).toEqual(['0000ff', '0000ff', '000000', '000000']);
  });

  it('draws a nine-patch smaller than its corners without leaving the rectangle', () => {
    const { at } = paint((p) => { p.ninePatch(picture(['rgr', 'gbg', 'rgr']), { x: 5, y: 5, width: 1, height: 1 }, ONE); });
    expect([at(5, 5), at(6, 5), at(5, 6)]).toEqual(['ff0000', '000000', '000000']);
  });

  it('repeats a tile and cuts it at the edge', () => {
    const { at } = paint((p) => { p.tile(picture(['rg']), { x: 1, y: 1, width: 5, height: 2 }); });
    expect([1, 2, 3, 4, 5, 6].map((x) => at(x, 2))).toEqual(['ff0000', '00ff00', 'ff0000', '00ff00', 'ff0000', '000000']);
  });

  it('reports a missing picture', () => {
    const r = { x: 0, y: 0, width: 9, height: 9 };
    paint((p) => { expect([p.picture(null, 0, 0), p.ninePatch(undefined, r, ONE), p.tile(null, r)]).toEqual([false, false, false]); });
  });

  it('writes text with glyph pictures, as they are or in the text colour', () => {
    const glyphs = new Map([[0x31, picture(['r.', 'rr'])], [0x32, picture(['g', 'g'])]]);
    const make = (colour: 'as-is' | 'tint'): PictureFont => new PictureFont(ck, {
      id: colour, ascent: 2, descent: 0, lineHeight: 2, colour, letterSpacing: 1,
      glyph: (c) => { const g = glyphs.get(c); return g ? { picture: g } : null; },
    });
    const own = make('as-is');
    expect([own.width('12'), own.width('1x2')]).toEqual([5, 5]);
    const a = paint((p) => { p.text(own, '12', 4, 10, 0xffffffff); });
    expect([a.at(4, 8), a.at(5, 8), a.at(5, 9), a.at(7, 8), a.at(8, 8)]).toEqual(['ff0000', '000000', 'ff0000', '00ff00', '000000']);
    const b = paint((p) => { p.text(make('tint'), '12', 4, 10, 0xffffffff); });
    expect([b.at(4, 8), b.at(5, 8), b.at(7, 9)]).toEqual(['ffffff', '000000', 'ffffff']);
  });

  it('gives the same bytes for the same scene, and the known ones', () => {
    const draw = (p: Painter): void => {
      const font = new BitmapFont(ck, consoleFontData());
      p.clear(0xff989898);
      p.gradient({ x: 0, y: 0, width: W, height: 8 }, [{ at: 0, argb: 0xff000098 }, { at: 1, argb: 0xffffffff }], 'right');
      p.text(font, 'Aptio \u2500\u25ba', 0, 25, 0xff000098);
      p.roundRect({ x: 4, y: 30, width: 30, height: 14 }, 4, 0xffcc0000);
      p.polyline([{ x: 36, y: 44 }, { x: 60, y: 30 }], 0xffffffff, 2);
    };
    const first = paint(draw).bytes;
    expect(hash(paint(draw).bytes)).toBe(hash(first));
    expect(hash(first)).toMatchInlineSnapshot(`"2417e70974f93a09"`);
  });
});

describe('Scene', () => {
  const at = (type: PointerInput['type'], x: number, y: number, more: Partial<PointerInput> = {}): PointerInput => ({ type, x, y, button: 0, ...more });

  it('sends the pointer to the top region, and only to the dialog when one is open', () => {
    const scene = new Scene(ck, () => {});
    const log: string[] = [];
    const draw = (dialog: boolean): void => {
      host.paint((c) => scene.frame(c, 0, (p) => {
        p.region({ id: 'back', rect: { x: 0, y: 0, width: 60, height: 40 }, role: 'region' }, { click: () => log.push('back'), wheel: (d) => log.push(`wheel ${d}`) });
        p.region({ id: 'row', rect: { x: 10, y: 10, width: 20, height: 10 }, role: 'row' }, { click: (b) => log.push(`row ${b}`) });
        p.clip({ x: 0, y: 0, width: 60, height: 15 }, () => p.region({ id: 'cut', rect: { x: 40, y: 10, width: 10, height: 10 }, role: 'row' }, { click: () => log.push('cut') }));
        if (!dialog) return;
        p.modal();
        p.region({ id: 'ok', rect: { x: 0, y: 0, width: 5, height: 5 }, role: 'button' }, { click: () => log.push('ok') });
      }));
    };
    const click = (x: number, y: number, button: 0 | 2 = 0): void => { scene.pointer(at('down', x, y, { button })); scene.pointer(at('up', x, y, { button })); };
    draw(false);
    click(12, 12, 2); click(45, 12); click(45, 18); scene.pointer(at('wheel', 12, 12, { deltaY: 5 }));
    // Released somewhere else: no click.
    scene.pointer(at('down', 12, 12)); scene.pointer(at('up', 50, 35));
    draw(true);
    click(12, 12); click(2, 2);
    expect(log).toEqual(['row 2', 'cut', 'back', 'wheel 5', 'ok']);
    scene.dispose();
  });

  it('tells a double click from two clicks', () => {
    let now = 0;
    const d = new DoubleClick(500, () => now);
    expect([d.hit('a'), d.hit('a'), d.hit('a')]).toEqual([false, true, false]);
    now = 600;
    expect([d.hit('a'), d.hit('b'), d.hit('b')]).toEqual([false, false, true]);
  });
});
