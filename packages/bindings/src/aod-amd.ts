import type { FirmwareModel, FormRef, HardwareState, Origin, PageRow } from '@aptio/contracts';
import { cpuInfo } from '@aptio/hardware-sim';
import type { DetectedByte } from './asus-amd.ts';
import { cleanText, englishTable } from './rows.ts';

/**
 * Bit of an AM4 processor in the masks of AMD's overclocking driver, as its start code picks it from CPUID (the same in
 * the images of ASRock, ASUS, Gigabyte and MSI that were compared). Fuses that lock a processor are not simulated.
 */
function processorBit(state: HardwareState): number {
  const id = Number.parseInt(state.cpu.cpuid, 16) || 0;
  const second = ((id >>> 4) & 15) === 8;
  switch (id >>> 8) {
    case 0x800f: return second ? 0x40 : 0x2;
    case 0x810f: return second ? 0x4000 : 0x400;
    case 0x860f: return 0x100000;
    case 0x870f: return 0x80000;
    case 0xa20f: return 0x400000;
    case 0xa50f: return 0x200000;
    default: return 0;
  }
}

/**
 * AM5: the driver copies the processor type and the processor's list of unlocked functions into the first bytes of the
 * variable. The meaning of each byte is in its own debug texts (B650M Pro RS 4.60). Inferred: the desktop processors
 * here have all functions, but the ratio of the first generation with stacked cache is locked.
 */
const AM5_STORE = /^AodSetup(?:Rpl|Phx|Stx)$/i;
const family = (state: HardwareState): string => state.cpu.cpuid.slice(0, 4).toUpperCase();
const desktop = (state: HardwareState): number => (/^(?:A60F|B40F)$/.test(family(state)) ? 1 : 0);
const always = (): number => 1;
/** Models with an F have no graphics. */
const noGraphics = (state: HardwareState): boolean => /\d{4}F\b/.test(state.cpu.model);

/** 1 Raphael and 3 Granite Ridge as desktop processors (2 and 4 are their mobile versions); 1 and 9 for Phoenix are inferred from the rows. */
function am5Type(state: HardwareState): number | null {
  switch (family(state)) {
    case 'A60F': return 1;
    case 'B40F': return 3;
    case 'A70F': return noGraphics(state) ? 9 : 1;
    default: return null;
  }
}

const AM5_BYTES: [number, (state: HardwareState) => number | null][] = [
  [2, am5Type],
  [3, (s) => (family(s) === 'A60F' && /X3D/i.test(s.cpu.model) ? 0 : 1)], // processor ratio
  [4, always], [5, always], [6, always], // Precision Boost Overdrive: basic, advanced, "nitro"
  [7, (s) => (noGraphics(s) ? 0 : 1)], // graphics
  [8, always], // memory and fabric
  [9, desktop], [10, desktop], [11, desktop], // other, cores switched off, extreme cold
  [13, (s) => (noGraphics(s) ? 1 : 0)],
];

/** "This processor has it" bytes of the pages "AMD Overclocking", on AM4 from the table of their driver. */
export function findAodBytes(model: Pick<FirmwareModel, 'driverFlags' | 'varStores'>): DetectedByte[] {
  const am4 = (model.driverFlags ?? []).map((f): DetectedByte => ({
    varStoreId: f.varStoreId, offset: f.offset,
    value: (state) => {
      if ((f.mask & processorBit(state)) === 0) return 0;
      if (!f.only) return 1;
      const watts = cpuInfo(state.cpu.model)?.tdp ?? 105;
      return (f.only === 'over-65w') === (watts > 65) ? 1 : 0;
    },
  }));
  const am5 = model.varStores.filter((v) => AM5_STORE.test(v.name)).flatMap((v) => AM5_BYTES.map(([offset, value]): DetectedByte => ({ varStoreId: v.id, offset, value })));
  return [...am4, ...am5];
}

const LIMITS = [65, 105];
/** Two 65 W processors of the Ryzen 9000 series may also run at 105 W. The driver knows them by a fuse; that it means these is inferred. */
const RAISED = /\b9[67]00X\b/;

/**
 * The AM5 page "ECO Mode" holds only its title. The driver adds one setting at start: "Auto", and 65 W and 105 W as
 * far as the processor's own limit is above them. Without such a limit it adds nothing.
 */
export function createEcoPage(model: Pick<FirmwareModel, 'formSets' | 'stringTables' | 'varStores'>): (page: FormRef, rows: PageRow[], state: HardwareState) => { afterKey: string | null; rows: PageRow[] }[] {
  const pages = new Map<string, { after: string | null; prompt: string; help: string; watts: Map<number, string> }>();
  for (const formSet of model.formSets) {
    if (!model.varStores.some((v) => AM5_STORE.test(v.name) && v.id.startsWith(`${formSet.id}/`))) continue;
    const text = englishTable(model, formSet);
    const form = formSet.forms.find((f) => /^ECO Mode$/i.test(cleanText(text[f.titleId] ?? '')) && f.items.every((i) => i.kind === 'subtitle' || cleanText(text[i.promptId] ?? '') === ''));
    if (!form) continue;
    const texts = Object.values(text);
    const help = texts.find((t) => /\b65W: PPT/.test(t) && /\b105W: PPT/.test(t));
    const watts = new Map(LIMITS.flatMap((w): [number, string][] => (texts.some((t) => cleanText(t) === `${w}W`) ? [[w, `${w}W`]] : [])));
    if (help === undefined || watts.size !== LIMITS.length) continue;
    pages.set(`${formSet.id}/${form.formId}`, { after: form.items.at(-1)?.key ?? null, prompt: cleanText(text[form.titleId]!), help, watts });
  }
  return (page, _rows, state) => {
    const found = pages.get(`${page.formSetId}/${page.formId}`);
    const tdp = cpuInfo(state.cpu.model)?.tdp;
    if (!found || tdp === undefined || desktop(state) === 0) return [];
    const offered = LIMITS.flatMap((w, i) => (tdp > w || (w === 105 && RAISED.test(state.cpu.model)) ? [{ value: i + 1, text: found.watts.get(w)! }] : []));
    if (offered.length === 0) return [];
    const origin: Origin = { tag: 'inferred', rule: 'eco-mode-row-of-the-driver' };
    return [{ afterKey: found.after, rows: [{
      key: `${page.formSetId}/eco-mode`, kind: 'oneOf', prompt: found.prompt, help: found.help, value: 0, valueText: 'Auto', options: [{ value: 0, text: 'Auto' }, ...offered],
      visible: true, hiddenReasons: [], grayed: false, uncertain: false, selectable: true, changed: false, origin, valueOrigin: origin,
    }] }];
  };
}
