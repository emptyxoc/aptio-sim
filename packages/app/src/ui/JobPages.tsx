import { DEFAULT_LIMITS } from '@aptio/contracts';
import { useEffect, useState, type ReactNode } from 'react';
import { WORK_STAGES, type Flow } from '../state/flow.ts';
import { formatSize } from './common.tsx';
import { useApp } from './context.ts';

export function WorkingPage({ flow }: { flow: Extract<Flow, { step: 'working' }> }): ReactNode {
  const close = useApp((s) => s.close);
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    const timer = setInterval(() => setNow(Date.now()), 250);
    return () => clearInterval(timer);
  }, []);
  const seconds = Math.max(0, Math.floor((now - flow.startedAt) / 1000));
  const current = WORK_STAGES.findIndex((s) => s.id === flow.stage);
  return (
    <main className="page narrow">
      <h1>Reading {flow.file.name}</h1>
      <p className="muted">{formatSize(flow.file.size)}. {seconds} s, stops after {DEFAULT_LIMITS.maxMillis / 1000} s.</p>
      <ol className="stages" aria-label="Progress">
        {WORK_STAGES.map((stage, i) => {
          const state = i < current ? 'done' : i === current ? 'active' : 'waiting';
          return (
            <li key={stage.id} className={state} aria-current={state === 'active' ? 'step' : undefined}>
              <span>{stage.label}</span>
              {state === 'active' && flow.detail ? <span className="muted">{flow.detail}</span> : null}
              {state === 'done' ? <span className="visually-hidden">done</span> : null}
            </li>
          );
        })}
      </ol>
      <p className="visually-hidden" role="status">{WORK_STAGES[current]?.label}</p>
      <div className="actions"><button type="button" onClick={close}>Cancel</button></div>
    </main>
  );
}

export function ChoosePage({ flow }: { flow: Extract<Flow, { step: 'choose' }> }): ReactNode {
  const choose = useApp((s) => s.chooseEntry);
  const close = useApp((s) => s.close);
  return (
    <main className="page narrow">
      <h1>Which BIOS should be opened?</h1>
      <p className="muted">{flow.file.name} holds {flow.candidates.length} files that can be a BIOS.</p>
      <ul className="choices">
        {flow.candidates.map((c) => (
          <li key={c.path}>
            <button type="button" data-testid="zip-choice" onClick={() => choose(c.path)}>
              <span className="choice-name">{c.path}</span>
              <span className="muted">{formatSize(c.size)}</span>
            </button>
          </li>
        ))}
      </ul>
      <div className="actions"><button type="button" onClick={close}>Cancel</button></div>
    </main>
  );
}

export function RejectedPage({ flow }: { flow: Extract<Flow, { step: 'rejected' }> }): ReactNode {
  const close = useApp((s) => s.close);
  return (
    <main className="page narrow">
      <div data-testid="reject" role="alert">
        <h1>{flow.title}</h1>
        <p>{flow.explanation}</p>
      </div>
      <dl className="facts">
        <dt>File</dt><dd>{flow.file.name}, {formatSize(flow.file.size)}</dd>
        <dt>What works</dt><dd>Firmware for boards with AMI Aptio IV or Aptio V, as CAP, ROM, BIN or ZIP download, or as a dump of the flash chip.</dd>
      </dl>
      <div className="actions"><button type="button" className="primary" onClick={close}>Open another file</button></div>
    </main>
  );
}

export function FailedPage({ flow, onErrorReport }: { flow: Extract<Flow, { step: 'failed' }>; onErrorReport(): void }): ReactNode {
  const close = useApp((s) => s.close);
  return (
    <main className="page narrow">
      <div data-testid="analysis-error" role="alert">
        <h1>{flow.code === 'timeout' ? 'The analysis took too long' : 'The analysis failed'}</h1>
        <p>{flow.message}</p>
      </div>
      <dl className="facts">
        <dt>File</dt><dd>{flow.file.name}, {formatSize(flow.file.size)}</dd>
        <dt>Code</dt><dd><code>{flow.code}</code></dd>
      </dl>
      <div className="actions">
        <button type="button" className="primary" onClick={close}>Open another file</button>
        <button type="button" onClick={onErrorReport}>Error report</button>
      </div>
    </main>
  );
}
