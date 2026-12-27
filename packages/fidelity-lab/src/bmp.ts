import { LabError, checkedSize, type RgbaImage } from './image.ts';

/** Scales an n-bit channel to 8 bits the way firmware and Windows do: value * 255 / max, rounded. */
function channel(pixel: number, mask: number): number {
  if (mask === 0) return 0;
  const shift = Math.clz32(mask & -mask) ^ 31;
  const max = mask >>> shift;
  return Math.round((((pixel & mask) >>> shift) * 255) / max);
}

/** Uncompressed BMP (1, 4, 8, 16, 24 and 32 bits per pixel, with or without bit masks). */
export function decodeBmp(bytes: Uint8Array): RgbaImage {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const need = (end: number): void => {
    if (end > bytes.length) throw new LabError('damaged-file', `BMP is cut off: ${end} bytes needed, ${bytes.length} present.`);
  };
  need(26);
  if (bytes[0] !== 0x42 || bytes[1] !== 0x4d) throw new LabError('unknown-format', 'Not a BMP file.');
  const pixelOffset = view.getUint32(10, true);
  const headerSize = view.getUint32(14, true);
  let width: number;
  let rawHeight: number;
  let bits: number;
  let compression = 0;
  let coloursUsed = 0;
  let paletteEntry = 4;
  if (headerSize === 12) {
    width = view.getUint16(18, true);
    rawHeight = view.getInt16(20, true);
    bits = view.getUint16(24, true);
    paletteEntry = 3;
  } else {
    if (headerSize < 40 || headerSize > 4096) throw new LabError('unsupported-format', `BMP header of ${headerSize} bytes is not supported.`);
    need(14 + 40);
    width = view.getInt32(18, true);
    rawHeight = view.getInt32(22, true);
    bits = view.getUint16(28, true);
    compression = view.getUint32(30, true);
    coloursUsed = view.getUint32(46, true);
  }
  const topDown = rawHeight < 0;
  const height = Math.abs(rawHeight);
  checkedSize(width, height, 'BMP');
  if (compression === 1 || compression === 2) throw new LabError('unsupported-format', 'Run-length BMP is not supported. Save it as PNG or as an uncompressed BMP.');
  if (compression === 4) throw new LabError('lossy-format', 'This BMP contains a JPEG picture, which is lossy. Take the capture again in a lossless format.');
  if (compression !== 0 && compression !== 3 && compression !== 6) throw new LabError('unsupported-format', `BMP compression ${compression} is not supported.`);
  if (![1, 4, 8, 16, 24, 32].includes(bits)) throw new LabError('unsupported-format', `BMP with ${bits} bits per pixel is not supported.`);

  let r = 0; let g = 0; let b = 0;
  if (compression === 3 || compression === 6) {
    if (bits !== 16 && bits !== 32) throw new LabError('damaged-file', 'BMP bit masks need 16 or 32 bits per pixel.');
    need(14 + 40 + 12);
    r = view.getUint32(54, true); g = view.getUint32(58, true); b = view.getUint32(62, true);
    if (!r || !g || !b) throw new LabError('damaged-file', 'BMP bit masks are empty.');
  } else if (bits === 16) {
    r = 0x7c00; g = 0x03e0; b = 0x001f;
  }

  const palette: number[] = [];
  if (bits <= 8) {
    const count = Math.min(coloursUsed || 1 << bits, 1 << bits);
    const start = 14 + headerSize;
    need(start + count * paletteEntry);
    for (let i = 0; i < count; i++) {
      const at = start + i * paletteEntry;
      palette.push((bytes[at + 2]! << 16) | (bytes[at + 1]! << 8) | bytes[at]!);
    }
  }

  const stride = Math.floor((width * bits + 31) / 32) * 4;
  need(pixelOffset + stride * height);
  const data = new Uint8Array(width * height * 4);
  for (let y = 0; y < height; y++) {
    const row = pixelOffset + stride * (topDown ? y : height - 1 - y);
    let out = y * width * 4;
    for (let x = 0; x < width; x++, out += 4) {
      if (bits === 24 || (bits === 32 && compression === 0)) {
        const at = row + x * (bits / 8);
        data[out] = bytes[at + 2]!; data[out + 1] = bytes[at + 1]!; data[out + 2] = bytes[at]!;
      } else if (bits === 16 || bits === 32) {
        const at = row + x * (bits / 8);
        const pixel = bits === 16 ? view.getUint16(at, true) : view.getUint32(at, true);
        data[out] = channel(pixel, r); data[out + 1] = channel(pixel, g); data[out + 2] = channel(pixel, b);
      } else {
        const byte = bytes[row + ((x * bits) >> 3)]!;
        const index = (byte >> (8 - bits - ((x * bits) & 7))) & ((1 << bits) - 1);
        const colour = palette[index];
        if (colour === undefined) throw new LabError('damaged-file', `BMP pixel uses palette entry ${index}, which does not exist.`);
        data[out] = colour >> 16; data[out + 1] = (colour >> 8) & 255; data[out + 2] = colour & 255;
      }
      // The fourth byte is reserved in 32-bit screenshots and usually 0: a screen is always opaque.
      data[out + 3] = 255;
    }
  }
  return { width, height, data };
}

/** 24-bit BMP, bottom-up: the format a BIOS screenshot key usually writes. */
export function encodeBmp(image: RgbaImage): Uint8Array {
  const { width, height, data } = image;
  const stride = Math.floor((width * 24 + 31) / 32) * 4;
  const out = new Uint8Array(54 + stride * height);
  const view = new DataView(out.buffer);
  out[0] = 0x42; out[1] = 0x4d;
  view.setUint32(2, out.length, true);
  view.setUint32(10, 54, true);
  view.setUint32(14, 40, true);
  view.setInt32(18, width, true);
  view.setInt32(22, height, true);
  view.setUint16(26, 1, true);
  view.setUint16(28, 24, true);
  view.setUint32(34, stride * height, true);
  for (let y = 0; y < height; y++) {
    let at = 54 + stride * (height - 1 - y);
    let from = y * width * 4;
    for (let x = 0; x < width; x++, from += 4) {
      out[at++] = data[from + 2]!; out[at++] = data[from + 1]!; out[at++] = data[from]!;
    }
  }
  return out;
}
