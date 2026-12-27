import { decodeBmp } from './bmp.ts';
import { LabError, type RgbaImage } from './image.ts';
import { decodePng } from './png.ts';

export type CaptureFormat = 'png' | 'bmp';

const starts = (bytes: Uint8Array, magic: number[], at = 0): boolean => magic.every((v, i) => bytes[at + i] === v);

/** Names the format from the content, never from the file name. Throws for lossy formats. */
export function captureFormat(bytes: Uint8Array): CaptureFormat {
  if (starts(bytes, [0x89, 0x50, 0x4e, 0x47])) return 'png';
  if (starts(bytes, [0x42, 0x4d])) return 'bmp';
  const lossy = starts(bytes, [0xff, 0xd8, 0xff]) ? 'JPEG'
    : starts(bytes, [0x52, 0x49, 0x46, 0x46]) && starts(bytes, [0x57, 0x45, 0x42, 0x50], 8) ? 'WebP'
    : starts(bytes, [0x66, 0x74, 0x79, 0x70], 4) ? 'HEIC or AVIF'
    : undefined;
  if (lossy) {
    throw new LabError('lossy-format', `${lossy} changes pixel colours, so it cannot be used for the 1:1 comparison. Use the PNG or BMP file that the BIOS screenshot key writes. Converting this file to PNG does not help.`);
  }
  if (starts(bytes, [0x47, 0x49, 0x46])) throw new LabError('lossy-format', 'GIF is limited to 256 colours, so it cannot be used as a capture. Use PNG or BMP.');
  throw new LabError('unknown-format', 'This is not a PNG or BMP file.');
}

export function decodeCapture(bytes: Uint8Array): RgbaImage {
  return captureFormat(bytes) === 'png' ? decodePng(bytes) : decodeBmp(bytes);
}
