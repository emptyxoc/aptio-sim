import type { Confidence, FirmwareIdentity, FirmwareImage, InterfaceInfo, Origin, Sourced } from '@aptio/contracts';
import { cpuFamily, findAmdMicrocode, findIntelMicrocode, readAgesa } from './cpu.ts';
import { AMITSE, identifyInterface, vendorOf } from './family.ts';
import { readAsrockBlock, readAsusBlock, readFirmwareId, readMeVersion, readSignOn, readSmbios, readUefiRevision, boardTexts, smbiosText } from './structures.ts';

export { identifyInterface, vendorOf } from './family.ts';

export const SETUP = '899407D7-99FE-43D8-9A21-79EC328CAC21';

function found<T>(value: T, confidence: Confidence, source: string, moduleGuid?: string, offset?: number, rule?: string): Sourced<T> {
  const origin: Origin = { tag: rule ? 'inferred' : 'extracted' };
  if (moduleGuid) origin.moduleGuid = moduleGuid;
  if (offset !== undefined) origin.offset = offset;
  if (rule) origin.rule = rule;
  return { value, confidence, origin, source };
}

function missing<T>(source: string): Sourced<T> {
  return { value: null, confidence: 'low', origin: { tag: 'extracted' }, source: `Not found in: ${source}` };
}

export function identify(image: FirmwareImage): { identity: FirmwareIdentity; interface: InterfaceInfo } {
  const fid = readFirmwareId(image);
  const signOn = readSignOn(image);
  const smbios = readSmbios(image);
  const asus = readAsusBlock(image.bytes);
  const table = smbios?.value ?? [];
  const bios = table.find((s) => s.type === 0);
  const system = table.find((s) => s.type === 1);
  const boards = table.filter((s) => s.type === 2);
  const board = boards.find((s) => smbiosText(s, 5)) ?? boards[0];
  const smb = smbios?.moduleGuid;
  const vendorText = signOn?.value.vendor ?? '';

  const fidSource = 'AMI firmware ID structure ($FID)';
  const identity: FirmwareIdentity = {
    coreVersion: fid ? found(fid.value.core, 'high', fidSource, fid.moduleGuid, fid.offset) : missing(fidSource),
    projectVersion: fid?.value.project ? found(fid.value.project, 'high', fidSource, fid.moduleGuid, fid.offset) : missing(fidSource),
    biosTag: fid?.value.tag ? found(fid.value.tag, 'high', fidSource, fid.moduleGuid, fid.offset) : missing(fidSource),
    buildTime: fid?.value.built ? found(fid.value.built, 'high', fidSource, fid.moduleGuid, fid.offset) : missing(fidSource),
    signOn: signOn && (signOn.value.ami || signOn.value.vendor)
      ? found([signOn.value.ami, signOn.value.vendor].filter((t) => t !== '').join('\n'), 'high', 'AMI sign-on structure ($SGN$)', signOn.moduleGuid, signOn.offset)
      : missing('AMI sign-on structure'),
    biosVersion: missing('SMBIOS defaults, sign-on text'),
    biosDate: missing('SMBIOS defaults, sign-on text'),
    manufacturer: missing('SMBIOS defaults'),
    board: missing('SMBIOS defaults, sign-on text, file name'),
    chipset: missing('board name, AGESA'),
    cpuFamilies: missing('microcode updates'),
    uefiVersion: missing('DXE core'),
  };

  const maker = smbiosText(board, 4) ?? smbiosText(system, 4) ?? asus?.value.vendor ?? null;
  const vendor = vendorOf(maker);

  // SMBIOS first, except on ASRock, where the board's own block is what its driver shows. Gigabyte leaves the version out of
  // SMBIOS and writes it into the sign-on text.
  const smbVersion = smbiosText(bios, 5);
  const asrock = vendor === 'asrock' ? readAsrockBlock(image) : null;
  const signVersion = /\bVer(?:sion)?:\s*(\S+)/i.exec(vendorText)?.[1];
  if (asrock) {
    identity.biosVersion = found(asrock.value.version, 'high', 'ASRock board block ($CN1368$)', asrock.moduleGuid, asrock.offset);
  } else if (smbVersion && !/^4\.6\.\d$/.test(smbVersion) && smbVersion !== fid?.value.core) {
    identity.biosVersion = found(smbVersion, 'high', 'SMBIOS defaults, BIOS information', smb, bios!.offset);
  } else if (vendor === 'asrock' && fid && /^\d+\.\d+$/.test(fid.value.project)) {
    // Right on the three Intel boards seen, except for a letter at the end: 1.12D has 01.12.
    identity.biosVersion = found(fid.value.project.replace(/^0+(?=\d)/, ''), 'medium', `${fidSource}, project version`, fid.moduleGuid, fid.offset, 'asrock-project-version');
  } else if (signVersion && signOn) {
    // Other vendors put an internal build code here, such as "1AXFE4601".
    const clear = vendor === 'gigabyte' && /^[A-Z]{1,2}\d{0,3}[a-z]?$/.test(signVersion);
    identity.biosVersion = found(signVersion, clear ? 'high' : 'low', 'AMI sign-on text', signOn.moduleGuid, signOn.offset);
  } else if (fid?.value.project) {
    identity.biosVersion = found(fid.value.project, 'low', `${fidSource}, project version`, fid.moduleGuid, fid.offset, 'project-version-as-bios-version');
  }

  const smbDate = isoDate(smbiosText(bios, 8));
  const signDate = isoDate(vendorText);
  if (asrock) identity.biosDate = found(asrock.value.date, 'high', 'ASRock board block ($CN1368$)', asrock.moduleGuid, asrock.offset);
  else if (smbDate) identity.biosDate = found(smbDate, 'high', 'SMBIOS defaults, BIOS information', smb, bios!.offset);
  else if (signDate && signOn) identity.biosDate = found(signDate, 'high', 'AMI sign-on text', signOn.moduleGuid, signOn.offset);
  else if (fid?.value.built) identity.biosDate = found(fid.value.built.slice(0, 10), 'medium', `${fidSource}, build time`, fid.moduleGuid, fid.offset, 'build-date-as-bios-date');

  if (maker) {
    identity.manufacturer = smbiosText(board, 4) || smbiosText(system, 4)
      ? found(maker, 'high', 'SMBIOS defaults, board information', smb, (board ?? system)!.offset)
      : found(maker, 'medium', 'ASUS $BOOTEFI$ block', undefined, asus?.offset);
  }

  const smbBoard = smbiosText(board, 5) ?? smbiosText(system, 5);
  const signModel = /^Model:\s*(.+?)\s+Ver:/i.exec(vendorText)?.[1];
  const fileBoard = boardFromFileName(image.fileName);
  if (smbBoard) identity.board = found(smbBoard, 'high', 'SMBIOS defaults, board information', smb, (board ?? system)!.offset);
  else if (signModel && signOn) identity.board = found(signModel, 'high', 'AMI sign-on text', signOn.moduleGuid, signOn.offset);
  else if (asus) identity.board = found(asus.value.board.replace(/-/g, ' '), 'medium', 'ASUS $BOOTEFI$ block', undefined, asus.offset);
  else if (fileBoard) identity.board = found(fileBoard, 'low', 'File name', undefined, undefined, 'board-from-file-name');

  const intel = findIntelMicrocode(image.bytes);
  const agesa = intel.length > 0 ? null : readAgesa(image);
  const chipset = chipsetFromBoard(identity.board.value ?? '');
  if (chipset) {
    identity.chipset = found(chipset, identity.board.confidence === 'low' ? 'low' : 'medium', 'Board name', identity.board.origin.moduleGuid, undefined, 'chipset-from-board-name');
  } else if (intel.length > 0 && intel.every((u) => u.cpuId >>> 4 === 0x5066)) {
    identity.chipset = found('Xeon D-1500 series (chipset inside the processor)', 'medium', 'CPUIDs of the microcode updates', undefined, intel[0]!.offset, 'soc-from-cpuid');
  } else if (agesa) {
    identity.chipset = found(`AMD, AGESA ${agesa.text}`, 'low', 'AGESA version string', agesa.moduleGuid, agesa.offset, 'platform-from-agesa');
  }

  const updates = intel.length > 0 ? intel : findAmdMicrocode(image.bytes);
  const families = [...new Set(updates.map(cpuFamily))];
  if (families.length > 0) {
    const maker2 = intel.length > 0 ? 'Intel' : 'AMD';
    identity.cpuFamilies = found(families, intel.length > 0 ? 'high' : 'medium', `CPUIDs of ${updates.length} ${maker2} microcode updates`, undefined, updates[0]!.offset);
  } else if (agesa) {
    identity.cpuFamilies = found([`AGESA ${agesa.text}`], 'low', 'AGESA version string', agesa.moduleGuid, agesa.offset, 'cpu-from-agesa');
  }

  const me = readMeVersion(image.bytes);
  if (me) identity.meVersion = found(me.text, 'high', 'Manifest of the Management Engine', undefined, me.offset);
  if (agesa) identity.agesaVersion = found(agesa.text, 'high', 'AGESA version string', agesa.moduleGuid, agesa.offset);

  const texts = boardTexts(table);
  if (Object.keys(texts).length > 0) identity.boardTables = found(texts, 'high', 'SMBIOS defaults', smb, 0);

  const uefi = readUefiRevision(image);
  if (uefi) identity.uefiVersion = found(uefi.value, 'high', 'System table revision in the DXE core', uefi.moduleGuid, uefi.offset);

  return { identity, interface: identifyInterface(image, maker, identity.coreVersion.value) };
}

/** True when anything in the image is AMI Aptio. Without it the image is another vendor's UEFI. */
export function isAptio(image: Pick<FirmwareImage, 'modules'> & Partial<Pick<FirmwareImage, 'bytes'>>): boolean {
  return image.modules.some((m) => m.guid === AMITSE || m.guid === SETUP) || readFirmwareId(image) !== null;
}

function isoDate(text: string | null): string | null {
  const m = /\b(\d\d)\/(\d\d)\/(\d{4})\b/.exec(text ?? '');
  if (!m || Number(m[1]) < 1 || Number(m[1]) > 12 || Number(m[2]) < 1 || Number(m[2]) > 31) return null;
  return `${m[3]}-${m[1]}-${m[2]}`;
}

function chipsetFromBoard(board: string): string | null {
  const m = /(?:^|[\s\-/])(?:P8)?((?:TRX|WRX|X|Z|B|H|A|W|Q)\d{2,3}[EXASIM]?)(?=$|[\s\-/M])/i.exec(board);
  return m ? m[1]!.toUpperCase() : null;
}

function boardFromFileName(name: string): string | null {
  const stem = name.replace(/\.[^.]*$/, '').replace(/[-_]?ASUS[-_].*$/i, '');
  const text = stem.replace(/[_-]+/g, ' ').trim();
  return /[a-z]/i.test(text) && /\d/.test(text) && text.length >= 4 ? text : null;
}
