import type { FirmwareModel, FormRef, HardwareState, HardwareStore, Origin, PageRow, SetResult, StorageDevice, Vendor } from '@aptio/contracts';
import type { SimulatedBoard } from '@aptio/hardware-sim';
import { reportedGB, sataPort } from './computed.ts';
import { cleanText, englishTable } from './rows.ts';
import type { RowIndex, RowInfo } from './rows.ts';

/**
 * Lists that the firmware builds at run time. The forms hold a template at the place of each list,
 * the same in all images read so far (AMIBIOS 8 has its own, see amibios8.ts):
 * - boot order: a oneOf with the prompt "Boot Option #%d", stored in BootOrder, hidden by a counter;
 * - driver order: the same with "Driver Option #%d". Nothing in the virtual hardware loads drivers;
 * - legacy lists: a ref with an empty prompt to a form that holds only "Boot Option #%d";
 * - boot override: a ref with an empty prompt below the subtitle "Boot Override";
 * - fixed order (MSI Z87): the subtitle "FIXED BOOT ORDER Priorities" with nothing below it. The rows
 *   "Boot Option #1" to "#13" stand in the form with names and default order, hidden for every boot mode;
 *   screenshots of a Z87-G45 Gaming show them below the subtitle;
 * - NVMe drives: form set 5E39CF2E-..., a form with the subtitle "NVMe Configuration" and nothing else.
 */
const BOOT_OPTION = /^Boot Option #%d$/i;
const DRIVER_OPTION = /^Driver Option #%d$/i;
const FIXED_ORDER = /^FIXED BOOT ORDER Priorities$/i;
const FIXED_OPTION = /^Boot Option #\d+$/i;
const BOOT_OVERRIDE = /^Boot Override$/i;
const NVME_FORM_SET = '5E39CF2E-6712-45AB-84C4-35D3C6A3686D';

/** From the printf strings of AMITSE: "%s (%s: %s)", "%S (P%d: %S)", "%S (SATA_A%d: %S)", "%S (%S)". */
const PLACE: Partial<Record<Vendor, (d: StorageDevice) => string>> = {
  asus: (d) => `${d.port}: `,
  gigabyte: (d) => { const p = sataPort(d.port); return d.kind !== 'nvme' && p !== null ? `P${p}: ` : ''; },
  msi: (d) => { const n = /(\d+)\D*$/.exec(d.port)?.[1]; return !n ? '' : d.kind === 'nvme' ? `M2_${n} : ` : `SATA_A${n}: `; },
  asrock: () => '',
};

export interface BootEntry {
  id: string;
  text: string;
  /** Legacy list of this option: "Network Device" for "Network Device BBS Priorities". */
  bbs?: string;
}

/** Boot options of the virtual hardware, as the vendor's setup names them. */
export function bootEntries(state: HardwareState, vendor: Vendor): BootEntry[] {
  const drives = state.storage.filter((d) => d.bootable).map((d): BootEntry => {
    if (d.kind === 'usb') return { id: d.id, text: `UEFI: ${d.bootLabel ?? d.model}${d.bootLabel ? '' : ', Partition 1'}` };
    const place = PLACE[vendor]?.(d) ?? (d.port ? `${d.port}: ` : '');
    // "UEFI OS" is the name the boot module gives to a disk with only the default loader.
    return { id: d.id, text: `${d.bootLabel ?? 'UEFI OS'} (${place}${d.model})` };
  });
  const others = ((state.board as SimulatedBoard).bootDevices ?? []).slice(0, 16)
    .map((d): BootEntry => ({ id: `other-${d.id}`, text: d.label, ...(d.bbs ? { bbs: d.bbs } : {}) }));
  return [...drives, ...others];
}

export interface BootList {
  /** Text of a template link: the first boot override entry, or the name of a legacy list. */
  promptOf(info: RowInfo): string | null;
  rowsFor(page: FormRef, rows: PageRow[]): { afterKey: string | null; rows: PageRow[] }[];
  setValue(key: string, value: number): SetResult;
}

const PREPARED: Origin = { tag: 'inferred', rule: 'fixed-boot-order-from-hidden-rows' };
const SIMULATED: Origin = { tag: 'simulated', rule: 'boot-list' };

function row(key: string, kind: PageRow['kind'], prompt: string, over: Partial<PageRow> = {}): PageRow {
  return {
    key, kind, prompt, help: '', valueText: '', value: null, visible: true, hiddenReasons: [], grayed: false, uncertain: false,
    selectable: true, changed: false, origin: SIMULATED, valueOrigin: SIMULATED, ...over,
  };
}

export function createBootList(model: Pick<FirmwareModel, 'interface' | 'formSets' | 'stringTables'>, hardware: HardwareStore, index: RowIndex): BootList {
  const vendor = model.interface.vendor;
  /** Entry ids by position; null is a position set to "Disabled". */
  let order: (string | null)[] = [];

  /** Keeps the user's order when drives come and go: gone drives leave, new ones go to the end. */
  function current(): BootEntry[] {
    const entries = bootEntries(hardware.get(), vendor);
    const ids = new Set(entries.map((e) => e.id));
    order = order.filter((id) => id === null || ids.has(id));
    while (order.length > entries.length) order.splice(order.lastIndexOf(null), 1);
    for (const e of entries) if (!order.includes(e.id) && order.length < entries.length) order.push(e.id);
    return entries;
  }
  function ordered(): BootEntry[] {
    const entries = current();
    return order.flatMap((id) => entries.filter((e) => e.id === id));
  }
  /** The longest run of prepared rows: the one for "LEGACY+UEFI", which names both kinds. */
  function fixedRows(info: RowInfo): PageRow[] {
    const formSet = model.formSets.find((f) => f.id === info.formSetId);
    const form = formSet?.forms.find((f) => f.formId === info.formId);
    if (!formSet || !form) return [];
    const text = englishTable(model, formSet);
    let best: PageRow[] = [];
    let run: PageRow[] = [];
    for (const item of form.items) {
      const prompt = cleanText(text[item.promptId] ?? '');
      if (item.kind !== 'oneOf' || !FIXED_OPTION.test(prompt)) { run = []; continue; }
      const drives = hardware.get().storage.filter((d) => d.bootable);
      const options = (item.options ?? []).flatMap((o) => {
        if (typeof o.value !== 'number') return [];
        const name = cleanText(text[o.textId] ?? '');
        // The drive that would start is added to the name.
        const drive = name === 'Hard Disk' ? drives.find((d) => d.kind === 'sata-hdd' || d.kind === 'sata-ssd') : name === 'CD/DVD' ? drives.find((d) => d.kind === 'optical') : undefined;
        return [{ value: o.value, text: drive ? `${name}:${drive.model}` : name }];
      });
      const value = item.defaults.standard;
      run.push(row(`${item.key}~fixed`, 'oneOf', prompt, {
        help: cleanText(text[item.helpId] ?? ''), options, value: typeof value === 'number' ? value : null,
        valueText: options.find((o) => o.value === value)?.text ?? '', origin: PREPARED, valueOrigin: PREPARED,
      }));
      if (run.length > best.length) best = run;
    }
    return best;
  }
  const listsLegacy = (info: RowInfo): boolean => {
    if (info.targetFormId === undefined || info.targetFormId === info.formId) return false;
    const rows = index.formSet(info.formSetId).filter((r) => r.formId === info.targetFormId);
    return rows.length > 0 && rows.every((r) => BOOT_OPTION.test(r.prompt) || r.prompt === '');
  };
  const isTemplateLink = (info: RowInfo): boolean => info.kind === 'ref' && info.prompt === '';
  const legacyLists = (): string[] => [...new Set(current().flatMap((e) => (e.bbs ? [e.bbs] : [])))];
  const listName = (name: string): string => `${name} BBS Priorities`;

  return {
    promptOf(info) {
      if (!isTemplateLink(info)) return null;
      if (BOOT_OVERRIDE.test(info.section)) return ordered()[0]?.text ?? null;
      const [first] = listsLegacy(info) ? legacyLists() : [];
      return first === undefined ? null : listName(first);
    },
    rowsFor(page, rows) {
      const out: { afterKey: string | null; rows: PageRow[] }[] = [];
      const onlyList = rows.length > 0 && rows.every((r) => { const i = index.get(r.key); return !i || i.prompt === '' || BOOT_OPTION.test(i.prompt); });
      for (const r of rows) {
        const info = index.get(r.key);
        if (!info) continue;
        if (r.kind === 'subtitle' && FIXED_ORDER.test(info.prompt) && !rows.some((x) => FIXED_OPTION.test(index.get(x.key)?.prompt ?? ''))) out.push({ afterKey: r.key, rows: fixedRows(info) });
        else if (r.kind === 'oneOf' && DRIVER_OPTION.test(info.prompt)) out.push({ afterKey: r.key, rows: [] });
        else if (r.kind === 'oneOf' && BOOT_OPTION.test(info.prompt)) {
          const all = current();
          // A legacy page lists its own kind of device only.
          const entries = onlyList ? all.filter((e) => e.bbs !== undefined && e.bbs === legacyLists()[0]) : all;
          const places = onlyList ? order.filter((id) => entries.some((e) => e.id === id)) : order;
          const options = [...entries.map((e, i) => ({ value: i, text: e.text })), { value: entries.length, text: 'Disabled' }];
          out.push({
            afterKey: r.key,
            rows: places.map((id, i) => {
              const at = id === null ? entries.length : entries.findIndex((e) => e.id === id);
              return row(`${r.key}~${i + 1}`, 'oneOf', r.prompt.includes('%d') ? r.prompt.replace('%d', String(i + 1)) : `Boot Option #${i + 1}`,
                { help: r.help, value: at, valueText: options[at]!.text, options });
            }),
          });
        } else if (r.kind === 'ref' && isTemplateLink(info)) {
          // The template itself shows the first entry (promptOf), the others follow it.
          if (BOOT_OVERRIDE.test(info.section)) out.push({ afterKey: r.key, rows: ordered().slice(1).map((e) => row(`${r.key}~${e.id}`, 'action', e.text)) });
          else if (listsLegacy(info)) {
            out.push({ afterKey: r.key, rows: legacyLists().slice(1).map((name) => row(`${r.key}~${name}`, 'ref', listName(name), r.target ? { target: r.target } : {})) });
          }
        }
      }
      if (page.formSetId.toUpperCase().includes(NVME_FORM_SET) && rows.some((r) => /^NVMe Configuration$/i.test(index.get(r.key)?.prompt ?? ''))) {
        const drives = hardware.get().storage.filter((d) => d.kind === 'nvme');
        // "Size: %d.%d GB" is a string of NvmeDynamicSetup.
        out.push({
          afterKey: rows[rows.length - 1]?.key ?? null,
          rows: drives.map((d) => row(`${page.formSetId}/nvme~${d.id}`, 'text', d.model, { valueText: `Size: ${reportedGB(d.capacityGB).toFixed(1)} GB`, selectable: false })),
        });
      }
      return out;
    },
    setValue(key, value) {
      const position = Number(/~(\d+)$/.exec(key)?.[1] ?? 0) - 1;
      const info = index.get(key.slice(0, key.lastIndexOf('~')));
      if (!info || !BOOT_OPTION.test(info.prompt)) return { ok: false, reason: 'This row cannot be changed.' };
      const entries = current();
      if (!(position >= 0 && position < order.length)) return { ok: false, reason: 'There is no such boot option.' };
      if (!Number.isInteger(value) || value < 0 || value > entries.length) return { ok: false, reason: 'There is no such drive.' };
      const id = entries[value]?.id ?? null;
      const from = id === null ? -1 : order.indexOf(id);
      // A drive holds one position, so choosing it swaps it with the drive that was here.
      if (from >= 0) order[from] = order[position]!;
      order[position] = id;
      return { ok: true };
    },
  };
}
