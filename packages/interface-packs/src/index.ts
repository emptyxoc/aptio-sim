import type { FirmwareIdentity, InterfaceInfo, InterfacePack } from '@aptio/contracts';
import { packs as amiText } from './ami-text/index.ts';
import { packs as amibios8 } from './amibios8/index.ts';
import { packs as asrock } from './asrock/index.ts';
import { packs as asrockOld } from './asrock-old/index.ts';
import { packs as asus } from './asus/index.ts';
import { packs as asus2011 } from './asus-2011/index.ts';
import { packs as ecs } from './ecs/index.ts';
import { packs as evga } from './evga/index.ts';
import { packs as gigabyte } from './gigabyte/index.ts';
import { packs as gigabyteOld } from './gigabyte-old/index.ts';
import { packs as gigabyteSkin } from './gigabyte-skin/index.ts';
import { packs as msi } from './msi/index.ts';
import { packs as msiClick5 } from './msi-click5/index.ts';

/** Every interface pack. A new family folder exports `packs` from its index.ts and is added here. */
export const PACKS: InterfacePack[] = [...amiText, ...amibios8, ...asrock, ...asrockOld, ...asus, ...asus2011, ...ecs, ...evga, ...gigabyte, ...gigabyteOld, ...gigabyteSkin, ...msi, ...msiClick5];

/** The pack with the highest score. The stock AMI pack always matches a little, so there is always one. */
export function choosePack(info: InterfaceInfo, identity: FirmwareIdentity, packs: InterfacePack[] = PACKS): InterfacePack {
  let best: InterfacePack | null = null;
  let score = 0;
  for (const pack of packs) {
    const s = pack.match(info, identity);
    if (s > score) {
      best = pack;
      score = s;
    }
  }
  const pick = best ?? amiText[0];
  if (!pick) throw new Error('No interface pack is installed.');
  return pick;
}
