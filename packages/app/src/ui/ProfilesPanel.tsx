import type { Profile, ProfileImportReport } from '@aptio/contracts';
import { useCallback, useEffect, useRef, useState, type ReactNode } from 'react';
import { safeFileName, saveFile } from '../report/export.ts';
import type { Simulation } from '../sim/simulation.ts';
import type { StoredProfile } from '../storage/storage.ts';
import { formatDate } from './common.tsx';
import { useApp, useServices } from './context.ts';

const MAX_PROFILE_BYTES = 16 * 1024 * 1024;

/** Checks the outer shape. The engine checks every value again when it applies them. */
export function parseProfile(text: string): Profile | null {
  try {
    const p = JSON.parse(text) as Partial<Profile> | null;
    if (!p || p.format !== 'aptio-sim-profile' || p.version !== 1 || typeof p.name !== 'string' || !Array.isArray(p.values)) return null;
    if (!p.values.every((v) => v && typeof v === 'object' && typeof v.prompt === 'string' && typeof v.formSetGuid === 'string')) return null;
    return p as Profile;
  } catch {
    return null;
  }
}

export function ProfilesPanel({ simulation }: { simulation: Simulation }): ReactNode {
  const { storage } = useServices();
  const logFault = useApp((s) => s.logFault);
  const { sha256 } = simulation.model;
  const [profiles, setProfiles] = useState<StoredProfile[]>([]);
  const [name, setName] = useState('');
  const [message, setMessage] = useState<string | null>(null);
  const [report, setReport] = useState<ProfileImportReport | null>(null);
  const input = useRef<HTMLInputElement>(null);
  const reload = useCallback(() => { void storage.profiles(sha256).then(setProfiles, () => setMessage('The stored profiles could not be read.')); }, [storage, sha256]);
  useEffect(reload, [reload]);

  const load = (profile: Profile): void => {
    try {
      const result = simulation.session.importProfile(profile);
      setReport(result);
      setMessage(`"${profile.name}": ${result.applied} settings loaded. They are not saved until you save in the BIOS.`);
    } catch (e) {
      logFault('profile-import', e instanceof Error ? e.message : String(e));
      setMessage('The profile could not be loaded.');
    }
  };
  const save = async (): Promise<void> => {
    const wanted = name.trim();
    if (!wanted) { setMessage('Give the profile a name.'); return; }
    try {
      await storage.saveProfile(sha256, simulation.exportProfile(wanted), Date.now());
      setName('');
      setReport(null);
      setMessage(`"${wanted}" was saved.`);
      reload();
    } catch (e) {
      logFault('profile-save', e instanceof Error ? e.message : String(e));
      setMessage('The profile could not be saved.');
    }
  };

  return (
    <div className="profiles">
      <form onSubmit={(e) => { e.preventDefault(); void save(); }} className="field-row end">
        <div className="field">
          <label htmlFor="profile-name">Save the current settings as</label>
          <input id="profile-name" data-testid="profile-name" value={name} maxLength={80} onChange={(e) => setName(e.target.value)} />
        </div>
        <button type="submit" data-testid="profile-save">Save</button>
      </form>
      {message ? <p role="status" className="message">{message}</p> : null}
      {report && report.unmatched.length > 0 ? (
        <details open className="unmatched"><summary>{report.unmatched.length} settings do not fit this BIOS</summary>
          <ul className="plain">{report.unmatched.slice(0, 200).map((u, i) => <li key={i}>{u.prompt}<span className="muted"> {u.reason}</span></li>)}</ul></details>
      ) : null}
      {profiles.length === 0 ? <p className="muted">No profiles for this BIOS file yet.</p> : (
        <ul className="profile-list">
          {profiles.map((p) => (
            <li key={p.id} data-testid="profile-item">
              <div><span className="profile-title">{p.name}</span><span className="muted">{formatDate(p.savedAt)}</span></div>
              <div className="profile-actions">
                <button type="button" onClick={() => load(p.profile)}>Load</button>
                <button type="button" className="quiet" onClick={() => saveFile(`${safeFileName(p.name)}.aptio-profile.json`, JSON.stringify(p.profile, null, 1))}>Export</button>
                <button type="button" className="quiet" aria-label={`Delete ${p.name}`} onClick={() => void storage.removeProfile(p.id).then(reload)}>Delete</button>
              </div>
            </li>
          ))}
        </ul>
      )}
      <input ref={input} type="file" accept=".json" className="visually-hidden" tabIndex={-1} aria-label="Profile file" onChange={(e) => {
        const file = e.target.files?.[0];
        e.target.value = '';
        if (!file) return;
        if (file.size > MAX_PROFILE_BYTES) { setMessage('This file is too large for a profile.'); return; }
        void file.text().then((text) => {
          const profile = parseProfile(text);
          if (profile) load(profile); else { setReport(null); setMessage('This file is not a profile of this app.'); }
        });
      }} />
      <button type="button" onClick={() => input.current?.click()}>Import from a file</button>
    </div>
  );
}
