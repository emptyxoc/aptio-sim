/** RGBA, 8 bits per channel, rows top to bottom, no padding. */
export interface RgbaImage {
  width: number;
  height: number;
  data: Uint8Array | Uint8ClampedArray;
}

export type LabErrorCode =
  | 'lossy-format' | 'unknown-format' | 'unsupported-format' | 'damaged-file'
  | 'size-mismatch' | 'nothing-to-compare' | 'bad-region' | 'bad-manifest';

export class LabError extends Error {
  readonly code: LabErrorCode;
  constructor(code: LabErrorCode, message: string) {
    super(message);
    this.name = 'LabError';
    this.code = code;
  }
}

/** Large enough for any setup screen, small enough to refuse a damaged header. */
const MAX_PIXELS = 7680 * 4320;

export function checkedSize(width: number, height: number, what: string): void {
  if (!Number.isInteger(width) || !Number.isInteger(height) || width < 1 || height < 1 || width * height > MAX_PIXELS) {
    throw new LabError('damaged-file', `${what}: impossible size ${width} x ${height}.`);
  }
}

export function createImage(width: number, height: number): RgbaImage {
  checkedSize(width, height, 'Image');
  return { width, height, data: new Uint8Array(width * height * 4) };
}
