import { describe, expect, it } from 'vitest';
import type { FirmwareImage, FirmwareModule } from '@aptio/contracts';
import { identify, identifyInterface, isAptio } from '../../src/index.ts';
import { cpuFamily, findAmdMicrocode, findIntelMicrocode } from '../../src/identify/cpu.ts';
import { isPlaceholder, readMeVersion } from '../../src/identify/structures.ts';
import { firmwareId, join, noise, put16, put32, putText } from '../containers/builder.ts';

const FID = '3FD1D3A2-99F7-420B-BC69-8BB1D492A332';
const SMBIOS = 'DAF4BF89-CE71-4917-B522-C89D32FBC59F';
const AMITSE = 'B1DA0ADF-4F77-4070-A88E-BFFE1C60529A';
const mod = (guid: string, data: Uint8Array = new Uint8Array(0), name?: string): FirmwareModule => ({
  id: `${guid}#0`, guid, fileType: 'freeform', volumeIndex: 0, imageOffset: null, sections: [{ kind: 'raw', data }], ...(name ? { name } : {}),
});
const image = (modules: FirmwareModule[], bytes: Uint8Array = new Uint8Array(0)): FirmwareImage => ({
  fileName: 'x.rom', sha256: '', bytes, containers: [], modules, nodes: [], counts: { volumes: 0, files: 0, peiModules: 0, dxeDrivers: 0 }, warnings: [],
});
function smbios(maker: string, board: string, version: string, date: string): Uint8Array {
  const s = (type: number, length: number, fields: number[][], strings: string[]): Uint8Array => {
    const b = new Uint8Array(length);
    b[0] = type; b[1] = length;
    for (const [o, v] of fields) b[o!] = v!;
    return join(b, new TextEncoder().encode(`${strings.join('\0')}\0\0`));
  };
  return join(s(0, 0x18, [[4, 1], [5, 2], [8, 3]], ['AMI', version, date]), s(2, 0x0f, [[4, 1], [5, 2]], [maker, board]), s(127, 4, [], ['']));
}

describe('identity', () => {
  it('reads core, project, tag and build time from $FID', () => {
    const { identity } = identify(image([mod(FID, firmwareId(['05', '27'], ['00', '33'], 'A4822'))]));
    expect([identity.coreVersion.value, identity.projectVersion.value, identity.biosTag.value, identity.buildTime.value])
      .toEqual(['5.27', '00.33', 'A4822', '2026-12-07 10:20:30']);
    expect(identity.coreVersion).toMatchObject({ confidence: 'high', origin: { tag: 'extracted', moduleGuid: FID } });
  });

  it('leaves missing values empty instead of guessing', () => {
    const { identity, interface: info } = identify({ ...image([mod(AMITSE)]), fileName: '' });
    for (const v of Object.values(identity)) { expect(v.value).toBeNull(); expect(v.source).toMatch(/^Not found/); }
    expect(info.fidelity).not.toBe('verified');
  });

  it('does not take board names for placeholders', () => {
    for (const t of ['X870E Taichi', 'X570 Board', 'None', 'xxxx', '000000', 'To Be Filled By O.E.M.', 'Default string']) {
      expect(isPlaceholder(t), t).toBe(!/^X\d/.test(t));
    }
  });

  it('reads the ASRock version from its own block, not the core version SMBIOS holds', () => {
    const block = new Uint8Array(0x40);
    putText(block, 0, '$CN1368$');
    putText(block, 10, 'X870E Taichi');
    block.set([0x20, 4, 0x46, 0x20], 0x2a);
    put16(block, 0x2e, 2026);
    block.set([11, 12], 0x30);
    const table = mod(SMBIOS, smbios('ASRock', 'X870E Taichi', '5.41', '11/12/2026'));
    const am5 = identify(image([mod(FID, join(firmwareId(), block)), table])).identity;
    expect(am5.board.value).toBe('X870E Taichi');
    expect(am5.biosVersion).toMatchObject({ value: '4.70', confidence: 'high' });
    // P, 4.20, G; and a closing "0" is not shown.
    const version = (bytes: number[], file = FID): string | null => {
      const other = Uint8Array.from(block);
      other.set(bytes, 0x2a);
      return identify(image([mod(FID, firmwareId()), mod(file, other), table])).identity.biosVersion.value;
    };
    expect(version([0x50, 4, 20, 0x47])).toBe('P4.20G');
    expect(version([0x50, 2, 10, 0x30], '125941FA-0000-0000-0000-000000000000')).toBe('P2.10');
    expect(version([0x07, 2, 10, 0x30])).not.toContain('2.10');
    const intel = identify(image([mod(FID, firmwareId(['05', '41'], ['03', '40'])), table])).identity;
    expect(intel.biosVersion).toMatchObject({ value: '3.40', confidence: 'medium', origin: { tag: 'inferred', rule: 'asrock-project-version' } });
  });
});

describe('microcode', () => {
  function intel(cpuId: number): Uint8Array {
    const b = new Uint8Array(0x800);
    put32(b, 0, 1); put32(b, 4, 0x15); put32(b, 8, 0x05242019); put32(b, 12, cpuId); put32(b, 20, 1);
    put32(b, 28, 0x7d0); put32(b, 32, 0x800);
    let sum = 0;
    for (let i = 0; i < 0x800; i += 4) sum = (sum + (b[i]! | (b[i + 1]! << 8) | (b[i + 2]! << 16) | (b[i + 3]! << 24))) >>> 0;
    put32(b, 16, -sum >>> 0);
    return b;
  }
  it('names the Intel CPUs, and shows unknown ones as numbers', () => {
    const list = findIntelMicrocode(join(new Uint8Array(32).fill(0xff), intel(0x50664), intel(0xfffff)));
    expect(list.map((u) => [cpuFamily(u), u.offset])).toEqual([['Broadwell-DE (Xeon D)', 32], ['CPUID 000FFFFFh', 0x820]]);
    const damaged = intel(0x50664);
    damaged[0x100] = 1;
    expect(findIntelMicrocode(damaged)).toEqual([]);
  });
  it('gives a Xeon D board its built-in chipset', () => {
    expect(identify(image([mod(AMITSE)], intel(0x50664))).identity.chipset).toMatchObject({ confidence: 'medium', origin: { tag: 'inferred', rule: 'soc-from-cpuid' } });
  });
  it('names Zen 4 and Zen 5', () => {
    const amd = (signature: number, revision: number, load: number): Uint8Array => {
      const b = new Uint8Array(64);
      b.set([0x26, 0x20, 0x20, 0x06]);
      put32(b, 4, revision);
      b[8] = load; b[9] = 0x80;
      put16(b, 24, signature);
      return b;
    };
    expect(findAmdMicrocode(join(amd(0xa612, 0x0a601209, 5), amd(0xb440, 0x0b40403b, 0x15))).map(cpuFamily)).toEqual(['Raphael (Zen 4)', 'Granite Ridge (Zen 5)']);
  });
});

describe('interface family', () => {
  const family = (modules: FirmwareModule[], maker = 'GIGABYTE'): string => identifyInterface({ modules }, maker, '5.41').family;
  const pictures = (count: number): Uint8Array => join(...Array.from({ length: count }, () => {
    const b = new Uint8Array(40);
    b.set([0x89, 0x50, 0x4e, 0x47, 13, 10, 26, 10]);
    return b;
  }));
  it('takes a board with AMITSE and hardly any picture as stock AMI, whoever made it', () => {
    expect(family([mod(AMITSE), mod('7BB28B99-61BB-11D5-9A5D-0090273FC14D', pictures(1))])).toBe('ami-text');
    expect(family([mod(AMITSE)], 'Some Maker')).toBe('ami-text');
  });
  it('does not take an unknown graphical interface for stock AMI', () => {
    const info = identifyInterface({ modules: [mod(AMITSE), mod('11111111-2222-3333-4444-555555555555', pictures(60))] }, 'GIGABYTE', '5.41');
    expect(info).toMatchObject({ family: 'unknown', fidelity: 'fallback', confidence: 'low' });
  });
  it('knows the vendors by their modules', () => {
    const cool = mod('3B87CD35-0D65-415E-8B35-0DDADA13F30E');
    expect(family([mod(AMITSE), cool, mod('7A2C9F5E-3B4A-4D8E-B1C6-2F9D0A7E5C3B')])).toBe('gigabyte-uc2');
    expect(family([mod(AMITSE), cool])).toBe('gigabyte-uc');
    // A theme of 2023 alone means the earlier engine, together with the font files the newer one.
    const theme = mod('B242FB4E-D69F-4C3E-8866-10A137FA1946', undefined, 'ThemeAorus2023');
    expect(family([mod(AMITSE), cool, theme])).toBe('gigabyte-uc');
    expect(family([mod(AMITSE), cool, theme, mod('B2531C2C-0A9E-4DAB-9704-76571D50C57A'), mod('6EE97A9C-AECD-42B0-949B-6608779CE62A')])).toBe('gigabyte-uc2');
    expect(family([mod(AMITSE), mod('CC5840D2-D8EA-459E-BAF4-349AC710EBBE')])).toBe('asus-z97');
    expect(family([mod(AMITSE), mod('70718A53-E05E-41A4-8420-378BEA75951F', undefined, 'ClickBiosUiSimple')])).toBe('msi-gse');
    // Click BIOS 5 boards have single pictures under the numbers of the Click BIOS X packs.
    const click5 = [mod(AMITSE), mod('70718A53-E05E-41A4-8420-378BEA75951F'), mod('B232A1E5-0000-0000-0000-000000000000')];
    const picture = mod('004D5349-00B0-0001-55AA-55AA55AA55AA', new Uint8Array([0x89, 0x50, 0x4e, 0x47, 13, 10, 26, 10]));
    expect(family([...click5, picture])).not.toBe('msi-clickx');
    expect(family([...click5, mod('004D5349-0400-0000-55AA-55AA55AA55AA', new TextEncoder().encode('$MsI$'))])).toBe('msi-clickx');
  });
  it('survives noise', () => {
    const modules = [FID, SMBIOS, AMITSE, 'CC5840D2-D8EA-459E-BAF4-349AC710EBBE'].map((g, i) => mod(g, noise(20000, i + 1)));
    expect(() => identify(image(modules, noise(100000, 5)))).not.toThrow();
    expect(isAptio(image([]))).toBe(false);
  });
});

describe('Management Engine', () => {
  const manifest = (version: number[], vendor = 0x8086): Uint8Array => {
    const b = new Uint8Array(0x40);
    put32(b, 0x10, vendor);
    putText(b, 0x1c, '$MN2');
    version.forEach((n, i) => put16(b, 0x24 + 2 * i, n));
    return b;
  };
  it('takes the version of the first manifest that is one', () => {
    const pad = new Uint8Array(0x30);
    expect(readMeVersion(join(pad, manifest([1, 1, 1, 1], 0x1234), manifest([9482, 1, 1, 1]), manifest([16, 1, 40, 2765]), manifest([160, 2, 0, 1043])))).toEqual({ text: '16.1.40.2765', offset: 0xb0 });
  });
  it('finds none in a cut or an empty file', () => {
    expect(readMeVersion(new Uint8Array(0))).toBeNull();
    expect(readMeVersion(manifest([16, 1, 40, 2765]).subarray(0, 0x28))).toBeNull();
    expect(readMeVersion(new TextEncoder().encode('$MN2 and more text behind it'))).toBeNull();
  });
  it('goes into the identity, with the board tables', () => {
    const { identity } = identify(image([mod(SMBIOS, smbios('MSI', 'B85M GAMING (MS-7823)', 'V10.3', '05/30/2015'))], manifest([9, 1, 37, 1002])));
    expect(identity.meVersion?.value).toBe('9.1.37.1002');
    expect(identity.boardTables?.value).toEqual({ 'board.manufacturer': 'MSI', 'board.product': 'B85M GAMING (MS-7823)' });
    expect(identity.agesaVersion).toBeUndefined();
  });
});
