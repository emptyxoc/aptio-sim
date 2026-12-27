import type { HostRequest, KeyBarEntry, SceneRegion } from '@aptio/contracts';
import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { applySettingEffects, createHardwareStore, createRuntimeProvider, hardwareFits, presetsFor } from '../adapters/hardware.ts';
import { allPacks, choosePack } from '../adapters/packs.ts';
import { loadCanvasKit } from '../adapters/renderer.ts';
import { createSession } from '../adapters/session.ts';
import { safeFileName, saveFile } from '../report/export.ts';
import { FIDELITY } from '../report/fidelity.ts';
import { applyOverrides, boardName, languageLabel } from '../report/identity.ts';
import { createSimulation, type Simulation } from '../sim/simulation.ts';
import type { Flow } from '../state/flow.ts';
import { BiosStage, type StageHandle } from './BiosStage.tsx';
import { FidelityLabel, SelectField, Switch } from './common.tsx';
import { useApp, useServices } from './context.ts';
import { useFullscreen } from './fullscreen.ts';
import { HardwarePanel } from './HardwarePanel.tsx';
import { OriginsPanel } from './OriginsPanel.tsx';
import { ProfilesPanel } from './ProfilesPanel.tsx';

type Panel = 'hardware' | 'profiles' | 'origins';
const PARTS = { createSession, createHardwareStore, createRuntimeProvider, applySettingEffects, presetsFor, choosePack };

/** Names on the key caps of the key bar. */
const KEY_NAMES: Record<string, string> = { Escape: 'Esc', ArrowUp: '↑', ArrowDown: '↓', ArrowLeft: '←', ArrowRight: '→', PageUp: 'PgUp', PageDown: 'PgDn', ' ': 'Space', Delete: 'Del', Insert: 'Ins' };

export default function SimulatorPage({ flow }: { flow: Extract<Flow, { step: 'simulator' }> }): ReactNode {
  const { storage, store } = useServices();
  const logFault = useApp((s) => s.logFault);
  const showReport = useApp((s) => s.showReport);
  const overrides = useApp((s) => s.board.overrides);
  const packId = useApp((s) => s.board.packId);
  const updateBoard = useApp((s) => s.updateBoard);
  const settings = useApp((s) => s.settings);
  const updateSettings = useApp((s) => s.updateSettings);
  const model = useMemo(() => applyOverrides(flow.result.model, overrides), [flow.result, overrides]);
  const ownHardware = useApp((s) => s.board.hardware !== null);
  const exampleHardware = useMemo(() => !ownHardware && !hardwareFits(model), [model, ownHardware]);

  const [canvasKit, setCanvasKit] = useState<unknown>(null);
  const [simulation, setSimulation] = useState<Simulation | null>(null);
  const [problem, setProblem] = useState<string | null>(null);
  const [run, setRun] = useState(0);
  const [closed, setClosed] = useState<{ saved: boolean; reset: boolean } | null>(null);
  // A new object each time, so the same note asked for again blinks again.
  const [note, setNoteState] = useState<{ text: string; missing: boolean; count: number; at: number } | null>(null);
  const noteCount = useRef(0);
  const setNote = useCallback((text: string | null, missing = false): void => {
    noteCount.current++;
    setNoteState(text === null ? null : { text, missing, count: noteCount.current, at: performance.now() });
  }, []);
  // The next key or click ends the note; if it asks for something missing too, a new note follows.
  useEffect(() => {
    if (!note?.missing) return;
    // The event that asked for the note is older than the note.
    const end = (e: Event): void => setNoteState((now) => (now && now.at < e.timeStamp ? null : now));
    window.addEventListener('keydown', end, true);
    window.addEventListener('pointerdown', end, true);
    return () => { window.removeEventListener('keydown', end, true); window.removeEventListener('pointerdown', end, true); };
  }, [note]);
  const [keys, setKeys] = useState<KeyBarEntry[]>([]);
  const [panel, setPanel] = useState<Panel | null>(null);
  const [region, setRegion] = useState<SceneRegion | null>(null);
  const [overlay, setOverlay] = useState(false);
  const [, refresh] = useState(0);
  const stage = useRef<StageHandle>(null);
  const shownVariant = useRef<string | null>(null);
  const root = useRef<HTMLElement>(null);
  const full = useFullscreen(root);

  const fault = useCallback((code: string, message: string): void => { logFault(code, message); setProblem(message); }, [logFault]);

  useEffect(() => { loadCanvasKit().then(setCanvasKit, (e: unknown) => fault('canvaskit', `The drawing engine could not start: ${e instanceof Error ? e.message : String(e)}`)); }, [fault]);

  useEffect(() => {
    let current: Simulation | null = null;
    let gone = false;
    const { sha256 } = model;
    void (async () => {
      try {
        const variables = await storage.variables(sha256).catch(() => null);
        if (gone) return;
        const { hardware, variantId, language } = store.getState().board;
        current = createSimulation({
          model, variables, hardware, packId, variantId, language,
          onSaved: (stores) => { storage.saveVariables(sha256, stores).catch((e: unknown) => logFault('storage', String(e))); },
          onHardware: (state) => updateBoard({ hardware: state }),
          onFault: (code, message) => { logFault(code, message); setNote(message); },
        }, PARTS);
        setProblem(null);
        setSimulation(current);
      } catch (e) {
        if (!gone) fault('simulator', e instanceof Error ? e.message : String(e));
      }
    })();
    return () => { gone = true; current?.dispose(); setSimulation(null); };
  }, [model, packId, run, storage, store, updateBoard, logFault, fault]);

  // Another processor can activate another variant of the setup.
  useEffect(() => simulation?.hardware.subscribe(() => {
    if (simulation.session.variantId !== shownVariant.current) { shownVariant.current = simulation.session.variantId; refresh((n) => n + 1); }
  }), [simulation]);

  // Ctrl+M moves between the picture and the app, so the keyboard is never trapped in the BIOS.
  useEffect(() => {
    const onKey = (e: KeyboardEvent): void => {
      if (!e.ctrlKey || e.altKey || e.key.toLowerCase() !== 'm') return;
      e.preventDefault();
      e.stopPropagation();
      if (document.activeElement instanceof HTMLCanvasElement) document.getElementById('sim-back')?.focus();
      else stage.current?.focus();
    };
    window.addEventListener('keydown', onKey, true);
    return () => window.removeEventListener('keydown', onKey, true);
  }, []);

  const saveScreenshot = (): void => {
    const png = stage.current?.screenshot();
    if (png) saveFile(`${safeFileName(boardName(flow.result, overrides))}-screen.png`, new Blob([png as Uint8Array<ArrayBuffer>], { type: 'image/png' }));
  };
  const onRequest = (request: HostRequest): void => {
    switch (request.type) {
      case 'exit': case 'reset': setClosed({ saved: request.saved, reset: request.type === 'reset' }); break;
      case 'blocked-function': setNote(request.reason === 'not-drawn' ? `"${request.name}" exists on this board, but the app cannot draw it yet.` : `"${request.name}" has no function in the simulator.`, true); break;
      case 'screenshot': saveScreenshot(); break;
    }
  };
  const restart = (): void => { setClosed(null); setNote(null); setRun((n) => n + 1); };
  const togglePanel = (next: Panel): void => {
    const target = panel === next ? null : next;
    setPanel(target);
    setOverlay(target === 'origins');
  };

  if (problem) {
    return (
      <main className="page narrow">
        <div data-testid="simulator-error" role="alert"><h1>The simulator could not start</h1><p>{problem}</p></div>
        <div className="actions">
          <button type="button" className="primary" onClick={showReport}>Back to the report</button>
          <button type="button" onClick={() => { setProblem(null); restart(); }}>Try again</button>
        </div>
      </main>
    );
  }

  const session = simulation?.session;
  const languages = session?.languages() ?? [];
  const activeVariant = model.variants.find((v) => v.id === session?.variantId);
  const severalVariants = simulation !== null && model.variants.length > 1 && !activeVariant;
  const showKeys = settings.keyBar || (full.active && full.lock === 'not-supported');
  return (
    <main className="simulator" ref={root}>
      <div className="sim-tools">
        <button type="button" id="sim-back" className="quiet" onClick={showReport}>Report</button>
        <span className="sim-board">{boardName(flow.result, overrides)}</span>
        {simulation ? <FidelityLabel fidelity={simulation.fidelity} /> : null}
        <span className="spacer" />
        {simulation && session ? (
          <>
            {simulation.fidelity === 'fallback' && allPacks().length > 1 ? (
              <SelectField label="Look" value={simulation.pack.id} options={allPacks().map((p) => ({ value: p.id, label: p.label }))} onChange={(id) => updateBoard({ packId: id })} />
            ) : null}
            {model.variants.length > 1 ? (
              <SelectField label="Variant" value={simulation.chosenVariant() ?? ''}
                options={[{ value: '', label: activeVariant && !simulation.chosenVariant() ? `By processor: ${activeVariant.label}` : 'By processor' }, ...model.variants.map((v) => ({ value: v.id, label: v.label }))]}
                onChange={(id) => { simulation.chooseVariant(id || null); updateBoard({ variantId: id || null }); refresh((n) => n + 1); }} />
            ) : null}
            {languages.length > 1 ? (
              <SelectField label="Language" value={session.language} options={languages.map((l) => ({ value: l, label: languageLabel(l) }))}
                onChange={(l) => { session.language = l; updateBoard({ language: l }); refresh((n) => n + 1); }} />
            ) : null}
            <Switch label="Show hidden items" checked={session.viewMode === 'show-hidden'} onChange={(on) => { session.viewMode = on ? 'show-hidden' : 'as-shipped'; refresh((n) => n + 1); }} />
          </>
        ) : null}
        <div className="segmented" role="group" aria-label="Side panel">
          {([['hardware', 'Hardware'], ['profiles', 'Profiles'], ['origins', 'Origins']] as const).map(([id, label]) => (
            <button key={id} type="button" aria-pressed={panel === id} data-testid={`panel-${id}`} onClick={() => togglePanel(id)} disabled={!simulation}>{label}</button>
          ))}
        </div>
        {full.available ? <button type="button" onClick={() => void full.toggle().catch(() => setNote('The browser did not allow full screen.'))}>{full.active ? 'Leave full screen' : 'Full screen'}</button> : null}
      </div>
      <div className="sim-body">
        <div className="sim-main">
          {closed ? (
            <div className="sim-closed" data-testid="setup-closed">
              <h1>{closed.reset ? 'The board restarts' : 'Setup was closed'}</h1>
              <p>{closed.saved ? 'The settings were saved in the simulated memory of the board.' : 'Changes were not saved.'}</p>
              <div className="actions"><button type="button" className="primary" autoFocus onClick={restart}>Open setup again</button><button type="button" onClick={showReport}>Back to the report</button></div>
            </div>
          ) : simulation && canvasKit ? (
            <BiosStage ref={stage} simulation={simulation} canvasKit={canvasKit} scale={settings.scale} overlay={overlay} onRequest={onRequest} onFault={fault} onRegion={setRegion} onKeys={setKeys} />
          ) : <p className="sim-loading" role="status">Starting the simulator</p>}
          {showKeys && !closed ? (
            <div className="keybar" role="toolbar" aria-label="Keys for the BIOS">
              {[...(keys.some((k) => k.key === 'Escape') ? [] : [{ key: 'Escape', label: 'Back' }]), ...keys].map((k) => (
                <button key={k.key} type="button" title={k.label} onPointerDown={(e) => e.preventDefault()} onClick={() => stage.current?.sendKey(k.key)} disabled={!simulation}>
                  <kbd>{KEY_NAMES[k.key] ?? k.key}</kbd><span>{k.label}</span>
                </button>
              ))}
              <span className="spacer" />
              <SelectField label="Size" hideLabel value={settings.scale} options={[{ value: 'fit', label: 'Fill the window' }, { value: 'integer', label: 'Exact pixels' }]} onChange={(v) => updateSettings({ scale: v })} />
              <button type="button" className="quiet" onClick={saveScreenshot} disabled={!simulation}>Save picture</button>
            </div>
          ) : null}
          {note || severalVariants || (simulation && simulation.fidelity !== 'verified') || full.lock === 'not-supported' ? (
            <p className={note?.missing ? 'sim-note missing' : 'sim-note'} role="status">
              {note ? <><span key={note.count} className="sim-note-text">{note.missing ? <span className="sim-note-sign" aria-hidden="true">{'\u26A0\uFE0F'}</span> : null}{note.text}</span> <button type="button" className="quiet" onClick={() => setNote(null)}>OK</button></> : null}
              {!note && full.lock === 'not-supported' ? 'In this browser Esc leaves full screen. Use the Esc key below the picture for the BIOS.' : null}
              {!note && full.lock !== 'not-supported' && simulation ? FIDELITY[simulation.fidelity].meaning : null}
              {!note && severalVariants ? ' This file has menus for several processors, and it is not known which belong to this one. Pick a variant above.' : null}
              {!note && exampleHardware ? ' No processor for this kind of board is known yet, so the one shown is only an example. Change it under Hardware.' : null}
            </p>
          ) : null}
        </div>
        {panel && simulation ? (
          <aside className="sim-panel" aria-label={panel}>
            {panel === 'hardware' ? <HardwarePanel simulation={simulation} /> : null}
            {panel === 'profiles' ? <ProfilesPanel simulation={simulation} /> : null}
            {panel === 'origins' ? <OriginsPanel simulation={simulation} region={region} /> : null}
          </aside>
        ) : null}
      </div>
    </main>
  );
}
