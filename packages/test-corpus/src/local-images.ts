import { existsSync } from 'node:fs';
import { corpusFile, localImage } from './local-paths.ts';

/** Firmware files used by tests. None are in the repo; where they lie is set in local-paths.json. */
export interface LocalImage {
  id: string;
  path: string;
  vendor: 'asus' | 'gigabyte' | 'asrock' | 'msi' | 'other';
  board: string;
  /** Folder name of the unpacked fixture, when one exists. */
  fixture?: string;
  /** True for files modified by the owner: useful, but not a stock reference. */
  modified?: boolean;
}


export const LOCAL_IMAGES: LocalImage[] = [
  /** The target board (plan section 13). */
  { id: 'gb-x870-tachyon-f10', path: localImage('gb-x870-tachyon-f10'), vendor: 'gigabyte', board: 'X870 AORUS TACHYON ICE', fixture: 'gb-x870-tachyon-f10' },
  { id: 'gb-z890-tachyon-f2', path: localImage('gb-z890-tachyon-f2'), vendor: 'gigabyte', board: 'Z890 AORUS TACHYON ICE', fixture: 'GB-Z890-TACHYON-F2' },
  { id: 'gb-z77x-up7-f5', path: localImage('gb-z77x-up7-f5'), vendor: 'gigabyte', board: 'Z77X-UP7', fixture: 'GB-Z77XUP7-F5' },
  { id: 'gb-soc-force-x04', path: localImage('gb-soc-force-x04'), vendor: 'gigabyte', board: 'Z97X-SOC FORCE', fixture: 'GB-SOCF-X04mod', modified: true },
  { id: 'asrock-z97-ocf-112d', path: localImage('asrock-z97-ocf-112d'), vendor: 'asrock', board: 'Z97 OC Formula', fixture: 'ASROCK-Z97OCF-1.12D' },
  { id: 'asus-z890-apex-3402', path: localImage('asus-z890-apex-3402'), vendor: 'asus', board: 'ROG MAXIMUS Z890 APEX', fixture: 'MAXIMUS-Z890-APEX-3402' },
  { id: 'asus-z790-apex-encore-2301', path: localImage('asus-z790-apex-encore-2301'), vendor: 'asus', board: 'ROG MAXIMUS Z790 APEX ENCORE', fixture: 'MAXIMUS-Z790-APEX-ENCORE-2301' },
  { id: 'asus-z690-apex-4601', path: localImage('asus-z690-apex-4601'), vendor: 'asus', board: 'ROG MAXIMUS Z690 APEX', fixture: 'MAXIMUS-Z690-APEX-4601' },
  { id: 'asus-m12-apex-3401', path: localImage('asus-m12-apex-3401'), vendor: 'asus', board: 'ROG MAXIMUS XII APEX', fixture: 'MAXIMUS-XII-APEX-3401' },
  { id: 'asus-m11-gene-1602', path: localImage('asus-m11-gene-1602'), vendor: 'asus', board: 'ROG MAXIMUS XI GENE' },
  { id: 'asus-m11-apex-1602', path: localImage('asus-m11-apex-1602'), vendor: 'asus', board: 'ROG MAXIMUS XI APEX' },
  { id: 'asus-m10-apex-2701', path: localImage('asus-m10-apex-2701'), vendor: 'asus', board: 'ROG MAXIMUS X APEX', fixture: 'MAXIMUS-X-APEX-2701' },
  { id: 'asus-m9-apex-1301', path: localImage('asus-m9-apex-1301'), vendor: 'asus', board: 'MAXIMUS IX APEX', fixture: 'MAXIMUS-IX-APEX-1301' },
  { id: 'asus-m8-impact-3801', path: localImage('asus-m8-impact-3801'), vendor: 'asus', board: 'MAXIMUS VIII IMPACT', fixture: 'MAXIMUS-VIII-IMPACT-3801' },
  { id: 'asus-m7-impact-3503', path: localImage('asus-m7-impact-3503'), vendor: 'asus', board: 'MAXIMUS VII IMPACT', fixture: 'M7I_3503' },
  { id: 'asus-m7-impact-2702', path: localImage('asus-m7-impact-2702'), vendor: 'asus', board: 'MAXIMUS VII IMPACT' },
  { id: 'asus-r6e-4401', path: localImage('asus-r6e-4401'), vendor: 'asus', board: 'ROG RAMPAGE VI EXTREME', fixture: 'R6E-4401' },
  { id: 'asus-r4e-4901', path: localImage('asus-r4e-4901'), vendor: 'asus', board: 'RAMPAGE IV EXTREME', fixture: 'R4E-4901' },
  { id: 'asus-p8z68v-3603', path: localImage('asus-p8z68v-3603'), vendor: 'asus', board: 'P8Z68-V', fixture: 'P8Z68V-3603' },
  { id: 'asus-r4be-0801', path: localImage('asus-r4be-0801'), vendor: 'asus', board: 'RAMPAGE IV BLACK EDITION' },
  { id: 'asus-m12-apex-0088', path: localImage('asus-m12-apex-0088'), vendor: 'asus', board: 'ROG MAXIMUS XII APEX', modified: true },
  { id: 'gb-z390-xtreme-f10', path: localImage('gb-z390-xtreme-f10'), vendor: 'gigabyte', board: 'Z390 AORUS XTREME' },
  { id: 'gb-z890-master-f21b', path: localImage('gb-z890-master-f21b'), vendor: 'gigabyte', board: 'Z890 AORUS MASTER AI TOP' },
  { id: 'gb-x670e-master-f43', path: localImage('gb-x670e-master-f43'), vendor: 'gigabyte', board: 'X670E AORUS MASTER' },
  { id: 'gb-z170x-soc-force-f20k', path: localImage('gb-z170x-soc-force-f20k'), vendor: 'gigabyte', board: 'Z170X-SOC FORCE' },
  { id: 'asrock-z270-extreme4-270', path: localImage('asrock-z270-extreme4-270'), vendor: 'asrock', board: 'Z270 Extreme4' },
  { id: 'asrock-z68-pro-gen3-223a', path: localImage('asrock-z68-pro-gen3-223a'), vendor: 'asrock', board: 'Fatal1ty Z68 Professional Gen3' },
  { id: 'msi-z87-g45-gaming-19', path: localImage('msi-z87-g45-gaming-19'), vendor: 'msi', board: 'Z87-G45 GAMING' },
  { id: 'gb-mb10-ds1-f11', path: corpusFile('gb-mb10-ds1-f11', 'flashabl.ROM'), vendor: 'gigabyte', board: 'MB10-DS1 (stock AMI text setup)' },
  { id: 'asus-r3e-1502-legacy', path: localImage('asus-r3e-1502-legacy'), vendor: 'asus', board: 'RAMPAGE III EXTREME (AMIBIOS 8)', fixture: 'R3E-1502' },
  { id: 'asus-rampage-extreme-1301', path: localImage('asus-rampage-extreme-1301'), vendor: 'asus', board: 'RAMPAGE EXTREME (AMIBIOS 8)' },
  { id: 'asus-m5a78l-m-lx3-1401', path: corpusFile('asus-m5a78l-m-lx3-1401', 'M5A78L-M-LX3-ASUS-1401.ROM'), vendor: 'asus', board: 'M5A78L-M LX3 (AMIBIOS 8)' },
  downloaded('gb-x870-elite-f13g', 'X870AELITEWIFI7.F13g', 'gigabyte', 'X870 AORUS ELITE WIFI7'),
  downloaded('gb-z790-elite-fp', 'Z790AORUSELITEAX11.FP', 'gigabyte', 'Z790 AORUS ELITE AX'),
  downloaded('gb-z490-elite-f25a', 'Z490AORUSELITE.F25a', 'gigabyte', 'Z490 AORUS ELITE'),
  downloaded('msi-x870-tomahawk-a94', 'E7E51AMSI.1A94', 'msi', 'MAG X870 TOMAHAWK WIFI'),
  downloaded('msi-z890-tomahawk-ad', 'E7E32IMSI.1AD0', 'msi', 'MAG Z890 TOMAHAWK WIFI'),
  downloaded('msi-z790-a-aj', 'E7E07IMS.AJ0', 'msi', 'PRO Z790-A WIFI'),
  downloaded('msi-b650-tomahawk-r3', 'E7D75AMS.1R3', 'msi', 'MAG B650 TOMAHAWK WIFI'),
  downloaded('msi-z490-edge-f1', 'E7C79IMS.1F1', 'msi', 'MPG Z490 GAMING EDGE WIFI'),
  downloaded('msi-b450-tomahawk-max-m5', 'E7C02AMS.3M5', 'msi', 'B450 TOMAHAWK MAX'),
  downloaded('msi-b450-tomahawk-jb', 'E7C02AMS.1JB', 'msi', 'B450 TOMAHAWK'),
  downloaded('asrock-x870e-taichi-470', 'X870ETC4.70.ROM', 'asrock', 'X870E Taichi'),
  downloaded('asrock-z890-taichi-340', 'Z890-Taichi_3.40.ROM', 'asrock', 'Z890 Taichi'),
  downloaded('asrock-z790-prors-1903', 'Z790-Pro-RS_19.03.ROM', 'asrock', 'Z790 Pro RS'),
  downloaded('asrock-b650m-prors-460', 'B65MPRS4.60.ROM', 'asrock', 'B650M Pro RS'),
  downloaded('asus-b850i-neo-1804', 'TUF-GAMING-B850I-WIFI-NEO-ASUS-1804.CAP', 'asus', 'TUF GAMING B850I WIFI NEO'),
  downloaded('asus-b550-plus-3645', 'TUF-GAMING-B550-PLUS-ASUS-3645.CAP', 'asus', 'TUF GAMING B550-PLUS'),
];

/** The firmware entry of a vendor ZIP fetched by tools/fetch.ts; the ZIP itself lies one folder up. */
function downloaded(id: string, file: string, vendor: LocalImage['vendor'], board: string): LocalImage {
  return { id, path: corpusFile(id, file), vendor, board, fixture: id };
}

export function hasImage(id: string): boolean {
  const img = LOCAL_IMAGES.find((i) => i.id === id);
  return !!img && existsSync(img.path);
}
