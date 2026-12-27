import { DEFAULT_LIMITS } from '@aptio/contracts';
import { useRef, type ReactNode } from 'react';
import { formatDate, formatSize } from './common.tsx';
import { useApp } from './context.ts';

export function StartPage({ dragging, onAbout }: { dragging: boolean; onAbout(): void }): ReactNode {
  const input = useRef<HTMLInputElement>(null);
  const openFile = useApp((s) => s.openFile);
  const recent = useApp((s) => s.recent);
  const openRecent = useApp((s) => s.openRecent);
  const removeRecent = useApp((s) => s.removeRecent);
  const storeModels = useApp((s) => s.settings.storeModels);
  return (
    <main className="page start">
      <section className="start-open" aria-labelledby="open-title">
        <h1 id="open-title">Open a BIOS file</h1>
        <p className="lead">Shows the setup utility of the board it was made for, with that board's own menus, texts and pictures. Works with AMI Aptio IV and Aptio V.</p>
        <div className={dragging ? 'drop dragging' : 'drop'}>
          <input ref={input} data-testid="file-input" type="file" className="visually-hidden" tabIndex={-1} aria-label="BIOS file"
            onChange={(e) => {
              const file = e.target.files?.[0];
              e.target.value = '';
              if (file) openFile(file);
            }} />
          <button type="button" className="primary" onClick={() => input.current?.click()}>Choose file</button>
          <span>{dragging ? 'Release to open the file' : 'or drop it anywhere in this window'}</span>
        </div>
        <dl className="facts">
          <dt>Files</dt>
          <dd>The vendor's download as it is, including ZIP, or a dump of the flash chip. The extension does not matter. Up to {formatSize(DEFAULT_LIMITS.maxInputBytes)}.</dd>
          <dt>Privacy</dt>
          <dd>The file is read inside this browser. It is not uploaded, and the app makes no other connections.</dd>
          <dt>Your file</dt>
          <dd>It is only read, never changed. The app cannot write or flash a BIOS.</dd>
        </dl>
      </section>
      <section className="start-recent" aria-labelledby="recent-title">
        <h2 id="recent-title">Opened before</h2>
        {recent.length === 0
          ? <p className="muted">{storeModels ? 'Nothing yet. After you open a file, its analysis is kept in this browser and listed here. The file itself is not kept.' : 'The list is switched off in the settings.'}</p>
          : (
            <ul className="recent">
              {recent.map((r) => (
                <li key={r.sha256}>
                  <button type="button" className="recent-open" onClick={() => void openRecent(r.sha256)}>
                    <span className="recent-board">{r.board ?? 'Board not found'}</span>
                    <span className="recent-version">{r.biosVersion ?? ''}</span>
                    <span className="recent-file">{r.fileName}, {formatSize(r.size)}, {formatDate(r.openedAt)}</span>
                  </button>
                  <button type="button" className="quiet" aria-label={`Remove ${r.fileName}`} onClick={() => void removeRecent(r.sha256)}>Remove</button>
                </li>
              ))}
            </ul>
          )}
      </section>
      <footer className="start-foot">Unofficial project. Not connected to AMI or any board vendor. Names belong to their owners. <button type="button" className="quiet" data-testid="about" onClick={onAbout}>About and licences</button> <a href="https://github.com/emptyxoc/aptio-sim" target="_blank" rel="noreferrer" data-testid="github">Source code on GitHub</a></footer>
    </main>
  );
}
