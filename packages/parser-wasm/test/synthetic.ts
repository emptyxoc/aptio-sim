// Builds small firmware volumes, so the tests do not need a real image.
import { gzipSync } from 'node:zlib';

const FFS2 = '8C8CE578-8A3D-4F1C-9935-896185C32DD3';
export const GZIP_SECTION = '1D301FE9-BE79-4353-91C2-D23BC959AE0C';

export function guidBytes(guid: string): Uint8Array {
  const hex = guid.replaceAll('-', '').match(/../g)!.map((h) => parseInt(h, 16));
  return Uint8Array.from([3, 2, 1, 0, 5, 4, 7, 6, 8, 9, 10, 11, 12, 13, 14, 15].map((i) => hex[i]!));
}

function join(parts: Uint8Array[], align = 1): Uint8Array {
  const starts: number[] = [];
  let size = 0;
  for (const p of parts) {
    const start = Math.ceil(size / align) * align;
    starts.push(start);
    size = start + p.length;
  }
  const bytes = new Uint8Array(size);
  parts.forEach((p, i) => bytes.set(p, starts[i]!));
  return bytes;
}

export function section(type: number, body: Uint8Array): Uint8Array {
  const size = body.length + 4;
  if (size > 0xffffff) throw new Error('section too large for a test');
  return join([Uint8Array.from([size, size >> 8, size >> 16, type]), body]);
}

export function gzipSection(content: Uint8Array): Uint8Array {
  const tail = new Uint8Array(4);
  const view = new DataView(tail.buffer);
  view.setUint16(0, 0x18, true);
  view.setUint16(2, 1, true);
  return section(0x02, join([guidBytes(GZIP_SECTION), tail, new Uint8Array(gzipSync(content, { level: 9 }))]));
}

export const sections = (...parts: Uint8Array[]): Uint8Array => join(parts, 4);
export const ui = (text: string): Uint8Array => section(0x15, new Uint8Array(Buffer.from(`${text}\0`, 'utf16le')));

export function file(guid: string, type: number, body: Uint8Array): Uint8Array {
  const size = body.length + 24;
  const header = new Uint8Array(24);
  header.set(guidBytes(guid));
  header[18] = type;
  header.set([size, size >> 8, size >> 16], 20);
  let sum = 0;
  for (const b of header) sum += b;
  header[16] = -sum;
  header[17] = 0xaa;
  header[23] = 0xf8;
  return join([header, body]);
}

export function volume(files: Uint8Array[], minimum = 0x10000): Uint8Array {
  const used = 0x48 + files.reduce((n, f) => n + f.length + 8, 0);
  const length = Math.max(minimum, Math.ceil(used / 0x1000) * 0x1000);
  const bytes = new Uint8Array(length).fill(0xff);
  const view = new DataView(bytes.buffer);
  bytes.fill(0, 0, 0x48);
  bytes.set(guidBytes(FFS2), 0x10);
  view.setBigUint64(0x20, BigInt(length), true);
  bytes.set([0x5f, 0x46, 0x56, 0x48], 0x28);
  view.setUint32(0x2c, 0x0004feff, true);
  view.setUint16(0x30, 0x48, true);
  bytes[0x37] = 2;
  view.setUint32(0x38, length / 0x1000, true);
  view.setUint32(0x3c, 0x1000, true);
  let sum = 0;
  for (let i = 0; i < 0x48; i += 2) sum += view.getUint16(i, true);
  view.setUint16(0x32, -sum & 0xffff, true);
  let at = 0x48;
  for (const f of files) {
    bytes.set(f, at);
    at = Math.ceil((at + f.length) / 8) * 8;
  }
  return bytes;
}
