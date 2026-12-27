import type { ContainerInfo, Warning } from '@aptio/contracts';
import { guidAt, hexSize, u16, u32 } from './bytes.ts';

/**
 * Capsule headers. UEFI: GUID, u32 header size, u32 flags, u32 capsule size (1Ch bytes).
 * AMI Aptio adds u16 image offset at 1Ch and u16 offset of the signed-area map at 1Eh.
 * Observed: Z68-era to Z170 ASUS files say header size 1Ch and image offset 800h, later ones say
 * 800h or 1000h for both. ASRock Z97 uses 1000h. So the image offset field decides, not the header size.
 */
const APTIO: Record<string, string> = {
  '4A3CA68B-7723-48FB-803D-578CC1FEC44D': 'AMI Aptio capsule, signed',
  '14EEBB90-890A-43DB-AED1-5D3C4588A418': 'AMI Aptio capsule, unsigned',
};
const UEFI: Record<string, string> = {
  '3B6686BD-0D76-4030-B70E-B5519E2FC5A0': 'UEFI capsule',
  '6DCBD5ED-E82D-4C44-BDA1-7194199AD92A': 'UEFI FMP capsule',
  '539182B9-ABB5-4391-B69A-E3A943F72FCC': 'Intel capsule',
  'E20BAFD3-9914-4F4F-9537-3129E090EB3C': 'Lenovo capsule',
  '25B5FE76-8243-4A5C-A9BD-7EE3246198B5': 'Lenovo capsule',
};
const TOSHIBA = '3BE07062-1D51-45D2-832B-F093257ED461';

export interface CapsuleResult {
  container: ContainerInfo;
  payload: Uint8Array;
  warnings: Warning[];
}

export function openCapsule(b: Uint8Array): CapsuleResult | null {
  const guid = guidAt(b, 0);
  if (!guid || b.length < 0x20) return null;
  const warnings: Warning[] = [];
  const headerSize = u32(b, 0x10);
  let imageSize = u32(b, 0x18);
  let name = APTIO[guid];
  let kind: ContainerInfo['kind'] = 'ami-aptio-capsule';
  let payloadOffset = u16(b, 0x1c);
  if (!name) {
    kind = 'uefi-capsule';
    payloadOffset = headerSize;
    name = UEFI[guid];
    if (guid === TOSHIBA) { name = 'Toshiba capsule'; imageSize = u32(b, 0x14); }
    else if (!name) {
      // A platform's own capsule GUID is only recognisable by a header that spans the whole file.
      const plausible = headerSize >= 0x1c && headerSize < imageSize && imageSize === b.length
        && headerSize <= 0x10000 && (u32(b, 0x14) & 0xfff80000) === 0;
      if (!plausible) return null;
      name = `UEFI capsule ${guid}`;
    }
  }
  if (payloadOffset < 0x1c || payloadOffset >= b.length) {
    warnings.push({
      code: 'capsule-header', severity: 'warn',
      message: 'The capsule header gives an impossible image offset. The usual sizes were tried instead.',
    });
    payloadOffset = guessPayload(b);
    if (payloadOffset < 0) return null;
  }
  let end = b.length;
  if (imageSize > b.length) {
    warnings.push({
      code: 'capsule-truncated', severity: 'warn',
      message: `The file is cut: the capsule should have ${hexSize(imageSize)} bytes, the file has ${hexSize(b.length)}.`,
    });
  } else if (kind === 'uefi-capsule' && imageSize > payloadOffset && imageSize < b.length) {
    // Not for Aptio: ASRock Z97 gives the size of the BIOS region only and appends the whole flash.
    end = imageSize;
    warnings.push({
      code: 'capsule-trailing', severity: 'info',
      message: `${hexSize(b.length - imageSize)} bytes after the capsule were ignored.`,
    });
  }
  const payload = b.subarray(payloadOffset, end);
  return {
    container: { kind, detail: `${name}, header ${hexSize(payloadOffset)}`, payloadOffset, payloadSize: payload.length },
    payload,
    warnings,
  };
}

function guessPayload(b: Uint8Array): number {
  for (const o of [0x800, 0x1000, 0x2000]) {
    if (u32(b, o + 0x10) === 0x0ff0a55a || u32(b, o + 0x28) === 0x4856465f) return o;
  }
  return -1;
}
