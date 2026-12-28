import type { ByteReader } from '../common/index.ts';

/**
 * Recovers the table behind a compiled `switch (id) { case X: return Y; }` whose argument is in ECX.
 * Static analysis only: both sides of every branch are followed and nothing is computed from inputs.
 * Seen in the Gigabyte theme modules (MSVC, compare tree with `sub ecx, n; je`).
 * `wide` gets the results of 64 bits (`movabs rax`), low half first; they are not in the table.
 * Anything outside that pattern ends the path, so an unknown shape gives a short or empty table.
 */
export function readSwitchTable(r: ByteReader, start: number, end: number, maxSteps = 40_000, wide?: Map<number, [number, number]>): Map<number, number> {
  const table = new Map<number, number>();
  interface Path { pc: number; sub: number; edx: number | null; eax: number | null; high?: number; known: number | null; cmp: number | null; depth: number }
  const queue: Path[] = [{ pc: start, sub: 0, edx: null, eax: null, known: null, cmp: null, depth: 0 }];
  const seen = new Set<string>();
  const i8 = (o: number): number => (r.u8(o) << 24) >> 24;
  let steps = 0;
  while (queue.length > 0) {
    const p = queue.pop()!;
    for (;;) {
      if (++steps > maxSteps) return table;
      if (p.pc < start || p.pc >= end || !r.has(p.pc, 1)) break;
      const key = `${p.pc}/${p.sub}/${p.edx}/${p.eax}/${p.known}/${p.cmp}`;
      if (seen.has(key)) break;
      seen.add(key);
      const at = p.pc;
      const has = (n: number): boolean => r.has(at, n);
      const b0 = r.u8(at);
      const b1 = has(2) ? r.u8(at + 1) : 0;
      if (b0 === 0x33 && b1 === 0xc0) { p.eax = 0; p.pc += 2; continue; }
      if (b0 === 0xb8 && has(5)) { p.eax = r.u32(at + 1); p.pc += 5; continue; }
      if (b0 === 0x48 && b1 === 0xb8 && has(10)) { p.eax = r.u32(at + 2); p.high = r.u32(at + 6); p.pc += 10; continue; }
      if (b0 === 0xba && has(5)) { p.edx = r.u32(at + 1); p.pc += 5; continue; }
      if (b0 === 0x3b && b1 === 0xca) { p.cmp = p.edx; p.pc += 2; continue; }
      if (b0 === 0x83 && b1 === 0xf9 && has(3)) { p.cmp = i8(at + 2); p.pc += 3; continue; }
      if (b0 === 0x81 && b1 === 0xf9 && has(6)) { p.cmp = r.u32(at + 2); p.pc += 6; continue; }
      if (b0 === 0x85 && b1 === 0xc9) { p.cmp = 0; p.pc += 2; continue; }
      if (b0 === 0x83 && b1 === 0xe9 && has(3)) { p.sub += i8(at + 2); p.cmp = 0; p.pc += 3; continue; }
      if (b0 === 0x81 && b1 === 0xe9 && has(6)) { p.sub += r.u32(at + 2); p.cmp = 0; p.pc += 6; continue; }
      if (b0 === 0xff && b1 === 0xc9) { p.sub += 1; p.cmp = 0; p.pc += 2; continue; }
      if (b0 === 0x8d && b1 === 0x41 && has(3)) {
        if (p.known === null) break;
        p.eax = p.known - p.sub + i8(at + 2);
        p.pc += 3;
        continue;
      }
      if (b0 === 0x8b && b1 === 0xc1) {
        if (p.known === null) break;
        p.eax = p.known - p.sub;
        p.pc += 2;
        continue;
      }
      // Stack frame set-up and removal around the compare tree, and `mov r8..r15, reg` (saved default).
      if (b0 === 0x48 && b1 === 0x83 && has(4) && (r.u8(at + 2) === 0xec || r.u8(at + 2) === 0xc4)) { p.pc += 4; continue; }
      if (b0 === 0x4c && b1 === 0x8b && has(3) && r.u8(at + 2) >= 0xc0) { p.pc += 3; continue; }
      if (b0 === 0xeb && has(2)) { p.pc += 2 + i8(at + 1); continue; }
      if (b0 === 0xe9 && has(5)) { p.pc += 5 + r.i32(at + 1); continue; }
      if (b0 === 0xc3) {
        if (p.known !== null && p.eax !== null && p.high !== undefined) { if (!wide?.has(p.known)) wide?.set(p.known, [p.eax, p.high]); }
        else if (p.known !== null && p.eax !== null && !table.has(p.known)) table.set(p.known, p.eax);
        break;
      }
      let cond = -1;
      let next = 0;
      let to = 0;
      if (b0 >= 0x70 && b0 <= 0x7f && has(2)) { cond = b0 & 15; next = at + 2; to = next + i8(at + 1); }
      else if (b0 === 0x0f && b1 >= 0x80 && b1 <= 0x8f && has(6)) { cond = b1 & 15; next = at + 6; to = next + r.i32(at + 2); }
      if (cond < 0 || p.depth > 512) break;
      const equal = p.cmp === null ? null : p.sub + p.cmp;
      const known = p.known;
      // Condition 4 is "equal", 5 is "not equal". Other conditions only split ranges.
      queue.push({ ...p, pc: to, depth: p.depth + 1, known: known ?? (cond === 4 ? equal : null) });
      p.pc = next;
      p.known = known ?? (cond === 5 ? equal : null);
      p.depth++;
    }
  }
  return table;
}
