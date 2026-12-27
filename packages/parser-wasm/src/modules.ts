import type { FirmwareModule, FirmwareNode, ModuleSection, SectionKind, UnpackResult } from '@aptio/contracts';

/** UEFITool's file subtypes, as the contract names file types. The rest keeps UEFITool's words, lower case. */
const FILE_TYPES: Record<string, string> = {
  'Raw': 'raw',
  'Freeform': 'freeform',
  'SEC core': 'sec_core',
  'PEI core': 'pei_core',
  'DXE core': 'dxe_core',
  'PEI module': 'peim',
  'DXE driver': 'driver',
  'Combined PEI/DXE': 'combined',
  'Application': 'application',
  'SMM module': 'smm',
  'Volume image': 'volume',
  'Combined SMM/DXE': 'combined_smm_dxe',
  'SMM core': 'smm_core',
  'MM standalone module': 'mm_standalone',
  'MM standalone core': 'mm_standalone_core',
};

const SECTION_KINDS: Record<string, SectionKind> = {
  'PE32 image': 'pe32',
  'TE image': 'te',
  'Raw': 'raw',
  'Freeform subtype GUID': 'freeform',
  'UI': 'ui',
  'Version': 'version',
  'DXE dependency': 'depex',
  'PEI dependency': 'depex',
  'MM dependency': 'depex',
  'Volume image': 'volume',
};

/** Sections that only wrap other sections. */
const WRAPPERS = new Set(['Compressed', 'GUID defined', 'Disposable']);

/**
 * Flattens the tree to firmware files, in image order. Each file of a nested volume is a module of its own.
 * - Pad files are left out.
 * - A file without sections, such as a raw file, gets one `raw` section with its whole body.
 * - A wrapper that could not be unpacked becomes an `other` section with the packed bytes.
 * - A `volume` section has no data: the volume can be many megabytes, and its files are listed anyway. Take the
 *   bytes from the tree if you need them.
 */
export function toFirmwareModules(result: UnpackResult): FirmwareModule[] {
  const { nodes } = result;
  const children = new Map<number, FirmwareNode[]>();
  for (const node of nodes) {
    if (node.parentId === null) continue;
    const list = children.get(node.parentId);
    if (list) list.push(node);
    else children.set(node.parentId, [node]);
  }

  // Parents come before their children, so the volume of each node is known when the node is reached
  const volumeOf = new Int32Array(nodes.length).fill(-1);
  const volumes: FirmwareNode[] = [];
  const copies = new Map<string, number>();
  const modules: FirmwareModule[] = [];

  for (const node of nodes) {
    if (node.type === 'volume') volumeOf[node.id] = volumes.push(node) - 1;
    else if (node.parentId !== null) volumeOf[node.id] = volumeOf[node.parentId]!;
    if (node.type !== 'file' || node.subtype === 'Pad' || !node.guid) continue;

    const n = copies.get(node.guid) ?? 0;
    copies.set(node.guid, n + 1);
    const volumeIndex = volumeOf[node.id]!;
    const sections = sectionsOf(result, node, children);
    const module: FirmwareModule = {
      id: `${node.guid}#${n}`,
      guid: node.guid,
      fileType: FILE_TYPES[node.subtype ?? ''] ?? (node.subtype ?? 'unknown').toLowerCase(),
      volumeIndex,
      imageOffset: node.offset,
      sections,
    };
    const name = nameOf(node, sections);
    if (name) module.name = name;
    const volumeGuid = volumes[volumeIndex]?.guid;
    if (volumeGuid) module.volumeGuid = volumeGuid;
    modules.push(module);
  }
  return modules;
}

function sectionsOf(result: UnpackResult, file: FirmwareNode, children: Map<number, FirmwareNode[]>): ModuleSection[] {
  const sections: ModuleSection[] = [];
  const add = (parent: FirmwareNode): void => {
    for (const node of children.get(parent.id) ?? []) {
      if (node.type !== 'section') continue;
      const subtype = node.subtype ?? '';
      if (WRAPPERS.has(subtype)) {
        const inner = children.get(node.id);
        if (inner?.some((c) => c.type === 'section')) {
          add(node);
          continue;
        }
      }
      const kind = SECTION_KINDS[subtype] ?? 'other';
      const section: ModuleSection = { kind, data: kind === 'volume' ? new Uint8Array(0) : result.body(node.id) };
      if (node.guid) section.guid = node.guid;
      sections.push(section);
    }
  };
  add(file);
  if (sections.length === 0 && file.bodySize > 0) sections.push({ kind: 'raw', data: result.body(file.id) });
  return sections;
}

function nameOf(file: FirmwareNode, sections: ModuleSection[]): string | undefined {
  if (file.text) return file.text;
  const ui = sections.find((s) => s.kind === 'ui');
  if (!ui) return undefined;
  const text = new TextDecoder('utf-16le').decode(ui.data);
  const end = text.indexOf('\0');
  return (end < 0 ? text : text.slice(0, end)) || undefined;
}
