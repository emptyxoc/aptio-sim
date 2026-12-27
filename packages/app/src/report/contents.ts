import type { AnalysisResult, FirmwareModel, FormItem, FormSet, Origin } from '@aptio/contracts';

/** One line of the contents tree. Children are indexes, so a large image stays cheap. */
export interface TreeEntry {
  kind: 'group' | 'node' | 'formset' | 'form' | 'item';
  label: string;
  /** Second column: type or value kind. */
  type: string;
  /** Third column: raw offset, with what it is relative to in `offsetBase`. */
  offset: number | null;
  offsetBase: 'image' | 'module' | 'compressed' | 'none';
  size: number | null;
  guid?: string;
  depth: number;
  parent: number;
  children: number[];
  source: unknown;
}

export const hex = (n: number, digits = 0): string => `0x${n.toString(16).toUpperCase().padStart(digits, '0')}`;

export function textOf(model: FirmwareModel, formSet: FormSet, id: number, language: string): string {
  if (!id || !formSet.stringTableId) return '';
  const table = model.stringTables.find((t) => t.id === formSet.stringTableId);
  if (!table) return '';
  const own = table.languages[language]?.[id];
  if (own !== undefined) return own;
  const english = Object.keys(table.languages).find((l) => /^en/i.test(l));
  return (english ? table.languages[english]?.[id] : undefined) ?? '';
}

const oneLine = (s: string): string => s.replace(/\s+/g, ' ').trim();

export function buildContents(result: AnalysisResult, language: string): TreeEntry[] {
  const { model, tree } = result;
  const out: TreeEntry[] = [];
  const add = (e: Omit<TreeEntry, 'children' | 'depth'>): number => {
    const parent = out[e.parent];
    const index = out.push({ ...e, children: [], depth: parent ? parent.depth + 1 : 0 }) - 1;
    parent?.children.push(index);
    return index;
  };
  const fromOrigin = (o: Origin): Pick<TreeEntry, 'offset' | 'offsetBase' | 'guid'> => ({
    offset: o.offset ?? null, offsetBase: o.offset === undefined ? 'none' : 'module', guid: o.moduleGuid,
  });

  const setup = add({ kind: 'group', label: 'Setup forms', type: `${model.formSets.length} form sets`, offset: null, offsetBase: 'none', size: null, parent: -1, source: null });
  for (const fs of model.formSets) {
    const fsIndex = add({
      kind: 'formset', label: oneLine(textOf(model, fs, fs.titleId, language)) || `Form set ${fs.guid}`, type: 'form set',
      ...fromOrigin(fs.origin), guid: fs.guid, size: null, parent: setup, source: fs,
    });
    for (const form of fs.forms) {
      const formIndex = add({
        kind: 'form', label: oneLine(textOf(model, fs, form.titleId, language)) || `Form ${hex(form.formId)}`, type: `form ${hex(form.formId)}`,
        ...fromOrigin(form.origin), size: null, parent: fsIndex, source: form,
      });
      for (const item of form.items) {
        add({
          kind: 'item', label: oneLine(textOf(model, fs, item.promptId, language)) || '(no text)', type: itemType(item),
          ...fromOrigin(item.origin), size: null, parent: formIndex, source: item,
        });
      }
    }
  }

  const firmware = add({ kind: 'group', label: 'Firmware structure', type: `${tree.length} parts`, offset: null, offsetBase: 'none', size: null, parent: -1, source: null });
  const indexOf = new Map<number, number>();
  // Parents come first in the engine's output, but the input is untrusted: unknown parents go to the top.
  for (const node of tree) {
    const parent = node.parentId === null ? firmware : indexOf.get(node.parentId) ?? firmware;
    indexOf.set(node.id, add({
      kind: 'node', label: node.name || node.text || node.guid || node.type, type: node.subtype ? `${node.type}, ${node.subtype}` : node.type,
      offset: node.offset, offsetBase: node.offset === null ? 'compressed' : 'image',
      size: node.headerSize + node.bodySize + (node.tailSize ?? 0), guid: node.guid, parent, source: node,
    }));
  }
  return out;
}

export function itemType(item: FormItem): string {
  if (item.kind === 'subtitle' || item.kind === 'text') return item.kind;
  return `${item.kind} ${hex(item.questionId)}`;
}

export function matchesFilter(entry: TreeEntry, needle: string): boolean {
  if (entry.kind === 'group') return false;
  const offset = entry.offset === null ? '' : hex(entry.offset);
  return `${entry.label}\n${entry.guid ?? ''}\n${entry.type}\n${offset}`.toLowerCase().includes(needle);
}

/** Indexes of the lines on screen, in order. With a filter: the matches and everything above them. */
export function visibleRows(entries: TreeEntry[], open: ReadonlySet<number>, filter: string): number[] {
  const needle = filter.trim().toLowerCase();
  let keep: Set<number> | null = null;
  if (needle) {
    keep = new Set();
    for (let i = 0; i < entries.length; i++) {
      if (!matchesFilter(entries[i]!, needle)) continue;
      for (let k = i; k >= 0 && !keep.has(k); k = entries[k]!.parent) keep.add(k);
    }
  }
  const rows: number[] = [];
  const stack: number[] = [];
  for (let i = entries.length - 1; i >= 0; i--) if (entries[i]!.parent < 0) stack.push(i);
  while (stack.length > 0) {
    const index = stack.pop()!;
    if (keep && !keep.has(index)) continue;
    rows.push(index);
    const entry = entries[index]!;
    if (keep ? true : open.has(index)) for (let c = entry.children.length - 1; c >= 0; c--) stack.push(entry.children[c]!);
  }
  return rows;
}

/** Details of one line as label and text, for the panel beside the tree. */
export function entryDetails(entry: TreeEntry): [string, string][] {
  const base = { image: 'in the image', module: 'in the module', compressed: '', none: '' }[entry.offsetBase];
  const rows: [string, string][] = [['Type', entry.type]];
  if (entry.guid) rows.push([entry.offsetBase === 'module' && entry.kind !== 'formset' ? 'Module GUID' : 'GUID', entry.guid]);
  rows.push(['Offset', entry.offset === null ? (entry.offsetBase === 'compressed' ? 'inside compressed data' : 'not recorded') : `${hex(entry.offset)} ${base}`]);
  if (entry.size !== null) rows.push(['Size', `${hex(entry.size)} (${entry.size.toLocaleString('en')} bytes)`]);
  return rows;
}
