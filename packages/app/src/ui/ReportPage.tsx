import type { FirmwareModel, ReportCounts } from '@aptio/contracts';
import { useMemo, useState, type ReactNode } from 'react';
import { choosePack } from '../adapters/packs.ts';
import { hex, textOf } from '../report/contents.ts';
import { reportJson, safeFileName, saveFile } from '../report/export.ts';
import { FIDELITY, fidelityOf } from '../report/fidelity.ts';
import { applyOverrides, boardName, identityRows, languageLabel, languagesOf, LEVELS, preferredLanguage, type IdentityRow } from '../report/identity.ts';
import type { Flow } from '../state/flow.ts';
import { FidelityLabel, formatSize, OriginTagLabel, SelectField } from './common.tsx';
import { ContentsView } from './ContentsView.tsx';
import { useApp, useServices } from './context.ts';

type Section = 'overview' | 'contents' | 'interface' | 'warnings';

export function ReportPage({ flow }: { flow: Extract<Flow, { step: 'report' }> }): ReactNode {
  const { version } = useServices();
  const overrides = useApp((s) => s.board.overrides);
  const launch = useApp((s) => s.launch);
  const [section, setSection] = useState<Section>('overview');
  const { result, file } = flow;
  const { model } = result;
  const languages = useMemo(() => languagesOf(model), [model]);
  const [language, setLanguage] = useState(() => preferredLanguage(languages));
  const name = boardName(result, overrides);
  const packId = useApp((s) => s.board.packId);
  // The same model and the same choice as in the simulator, so both show the same label.
  const fidelity = useMemo(() => {
    const used = applyOverrides(model, overrides);
    return fidelityOf(choosePack(used, packId), used.interface, used.identity);
  }, [model, overrides, packId]);
  const canLaunch = model.level >= 2;
  const nav: { id: Section; label: string; count?: number }[] = [
    { id: 'overview', label: 'Overview' },
    { id: 'contents', label: 'Contents' },
    { id: 'interface', label: 'Interface data' },
    { id: 'warnings', label: 'Warnings', count: model.warnings.length },
  ];
  return (
    <main className="report" data-testid="report" data-level={model.level}>
      <header className="report-head">
        <div>
          <h1>{name}</h1>
          <p className="muted">{file.name}, {formatSize(file.size)}<span className="sha" title="SHA-256 of the firmware image">SHA-256 {model.sha256.slice(0, 16)}</span></p>
        </div>
        <div className="report-launch">
          <div className="launch-label">
            <FidelityLabel fidelity={fidelity} />
            <p>{FIDELITY[fidelity].meaning}</p>
          </div>
          <button type="button" className="primary large" data-testid="launch" disabled={!canLaunch} onClick={launch}
            title={canLaunch ? undefined : LEVELS[model.level].meaning}>Start simulator</button>
        </div>
      </header>
      <nav className="report-nav" aria-label="Report">
        {nav.map((n) => (
          <button key={n.id} type="button" aria-current={section === n.id ? 'page' : undefined} onClick={() => setSection(n.id)}>
            {n.label}{n.count ? <span className="count">{n.count}</span> : null}
          </button>
        ))}
        <span className="spacer" />
        {section === 'contents' && languages.length > 1
          ? <SelectField label="Texts in" value={language} options={languages.map((l) => ({ value: l, label: languageLabel(l) }))} onChange={(l) => setLanguage(l)} /> : null}
        <button type="button" data-testid="export-json" onClick={() => saveFile(`${safeFileName(name)}-report.json`, reportJson(file, result, overrides, { version, now: new Date() }))}>Export as JSON</button>
      </nav>
      {section === 'overview' ? <Overview flow={flow} language={language} languages={languages} /> : null}
      {section === 'contents' ? <ContentsView result={result} language={language} /> : null}
      {section === 'interface' ? <InterfaceData model={model} /> : null}
      {section === 'warnings' ? <Warnings model={model} /> : null}
    </main>
  );
}

const COUNTS: [keyof ReportCounts, string][] = [
  ['volumes', 'Volumes'], ['files', 'Files'], ['peiModules', 'PEI modules'], ['dxeDrivers', 'DXE drivers'], ['hiiPackages', 'HII packages'],
  ['formSets', 'Form sets'], ['forms', 'Forms'], ['questions', 'Questions'], ['pictures', 'Pictures'], ['fonts', 'Fonts'],
];

function Overview({ flow, language, languages }: { flow: Extract<Flow, { step: 'report' }>; language: string; languages: string[] }): ReactNode {
  const overrides = useApp((s) => s.board.overrides);
  const { model } = flow.result;
  const rows = identityRows(model.identity, overrides);
  const tabs = model.rootMenu.map((entry) => {
    const fs = model.formSets.find((f) => f.id === entry.formSetId);
    const form = fs?.forms.find((f) => f.formId === entry.formId);
    return { entry, title: (fs && form && textOf(model, fs, form.titleId, language)) || `Form ${hex(entry.formId)}` };
  });
  return (
    <div className="overview">
      <section aria-labelledby="identity">
        <h2 id="identity">Firmware and board</h2>
        <table className="identity">
          <thead><tr><th scope="col">Field</th><th scope="col">Value</th><th scope="col">Confidence</th><th scope="col">Source</th><th scope="col"><span className="visually-hidden">Change</span></th></tr></thead>
          <tbody>
            {rows.map((row) => <IdentityLine key={row.id} row={row} />)}
            <tr>
              <th scope="row">Interface family</th>
              <td>{model.interface.family === 'unknown' ? <span className="not-found">not known</span> : model.interface.familyLabel}</td>
              <td><Confidence value={model.interface.confidence} /></td>
              <td>{model.interface.evidence.length > 0
                ? model.interface.evidence.slice(0, 4).map((e, i) => <span key={i} className="evidence" title={e.moduleGuid}>{e.note}</span>) : 'no evidence recorded'}</td>
              <td />
            </tr>
          </tbody>
        </table>
      </section>
      <div className="overview-side">
        <section aria-labelledby="level">
          <h2 id="level">Level {model.level} of 3: {LEVELS[model.level].label}</h2>
          <p>{LEVELS[model.level].meaning}</p>
        </section>
        <section aria-labelledby="counts">
          <h2 id="counts">Contents</h2>
          <dl className="counts">
            {COUNTS.map(([key, label]) => <div key={key}><dt>{label}</dt><dd>{model.counts[key].toLocaleString('en')}</dd></div>)}
          </dl>
        </section>
        <section aria-labelledby="menu">
          <h2 id="menu">Setup menu</h2>
          {tabs.length === 0 ? <p className="not-found">No menu list found</p> : (
            <ol className="menu-list">{tabs.map(({ entry, title }) => <li key={`${entry.formSetId}-${entry.formId}`}>{title}{entry.origin.tag === 'extracted' ? null : <OriginTagLabel tag={entry.origin.tag} />}</li>)}</ol>
          )}
        </section>
        {model.variants.length > 1 ? (
          <section aria-labelledby="variants">
            <h2 id="variants">Setup variants</h2>
            <ul className="plain">{model.variants.map((v) => <li key={v.id}>{v.label}{v.cpuFamilies?.length ? <span className="muted"> {v.cpuFamilies.join(', ')}</span> : null}</li>)}</ul>
          </section>
        ) : null}
        <section aria-labelledby="languages">
          <h2 id="languages">Languages</h2>
          <p>{languages.length === 0 ? <span className="not-found">none found</span> : languages.map(languageLabel).join(', ')}</p>
        </section>
        <section aria-labelledby="themes">
          <h2 id="themes">Themes</h2>
          <p>{model.resources.themes.length === 0 ? <span className="not-found">none found</span> : model.resources.themes.map((t) => t.label).join(', ')}</p>
        </section>
        <PrivateData flow={flow} />
      </div>
    </div>
  );
}

function Confidence({ value }: { value: 'high' | 'medium' | 'low' }): ReactNode {
  return <span className={`confidence confidence-${value}`}>{value}</span>;
}

function IdentityLine({ row }: { row: IdentityRow }): ReactNode {
  const setOverride = useApp((s) => s.setOverride);
  const [editing, setEditing] = useState<string | null>(null);
  const save = (): void => { setOverride(row.id, editing); setEditing(null); };
  return (
    <tr className={row.overridden ? 'overridden' : undefined}>
      <th scope="row">{row.label}</th>
      <td>
        {editing !== null ? (
          <input autoFocus aria-label={row.label} value={editing} onChange={(e) => setEditing(e.target.value)}
            onKeyDown={(e) => { if (e.key === 'Enter') save(); if (e.key === 'Escape') setEditing(null); }} />
        ) : row.value === null ? <span className="not-found">not found</span> : <span className="value">{row.value}</span>}
        {row.overridden && editing === null ? <p className="override-note">Entered by you. The file says: {row.found ?? 'nothing'}</p> : null}
      </td>
      <td>{row.overridden ? <span className="muted">yours</span> : row.value === null ? null : <Confidence value={row.confidence} />}</td>
      <td className="source">{row.value === null && !row.overridden ? null : row.source}</td>
      <td className="row-actions">
        {editing !== null ? <><button type="button" className="quiet" onClick={save}>Save</button><button type="button" className="quiet" onClick={() => setEditing(null)}>Cancel</button></>
          : <button type="button" className="quiet" aria-label={`Change ${row.label}`} onClick={() => setEditing(row.value ?? '')}>Change</button>}
        {row.overridden && editing === null ? <button type="button" className="quiet" aria-label={`Undo ${row.label}`} onClick={() => setOverride(row.id, null)}>Undo</button> : null}
      </td>
    </tr>
  );
}

const PRIVATE_KINDS = { serial: 'Serial number', uuid: 'System UUID', mac: 'MAC address', 'windows-key': 'Windows product key', asset: 'Asset tag' } as const;

function PrivateData({ flow }: { flow: Extract<Flow, { step: 'report' }> }): ReactNode {
  const [shown, setShown] = useState(false);
  const { privateData } = flow.result;
  if (privateData.length === 0) {
    return flow.stored ? <section><h2>Private data</h2><p className="muted">Not kept with a stored analysis. Open the file again to look for it.</p></section> : null;
  }
  return (
    <section aria-labelledby="private" className="private" data-testid="private-data">
      <h2 id="private">Private data</h2>
      <p>{privateData.length === 1 ? 'One value' : `${privateData.length} values`} in this file can identify a computer. {privateData.length === 1 ? 'It is' : 'They are'} never exported or stored.</p>
      <dl>{privateData.map((p, i) => <div key={i}><dt title={p.label}>{PRIVATE_KINDS[p.kind]}</dt><dd>{shown ? p.value : 'hidden'}</dd></div>)}</dl>
      <button type="button" aria-pressed={shown} onClick={() => setShown(!shown)}>{shown ? 'Hide values' : 'Show values'}</button>
    </section>
  );
}

function InterfaceData({ model }: { model: FirmwareModel }): ReactNode {
  const { resources } = model;
  const count = (id: string): number => resources.pictures.filter((p) => p.packId === id).length;
  return (
    <div className="sheet">
      <section>
        <h2>Interface modules</h2>
        {model.interface.evidence.length === 0 ? <p className="not-found">none found</p> : (
          <table><thead><tr><th>Module</th><th>What it shows</th></tr></thead>
            <tbody>{model.interface.evidence.map((e, i) => <tr key={i}><td><code>{e.moduleGuid}</code></td><td>{e.note}</td></tr>)}</tbody></table>
        )}
      </section>
      <section>
        <h2>Picture packs</h2>
        {resources.packs.length === 0 ? <p className="not-found">none found</p> : (
          <table><thead><tr><th>Type</th><th className="num">Pictures in the pack</th><th className="num">Read</th><th>Module</th><th className="num">Offset</th></tr></thead>
            <tbody>{resources.packs.map((p) => <tr key={p.id}><td>{p.type}</td><td className="num">{p.count}</td><td className="num">{count(p.id)}</td><td><code>{p.origin.moduleGuid ?? ''}</code></td><td className="num"><code>{p.origin.offset === undefined ? '' : hex(p.origin.offset)}</code></td></tr>)}</tbody></table>
        )}
      </section>
      <section>
        <h2>Fonts</h2>
        {resources.fonts.length === 0 ? <p className="not-found">none found</p> : (
          <table><thead><tr><th>Font</th><th>Kind</th><th className="num">Height</th><th className="num">Size</th><th>Module</th></tr></thead>
            <tbody>{resources.fonts.map((f) => <tr key={f.id}><td>{[f.family, f.style].filter(Boolean).join(' ') || '(no name)'}</td><td>{f.kind}</td><td className="num">{f.pixelHeight ?? ''}</td><td className="num">{formatSize(f.bytes.byteLength)}</td><td><code>{f.origin.moduleGuid ?? ''}</code></td></tr>)}</tbody></table>
        )}
      </section>
      <section>
        <h2>Colours and geometry</h2>
        <p>{resources.colours.length.toLocaleString('en')} colour records, {resources.geometry.length.toLocaleString('en')} position records.</p>
      </section>
    </div>
  );
}

const SEVERITY = { error: 'Error', warn: 'Warning', info: 'Note' } as const;

function Warnings({ model }: { model: FirmwareModel }): ReactNode {
  const order = { error: 0, warn: 1, info: 2 };
  const all = useMemo(() => [...model.warnings].sort((a, b) => order[a.severity] - order[b.severity]), [model]);
  const shown = all.slice(0, 500);
  return (
    <div className="sheet">
      {all.length === 0 ? <p>No warnings.</p> : (
        <table>
          <thead><tr><th>Kind</th><th>Message</th><th>Code</th><th>Module</th></tr></thead>
          <tbody>{shown.map((w, i) => <tr key={i}><td><span className={`severity severity-${w.severity}`}>{SEVERITY[w.severity]}</span></td><td>{w.message}</td><td><code>{w.code}</code></td><td><code>{w.origin?.moduleGuid ?? ''}</code></td></tr>)}</tbody>
        </table>
      )}
      {all.length > shown.length ? <p className="muted">{all.length - shown.length} more are in the JSON export.</p> : null}
    </div>
  );
}
