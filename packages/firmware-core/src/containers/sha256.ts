/** SHA-256 in upper-case hex. Uses Web Crypto when it is there; plain HTTP pages do not have it. */
export async function sha256(bytes: Uint8Array): Promise<string> {
  const subtle = globalThis.crypto?.subtle;
  if (subtle) {
    const digest = await subtle.digest('SHA-256', bytes as Uint8Array<ArrayBuffer>);
    return hex(new Uint8Array(digest));
  }
  return hex(sha256Plain(bytes));
}

function hex(b: Uint8Array): string {
  let s = '';
  for (const v of b) s += v.toString(16).padStart(2, '0');
  return s.toUpperCase();
}

/** FIPS 180-4. The constants are the first 32 bits of the fractional parts of the cube roots of the first 64 primes. */
export function sha256Plain(input: Uint8Array): Uint8Array {
  const { k, h } = constants();
  const tailLength = ((input.length + 9 + 63) & ~63) - (input.length & ~63);
  const tail = new Uint8Array(tailLength);
  const full = input.length & ~63;
  tail.set(input.subarray(full));
  tail[input.length - full] = 0x80;
  const view = new DataView(tail.buffer);
  view.setUint32(tailLength - 8, Math.floor(input.length / 0x20000000));
  view.setUint32(tailLength - 4, (input.length << 3) >>> 0);
  const w = new Int32Array(64);
  const block = (b: Uint8Array, o: number): void => {
    for (let i = 0; i < 16; i++, o += 4) w[i] = (b[o]! << 24) | (b[o + 1]! << 16) | (b[o + 2]! << 8) | b[o + 3]!;
    for (let i = 16; i < 64; i++) {
      const a = w[i - 15]!, c = w[i - 2]!;
      const s0 = ((a >>> 7) | (a << 25)) ^ ((a >>> 18) | (a << 14)) ^ (a >>> 3);
      const s1 = ((c >>> 17) | (c << 15)) ^ ((c >>> 19) | (c << 13)) ^ (c >>> 10);
      w[i] = (w[i - 16]! + s0 + w[i - 7]! + s1) | 0;
    }
    let [a, b1, c, d, e, f, g, hh] = h as unknown as [number, number, number, number, number, number, number, number];
    for (let i = 0; i < 64; i++) {
      const s1 = ((e >>> 6) | (e << 26)) ^ ((e >>> 11) | (e << 21)) ^ ((e >>> 25) | (e << 7));
      const t1 = (hh + s1 + ((e & f) ^ (~e & g)) + k[i]! + w[i]!) | 0;
      const s0 = ((a >>> 2) | (a << 30)) ^ ((a >>> 13) | (a << 19)) ^ ((a >>> 22) | (a << 10));
      const t2 = (s0 + ((a & b1) ^ (a & c) ^ (b1 & c))) | 0;
      hh = g; g = f; f = e; e = (d + t1) | 0; d = c; c = b1; b1 = a; a = (t1 + t2) | 0;
    }
    const add = [a, b1, c, d, e, f, g, hh];
    for (let i = 0; i < 8; i++) h[i] = (h[i]! + add[i]!) | 0;
  };
  for (let o = 0; o < full; o += 64) block(input, o);
  for (let o = 0; o < tailLength; o += 64) block(tail, o);
  const out = new Uint8Array(32);
  const outView = new DataView(out.buffer);
  for (let i = 0; i < 8; i++) outView.setInt32(i * 4, h[i]!);
  return out;
}

function constants(): { k: Int32Array; h: Int32Array } {
  const k = new Int32Array(64);
  const h = new Int32Array(8);
  const fraction = (x: number): number => ((x - Math.floor(x)) * 0x100000000) | 0;
  for (let n = 2, i = 0; i < 64; n++) {
    let prime = true;
    for (let d = 2; d * d <= n; d++) if (n % d === 0) { prime = false; break; }
    if (!prime) continue;
    if (i < 8) h[i] = fraction(Math.sqrt(n));
    k[i++] = fraction(Math.cbrt(n));
  }
  return { k, h };
}
