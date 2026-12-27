import { useEffect, useMemo, useState, type ReactNode } from 'react';
import { errorReportJson, saveFile } from '../report/export.ts';
import { Dialog, SelectField, Switch } from './common.tsx';
import { useApp, useServices } from './context.ts';

export function SettingsDialog({ onClose, onErrorReport, onAbout }: { onClose(): void; onErrorReport(): void; onAbout(): void }): ReactNode {
  const { storage, version } = useServices();
  const settings = useApp((s) => s.settings);
  const update = useApp((s) => s.updateSettings);
  const deleteEverything = useApp((s) => s.deleteEverything);
  const [confirm, setConfirm] = useState(false);
  return (
    <Dialog title="Settings and data" onClose={onClose}>
      <section>
        <h3>Appearance</h3>
        <SelectField label="Colours" value={settings.theme} options={[{ value: 'system', label: 'As the system' }, { value: 'dark', label: 'Dark' }, { value: 'light', label: 'Light' }]} onChange={(theme) => update({ theme })} />
        <Switch label="Show the key bar below the BIOS picture" checked={settings.keyBar} onChange={(keyBar) => update({ keyBar })} />
      </section>
      <section>
        <h3>Stored in this browser</h3>
        {storage.persistent ? null : <p className="problem">This window does not allow storage. Everything is lost when it is closed.</p>}
        <Switch label="Keep the analysis of opened files" checked={settings.storeModels} onChange={(storeModels) => update({ storeModels })}
          hint="Includes menus, texts and pictures from the file. Lets you open a board again without the file." />
        <Switch label="Keep the firmware file as well" checked={settings.storeFirmware} onChange={(storeFirmware) => update({ storeFirmware })}
          hint="Off by default. A dump of a used board can hold serial numbers." />
        <p className="hint">Saved BIOS settings, profiles and your hardware are always kept here. Nothing is sent anywhere.</p>
        <div className="actions">
          {confirm ? (
            <>
              <span>Delete all files, settings and profiles?</span>
              <button type="button" className="danger" data-testid="delete-all-confirm" autoFocus onClick={() => { void deleteEverything().then(onClose); }}>Delete</button>
              <button type="button" onClick={() => setConfirm(false)}>Keep</button>
            </>
          ) : <button type="button" className="danger" data-testid="delete-all" onClick={() => setConfirm(true)}>Delete everything</button>}
        </div>
      </section>
      <section>
        <h3>Help</h3>
        <p>If something fails, save an error report and send it yourself. It holds no serial numbers and no firmware content.</p>
        <div className="actions">
          <button type="button" onClick={onErrorReport}>Error report</button>
          <button type="button" onClick={onAbout}>About and licences</button>
        </div>
        <p className="hint">Version {version}</p>
      </section>
    </Dialog>
  );
}

/** The notices are a file of the build, so the service worker keeps them for offline use. */
export function AboutDialog({ onClose }: { onClose(): void }): ReactNode {
  const { version } = useServices();
  const [notices, setNotices] = useState<string | null>(null);
  useEffect(() => {
    fetch('./licences.txt')
      .then((r) => (r.ok ? r.text() : Promise.reject(new Error(String(r.status)))))
      .then(setNotices, () => setNotices('The licences could not be loaded. They are in the file licences.txt of this app.'));
  }, []);
  return (
    <Dialog title="About and licences" onClose={onClose} wide>
      <p>aptio-sim {version} opens an AMI Aptio firmware file and shows the setup utility inside it. The file stays on this computer.</p>
      <p>Unofficial project, not connected to AMI or any board vendor. The app itself contains no vendor pictures, fonts or firmware.</p>
      <pre className="report-text" data-testid="licences" tabIndex={0}>{notices ?? 'Loading'}</pre>
    </Dialog>
  );
}

export function ErrorReportDialog({ onClose }: { onClose(): void }): ReactNode {
  const { store, storage, version } = useServices();
  const text = useMemo(() => {
    const { flow, faults } = store.getState();
    return errorReportJson(flow, faults, { version, now: new Date() }, { userAgent: navigator.userAgent, screen: `${innerWidth}x${innerHeight} @${devicePixelRatio}`, storage: storage.persistent });
  }, [store, storage, version]);
  return (
    <Dialog title="Error report" onClose={onClose} wide>
      <p>This is the complete report. It is only saved as a file on this computer.</p>
      <pre className="report-text" tabIndex={0}>{text}</pre>
      <div className="actions"><button type="button" className="primary" onClick={() => saveFile('aptio-sim-error-report.json', text)}>Save as file</button></div>
    </Dialog>
  );
}
