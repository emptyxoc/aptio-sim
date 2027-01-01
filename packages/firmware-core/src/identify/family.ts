import type { FirmwareImage, FirmwareModule, InterfaceInfo, Vendor } from '@aptio/contracts';
import { u16, u32 } from '../containers/bytes.ts';

/**
 * Interface family from the modules that draw the setup. Observed on 34 images (Dec 2026).
 * No image had EsaFull as a file, and no module held its GUID, not even the newest ASUS and MSI ones.
 */
export const ESA_FULL = 'A2DF5376-C2ED-49C0-90FF-8B173B0FD066';
export const AMITSE = 'B1DA0ADF-4F77-4070-A88E-BFFE1C60529A';

const GB_COOLGUI = '3B87CD35-0D65-415E-8B35-0DDADA13F30E';
const GB_COOLGUI_Z97 = '10A0D4D6-BB54-48E1-919F-78D3074A787F';
const GB_THEMES = ['7A2C9F5E-3B4A-4D8E-B1C6-2F9D0A7E5C3B', '1F55948F-E34A-4C2B-AF59-50740286B855', '3F2504E0-4F89-41D3-9A0C-0305E82C3301'];
/** Noto Sans and Noto Sans JP, which the engine of 2025 draws with. */
const GB_OUTLINE_FONTS = ['B2531C2C-0A9E-4DAB-9704-76571D50C57A', '6EE97A9C-AECD-42B0-949B-6608779CE62A'];
const GB_PICTURES = '4B2E0988-9E44-49AE-8B77-F544B1CAF03F';
const GB_PICTURES_Z77 = '6B389ACF-5B9A-445C-BFE7-35D608C4CE56';
/** Menu bar, background and buttons of the text browser's skin; boards without the 3D BIOS pictures have it too. */
const GB_SKIN = 'EFCB2FDB-0662-4A59-A5D7-03033EA97CAE';

const MSI_CLICK_UI = '70718A53-E05E-41A4-8420-378BEA75951F';
const MSI_CLICK_UI_EX = 'B232ADE2-2B22-4FC1-A726-73752D38C76D';
/** "MSI", zero, then numbers: each GUID is one MAG_*.bin picture pack in one screen size. */
const MSI_CLICKX_PACK = '004D5349-';

/** EVGA keeps its digits, bars and buttons in files with numbers for names; this is the first big digit. */
const EVGA_DIGITS = '00000000-0000-0000-0002-000000000000';

/** Tab "Main" at rest in ECS's skin of AMI's graphical setup. */
const ECS_TAB = '1EC5681C-EEC2-418D-A845-8608CEC55A19';

const ASUS_PICTURES = 'CC5840D2-D8EA-459E-BAF4-349AC710EBBE';
const ASUS_EZSETUP = '210DCB72-BC14-4A19-A29B-F696EB7DE12B';

const ASROCK_BACKGROUND = 'F7625B66-935F-49C8-9A91-0D655CA90D9F';
const ASROCK_PICTURES = 'ACB93808-5A10-4A79-8446-9E7E5583E17C';
/** Page background of the boards before the 90 series, a file of its own like all their pictures. */
const ASROCK_OLD_BACKGROUND = '68BA3E2A-9992-47E6-A087-1C2CC9874CA5';
const ASROCK_USER_APP = 'AEB1671D-019C-4B3B-BA00-35A2E6280436';

type Decision = Pick<InterfaceInfo, 'vendor' | 'family' | 'familyLabel' | 'confidence' | 'evidence'>;

export function identifyInterface(image: Pick<FirmwareImage, 'modules'>, manufacturer: string | null, coreVersion: string | null): InterfaceInfo {
  const files = new Map<string, FirmwareModule>();
  for (const m of image.modules) if (!files.has(m.guid)) files.set(m.guid, m);
  const decision = decide(files, image.modules, vendorOf(manufacturer), coreVersion);
  const hasEsa = files.has(ESA_FULL);
  const evidence = [...decision.evidence];
  if (hasEsa) evidence.push({ moduleGuid: ESA_FULL, note: 'AMI ESA setup engine (EsaFull)' });
  if (coreVersion && files.has(AMITSE) && !evidence.some((e) => e.moduleGuid === AMITSE)) evidence.push({ moduleGuid: AMITSE, note: `AMI setup engine, Aptio core ${coreVersion}` });
  const known = decision.family !== 'unknown' && decision.confidence !== 'low';
  // 'verified' is only ever set after a comparison with captures of the real board.
  return { ...decision, evidence, hasEsa, fidelity: known ? 'family' : 'fallback' };
}

export function vendorOf(manufacturer: string | null): Vendor {
  const m = manufacturer ?? '';
  if (/gigabyte/i.test(m)) return 'gigabyte';
  if (/micro-?star|^msi\b/i.test(m)) return 'msi';
  if (/asustek|^asus\b/i.test(m)) return 'asus';
  if (/asrock/i.test(m)) return 'asrock';
  if (/american megatrends|^ami\b/i.test(m)) return 'ami';
  return 'other';
}

/** ECS keeps one picture (JPEG, PNG or BMP) in the file that holds Gigabyte's whole skin. */
function isOnePicture(m: FirmwareModule | undefined): boolean {
  return (m?.sections ?? []).some(({ data: d }) => (d[0] === 0xff && d[1] === 0xd8 && d[2] === 0xff) || (d[0] === 0x89 && d[1] === 0x50 && d[2] === 0x4e && d[3] === 0x47) || (d[0] === 0x42 && d[1] === 0x4d && d[6] === 0 && d[7] === 0));
}

function decide(files: Map<string, FirmwareModule>, modules: FirmwareModule[], vendor: Vendor, coreVersion: string | null): Decision {
  const has = (guid: string): boolean => files.has(guid);
  const note = (moduleGuid: string, text: string): { moduleGuid: string; note: string } => ({ moduleGuid, note: text });

  // The GUIDs of 2025, or any driver named so: the B850 AORUS ELITE WIFI7 has ThemeAorus2023, ThemeAorusBR and ThemeColorblind.
  const themes = [...files.values()].filter((m) => GB_THEMES.includes(m.guid) || /^Theme[A-Z]/.test(m.name ?? '')).map((m) => m.guid);
  // The X670E AORUS MASTER F43 has the engine of 2025, which draws with font files, and a theme of 2023.
  const outlines = GB_OUTLINE_FONTS.every(has);
  if (has(GB_COOLGUI) && themes.length > 0 && !outlines && !themes.some((g) => GB_THEMES.includes(g))) {
    return {
      vendor: 'gigabyte', family: 'gigabyte-uc', familyLabel: 'Gigabyte UC BIOS with theme drivers (first 800 series)', confidence: 'medium',
      evidence: [note(GB_COOLGUI, 'CoolGUIDxe, Gigabyte interface engine'), ...themes.map((g) => note(g, `${files.get(g)?.name ?? 'Theme'}, theme driver of 2023`))],
    };
  }
  if (has(GB_COOLGUI) && themes.length > 0) {
    return {
      vendor: 'gigabyte', family: 'gigabyte-uc2', familyLabel: 'Gigabyte UC BIOS 2.0', confidence: 'high',
      evidence: [note(GB_COOLGUI, 'CoolGUIDxe, Gigabyte interface engine'), ...themes.map((g) => note(g, `${files.get(g)?.name ?? 'Theme'}, theme driver of the 800 series`))],
    };
  }
  if (has(GB_COOLGUI)) {
    // Same engine GUID. Z790: 259 pictures without full-screen backgrounds. Z490: 302 with 1920x1080 ones.
    const pack = files.get(GB_PICTURES);
    const sizes = pack ? pictureSizes(pack) : new Set<string>();
    const full = sizes.has('1920x1080');
    const evidence = [note(GB_COOLGUI, 'CoolGUIDxe, Gigabyte interface engine, no theme drivers')];
    if (pack) evidence.push(note(GB_PICTURES, full ? 'Picture pack with 1920x1080 backgrounds' : 'Picture pack without full-screen backgrounds'));
    // H170N-WIFI: one 1024x768 page and seven tab pictures; the text setup draws on them.
    if (sizes.has('1024x768') && sizes.has('146x52')) return { vendor: 'gigabyte', family: 'gigabyte-flat', familyLabel: 'Gigabyte Classic Mode, grey design (100 series)', confidence: 'medium', evidence };
    // Z170X: pages made for 1024x576; the 1920x1080 pictures there belong to other screens.
    if (sizes.has('1024x576')) return { vendor: 'gigabyte', family: 'gigabyte-edge', familyLabel: 'Gigabyte Advanced Mode (100 series)', confidence: 'medium', evidence };
    return full
      ? { vendor: 'gigabyte', family: 'gigabyte-classic', familyLabel: 'Gigabyte Easy/Advanced (400 series)', confidence: 'medium', evidence }
      : { vendor: 'gigabyte', family: 'gigabyte-uc', familyLabel: 'Gigabyte UC BIOS (600/700 series)', confidence: pack ? 'medium' : 'low', evidence };
  }
  if (has(GB_COOLGUI_Z97)) {
    return {
      vendor: 'gigabyte', family: 'gigabyte-z97', familyLabel: 'Gigabyte HD interface (Z97)', confidence: 'medium',
      evidence: [note(GB_COOLGUI_Z97, 'CoolGUIDxe of the Z97 generation, 1920 pixel wide backgrounds')],
    };
  }
  if (has(GB_PICTURES_Z77)) {
    return {
      vendor: 'gigabyte', family: 'gigabyte-z77', familyLabel: 'Gigabyte 3D BIOS (Z77)', confidence: 'medium',
      evidence: [note(GB_PICTURES_Z77, '306 pictures, 1024x768 backgrounds, no CoolGUIDxe')],
    };
  }

  if (isOnePicture(files.get(GB_SKIN)) && has(EVGA_DIGITS)) {
    return {
      vendor, family: 'evga', familyLabel: 'EVGA graphical setup', confidence: 'high',
      evidence: [note(GB_SKIN, 'Page background, 1024x768'), note(EVGA_DIGITS, 'Digit pictures of the EVGA status panel')],
    };
  }
  if (isOnePicture(files.get(GB_SKIN)) && has(ECS_TAB)) {
    return {
      vendor, family: 'ecs', familyLabel: 'ECS graphical setup', confidence: 'medium',
      evidence: [note(GB_SKIN, 'Page background, 1024x768'), note(ECS_TAB, 'Tab picture of ECS')],
    };
  }
  if (isOnePicture(files.get(GB_SKIN))) {
    return {
      vendor, family: 'ami-text', familyLabel: 'ECS setup with pictures, shown as text', confidence: 'low',
      evidence: [note(GB_SKIN, 'A single background picture; the other parts are files of their own')],
    };
  }
  if (has(GB_SKIN)) {
    return {
      vendor: 'gigabyte', family: 'gigabyte-z77', familyLabel: 'Gigabyte UEFI DualBIOS, without 3D BIOS (6 to 9 series)', confidence: 'medium',
      evidence: [note(GB_SKIN, 'Skin pictures of the setup browser, 1024x768 background')],
    };
  }

  // MSI builds its interface into AMITSE: about 8 MB unpacked, 4 MB for GSE Lite, 0.5 to 3 MB elsewhere.
  // Click BIOS 5 boards of 2023 and later (MPG X670E CARBON, MEG Z790 ACE MAX) have single pictures with such GUIDs.
  const clickX = modules.filter((m) => m.guid.startsWith(MSI_CLICKX_PACK) && !isOnePicture(m));
  if (clickX.length > 0) {
    return {
      vendor: 'msi', family: 'msi-clickx', familyLabel: 'MSI Click BIOS X', confidence: 'high',
      evidence: clickX.slice(0, 4).map((m) => note(m.guid, `${m.name ?? 'Picture pack'}, Click BIOS X picture pack`)),
    };
  }
  if (has(MSI_CLICK_UI)) {
    const name = files.get(MSI_CLICK_UI)?.name ?? 'ClickBiosUi';
    if (has(MSI_CLICK_UI_EX)) {
      return {
        vendor: 'msi', family: 'msi-click5', familyLabel: 'MSI Click BIOS 5', confidence: 'high',
        evidence: [note(MSI_CLICK_UI, name), note(MSI_CLICK_UI_EX, 'ClickBiosUiEx, not in the reduced version')],
      };
    }
    return {
      vendor: 'msi', family: 'msi-gse', familyLabel: 'MSI GSE Lite', confidence: /simple/i.test(name) ? 'high' : 'medium',
      evidence: [note(MSI_CLICK_UI, `${name}, without ClickBiosUiEx`)],
    };
  }

  const asusPack = files.get(ASUS_PICTURES);
  if (asusPack) {
    const fullHd = pictureSizes(asusPack).has('1920x1080');
    const evidence = [note(ASUS_PICTURES, `ASUS picture pack, ${fullHd ? '1920x1080' : '1024x768'} backgrounds`)];
    if (fullHd) return { vendor: 'asus', family: 'asus-z890', familyLabel: 'ASUS EZ/Advanced, 1920x1080 (800 series)', confidence: 'high', evidence };
    // Z97 (2014) to Z790 and B550: the same seven 1024x768 backgrounds and an 836 or 837x466 panel in every one.
    return { vendor: 'asus', family: 'asus-z97', familyLabel: 'ASUS EZ/Advanced, 1024x768 (Z97 to Z790)', confidence: 'high', evidence };
  }
  if (has(ASUS_EZSETUP)) {
    return {
      vendor: 'asus', family: 'asus-ezsetup', familyLabel: 'ASUS EZ Mode, first generation (Z68/X79)', confidence: 'high',
      evidence: [note(ASUS_EZSETUP, 'EzSetup, a separate EZ Mode driver that later boards do not have')],
    };
  }

  if (has(ASROCK_BACKGROUND) || has(ASROCK_PICTURES)) {
    const evidence = [note(has(ASROCK_BACKGROUND) ? ASROCK_BACKGROUND : ASROCK_PICTURES, 'ASRock picture file')];
    // Z97 has no UserApplicationBin; B650, X870E, Z790 and Z890 have it with the same 53 pictures.
    if (has(ASROCK_USER_APP)) {
      return { vendor: 'asrock', family: 'asrock-current', familyLabel: 'ASRock EZ/Advanced (600 series on)', confidence: 'medium', evidence: [...evidence, note(ASROCK_USER_APP, 'UserApplicationBin with interface pictures')] };
    }
    return { vendor: 'asrock', family: 'asrock-classic', familyLabel: 'ASRock UEFI setup (earlier boards)', confidence: 'medium', evidence };
  }

  if (has(ASROCK_OLD_BACKGROUND)) {
    return { vendor: 'asrock', family: 'asrock-classic', familyLabel: 'ASRock UEFI setup (before the 90 series)', confidence: 'medium', evidence: [note(ASROCK_OLD_BACKGROUND, 'ASRock page background, 1024x768')] };
  }

  if (has(AMITSE)) {
    // The maker does not matter: Gigabyte's server boards have AMI's own setup. MB10-DS1 holds one picture, its logo,
    // while every image with a vendor interface holds at least 47.
    const pictures = countPictures(modules.filter((m) => !TOOL_PICTURES.has(m.guid)), INTERFACE_PICTURES);
    if (pictures < INTERFACE_PICTURES) {
      return {
        vendor, family: 'ami-text', familyLabel: 'AMI Aptio text setup', confidence: coreVersion ? 'medium' : 'low',
        evidence: [note(AMITSE, `AMITSE ${coreVersion ? `of Aptio core ${coreVersion}` : ''}, no vendor interface module, ${pictures === 1 ? '1 picture' : `${pictures} pictures`} in the image`.replace(' ,', ','))],
      };
    }
    // Z68 (2012) has neither of the picture files; its pictures are elsewhere. The maker is all that places it.
    if (vendor === 'asrock') {
      return {
        vendor, family: 'asrock-classic', familyLabel: 'ASRock UEFI setup (earlier boards)', confidence: 'low',
        evidence: [note(AMITSE, 'ASRock board with interface pictures, but without the picture files of the known generations')],
      };
    }
    return {
      vendor, family: 'unknown', familyLabel: 'Unknown interface', confidence: 'low',
      evidence: [note(AMITSE, 'AMITSE with an interface that is not known: many pictures, but none of the known interface modules')],
    };
  }
  return { vendor, family: 'unknown', familyLabel: 'Unknown interface', confidence: 'low', evidence: [] };
}

/** More pictures than logos and fan symbols account for: the image has a graphical interface. */
const INTERFACE_PICTURES = 30;
/**
 * Pictures of single tools, on boards whose setup is AMI's text one: ASRock's driver installer (W790 WS) and ASUS EZ Flash
 * (Z10PE-D16, which has 25 more, letters and digits of its boot screen).
 */
const TOOL_PICTURES = new Set([ASROCK_USER_APP, '3DCE5A33-0152-4B67-99DC-B8E0A25DDF59']);

/** PNG, JPEG and BMP pictures in all files, counted up to `max`. */
function countPictures(modules: FirmwareModule[], max: number): number {
  let n = 0;
  for (const m of modules) for (const { data: b } of m.sections) {
    for (let i = b.indexOf(0x89); i >= 0 && n < max; i = b.indexOf(0x89, i + 1)) if (u32(b, i) === 0x474e5089) n++;
    for (let i = b.indexOf(0xff); i >= 0 && n < max; i = b.indexOf(0xff, i + 1)) {
      if (b[i + 1] === 0xd8 && b[i + 2] === 0xff && [0xe0, 0xe1, 0xdb, 0xee].includes(b[i + 3]!)) n++;
    }
    for (let i = b.indexOf(0x42); i >= 0 && n < max; i = b.indexOf(0x42, i + 1)) {
      if (b[i + 1] !== 0x4d) continue;
      const size = u32(b, i + 2);
      const bits = u32(b, i + 10);
      if (size > 0x36 && i + size <= b.length && u32(b, i + 6) === 0 && bits >= 0x36 && bits < size && u32(b, i + 14) === 40) n++;
    }
    if (n >= max) break;
  }
  return n;
}

/** Sizes of the PNG and JPEG pictures in a file, as "WxH". */
export function pictureSizes(module: FirmwareModule): Set<string> {
  const out = new Set<string>();
  for (const { data: b } of module.sections) {
    for (let i = b.indexOf(0x89); i >= 0 && i + 24 <= b.length; i = b.indexOf(0x89, i + 1)) {
      if (u32(b, i) === 0x474e5089) out.add(`${be16(b, i + 18)}x${be16(b, i + 22)}`);
    }
    for (let i = b.indexOf(0xff); i >= 0 && i + 4 <= b.length; i = b.indexOf(0xff, i + 1)) {
      if (b[i + 1] !== 0xd8 || b[i + 2] !== 0xff) continue;
      let p = i + 2;
      for (let n = 0; n < 64 && p + 9 <= b.length && b[p] === 0xff; n++) {
        const marker = b[p + 1]!;
        if (marker >= 0xc0 && marker <= 0xc2) { out.add(`${be16(b, p + 7)}x${be16(b, p + 5)}`); break; }
        p += 2 + be16(b, p + 2);
      }
    }
  }
  return out;
}

function be16(b: Uint8Array, o: number): number {
  const v = u16(b, o);
  return v < 0 ? 0 : ((v & 0xff) << 8) | (v >> 8);
}
