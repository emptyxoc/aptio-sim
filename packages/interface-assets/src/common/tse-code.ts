import type { FirmwareModule, GeometryRecord } from '@aptio/contracts';
import { indexOfBytes } from './reader.ts';

/** AMITSE, AMI's setup browser. */
const AMITSE = 'B1DA0ADF-4F77-4070-A88E-BFFE1C60529A';

/** `mov dword|qword [rsp+28h], build; mov dword|qword [rsp+20h], minor`: the last two numbers of the version line. */
const BUILD = [0xc7, 0x44, 0x24, 0x28];
const MINOR = [0xc7, 0x44, 0x24, 0x20];
/** `and qword|dword [rsp+20h], 0`: a last but one number of 0 (Sabertooth 990FX 1604: 2.00.1201). */
const NO_MINOR = [[0x48, 0x83, 0x64, 0x24, 0x20, 0x00], [0x83, 0x64, 0x24, 0x20, 0x00]];
/** `mov r9d, 2`: the first one. */
const MAJOR = [0x41, 0xb9, 0x02, 0x00, 0x00, 0x00];
/** `mov qword [rcx], 2; mov qword [rdx], minor; mov qword [r8], build; ret`: Z97-A. */
const GETTER = [0x48, 0xc7, 0x01, 0x02, 0x00, 0x00, 0x00, 0x48, 0xc7, 0x02];

/** Each hexadecimal digit is a decimal one: 0x1208 is shown as "1208". */
const bcd = (n: number): boolean => /^\d+$/.test(n.toString(16));

/**
 * Numbers the setup browser keeps in its code. The version line ("Version %x.%02x.%04x") gets 2, 10h and 1208h from the call that
 * formats it (P8Z68-V, Rampage IV Extreme; 2.17.1246 on the Rampage V Extreme, 2.22.1284 on an X670E-PRO). The year of the same line
 * is made there from the digits of a text such as "2026". Nothing is returned unless all places in the file agree.
 */
export function readTseCode(modules: FirmwareModule[]): GeometryRecord[] {
  for (const m of modules) {
    if (m.guid !== AMITSE) continue;
    const s = m.sections.find((x) => x.kind === 'pe32');
    if (!s) continue;
    const d = s.data;
    const u32 = (o: number): number => (d[o]! | (d[o + 1]! << 8) | (d[o + 2]! << 16) | (d[o + 3]! << 24)) >>> 0;
    const ok = (minor: number, build: number): boolean => build >= 0x1000 && build <= 0x1399 && minor <= 0x99 && bcd(build) && bcd(minor);
    const versions: { value: number; at: number }[] = [];
    const years: { value: number; at: number }[] = [];
    for (let at = indexOfBytes(d, BUILD); at >= 0 && at + 17 <= d.length; at = indexOfBytes(d, BUILD, at + 4)) {
      const next = at + (d[at + 8] === 0x48 ? 9 : 8);
      const none = NO_MINOR.some((code) => code.every((b, i) => d[next + i] === b));
      if (!none && !MINOR.every((b, i) => d[next + i] === b)) continue;
      const minor = none ? 0 : u32(next + 4);
      if (!ok(minor, u32(at + 4))) continue;
      const from = Math.max(0, at - 160);
      if (indexOfBytes(d.subarray(from, at), MAJOR) < 0) continue;
      versions.push({ value: 0x02000000 + minor * 0x10000 + u32(at + 4), at });
      for (let o = from; o + 4 <= at; o++) {
        const target = o + 4 + (u32(o) | 0);
        if (target > 0 && target + 5 <= d.length && d[target] === 0x32 && d[target + 1] === 0x30 && d[target + 4] === 0) {
          const text = String.fromCharCode(...d.subarray(target, target + 4));
          if (/^20[12]\d$/.test(text)) years.push({ value: Number(text), at: target });
        }
      }
    }
    if (versions.length === 0) {
      const at = indexOfBytes(d, GETTER);
      if (at >= 0 && at + 21 <= d.length && d[at + 14] === 0x49 && d[at + 15] === 0xc7 && d[at + 16] === 0 && ok(u32(at + 10), u32(at + 17))) versions.push({ value: 0x02000000 + u32(at + 10) * 0x10000 + u32(at + 17), at });
    }
    const out: GeometryRecord[] = [];
    for (const [property, found] of [['version', versions], ['year', years]] as const) {
      const first = found[0];
      if (first && found.every((f) => f.value === first.value)) out.push({ widget: 'tse', property, value: first.value, origin: { tag: 'extracted', moduleGuid: m.guid, offset: first.at } });
    }
    if (out.length > 0) return out;
  }
  return [];
}
