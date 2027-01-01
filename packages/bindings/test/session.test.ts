import type { Expr, FirmwareModel, HardwareStore, PageView, SetupSession } from '@aptio/contracts';
import { createSession } from '@aptio/form-engine';
import { NO_HARDWARE, createHardwareStore, presetById } from '@aptio/hardware-sim';
import { describe, expect, it } from 'vitest';
import { applySettingEffects, createRuntimeProvider } from '../src/index.ts';
import type { BindingProvider } from '../src/index.ts';
import { amd, intel, makeModel, SET } from './model.ts';
import type { Item } from './model.ts';

const NOW = Date.UTC(2026, 0, 2, 3, 4, 5);

function open(model: FirmwareModel, hardware: HardwareStore): { session: SetupSession; provider: BindingProvider; page(id?: number): PageView; stop(): void } {
  const session = createSession(model, { now: () => NOW });
  const provider = createRuntimeProvider(model, hardware);
  session.setRuntimeProvider(provider);
  const stop = applySettingEffects(session, hardware);
  return { session, provider, stop, page: (id = 1) => session.page({ formSetId: SET, formId: id }) };
}
const shown = (p: PageView): string[] => p.rows.filter((r) => r.visible).map((r) => (r.valueText ? `${r.prompt} = ${r.valueText}` : r.prompt));
const q = (id: number): string => `${SET}/q${id}`;

describe('values on a page', () => {
  const model = makeModel([{ id: 1, title: 'Main', items: [
    { kind: 'subtitle', prompt: 'Processor Information' },
    { kind: 'text', prompt: 'Brand String', text: 'N/A' }, { kind: 'text', prompt: 'Speed', text: 'N/A' },
    { kind: 'subtitle', prompt: 'Memory Information' },
    { kind: 'text', prompt: 'Total Memory', text: 'N/A' }, { kind: 'text', prompt: 'Speed', text: 'N/A' },
    { kind: 'text', prompt: 'EC Version', text: ' ' }, { kind: 'text', prompt: 'BIOS Version', text: 'N/A' },
  ] }]);

  it('follow the hardware', () => {
    const hardware = intel();
    const { page } = open(model, hardware);
    expect(shown(page())).toEqual(['Processor Information', 'Brand String = Intel(R) Core(TM) i9-9900K CPU @ 3.60GHz', `Speed = ${hardware.get().cpu.currentRatio * 100} MHz`,
      'Memory Information', 'Total Memory = 32768 MB', 'Speed = 3600 MHz', expect.stringContaining('EC Version'), expect.stringContaining('BIOS Version = ')]);
    hardware.update((d) => { d.cpu.currentRatio = 50; d.memory.speedMTs = 4000; });
    expect(shown(page())).toContain('Speed = 5000 MHz');
    expect(shown(page())).toContain('Speed = 4000 MHz');
  });

  it('are marked as simulated, and rows without a rule as unbound', () => {
    const rows = open(model, intel()).page().rows;
    expect(rows.find((r) => r.prompt === 'Brand String')?.valueOrigin).toMatchObject({ tag: 'simulated', rule: 'generic.cpu.brand' });
    expect(rows.find((r) => r.prompt === 'EC Version')?.unbound).toBe(true);
  });

  it('are the same for the same input', () => {
    const run = (): string => {
      const hardware = intel();
      const { page } = open(model, hardware);
      hardware.tick(5000);
      return JSON.stringify(page());
    };
    expect(run()).toBe(run());
  });

  it('stay empty without matching hardware', () => {
    const { page } = open(model, createHardwareStore({ presets: [NO_HARDWARE], presetId: NO_HARDWARE.id }));
    for (const prompt of ['Brand String', 'Speed', 'Total Memory']) for (const r of page().rows.filter((x) => x.prompt === prompt)) expect(r.valueText).toBe('N/A');
  });
});

describe('boot lists', () => {
  const model = makeModel([
    { id: 1, title: 'Boot', items: [
      { kind: 'oneOf', prompt: 'Boot Option #%d', id: 1, store: ['BootOrder', 0, 2], options: [''] },
      { kind: 'oneOf', prompt: 'Driver Option #%d', id: 2, store: ['DriverOrder', 0, 2], options: [''] },
      { kind: 'ref', prompt: 'Save', id: 5, target: 2 },
    ] },
    { id: 2, title: 'Save & Exit', items: [{ kind: 'subtitle', prompt: 'Boot Override' }, { kind: 'ref', prompt: '', id: 3, target: 2 }] },
  ]);
  const drive = { kind: 'sata-ssd' as const, name: 'New Drive', manufacturer: 'Test', model: 'New Drive', capacityGB: 500, port: 'SATA6G_4', bootable: true };

  it('hold the bootable drives and no template', () => {
    const hardware = intel();
    const { page } = open(model, hardware);
    const bootable = hardware.get().storage.filter((d) => d.bootable).length;
    const rows = page().rows;
    expect(rows.filter((r) => /^Boot Option #\d+$/.test(r.prompt))).toHaveLength(bootable);
    expect(rows.some((r) => r.prompt.includes('%d'))).toBe(false);
    for (const r of rows.filter((x) => x.prompt.startsWith('Boot Option'))) expect(r.origin.tag).toBe('simulated');
  });

  it('change when a drive is added or removed, also in the boot override', () => {
    const hardware = intel();
    const { page } = open(model, hardware);
    const before = page().rows.length;
    hardware.update((d) => { d.storage.push({ id: 'new', ...drive }); });
    expect(page().rows).toHaveLength(before + 1);
    expect(shown(page()).at(-2)).toContain('New Drive');
    expect(shown(page(2)).some((t) => t.includes('New Drive'))).toBe(true);
    hardware.update((d) => { d.storage = d.storage.filter((x) => x.id !== 'new'); });
    expect(page().rows).toHaveLength(before);
    expect(shown(page(2)).some((t) => t.includes('New Drive'))).toBe(false);
  });

  it('swap two drives when one is chosen in the place of the other', () => {
    const hardware = intel();
    hardware.update((d) => { d.storage.push({ id: 'new', ...drive }); });
    const { page, provider } = open(model, hardware);
    const [first, last] = [page().rows[0]!, page().rows.filter((r) => r.prompt.startsWith('Boot Option')).at(-1)!];
    expect(provider.setDynamicValue(first.key, last.value as number)).toEqual({ ok: true });
    const now = page().rows.filter((r) => r.prompt.startsWith('Boot Option'));
    expect(now[0]!.valueText).toBe(last.valueText);
    expect(now.at(-1)!.valueText).toBe(first.valueText);
    expect(provider.setDynamicValue(first.key, 99).ok).toBe(false);
    expect(provider.setDynamicValue('nothing~1', 0).ok).toBe(false);
  });

  it('work without any drive', () => {
    const hardware = intel();
    hardware.update((d) => { d.storage = []; });
    const { page } = open(model, hardware);
    expect(shown(page())).toEqual(['Save']);
    expect(shown(page(2)).some((t) => t.includes('%'))).toBe(false);
  });
});

describe('numbers with all bits set', () => {
  const items: Item[] = [{ kind: 'numeric', prompt: 'VCORE SOC', id: 1, store: ['Setup', 0, 2], range: [0, 0xffff], value: 0xffff }, { kind: 'numeric', prompt: 'Loops', id: 2, store: ['Setup', 2, 2], range: [0, 0xffff], value: 3 }];
  const of = (family: string): string[] => shown(open(makeModel([{ id: 1, title: 'Tweaker', items }], { vendor: 'gigabyte', family }), amd()).page());

  it('are Auto on Gigabyte pages, as a marked guess', () => {
    expect(of('gigabyte-uc2')).toEqual(['VCORE SOC = Auto', 'Loops = 3']);
    expect(of('ami-text')).toEqual(['VCORE SOC = 65535', 'Loops = 3']);
  });
});

describe('printf templates in prompts', () => {
  const ESC = '\u001b';
  const items: Item[] = [
    { kind: 'subtitle', prompt: 'The password must be %d to %d characters long.' },
    { kind: 'subtitle', prompt: 'Total Memory: %dGB' },
    { kind: 'numeric', prompt: `CAS# Latency (tCL)${ESC}{p200#${ESC}[1;37;m%d${ESC}[;;m`, id: 1, store: ['Setup', 0], range: [0, 99], value: 0 },
    { kind: 'numeric', prompt: `PCH Voltage${ESC}{p200#${ESC}[1;37;m%d.%03dV${ESC}[;;m`, id: 2, store: ['Setup', 1], range: [0, 99], value: 0 },
    { kind: 'oneOf', prompt: 'Fan Step Up', id: 3, store: ['Setup', 2], options: ['%s'], value: 0 },
    { kind: 'text', prompt: '100% load', text: 'fixed' },
  ];

  it('get the value, or a dash marked as a guess when it is not known', () => {
    const hardware = intel();
    const rows = open(makeModel([{ id: 1, title: 'Main', items }], { vendor: 'asrock' }), hardware).page().rows;
    const cl = hardware.get().memory.timings.cl;
    expect(rows.map((r) => r.prompt)).toEqual(['The password must be - to - characters long.', 'Total Memory: 32GB', `CAS# Latency (tCL)${ESC}{p200#${ESC}[1;37;m${cl}${ESC}[;;m`,
      `PCH Voltage${ESC}{p200#${ESC}[1;37;m1.050V${ESC}[;;m`, 'Fan Step Up', '100% load']);
    expect(rows[4]!.valueText).toBe('-');
    expect(rows[2]!.valueOrigin.tag).toBe('simulated');
    expect(rows[3]!.valueOrigin.tag).toBe('simulated');
    expect(rows[0]!.valueOrigin).toEqual({ tag: 'inferred', rule: 'printf-template-without-value' });
  });
});

describe('ASRock fields with the value in use in their name', () => {
  it('fill the name also when the field has a text of its own', () => {
    const model = makeModel([{ id: 1, title: 'Main', items: [{ kind: 'numeric', prompt: '\x1b{a1#CAS# Latency (tCL)\x1b{p200#%d', id: 1, store: ['Setup', 0], range: [0, 99], value: 0 }] }], { vendor: 'asrock' });
    const hardware = intel();
    const row = open(model, hardware).page().rows[0]!;
    expect([row.prompt, row.valueText]).toEqual([`\x1b{a1#CAS# Latency (tCL)\x1b{p200#${hardware.get().memory.timings.cl}`, 'Auto']);
  });

  it('give a page the filled text of its link when both are one string', () => {
    const model = makeModel([
      { id: 1, title: 'Main', items: [{ kind: 'ref', prompt: 'x', id: 2, target: 2 }] },
      { id: 2, title: 'Total Memory: %dGB', items: [] },
    ], { vendor: 'asrock' });
    const [first, second] = model.formSets[0]!.forms;
    first!.items[0]!.promptId = second!.titleId;
    const { session } = open(model, intel());
    const view = session.page({ formSetId: SET, formId: 2 });
    expect([view.title, view.breadcrumb.at(-1)]).toEqual(['Total Memory: 32GB', 'Total Memory: 32GB']);
  });
});

describe('settings that change the hardware', () => {
  const items: Item[] = [
    { kind: 'oneOf', prompt: 'Ai Overclock Tuner', id: 1, store: ['Setup', 0], options: ['Auto', 'Manual', 'XMP I', 'XMP II'], value: 0 },
    { kind: 'numeric', prompt: 'CPU Clock Ratio', id: 2, store: ['Setup', 1], range: [0, 255], value: 0 },
    { kind: 'oneOf', prompt: 'DRAM Frequency', id: 3, store: ['Setup', 2], options: ['Auto', 'DDR4-3200MHz', 'DDR4-9999999MHz'], value: 0 },
    { kind: 'numeric', prompt: 'DRAM CAS# Latency', id: 4, store: ['Setup', 3], range: [0, 255], value: 0 },
    { kind: 'oneOf', prompt: 'Post Report', id: 5, store: ['Setup', 4], options: ['1 sec', '2 sec'], value: 0 },
  ];
  const model = makeModel([{ id: 1, title: 'Extreme Tweaker', items }]);

  it('do nothing before they are saved', () => {
    const hardware = intel();
    const { session } = open(model, hardware);
    const before = JSON.stringify(hardware.get());
    session.setValue(q(2), 50);
    expect(JSON.stringify(hardware.get())).toBe(before);
    session.save();
    expect(hardware.get().cpu.currentRatio).toBe(50);
  });

  it('go back to the normal value with Auto', () => {
    const hardware = intel();
    const normal = hardware.get().cpu.currentRatio;
    const { session } = open(model, hardware);
    session.setValue(q(2), 51); session.save();
    session.setValue(q(2), 0); session.save();
    expect(hardware.get().cpu.currentRatio).toBe(normal);
  });

  it('take the profile first, then speed and timings', () => {
    const hardware = intel();
    hardware.update((d) => { d.memory.activeProfile = d.memory.profiles.find((p) => p.kind === 'JEDEC')!.id; });
    const { session } = open(model, hardware);
    session.setValue(q(4), 14); session.setValue(q(3), 1); session.setValue(q(1), 2); session.save();
    const { memory } = hardware.get();
    const xmp = memory.profiles.find((p) => p.kind === 'XMP')!;
    // What is set by hand wins, the rest comes from the profile. The hardware then names no profile.
    expect([memory.speedMTs, memory.timings.cl, memory.timings.rcd, hardware.get().voltages['dram']]).toEqual([3200, 14, xmp.timings.rcd, xmp.voltage]);
    expect(memory.activeProfile).toBeNull();
    session.setValue(q(1), 1); session.setValue(q(3), 0); session.setValue(q(4), 0); session.save();
    const now = hardware.get().memory;
    const jedec = now.profiles.find((p) => p.kind === 'JEDEC')!;
    expect([now.activeProfile, now.speedMTs, now.timings.cl]).toEqual([jedec.id, jedec.speedMTs, jedec.timings.cl]);
  });

  it('leave the hardware alone when the choice is impossible or unknown', () => {
    const hardware = intel();
    const { session } = open(model, hardware);
    const before = JSON.stringify(hardware.get());
    session.setValue(q(1), 3); session.setValue(q(3), 2); session.setValue(q(5), 1); session.setValue(q(2), 255); session.save();
    expect(JSON.stringify(hardware.get())).toBe(before);
  });

  it('work on the parts of another preset too', () => {
    const hardware = intel();
    const { session } = open(model, hardware);
    session.setValue(q(2), 44); session.save();
    hardware.loadPreset(amd().get().presetId!);
    expect(hardware.get().cpu.manufacturer).toBe('AMD');
    expect(hardware.get().cpu.currentRatio).toBe(44);
  });

  it('stop after dispose', () => {
    const hardware = intel();
    const { session, stop } = open(model, hardware);
    stop();
    session.setValue(q(2), 50); session.save();
    expect(hardware.get().cpu.currentRatio).not.toBe(50);
  });
});

describe('bytes that drivers set', () => {
  const eq = (id: number, value: number): Expr => [{ op: 'eqIdVal', questionId: id, value }];
  const either = (a: number, b: number): Expr => [{ op: 'eqIdVal', questionId: a, value: 1 }, { op: 'eqIdVal', questionId: b, value: 1 }, { op: 'or' }];
  const off: Item['store'] = ['Setup', 136];
  // The three alternatives of the X870 Tachyon with other question ids.
  const model = makeModel([{ id: 1, title: 'Tweaker', items: [
    { kind: 'numeric', prompt: '', id: 7, store: ['MemMitAttrib', 8], range: [0, 1] },
    { kind: 'numeric', prompt: '', id: 8, store: ['MemMitAttrib', 9], range: [0, 1] },
    { kind: 'numeric', prompt: '', id: 9, store: ['MemMitAttrib', 10], range: [0, 1] },
    { kind: 'numeric', prompt: '', id: 10, store: ['AmiAmdSbSuppressIfSetupData', 0], range: [0, 9] },
    { kind: 'oneOf', prompt: 'XMP/EXPO Profile', id: 1, store: off, value: 0, options: ['Disabled', 'XMP 1', 'EXPO 1'], suppressIf: [eq(7, 0)] },
    { kind: 'oneOf', prompt: 'XMP/EXPO Profile', id: 2, store: off, value: 0, options: ['Disabled', 'XMP 1', 'XMP 2'], suppressIf: [either(8, 7)] },
    { kind: 'oneOf', prompt: 'XMP/EXPO Profile', id: 3, store: off, value: 0, options: ['Disabled', 'EXPO 1', 'EXPO 2'], suppressIf: [either(9, 7)] },
    { kind: 'text', prompt: 'CBS menu', text: 'here', suppressIf: [[{ op: 'eqIdVal', questionId: 10, value: 2 }, { op: 'not' }]] },
  ] }], { vendor: 'gigabyte', family: 'gigabyte-uc2' });
  model.variants = [{ id: 'cpu-rpl', label: 'Raphael', cpuFamilies: ['Raphael (Zen 4)', 'Granite Ridge (Zen 5)'], formSetIds: [] }, { id: 'cpu-phx', label: 'Phoenix', cpuFamilies: ['Phoenix (Zen 4)'], formSetIds: [] }];
  const profiles = (p: PageView): string[] => p.rows.filter((r) => r.visible && r.prompt === 'XMP/EXPO Profile').map((r) => (r.options ?? []).map((o) => o.text).join('/'));

  it('show one memory profile setting, the one that fits the modules', () => {
    expect(profiles(open(model, amd()).page())).toEqual(['Disabled/EXPO 1/EXPO 2']);
    expect(profiles(open(model, intel()).page())).toEqual(['Disabled/XMP 1/XMP 2']);
    const both = amd();
    both.update((d) => { const expo = d.memory.profiles.find((p) => p.kind === 'EXPO')!; d.memory.profiles.push({ ...structuredClone(expo), id: 'x1', kind: 'XMP' }); });
    expect(profiles(open(model, both).page())).toEqual(['Disabled/XMP 1/EXPO 1']);
  });

  it('show the profile setting of MSI, and "Profile 1" works', () => {
    const msi = makeModel([{ id: 1, title: 'Overclocking', items: [
      { kind: 'numeric', prompt: '', id: 7, store: ['OcInfoPassToSetup', 9], range: [0, 9] },
      { kind: 'numeric', prompt: '', id: 8, store: ['OcInfoPassToSetup', 20], range: [0, 9] },
      { kind: 'oneOf', prompt: 'Extreme Memory Profile(XMP)', id: 1, store: off, value: 0, options: ['Disabled', 'Profile 1'], suppressIf: [eq(7, 0)] },
      { kind: 'oneOf', prompt: 'EXPO', id: 2, store: ['Setup', 137], value: 0, options: ['Disabled', 'Profile 1'], suppressIf: [eq(8, 0)] },
    ] }], { vendor: 'msi', family: 'msi-test' });
    const hardware = intel();
    hardware.update((d) => { d.memory.activeProfile = d.memory.profiles.find((p) => p.kind === 'JEDEC')!.id; });
    const { session, page } = open(msi, hardware);
    expect(shown(page())).toContain('Extreme Memory Profile(XMP) = Disabled');
    expect(shown(page())).not.toContain('EXPO = Disabled');
    expect(shown(open(msi, amd()).page())).toContain('EXPO = Disabled');
    session.setValue(q(1), 1); session.save();
    const { memory } = hardware.get();
    expect(memory.profiles.find((p) => p.id === memory.activeProfile)?.kind).toBe('XMP');
  });

  it('follow the hardware, and the setting works', () => {
    const hardware = intel();
    const { session, page } = open(model, hardware);
    hardware.loadPreset(amd().get().presetId!);
    expect(profiles(page())).toEqual(['Disabled/EXPO 1/EXPO 2']);
    session.setValue(q(3), 0); session.save();
    hardware.update((d) => { d.memory.activeProfile = d.memory.profiles.find((p) => p.kind === 'JEDEC')!.id; });
    session.setValue(q(3), 1); session.save();
    const { memory } = hardware.get();
    expect(memory.profiles.find((p) => p.id === memory.activeProfile)?.kind).toBe('EXPO');
  });

  it('open the menu for the processor and choose the variant, but leave a variant chosen by hand', () => {
    const hardware = amd();
    const { session, page } = open(model, hardware);
    expect(session.variantId).toBe('cpu-rpl');
    expect(shown(page())).toContain('CBS menu = here');
    session.variantId = 'cpu-phx';
    hardware.update((d) => { d.cpu.currentRatio = 55; });
    expect(session.variantId).toBe('cpu-phx');
    expect(shown(page())).not.toContain('CBS menu = here');
  });

  it('are not edits of the user', () => {
    expect(open(model, amd()).session.changes()).toEqual([]);
  });
});

describe('MB10-DS1, as on the Main page in its manual', () => {
  it('prints the same texts', () => {
    const preset = presetById('mb10-ds1-manual')!;
    const names = ['Project Name', 'Project Version', 'Build Date and Time', 'BMC Firmware Version', 'SDR Version', 'FRU Version', 'CPU Signature', 'Processor Core', 'Microcode Patch', 'Total Memory', 'Memory Frequency'];
    const model = makeModel([{ id: 1, title: 'Main', items: names.map((prompt): Item => ({ kind: 'text', prompt, text: 'N/A' })) }], { vendor: 'gigabyte', family: 'ami-text' });
    const { page } = open(model, createHardwareStore({ presets: [preset], presetId: preset.id }));
    expect(page().rows.map((r) => r.valueText)).toEqual(['MB10-DS1', 'F06', '04/29/2016 10:43:53', '08.37', '00.04', '01.00', '50663', '4', '07000009', '16384 MB', '2133 MHz']);
  });
});
