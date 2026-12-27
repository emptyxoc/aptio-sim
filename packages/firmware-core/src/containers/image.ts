import type { ContainerInfo, FirmwareImage, FirmwareModule, FirmwareNode, Warning } from '@aptio/contracts';

const PEI_TYPES = new Set(['peim', 'pei_core', 'combined']);
const DXE_TYPES = new Set(['driver', 'dxe_core', 'combined', 'smm', 'smm_core', 'combined_smm_dxe', 'mm_standalone', 'mm_standalone_core']);
const MAX_PARSER_WARNINGS = 40;

export interface ImageParts {
  fileName: string;
  /** Of `bytes`, so the same firmware has the same value as CAP, ZIP or raw file. */
  sha256: string;
  bytes: Uint8Array;
  containers: ContainerInfo[];
  modules: FirmwareModule[];
  nodes: FirmwareNode[];
  messages?: string[];
  warnings?: Warning[];
}

export function buildImage(parts: ImageParts): FirmwareImage {
  const { modules, nodes } = parts;
  const files = nodes.filter((n) => n.type === 'file' && n.subtype !== 'Pad').length;
  const warnings: Warning[] = [...(parts.warnings ?? [])];
  const messages = parts.messages ?? [];
  for (const message of messages.slice(0, MAX_PARSER_WARNINGS)) {
    warnings.push({ code: 'unpack-message', severity: 'info', message });
  }
  if (messages.length > MAX_PARSER_WARNINGS) {
    warnings.push({ code: 'unpack-message', severity: 'info', message: `${messages.length - MAX_PARSER_WARNINGS} more parser messages are not listed.` });
  }
  return {
    fileName: parts.fileName,
    sha256: parts.sha256,
    bytes: parts.bytes,
    containers: parts.containers,
    modules,
    nodes,
    counts: {
      volumes: nodes.length > 0 ? nodes.filter((n) => n.type === 'volume').length : new Set(modules.map((m) => m.volumeIndex)).size,
      files: nodes.length > 0 ? files : modules.length,
      peiModules: modules.filter((m) => PEI_TYPES.has(m.fileType)).length,
      dxeDrivers: modules.filter((m) => DXE_TYPES.has(m.fileType)).length,
    },
    warnings,
  };
}
