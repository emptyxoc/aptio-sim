import type { PackView, Size } from '@aptio/contracts';
import type { Canvas, CanvasKit, MallocObj, Surface } from 'canvaskit-wasm';

export interface RasterHost {
  readonly size: Size;
  /** Draws one frame and returns a copy of its pixels: RGBA, 8 bits, top row first, opaque. */
  draw(view: Pick<PackView, 'draw'>, timeMs?: number): Uint8Array;
  /** Same, without a PackView: for tests of single toolkit parts. */
  paint(fn: (canvas: Canvas) => void): Uint8Array;
  /** Pixels of the last frame without copying. Valid until the next draw or allocation. */
  pixels(): Uint8ClampedArray;
  /** The last frame as PNG. */
  png(): Uint8Array;
  dispose(): void;
}

const MAX_SIDE = 8192;

/** Software raster of one screen at native resolution. No GPU: the same pixels on every machine. */
export function createRasterHost(options: { canvasKit: unknown; size: Size }): RasterHost {
  const ck = options.canvasKit as CanvasKit;
  const { width, height } = options.size;
  if (!Number.isInteger(width) || !Number.isInteger(height) || width < 1 || height < 1 || width > MAX_SIDE || height > MAX_SIDE) {
    throw new Error(`Unsupported screen size ${width} x ${height}.`);
  }
  const info = {
    width, height, colorType: ck.ColorType.RGBA_8888, alphaType: ck.AlphaType.Premul, colorSpace: ck.ColorSpace.SRGB,
  };
  let memory: MallocObj | null = ck.Malloc(Uint8Array, width * height * 4);
  let surface: Surface | null = ck.MakeRasterDirectSurface(info, memory, width * 4);
  if (!surface) {
    ck.Free(memory);
    throw new Error('CanvasKit could not create the drawing surface.');
  }

  const view8 = (): Uint8Array => {
    if (!memory) throw new Error('The raster host was disposed.');
    return memory.toTypedArray() as Uint8Array;
  };
  const run = (fn: (canvas: Canvas) => void): void => {
    if (!surface) throw new Error('The raster host was disposed.');
    const canvas = surface.getCanvas();
    const depth = canvas.save();
    try {
      canvas.clear(ck.BLACK);
      fn(canvas);
    } finally {
      canvas.restoreToCount(depth);
      surface.flush();
    }
  };

  return {
    size: { width, height },
    draw(view, timeMs = 0) {
      run((c) => view.draw(c, timeMs));
      return view8().slice();
    },
    paint(fn) {
      run(fn);
      return view8().slice();
    },
    pixels() {
      const a = view8();
      return new Uint8ClampedArray(a.buffer as ArrayBuffer, a.byteOffset, a.length);
    },
    png() {
      // A copy: MakeImage allocates, and a growing WASM memory detaches views of the old one.
      const img = ck.MakeImage(info, view8().slice(), width * 4);
      if (!img) throw new Error('CanvasKit could not read the frame.');
      try {
        const bytes = img.encodeToBytes(ck.ImageFormat.PNG, 100);
        if (!bytes) throw new Error('CanvasKit could not write the PNG.');
        return bytes;
      } finally {
        img.delete();
      }
    },
    dispose() {
      surface?.delete();
      surface = null;
      if (memory) ck.Free(memory);
      memory = null;
    },
  };
}
