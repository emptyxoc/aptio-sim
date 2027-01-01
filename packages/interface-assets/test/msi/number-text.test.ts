import type { FirmwareModule } from '@aptio/contracts';
import { describe, expect, it } from 'vitest';
import { readNumberText } from '../../src/msi/number-text.ts';

const modules = (data: Uint8Array): FirmwareModule[] => [{ guid: 'B1DA0ADF-4F77-4070-A88E-BFFE1C60529A', sections: [{ kind: 'pe32', data }] }] as unknown as FirmwareModule[];

function image(write: (v: DataView) => void): Uint8Array {
  const data = new Uint8Array(0x2000).fill(0xff);
  write(new DataView(data.buffer));
  return data;
}

describe('number tables of MSI', () => {
  for (const stride of [20, 24]) it(`reads flags, step and limits of AMD boards (${stride} bytes)`, () => {
    const found = readNumberText(modules(image((v) => {
      for (let i = 0; i < 25; i++) {
        const at = 0x400 + i * stride;
        [100 + i * 2, 0, i === 3 ? 0x12154 : 0x100120, i === 3 ? 125 : 1, i === 3 ? 125 : 1, 0].slice(0, stride / 4).forEach((n, k) => v.setUint32(at + k * 4, n, true));
        [100 + i * 2, 0, 15_500, 9000].forEach((n, k) => v.setUint32(0x1000 + i * 16 + k * 4, n, true));
      }
    })));
    expect(found).toHaveLength(25);
    expect(found[3]).toMatchObject({ widget: '106', property: 'flags', value: 0x12154, text: '9000,15500,125,125' });
  });

  it('reads the voltages of Intel boards where the code points at them', () => {
    const table = (v: DataView, code: boolean): void => {
      for (let i = 0; i < 8; i++) [200 + i * 2, 0, (1400 + i) << 16, 0].forEach((n, k) => v.setUint32(0x800 + i * 16 + k * 4, n, true));
      if (!code) return;
      [0x48, 0x8d, 0x05].forEach((b, k) => v.setUint8(0x100 + k, b));
      v.setInt32(0x103, 0x800 - 0x107, true);
    };
    expect(readNumberText(modules(image((v) => table(v, true)))).map((g) => g.widget)).toEqual(['200', '202', '204', '206', '208', '210', '212', '214']);
    expect(readNumberText(modules(image((v) => table(v, false))))).toEqual([]);
  });

  it('reads limits, "Auto" fields and clocks of Intel boards', () => {
    const found = readNumberText(modules(image((v) => {
      const lea = (at: number, to: number): void => { [0x48, 0x8d, 0x0d].forEach((b, k) => v.setUint8(at + k, b)); v.setInt32(at + 3, to - at - 7, true); };
      const wide = (at: number, ...n: number[]): void => n.forEach((x, k) => { v.setUint32(at + k * 8, x, true); v.setUint32(at + k * 8 + 4, 0, true); });
      for (let i = 0; i < 8; i++) wide(0x800 + i * 16, 200 + i * 2, (1400 + i) * 65_536);
      for (let i = 0; i < 40; i++) { wide(0xa00 + i * 56, 300 + i, 4, 31, 0, 0, 1, 2); v.setUint32(0x1400 + i * 12, 0, true); wide(0x1404 + i * 12, 300 + i); }
      v.setUint16(0x1700, 0xf2d, true); v.setUint16(0x1702, 0x1271, true);
      for (let i = 0; i < 12; i++) wide(0x1800 + i * 16, 320 + i, i < 4 ? 1 : 2);
      lea(0x100, 0x800); lea(0x110, 0x1400); lea(0x120, 0x1700);
      // movzx edx, bl / cmp ax, [rcx + rdx * 2] / je / inc bl / cmp bl, 2 / jb
      [0x0f, 0xb6, 0xd3, 0x66, 0x3b, 0x04, 0x51, 0x74, 0x0f, 0xfe, 0xc3, 0x80, 0xfb, 2, 0x72, 0xe5].forEach((b, k) => v.setUint8(0x127 + k, b));
      // mov eax, 1271h / cmp cx, ax / jne + 4 / mov al, F0h
      [0xb8, 0x71, 0x12, 0, 0, 0x66, 0x3b, 0xc8, 0x75, 4, 0xb0, 0xf0].forEach((b, k) => v.setUint8(0x140 + k, b));
      // cmp rsi, 302 / jne / mov rbx, [rdi - 10h] / jmp
      [0x48, 0x81, 0xfe, 0x2e, 1, 0, 0, 0x75, 6, 0x48, 0x8b, 0x5f, 0xf0, 0xeb, 7].forEach((b, k) => v.setUint8(0x180 + k, b));
    })));
    const of = (property: string): unknown[] => found.filter((g) => g.property === property);
    expect([of('volts').length, of('limits').length, of('auto').length]).toEqual([8, 40, 40]);
    expect(of('limits')[2]).toMatchObject({ widget: '302', value: 1, text: '4,31,0,0,1,2' });
    expect(of('limits')[3]).toMatchObject({ widget: '303', value: 0 });
    expect(of('fixed').length).toBe(12);
    expect(of('fixed')[0]).toMatchObject({ widget: '320', value: 6, text: '0,10,80,120,240,255' });
    expect(of('clock')).toMatchObject([{ widget: '3885', value: 1 }, { widget: '4721', value: 0xf0 }]);
  });

  it.each([
    // cmp r10w, [r8 + rcx * 2] / je / inc al / cmp al, 2 / jb
    ['PRO Z790-A MAX', [0x66, 0x45, 0x3b, 0x14, 0x48, 0x74, 0x0d, 0xfe, 0xc0, 0x3c, 2, 0x72, 0xe5]],
    // movzx edx, [rdx + rcx * 2] / cmp r10w, dx / je / inc al / cmp al, 2 / jb
    ['MEG Z790 ACE MAX', [0x0f, 0xb7, 0x14, 0x4a, 0x66, 0x44, 0x3b, 0xd2, 0x74, 0x0d, 0xfe, 0xc0, 0x3c, 2, 0x72, 0xe1]],
    // movzx edi, [rcx + rax * 2] / mov rcx, [rsi + 48h] / call / cmp ax, di / je / inc bl / cmp bl, 2 / jb
    ['MEG Z490 ACE', [0x0f, 0xb7, 0x3c, 0x41, 0x48, 0x8b, 0x4e, 0x48, 0xe8, 0, 0, 0, 0, 0x66, 0x3b, 0xc7, 0x74, 0x19, 0xfe, 0xc3, 0x80, 0xfb, 2, 0x72, 0xd7]],
  ])('reads the clocks by the search of the %s', (_, code) => {
    const found = readNumberText(modules(image((v) => {
      for (let i = 0; i < 8; i++) { v.setUint32(0x800 + i * 16, 200 + i * 2, true); v.setUint32(0x804 + i * 16, 0, true); v.setUint32(0x808 + i * 16, (1400 + i) * 65_536, true); v.setUint32(0x80c + i * 16, 0, true); }
      for (let i = 0; i < 40; i++) { [300 + i, 0, 4, 0, 31, 0, 0, 0, 0, 0, 1, 0, 2, 0].forEach((n, k) => v.setUint32(0xa00 + i * 56 + k * 4, n, true)); [0, 300 + i, 0].forEach((n, k) => v.setUint32(0x1400 + i * 12 + k * 4, n, true)); }
      v.setUint16(0x1700, 0xf2d, true); v.setUint16(0x1702, 0x1271, true);
      for (const [at, to] of [[0x100, 0x800], [0x110, 0x1400], [0x120, 0x1700]] as const) { [0x48, 0x8d, 0x0d].forEach((b, k) => v.setUint8(at + k, b)); v.setInt32(at + 3, to - at - 7, true); }
      code.forEach((b, k) => v.setUint8(0x127 + k, b));
    })));
    expect(found.filter((g) => g.property === 'clock').map((g) => g.widget)).toEqual(['3885', '4721']);
  });

  it('survives damaged data', () => {
    expect(readNumberText([])).toEqual([]);
    expect(readNumberText(modules(new Uint8Array(3)))).toEqual([]);
    expect(readNumberText(modules(new Uint8Array(5000)))).toEqual([]);
  });

  it('reads the short tables of FM2 boards, which the search code names', () => {
    const found = readNumberText(modules(image((v) => {
      const search = (at: number, table: number, count: number): void => {
        [0x48, 0x8d, 0x3d].forEach((b, k) => v.setUint8(at + k, b)); v.setInt32(at + 3, table - at - 7, true);
        [0x44, 0x0f, 0xb7, 0xd8, 0x4c, 0x3b, 0x1f, 0x74, 0x10, 0xff, 0xc3, 0x48, 0x83, 0xc7, 0x10, 0x83, 0xfb, count].forEach((b, k) => v.setUint8(at + 20 + k, b));
      };
      search(0x100, 0x800, 4); search(0x200, 0x900, 2);
      const row = (at: number, offset: number, a: number, b: number, c: number): void => { [offset, 0, a].forEach((n, k) => v.setUint32(at + k * 4, n, true)); v.setUint16(at + 12, b, true); v.setUint16(at + 14, c, true); };
      row(0x800, 525, 0x120, 1, 1); row(0x810, 536, 0x2852, 100, 100); row(0x820, 53, 0x12932, 15, 15); row(0x830, 0, 0, 0, 0);
      row(0x900, 53, (135 << 16) | 180, 0, 0); row(0x910, 0, 0, 0, 0);
    })));
    expect(found.map((g) => [g.widget, g.property, g.value, g.text])).toEqual([['525', 'flags', 0x120, ',,1,1'], ['536', 'flags', 0x2852, ',,100,100'], ['53', 'flags', 0x12932, '135,180,15,15']]);
  });
});
