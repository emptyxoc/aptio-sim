import { unzlibSync, zlibSync } from 'fflate';
import { LabError, checkedSize, type RgbaImage } from './image.ts';

const SIGNATURE = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a];
const CHANNELS: Record<number, number> = { 0: 1, 2: 3, 3: 1, 4: 2, 6: 4 };
/** x start, y start, x step, y step of the seven interlace passes. */
const ADAM7 = [[0, 0, 8, 8], [4, 0, 8, 8], [0, 4, 4, 8], [2, 0, 4, 4], [0, 2, 2, 4], [1, 0, 2, 2], [0, 1, 1, 2]] as const;

/**
 * Own decoder instead of the browser's: a browser may apply the colour profile or gamma chunk of the
 * file, which would change pixel values.
 */
export function decodePng(bytes: Uint8Array): RgbaImage {
  if (SIGNATURE.some((v, i) => bytes[i] !== v)) throw new LabError('unknown-format', 'Not a PNG file.');
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  let width = 0; let height = 0; let depth = 0; let type = 0; let interlaced = false;
  let palette: Uint8Array | undefined;
  let transparency: Uint8Array | undefined;
  const parts: Uint8Array[] = [];
  let at = 8;
  let ended = false;
  while (at + 12 <= bytes.length) {
    const size = view.getUint32(at);
    const name = String.fromCharCode(bytes[at + 4]!, bytes[at + 5]!, bytes[at + 6]!, bytes[at + 7]!);
    const start = at + 8;
    if (start + size + 4 > bytes.length) throw new LabError('damaged-file', `PNG is cut off in chunk ${name}.`);
    const body = bytes.subarray(start, start + size);
    if (name === 'IHDR') {
      if (size !== 13) throw new LabError('damaged-file', 'PNG header has the wrong size.');
      width = view.getUint32(start); height = view.getUint32(start + 4);
      depth = body[8]!; type = body[9]!; interlaced = body[12] === 1;
      checkedSize(width, height, 'PNG');
    } else if (name === 'PLTE') palette = body;
    else if (name === 'tRNS') transparency = body;
    else if (name === 'IDAT') parts.push(body);
    else if (name === 'IEND') { ended = true; break; }
    at = start + size + 4;
  }
  if (!width || !ended) throw new LabError('damaged-file', 'PNG is incomplete.');
  const channels = CHANNELS[type];
  if (channels === undefined || ![1, 2, 4, 8].includes(depth) || (depth < 8 && type !== 0 && type !== 3)) {
    throw new LabError('unsupported-format', `PNG with colour type ${type} and ${depth} bits per channel is not supported. Save it with 8 bits per channel.`);
  }
  if (type === 3 && !palette) throw new LabError('damaged-file', 'PNG palette is missing.');

  const pixelBits = channels * depth;
  const step = Math.max(1, pixelBits >> 3);
  const passes = interlaced ? ADAM7 : [[0, 0, 1, 1] as const];
  const layout = passes.map(([x0, y0, dx, dy]) => {
    const w = Math.ceil((width - x0) / dx);
    const h = Math.ceil((height - y0) / dy);
    return { x0, y0, dx, dy, w, h, stride: Math.ceil((w * pixelBits) / 8) };
  }).filter((p) => p.w > 0 && p.h > 0);
  const expected = layout.reduce((sum, p) => sum + (p.stride + 1) * p.h, 0);

  const joined = new Uint8Array(parts.reduce((sum, p) => sum + p.length, 0));
  let fill = 0;
  for (const part of parts) { joined.set(part, fill); fill += part.length; }
  let raw: Uint8Array;
  try {
    raw = unzlibSync(joined, { out: new Uint8Array(expected) });
  } catch (error) {
    throw new LabError('damaged-file', `PNG picture data cannot be unpacked: ${(error as Error).message}`);
  }
  if (raw.length !== expected) throw new LabError('damaged-file', 'PNG picture data has the wrong length.');

  const data = new Uint8Array(width * height * 4);
  const scale = type === 0 ? 255 / ((1 << depth) - 1) : 1;
  let pos = 0;
  for (const pass of layout) {
    let prior: Uint8Array = new Uint8Array(pass.stride);
    for (let row = 0; row < pass.h; row++) {
      const filter = raw[pos++]!;
      const line = raw.subarray(pos, pos + pass.stride);
      pos += pass.stride;
      for (let i = 0; i < line.length; i++) {
        const a = i >= step ? line[i - step]! : 0;
        const b = prior[i]!;
        if (filter === 1) line[i]! += a;
        else if (filter === 2) line[i]! += b;
        else if (filter === 3) line[i]! += (a + b) >> 1;
        else if (filter === 4) {
          const c = i >= step ? prior[i - step]! : 0;
          const p = a + b - c;
          const pa = Math.abs(p - a); const pb = Math.abs(p - b); const pc = Math.abs(p - c);
          line[i]! += pa <= pb && pa <= pc ? a : pb <= pc ? b : c;
        } else if (filter !== 0) throw new LabError('damaged-file', `PNG uses the unknown filter ${filter}.`);
      }
      prior = line;
      for (let col = 0; col < pass.w; col++) {
        const out = ((pass.y0 + row * pass.dy) * width + pass.x0 + col * pass.dx) * 4;
        if (depth < 8) {
          const value = (line[(col * depth) >> 3]! >> (8 - depth - ((col * depth) & 7))) & ((1 << depth) - 1);
          if (type === 3) putPalette(data, out, value, palette!, transparency);
          else {
            data[out] = data[out + 1] = data[out + 2] = Math.round(value * scale);
            data[out + 3] = transparency && view16(transparency, 0) === value ? 0 : 255;
          }
        } else {
          const i = col * channels;
          if (type === 3) putPalette(data, out, line[i]!, palette!, transparency);
          else if (type === 0 || type === 4) {
            data[out] = data[out + 1] = data[out + 2] = line[i]!;
            data[out + 3] = type === 4 ? line[i + 1]! : transparency && view16(transparency, 0) === line[i] ? 0 : 255;
          } else {
            data[out] = line[i]!; data[out + 1] = line[i + 1]!; data[out + 2] = line[i + 2]!;
            const keyed = type === 2 && transparency && view16(transparency, 0) === line[i]
              && view16(transparency, 2) === line[i + 1] && view16(transparency, 4) === line[i + 2];
            data[out + 3] = type === 6 ? line[i + 3]! : keyed ? 0 : 255;
          }
        }
      }
    }
  }
  return { width, height, data };
}

function view16(bytes: Uint8Array, at: number): number {
  return ((bytes[at] ?? 0) << 8) | (bytes[at + 1] ?? 0);
}

function putPalette(data: Uint8Array, out: number, index: number, palette: Uint8Array, alpha: Uint8Array | undefined): void {
  if (index * 3 + 2 >= palette.length) throw new LabError('damaged-file', `PNG pixel uses palette entry ${index}, which does not exist.`);
  data[out] = palette[index * 3]!; data[out + 1] = palette[index * 3 + 1]!; data[out + 2] = palette[index * 3 + 2]!;
  data[out + 3] = alpha?.[index] ?? 255;
}

let crcTable: Uint32Array | undefined;
function crc32(bytes: Uint8Array): number {
  if (!crcTable) {
    crcTable = new Uint32Array(256);
    for (let n = 0; n < 256; n++) {
      let c = n;
      for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
      crcTable[n] = c >>> 0;
    }
  }
  let crc = 0xffffffff;
  for (const byte of bytes) crc = crcTable[(crc ^ byte) & 255]! ^ (crc >>> 8);
  return (crc ^ 0xffffffff) >>> 0;
}

export function encodePng(image: RgbaImage): Uint8Array {
  const { width, height, data } = image;
  const raw = new Uint8Array((width * 4 + 1) * height);
  for (let y = 0; y < height; y++) raw.set(data.subarray(y * width * 4, (y + 1) * width * 4), y * (width * 4 + 1) + 1);
  const header = new Uint8Array(13);
  const hv = new DataView(header.buffer);
  hv.setUint32(0, width); hv.setUint32(4, height);
  header[8] = 8; header[9] = 6;
  const chunks: [string, Uint8Array][] = [['IHDR', header], ['IDAT', zlibSync(raw, { level: 6 })], ['IEND', new Uint8Array(0)]];
  const out = new Uint8Array(8 + chunks.reduce((sum, [, body]) => sum + body.length + 12, 0));
  out.set(SIGNATURE);
  const ov = new DataView(out.buffer);
  let at = 8;
  for (const [name, body] of chunks) {
    ov.setUint32(at, body.length);
    for (let i = 0; i < 4; i++) out[at + 4 + i] = name.charCodeAt(i);
    out.set(body, at + 8);
    ov.setUint32(at + 8 + body.length, crc32(out.subarray(at + 4, at + 8 + body.length)));
    at += body.length + 12;
  }
  return out;
}
