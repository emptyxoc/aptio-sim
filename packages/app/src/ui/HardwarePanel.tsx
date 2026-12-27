import type { HardwareState, StorageDevice } from '@aptio/contracts';
import { useState, useSyncExternalStore, type ReactNode } from 'react';
import { COOLER_CHOICES, cpuChoices, cpuIdOf, DRIVE_CHOICES, editHardware, fitCooler, fitKit, kitChoices, kitIdOf, MODULE_SIZES_GB, newCpu, newDrive, platformName } from '../adapters/hardware.ts';
import type { Simulation } from '../sim/simulation.ts';
import { NumberField, SelectField, Switch, TextField } from './common.tsx';

type Edit = (patch: (draft: HardwareState) => void) => string | null;

const KINDS: Record<StorageDevice['kind'], string> = { 'sata-hdd': 'SATA hard disk', 'sata-ssd': 'SATA SSD', nvme: 'NVMe SSD', optical: 'Optical drive', usb: 'USB drive' };
const RAILS: Record<string, string> = { vcore: 'CPU core', dram: 'Memory', '3v3': '+3.3 V', '5v': '+5 V', '12v': '+12 V' };
const SENSORS: Record<string, string> = { cpu: 'CPU', board: 'Board', vrm: 'VRM', chipset: 'Chipset' };

export function HardwarePanel({ simulation }: { simulation: Simulation }): ReactNode {
  const { hardware, presets, model } = simulation;
  const state = useSyncExternalStore(hardware.subscribe, hardware.get);
  const [problem, setProblem] = useState<string | null>(null);
  const edit: Edit = (patch) => editHardware(hardware, patch);
  /** For switches and lists, which have no place of their own for a problem. */
  const change: Edit = (patch) => { const p = edit(patch); setProblem(p); return p; };
  const platform = platformName(model);
  return (
    <div className="hardware">
      {presets.length > 0 ? (
        <SelectField label="Preset" value={state.presetId ?? ''}
          options={[...(state.presetId && presets.some((p) => p.id === state.presetId) ? [] : [{ value: state.presetId ?? '', label: 'Own hardware' }]), ...presets.map((p) => ({ value: p.id, label: p.label }))]}
          onChange={(id) => { if (id) { setProblem(null); hardware.loadPreset(id); } }} />
      ) : null}
      <p className="hint">{platform ? `Presets for ${platform} boards. Changes show in the picture at once.` : 'The chipset of this board is not known, so all presets are listed.'}</p>
      {problem ? <p className="problem" role="alert">{problem}</p> : null}

      <details open><summary>CPU</summary><Cpu state={state} edit={edit} change={change} simulation={simulation} /></details>
      <details open><summary>Memory</summary><Memory state={state} edit={edit} change={change} /></details>
      <details><summary>Drives <span className="muted">{state.storage.length}</span></summary><Drives state={state} edit={edit} change={change} /></details>
      <details><summary>Cooling</summary><Cooling state={state} edit={edit} change={change} /></details>
      <details><summary>Sensors</summary><Sensors state={state} edit={edit} /></details>
      <details><summary>Board and clock</summary><Board state={state} edit={edit} /></details>
    </div>
  );
}

function Cpu({ state, edit, change, simulation }: { state: HardwareState; edit: Edit; change: Edit; simulation: Simulation }): ReactNode {
  const { cpu } = state;
  const choices = cpuChoices(simulation.presets, cpu.model);
  const known = cpuIdOf(cpu.model);
  return (
    <>
      <SelectField label="Processor" value={known} options={[...(known ? [] : [{ value: '', label: 'Own processor' }]), ...choices.map((c) => ({ value: c.id, label: c.label }))]}
        onChange={(id) => { if (id) change((d) => { d.cpu = newCpu(id); }); }} />
      <TextField label="Name" value={cpu.model} onCommit={(v) => edit((d) => { d.cpu.model = v; })} />
      <TextField label="Family" value={cpu.family} onCommit={(v) => edit((d) => { d.cpu.family = v; })} />
      <div className="field-row">
        <NumberField label="Cores" value={cpu.cores} onCommit={(v) => edit((d) => { const two = d.cpu.threads > d.cpu.cores; d.cpu.cores = v; d.cpu.threads = two ? v + v - (d.cpu.efficiencyCores ?? 0) : v; })} />
        <NumberField label="Threads" value={cpu.threads} onCommit={(v) => edit((d) => { d.cpu.threads = v; })} />
        <NumberField label="Efficiency cores" value={cpu.efficiencyCores ?? 0} onCommit={(v) => edit((d) => { const two = d.cpu.threads > d.cpu.cores; d.cpu.efficiencyCores = v; if (two) d.cpu.threads = d.cpu.cores * 2 - v; })} />
      </div>
      <div className="field-row">
        <NumberField label="Base ratio" value={cpu.baseRatio} onCommit={(v) => edit((d) => { d.cpu.baseRatio = v; })} />
        <NumberField label="Current ratio" value={cpu.currentRatio} onCommit={(v) => edit((d) => { d.cpu.currentRatio = v; })} />
        <NumberField label="Reference clock" unit="MHz" value={cpu.bclkMHz} onCommit={(v) => edit((d) => { d.cpu.bclkMHz = v; })} />
      </div>
      <div className="field-row">
        <NumberField label="L2 cache" unit="KB" value={cpu.cacheL2KB} onCommit={(v) => edit((d) => { d.cpu.cacheL2KB = v; })} />
        <NumberField label="L3 cache" unit="KB" value={cpu.cacheL3KB} onCommit={(v) => edit((d) => { d.cpu.cacheL3KB = v; })} />
      </div>
      <div className="field-row">
        <TextField label="CPUID" width={88} value={cpu.cpuid} onCommit={(v) => edit((d) => { d.cpu.cpuid = v; })} />
        <TextField label="Microcode" width={88} value={cpu.microcode} onCommit={(v) => edit((d) => { d.cpu.microcode = v; })} />
      </div>
    </>
  );
}

function Memory({ state, edit, change }: { state: HardwareState; edit: Edit; change: Edit }): ReactNode {
  const { memory } = state;
  const kit = kitIdOf(memory.slots.find((s) => s.populated)?.part ?? '');
  return (
    <>
      <SelectField label="Modules" value={kit} options={[...(kit ? [] : [{ value: '' as const, label: 'Own modules' }]), ...kitChoices(memory.generation).map((k) => ({ value: k.id, label: k.label }))]}
        onChange={(id) => { if (id) change((d) => { fitKit(d, id); }); }} />
      <SelectField label="Profile" value={memory.activeProfile ?? ''}
        options={[...(memory.activeProfile ? [] : [{ value: '', label: 'Set by hand' }]), ...memory.profiles.map((p) => ({ value: p.id, label: `${p.label}: ${p.speedMTs} MT/s, ${p.timings.cl}-${p.timings.rcd}-${p.timings.rp}-${p.timings.ras}, ${p.voltage.toFixed(2)} V` }))]}
        onChange={(id) => { if (id) change((d) => { d.memory.activeProfile = id; }); }} />
      <NumberField label="Speed" unit="MT/s" value={memory.speedMTs} onCommit={(v) => edit((d) => { d.memory.speedMTs = v; })} />
      <div className="field-row tight">
        {(['cl', 'rcd', 'rp', 'ras'] as const).map((k) => (
          <NumberField key={k} label={k === 'cl' ? 'CL' : `t${k.toUpperCase()}`} width={52} value={memory.timings[k]} onCommit={(v) => edit((d) => { d.memory.timings[k] = v; })} />
        ))}
        <SelectField label="CR" value={memory.timings.cr} options={[{ value: 1, label: '1N' }, { value: 2, label: '2N' }]} onChange={(v) => change((d) => { d.memory.timings.cr = v as 1 | 2; })} />
      </div>
      {memory.slots.map((slot, i) => (
        <fieldset key={slot.label}>
          <legend>{slot.label}</legend>
          <Switch label="Module installed" checked={slot.populated} onChange={(on) => change((d) => {
            const target = d.memory.slots[i]!;
            const like = d.memory.slots.find((s) => s.populated);
            target.populated = on;
            if (on) Object.assign(target, { capacityMB: like?.capacityMB ?? 8192, manufacturer: like?.manufacturer ?? '', part: like?.part ?? '', ranks: like?.ranks ?? 1 });
          })} />
          {slot.populated ? (
            <>
              <div className="field-row">
                <SelectField label="Size" value={slot.capacityMB} options={[...new Set([...MODULE_SIZES_GB[memory.generation].map((g) => g * 1024), slot.capacityMB])].sort((a, b) => a - b).map((mb) => ({ value: mb, label: `${mb / 1024} GB` }))}
                  onChange={(v) => change((d) => { d.memory.slots[i]!.capacityMB = v; })} />
                <SelectField label="Ranks" value={slot.ranks} options={[{ value: 1, label: 'Single' }, { value: 2, label: 'Dual' }]} onChange={(v) => change((d) => { d.memory.slots[i]!.ranks = v as 1 | 2; })} />
              </div>
              <TextField label="Manufacturer" value={slot.manufacturer} onCommit={(v) => edit((d) => { d.memory.slots[i]!.manufacturer = v; })} />
              <TextField label="Part number" value={slot.part} onCommit={(v) => edit((d) => { d.memory.slots[i]!.part = v; })} />
            </>
          ) : null}
        </fieldset>
      ))}
    </>
  );
}

function Drives({ state, edit, change }: { state: HardwareState; edit: Edit; change: Edit }): ReactNode {
  const [choice, setChoice] = useState(DRIVE_CHOICES[0]!.id);
  return (
    <>
      <div className="field-row end">
        <SelectField label="Add a drive" value={choice} options={DRIVE_CHOICES.map((d) => ({ value: d.id, label: `${d.label} (${KINDS[d.kind]})` }))} onChange={(v) => setChoice(v)} />
        <button type="button" onClick={() => change((d) => { d.storage.push(newDrive(choice, d.storage)); })}>Add</button>
      </div>
      {state.storage.map((drive, i) => (
        <fieldset key={drive.id}>
          <legend>{drive.name}</legend>
          <div className="field-row">
            <SelectField label="Kind" value={drive.kind} options={(Object.keys(KINDS) as StorageDevice['kind'][]).map((k) => ({ value: k, label: KINDS[k] }))} onChange={(v) => change((d) => { d.storage[i]!.kind = v; })} />
            <TextField label="Port" width={110} value={drive.port} onCommit={(v) => edit((d) => { d.storage[i]!.port = v; })} />
          </div>
          <TextField label="Name" value={drive.name} onCommit={(v) => edit((d) => { d.storage[i]!.name = v; })} />
          <TextField label="Model" value={drive.model} onCommit={(v) => edit((d) => { d.storage[i]!.model = v; })} />
          <TextField label="Manufacturer" value={drive.manufacturer} onCommit={(v) => edit((d) => { d.storage[i]!.manufacturer = v; })} />
          <div className="field-row">
            <NumberField label="Capacity" unit="GB" value={drive.capacityGB} onCommit={(v) => edit((d) => { d.storage[i]!.capacityGB = v; })} />
            {drive.temperatureC === undefined ? null : <NumberField label="Temperature" unit="°C" value={drive.temperatureC} onCommit={(v) => edit((d) => { d.storage[i]!.temperatureC = v; })} />}
          </div>
          <Switch label="Bootable" checked={drive.bootable} onChange={(v) => change((d) => { d.storage[i]!.bootable = v; })} />
          {drive.bootable ? <TextField label="Boot entry" value={drive.bootLabel ?? ''} onCommit={(v) => edit((d) => { if (v) d.storage[i]!.bootLabel = v; else delete d.storage[i]!.bootLabel; })} /> : null}
          <button type="button" className="quiet" onClick={() => change((d) => { d.storage.splice(i, 1); })}>Remove drive</button>
        </fieldset>
      ))}
    </>
  );
}

function Cooling({ state, edit, change }: { state: HardwareState; edit: Edit; change: Edit }): ReactNode {
  const sensors = Object.keys(state.temperatures).map((id) => ({ value: id, label: SENSORS[id] ?? id }));
  return (
    <>
      <SelectField label="Fit a CPU cooler" value="" options={[{ value: '', label: 'Choose' }, ...COOLER_CHOICES.map((c) => ({ value: c.id as string, label: c.label }))]}
        onChange={(v) => { const c = COOLER_CHOICES.find((x) => x.id === v); if (c) change((d) => { fitCooler(d, c.id); }); }} />
      {state.cooling.map((fan, i) => (
        <fieldset key={fan.id}>
          <legend>{fan.label}</legend>
          <Switch label="Connected" checked={fan.connected} onChange={(v) => change((d) => { d.cooling[i]!.connected = v; })} />
          {fan.connected ? (
            <>
              <div className="field-row">
                <NumberField label="Speed" unit="RPM" value={fan.rpm} onCommit={(v) => edit((d) => { d.cooling[i]!.rpm = v; })} />
                <NumberField label="Highest speed" unit="RPM" value={fan.maxRpm} onCommit={(v) => edit((d) => { d.cooling[i]!.maxRpm = v; })} />
              </div>
              <div className="field-row">
                <SelectField label="Control" value={fan.mode} options={[{ value: 'pwm', label: 'PWM' }, { value: 'dc', label: 'DC' }, { value: 'auto', label: 'Auto' }]} onChange={(v) => change((d) => { d.cooling[i]!.mode = v; })} />
                <SelectField label="Follows" value={fan.temperatureSource} options={sensors} onChange={(v) => change((d) => { d.cooling[i]!.temperatureSource = v; })} />
              </div>
              <div className="curve" role="group" aria-label={`Curve of ${fan.label}`}>
                {fan.curve.map((point, j) => (
                  <div key={j} className="field-row tight">
                    <NumberField label={`Point ${j + 1}`} unit="°C" width={52} value={point.t} onCommit={(v) => edit((d) => { d.cooling[i]!.curve[j]!.t = v; })} />
                    <NumberField label="Duty" unit="%" width={52} value={point.duty} onCommit={(v) => edit((d) => { d.cooling[i]!.curve[j]!.duty = v; })} />
                  </div>
                ))}
              </div>
            </>
          ) : null}
        </fieldset>
      ))}
    </>
  );
}

function Sensors({ state, edit }: { state: HardwareState; edit: Edit }): ReactNode {
  return (
    <>
      <div className="field-row wrap">
        {Object.entries(state.voltages).map(([id, v]) => <NumberField key={id} label={RAILS[id] ?? id} unit="V" digits={3} width={72} value={v} onCommit={(n) => edit((d) => { d.voltages[id] = n; })} />)}
      </div>
      <div className="field-row wrap">
        {Object.entries(state.temperatures).map(([id, v]) => <NumberField key={id} label={SENSORS[id] ?? id} unit="°C" digits={1} width={72} value={v} onCommit={(n) => edit((d) => { d.temperatures[id] = n; })} />)}
      </div>
    </>
  );
}

const BOARD_FIELDS = [['manufacturer', 'Manufacturer'], ['model', 'Model'], ['revision', 'PCB revision'], ['chipset', 'Chipset'], ['biosVersion', 'BIOS version'], ['biosDate', 'BIOS date']] as const;
const CLOCK = /^(\d{4})-(\d\d)-(\d\d) (\d\d):(\d\d)(?::(\d\d))?$/;

function Board({ state, edit }: { state: HardwareState; edit: Edit }): ReactNode {
  return (
    <>
      {BOARD_FIELDS.map(([key, label]) => <TextField key={key} label={label} value={state.board[key]} onCommit={(v) => edit((d) => { d.board[key] = v; })} />)}
      <TextField label="LAN MAC address" value={state.board.lanMac ?? ''} onCommit={(v) => edit((d) => { if (v) d.board.lanMac = v; else delete d.board.lanMac; })} />
      <TextField label="Clock" value={new Date(state.clockMs).toISOString().slice(0, 19).replace('T', ' ')} onCommit={(text) => {
        const m = CLOCK.exec(text.trim());
        const ms = m ? Date.UTC(+m[1]!, +m[2]! - 1, +m[3]!, +m[4]!, +m[5]!, +(m[6] ?? 0)) : NaN;
        return Number.isNaN(ms) ? 'Write it like 2026-01-31 13:45:00.' : edit((d) => { d.clockMs = ms; });
      }} />
    </>
  );
}
