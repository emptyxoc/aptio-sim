import { Component, lazy, Suspense, useEffect, useState, type ReactNode } from 'react';
import { useApp, useServices } from './context.ts';
import { ChoosePage, FailedPage, RejectedPage, WorkingPage } from './JobPages.tsx';
import { ReportPage } from './ReportPage.tsx';
import { AboutDialog, ErrorReportDialog, SettingsDialog } from './SettingsDialog.tsx';
import { StartPage } from './StartPage.tsx';

const SimulatorPage = lazy(() => import('./SimulatorPage.tsx'));

export function App(): ReactNode {
  const flow = useApp((s) => s.flow);
  const notice = useApp((s) => s.notice);
  const notify = useApp((s) => s.notify);
  const close = useApp((s) => s.close);
  const theme = useApp((s) => s.settings.theme);
  const [dialog, setDialog] = useState<'settings' | 'error-report' | 'about' | null>(null);
  const dragging = useFileDrop();
  const errorReport = (): void => setDialog('error-report');

  useEffect(() => {
    if (theme === 'system') delete document.documentElement.dataset.theme;
    else document.documentElement.dataset.theme = theme;
  }, [theme]);
  useEffect(() => { document.title = 'file' in flow ? `${flow.file.name} - aptio-sim` : 'aptio-sim'; }, [flow]);

  return (
    <>
      <div className="too-narrow" role="alert">
        <h1>A desktop browser is needed</h1>
        <p>This window is narrower than 1100 pixels. Make it wider, or open the app on a desktop computer.</p>
      </div>
      <div className={flow.step === 'simulator' ? 'app in-simulator' : 'app'}>
        <header className="bar">
          <button type="button" className="wordmark" onClick={close} title="Open another file">aptio-sim</button>
          {'file' in flow ? <span className="bar-file">{flow.file.name}</span> : null}
          <span className="spacer" />
          <OfflineLabel />
          {flow.step !== 'start' ? <button type="button" className="quiet" onClick={close}>Open another file</button> : null}
          <button type="button" className="quiet" data-testid="settings" onClick={() => setDialog('settings')}>Settings and data</button>
        </header>
        {notice ? <p className="notice" role="status">{notice} <button type="button" className="quiet" onClick={() => notify(null)}>OK</button></p> : null}
        <Boundary key={flow.step} onReport={errorReport}>
          {flow.step === 'start' ? <StartPage dragging={dragging} onAbout={() => setDialog('about')} /> : null}
          {flow.step === 'working' ? <WorkingPage flow={flow} /> : null}
          {flow.step === 'choose' ? <ChoosePage flow={flow} /> : null}
          {flow.step === 'rejected' ? <RejectedPage flow={flow} /> : null}
          {flow.step === 'failed' ? <FailedPage flow={flow} onErrorReport={errorReport} /> : null}
          {flow.step === 'report' ? <ReportPage flow={flow} /> : null}
          {flow.step === 'simulator' ? <Suspense fallback={<main className="simulator"><p className="sim-loading" role="status">Starting the simulator</p></main>}><SimulatorPage flow={flow} /></Suspense> : null}
        </Boundary>
      </div>
      {dialog === 'settings' ? <SettingsDialog onClose={() => setDialog((d) => (d === 'settings' ? null : d))} onErrorReport={errorReport} onAbout={() => setDialog('about')} /> : null}
      {dialog === 'about' ? <AboutDialog onClose={() => setDialog(null)} /> : null}
      {dialog === 'error-report' ? <ErrorReportDialog onClose={() => setDialog(null)} /> : null}
    </>
  );
}

function OfflineLabel(): ReactNode {
  const offline = useApp((s) => s.offline);
  if (offline === 'ready') return <span className="offline" data-testid="offline-ready" title="The complete app is stored in this browser">Works offline</span>;
  if (offline === 'preparing') return <span className="offline muted">Preparing for offline use</span>;
  if (offline === 'failed') return <span className="offline muted" data-testid="offline-failed" title="This browser did not store the app. Everything else works while the address can be reached.">Not stored for offline use</span>;
  return null;
}

/** Files can be dropped anywhere in the window. */
function useFileDrop(): boolean {
  const openFile = useApp((s) => s.openFile);
  const [dragging, setDragging] = useState(false);
  useEffect(() => {
    const hasFile = (e: DragEvent): boolean => e.dataTransfer?.types.includes('Files') ?? false;
    const over = (e: DragEvent): void => { if (hasFile(e)) { e.preventDefault(); setDragging(true); } };
    const leave = (e: DragEvent): void => { if (e.relatedTarget === null) setDragging(false); };
    const drop = (e: DragEvent): void => {
      if (!hasFile(e)) return;
      e.preventDefault();
      setDragging(false);
      const file = e.dataTransfer?.files[0];
      if (file) openFile(file);
    };
    window.addEventListener('dragover', over);
    window.addEventListener('dragleave', leave);
    window.addEventListener('drop', drop);
    return () => {
      window.removeEventListener('dragover', over);
      window.removeEventListener('dragleave', leave);
      window.removeEventListener('drop', drop);
    };
  }, [openFile]);
  return dragging;
}

/** A fault in one page must not take the app down. */
class Boundary extends Component<{ children: ReactNode; onReport(): void }, { message: string | null }> {
  override state = { message: null as string | null };
  static getDerivedStateFromError(error: unknown): { message: string } {
    return { message: error instanceof Error ? error.message : String(error) };
  }
  override render(): ReactNode {
    if (this.state.message === null) return this.props.children;
    return <Fault message={this.state.message} onReport={this.props.onReport} retry={() => this.setState({ message: null })} />;
  }
}

function Fault({ message, onReport, retry }: { message: string; onReport(): void; retry(): void }): ReactNode {
  const { store } = useServices();
  useEffect(() => { store.getState().logFault('page', message); }, [store, message]);
  return (
    <main className="page narrow">
      <div role="alert" data-testid="page-error"><h1>This page failed</h1><p>{message}</p></div>
      <div className="actions">
        <button type="button" className="primary" onClick={() => { store.getState().close(); retry(); }}>Open another file</button>
        <button type="button" onClick={retry}>Try again</button>
        <button type="button" onClick={onReport}>Error report</button>
      </div>
    </main>
  );
}
