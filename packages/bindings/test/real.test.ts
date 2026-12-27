import type { FirmwareModel, FormRef, PageView } from '@aptio/contracts';
import { createSession } from '@aptio/form-engine';
import { createHardwareStore, presetById, presetFromIdentity } from '@aptio/hardware-sim';
import { hasImage } from '@aptio/test-corpus';
import { beforeAll, describe, expect, it } from 'vitest';
import { applySettingEffects, createRuntimeProvider } from '../src/index.ts';
import { loadModel } from '../tools/coverage.ts';

/** Every page that visible links reach from the tabs. */
function pages(model: FirmwareModel, presetId?: string): PageView[] {
  const preset = presetId ? presetById(presetId)! : presetFromIdentity(model.identity, model.variants);
  const hardware = createHardwareStore({ presets: [preset], presetId: preset.id });
  const session = createSession(model, { now: () => Date.UTC(2026, 0, 2) });
  session.setRuntimeProvider(createRuntimeProvider(model, hardware));
  applySettingEffects(session, hardware);
  const queue: FormRef[] = session.tabs().map((t) => ({ formSetId: t.formSetId, formId: t.formId }));
  const seen = new Set(queue.map((r) => `${r.formSetId}|${r.formId}`));
  const out: PageView[] = [];
  for (const ref of queue) {
    const page = session.page(ref);
    out.push(page);
    for (const { target } of page.rows) {
      if (!target || seen.has(`${target.formSetId}|${target.formId}`)) continue;
      seen.add(`${target.formSetId}|${target.formId}`);
      queue.push(target);
    }
  }
  return out;
}
const visible = (list: PageView[]) => list.flatMap((p) => p.rows.filter((r) => r.visible).map((r) => ({ page: p.title, prompt: r.prompt, value: r.valueText })));
const value = (list: PageView[], page: string, prompt: string): string | undefined => visible(list).find((r) => r.page === page && r.prompt.trim() === prompt)?.value;

for (const id of ['gb-x870-tachyon-f10', 'gb-mb10-ds1-f11', 'asus-m11-gene-1602', 'asus-m7-impact-3503', 'asrock-z97-ocf-112d']) {
  describe.skipIf(!hasImage(id))(id, () => {
    let model: FirmwareModel;
    let list: PageView[] = [];
    beforeAll(async () => { model = await loadModel(id); list = pages(model); }, 60_000);

    it('prints no template and no all-bits-set number', () => {
      expect(visible(list).filter((r) => /%\d*[adsSxX]/.test(`${r.prompt}|${r.value}`) || r.value === '65535')).toEqual([]);
    });

    if (id === 'gb-x870-tachyon-f10') it('shows one memory profile setting and the CBS menu of the processor', () => {
      expect(visible(list).filter((r) => r.page === 'Tweaker' && r.prompt === 'XMP/EXPO Profile')).toHaveLength(1);
      expect(visible(list).some((r) => r.prompt === 'AMD CBS')).toBe(true);
      expect(value(list, 'Tweaker', 'VCORE SOC')).toBe('Auto');
    });

    if (id === 'gb-mb10-ds1-f11') it('matches the values in the pictures of its manual', () => {
      const manual = pages(model, 'mb10-ds1-manual');
      const main = ['Project Name', 'Project Version', 'Build Date and Time', 'BMC Firmware Version', 'SDR Version', 'FRU Version', 'CPU Signature', 'Processor Core', 'Microcode Patch', 'Total Memory', 'Memory Frequency'];
      expect(main.map((p) => value(manual, 'Main', p))).toEqual(['MB10-DS1', 'F06', '04/29/2016 10:43:53', '08.37', '00.04', '01.00', '50663', '4', '07000009', '16384 MB', '2133 MHz']);
      const cpu = ['Processor ID', 'Processor Frequency', 'Processor Max Ratio', 'Processor Min Ratio', 'Microcode Revision', 'L1 Cache RAM', 'L2 Cache RAM', 'L3 Cache RAM'];
      expect(cpu.map((p) => value(manual, 'Processor Configuration', p))).toEqual(['00050663*', '2.400GHz', '18H', '08H', '07000009', '   256KB', '  1024KB', '  6144KB']);
      expect(value(manual, 'Boot', 'Boot Option #1')).toBe('IBA GE Slot 0600 v1553');
      expect(value(manual, 'Boot', 'Boot Option #2')).toBe('UEFI: Built-in EFI Shell');
      expect(visible(manual).some((r) => r.page === 'Boot' && r.prompt === 'Network Device BBS Priorities')).toBe(true);
      expect(visible(manual).filter((r) => r.page === 'USB Configuration' && /EHCI,|Keyboards/.test(r.prompt)).map((r) => r.prompt)).toEqual(['      1 EHCI, 1 XHCI', '      2 Keyboards, 3 Mice, 4 Hubs']);
    });
  });
}
