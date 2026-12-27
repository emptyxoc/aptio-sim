import type { OriginTag } from '@aptio/contracts';
import { useEffect, useId, useRef, useState, type KeyboardEvent, type ReactNode } from 'react';
import { FIDELITY, type ShownFidelity } from '../report/fidelity.ts';

/** Fixed-height rows, so only the lines on screen exist. */
export function VirtualList({ count, rowHeight, render, scrollTo, className, ...rest }: {
  count: number; rowHeight: number; render(index: number, top: number): ReactNode; scrollTo?: number | null; className?: string;
  role?: string; 'aria-label'?: string; 'aria-activedescendant'?: string; tabIndex?: number; onKeyDown?(e: KeyboardEvent<HTMLDivElement>): void;
}): ReactNode {
  const box = useRef<HTMLDivElement>(null);
  const [view, setView] = useState({ top: 0, height: 600 });
  useEffect(() => {
    const el = box.current;
    if (!el) return;
    const update = (): void => setView({ top: el.scrollTop, height: el.clientHeight });
    update();
    const observer = new ResizeObserver(update);
    observer.observe(el);
    return () => observer.disconnect();
  }, []);
  useEffect(() => {
    const el = box.current;
    if (!el || scrollTo === null || scrollTo === undefined || scrollTo < 0) return;
    const top = scrollTo * rowHeight;
    if (top < el.scrollTop) el.scrollTop = top;
    else if (top + rowHeight > el.scrollTop + el.clientHeight) el.scrollTop = top + rowHeight - el.clientHeight;
  }, [scrollTo, rowHeight]);
  const first = Math.max(0, Math.floor(view.top / rowHeight) - 8);
  const last = Math.min(count, Math.ceil((view.top + view.height) / rowHeight) + 8);
  const rows: ReactNode[] = [];
  for (let i = first; i < last; i++) rows.push(render(i, i * rowHeight));
  return (
    <div {...rest} ref={box} className={`virtual ${className ?? ''}`} onScroll={(e) => setView({ top: e.currentTarget.scrollTop, height: e.currentTarget.clientHeight })}>
      <div className="virtual-space" style={{ height: count * rowHeight }}>{rows}</div>
    </div>
  );
}

export function Switch({ label, checked, onChange, hint }: { label: string; checked: boolean; onChange(value: boolean): void; hint?: string }): ReactNode {
  const id = useId();
  return (
    <div className="switch">
      <input id={id} type="checkbox" role="switch" checked={checked} onChange={(e) => onChange(e.target.checked)} aria-describedby={hint ? `${id}-hint` : undefined} />
      <label htmlFor={id}>{label}</label>
      {hint ? <p id={`${id}-hint`} className="hint">{hint}</p> : null}
    </div>
  );
}

export function Dialog({ title, onClose, children, wide }: { title: string; onClose(): void; children: ReactNode; wide?: boolean }): ReactNode {
  const ref = useRef<HTMLDialogElement>(null);
  const id = useId();
  useEffect(() => { ref.current?.showModal(); }, []);
  return (
    <dialog ref={ref} className={wide ? 'dialog wide' : 'dialog'} aria-labelledby={id} onClose={onClose}
      onPointerDown={(e) => { if (e.target === e.currentTarget) e.currentTarget.close(); }}>
      <div className="dialog-inner">
        <header>
          <h2 id={id}>{title}</h2>
          <button type="button" className="quiet" onClick={() => ref.current?.close()}>Close</button>
        </header>
        {children}
      </div>
    </dialog>
  );
}

/** Text that is saved on Enter or when the field is left. `onCommit` returns a problem or null. */
export function TextField({ label, value, onCommit, unit, width, inputMode, list }: {
  label: string; value: string; onCommit(value: string): string | null; unit?: string; width?: number; inputMode?: 'decimal' | 'numeric'; list?: string;
}): ReactNode {
  const id = useId();
  const [draft, setDraft] = useState<string | null>(null);
  const [problem, setProblem] = useState<string | null>(null);
  const commit = (): void => {
    if (draft === null) return;
    if (draft === value) { setDraft(null); setProblem(null); return; }
    const error = onCommit(draft);
    setProblem(error);
    if (error === null) setDraft(null);
  };
  return (
    <div className="field">
      <label htmlFor={id}>{label}</label>
      <span className="field-input">
        <input id={id} type="text" inputMode={inputMode} list={list} value={draft ?? value} style={width ? { width } : undefined}
          aria-invalid={problem !== null} aria-describedby={problem ? `${id}-problem` : undefined}
          onChange={(e) => setDraft(e.target.value)} onBlur={commit}
          onKeyDown={(e) => {
            if (e.key === 'Enter') commit();
            if (e.key === 'Escape') { setDraft(null); setProblem(null); }
          }} />
        {unit ? <span className="unit">{unit}</span> : null}
      </span>
      {problem ? <p id={`${id}-problem`} className="problem" role="alert">{problem}</p> : null}
    </div>
  );
}

export function NumberField({ value, onCommit, digits, ...rest }: {
  label: string; value: number; onCommit(value: number): string | null; unit?: string; width?: number; digits?: number;
}): ReactNode {
  return (
    <TextField {...rest} inputMode="decimal" value={digits === undefined ? String(value) : value.toFixed(digits)} width={rest.width ?? 88}
      onCommit={(text) => {
        const number = Number(text.trim().replace(',', '.'));
        return text.trim() === '' || !Number.isFinite(number) ? 'Enter a number.' : onCommit(number);
      }} />
  );
}

export function SelectField<T extends string | number>({ label, value, options, onChange, hideLabel }: {
  label: string; value: T; options: { value: T; label: string }[]; onChange(value: T): void; hideLabel?: boolean;
}): ReactNode {
  const id = useId();
  return (
    <div className="field">
      <label htmlFor={id} className={hideLabel ? 'visually-hidden' : undefined}>{label}</label>
      <select id={id} value={String(value)} onChange={(e) => { const o = options.find((x) => String(x.value) === e.target.value); if (o) onChange(o.value); }}>
        {options.map((o) => <option key={String(o.value)} value={String(o.value)}>{o.label}</option>)}
      </select>
    </div>
  );
}

export function FidelityLabel({ fidelity }: { fidelity: ShownFidelity }): ReactNode {
  return <span className={`fidelity fidelity-${fidelity}`} title={FIDELITY[fidelity].meaning}>{FIDELITY[fidelity].label}</span>;
}

export const ORIGINS: Record<OriginTag, { label: string; meaning: string }> = {
  extracted: { label: 'Extracted', meaning: 'Read directly from the firmware' },
  measured: { label: 'Measured', meaning: 'Taken from captures of a real board' },
  inferred: { label: 'Inferred', meaning: 'Derived from firmware data by a rule' },
  simulated: { label: 'Simulated', meaning: 'Produced by the virtual hardware' },
};

export function OriginTagLabel({ tag }: { tag: OriginTag }): ReactNode {
  return <span className={`origin origin-${tag}`} title={ORIGINS[tag].meaning}>{ORIGINS[tag].label}</span>;
}

export const formatSize = (bytes: number): string =>
  bytes >= 1024 * 1024 ? `${(bytes / 1024 / 1024).toLocaleString('en', { maximumFractionDigits: 1 })} MB` : `${Math.ceil(bytes / 1024).toLocaleString('en')} KB`;

export const formatDate = (ms: number): string => new Date(ms).toLocaleString('en-GB', { dateStyle: 'medium', timeStyle: 'short' });
