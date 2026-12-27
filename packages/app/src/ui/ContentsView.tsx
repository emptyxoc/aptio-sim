import type { AnalysisResult, Form, FormItem, FormSet, Origin } from '@aptio/contracts';
import { useDeferredValue, useMemo, useState, type KeyboardEvent, type ReactNode } from 'react';
import { buildContents, entryDetails, hex, textOf, visibleRows, type TreeEntry } from '../report/contents.ts';
import { OriginTagLabel, VirtualList } from './common.tsx';

const ROW = 24;

export function ContentsView({ result, language }: { result: AnalysisResult; language: string }): ReactNode {
  const entries = useMemo(() => buildContents(result, language), [result, language]);
  const [open, setOpen] = useState<ReadonlySet<number>>(() => new Set([0]));
  const [filter, setFilter] = useState('');
  const [selected, setSelected] = useState(0);
  const search = useDeferredValue(filter);
  const rows = useMemo(() => visibleRows(entries, open, search), [entries, open, search]);
  const position = rows.indexOf(selected);
  const filtering = search.trim() !== '';

  const toggle = (index: number, value = !open.has(index)): void => {
    const next = new Set(open);
    if (value) next.add(index); else next.delete(index);
    setOpen(next);
  };
  const onKey = (e: KeyboardEvent): void => {
    const entry = entries[selected];
    const move = (to: number): void => { const row = rows[Math.max(0, Math.min(rows.length - 1, to))]; if (row !== undefined) setSelected(row); };
    switch (e.key) {
      case 'ArrowDown': move(position + 1); break;
      case 'ArrowUp': move(position - 1); break;
      case 'PageDown': move(position + 20); break;
      case 'PageUp': move(position - 20); break;
      case 'Home': move(0); break;
      case 'End': move(rows.length - 1); break;
      case 'ArrowRight': if (entry && entry.children.length > 0) { if (open.has(selected) || filtering) move(position + 1); else toggle(selected, true); } break;
      case 'ArrowLeft': if (entry && open.has(selected) && entry.children.length > 0 && !filtering) toggle(selected, false); else if (entry && entry.parent >= 0) setSelected(entry.parent); break;
      case 'Enter': case ' ': if (entry && entry.children.length > 0) toggle(selected); break;
      default: return;
    }
    e.preventDefault();
  };

  return (
    <div className="contents">
      <div className="contents-tree">
        <div className="contents-search">
          <label htmlFor="contents-filter">Find</label>
          <input id="contents-filter" type="search" value={filter} onChange={(e) => setFilter(e.target.value)} placeholder="Name, GUID or offset" spellCheck={false} />
          <span className="muted" role="status">{filtering ? `${rows.length.toLocaleString('en')} lines` : ''}</span>
        </div>
        <div className="tree-head" aria-hidden="true"><span>Name</span><span>Type</span><span>Offset</span></div>
        <VirtualList count={rows.length} rowHeight={ROW} scrollTo={position} className="tree" role="tree" aria-label="Firmware contents" tabIndex={0}
          aria-activedescendant={position >= 0 ? `tree-${selected}` : undefined} onKeyDown={onKey}
          render={(i, top) => {
            const index = rows[i]!;
            const e = entries[index]!;
            const parent = e.children.length > 0;
            const expanded = parent && (filtering || open.has(index));
            return (
              <div key={index} id={`tree-${index}`} role="treeitem" aria-level={e.depth + 1} aria-expanded={parent ? expanded : undefined} aria-selected={index === selected}
                className={`tree-row kind-${e.kind}`} style={{ top, height: ROW }}
                onClick={() => { setSelected(index); if (parent && index === selected) toggle(index); }} onDoubleClick={() => { if (parent && index !== selected) toggle(index); }}>
                <span className="tree-name" style={{ paddingLeft: 8 + Math.min(e.depth, 14) * 16 }}>
                  <button type="button" tabIndex={-1} className={parent ? (expanded ? 'twist open' : 'twist') : 'twist leaf'} aria-hidden="true"
                    onClick={(ev) => { ev.stopPropagation(); setSelected(index); if (parent) toggle(index); }} />
                  <span className="tree-label">{e.label}</span>
                </span>
                <span className="tree-type">{e.type}</span>
                <span className="tree-offset">{e.offset !== null ? hex(e.offset) : e.offsetBase === 'compressed' ? 'compressed' : ''}</span>
              </div>
            );
          }} />
        {filtering && rows.length === 0 ? <p className="tree-empty muted">Nothing matches "{search}".</p> : null}
      </div>
      <Details entry={entries[selected]} entries={entries} result={result} language={language} />
    </div>
  );
}

function Details({ entry, entries, result, language }: { entry: TreeEntry | undefined; entries: TreeEntry[]; result: AnalysisResult; language: string }): ReactNode {
  if (!entry) return null;
  const { model } = result;
  const rows: [string, ReactNode][] = entryDetails(entry);
  if (entry.kind === 'formset') {
    const fs = entry.source as FormSet;
    rows.push(['Module', fs.moduleId], ['Forms', String(fs.forms.length)],
      ['Text table', fs.stringTableId ? `${fs.stringTableId}, ${Math.round(fs.stringScore * 100)} % of the texts found` : 'not found']);
    if (fs.variantId) rows.push(['Variant', model.variants.find((v) => v.id === fs.variantId)?.label ?? fs.variantId]);
  }
  if (entry.kind === 'item') {
    const form = entries[entry.parent]!;
    const fs = entries[form.parent]!.source as FormSet;
    rows.push(...itemDetails(entry.source as FormItem, fs, form.source as Form, result, language));
  }
  const origin = (entry.source as { origin?: Origin } | null)?.origin;
  return (
    <aside className="details" aria-label="Details">
      <h3>{entry.label}</h3>
      {origin ? <p><OriginTagLabel tag={origin.tag} />{origin.rule ? <span className="muted"> {origin.rule}</span> : null}</p> : null}
      <dl>{rows.map(([k, v], i) => <div key={`${k}-${i}`}><dt>{k}</dt><dd>{v}</dd></div>)}</dl>
    </aside>
  );
}

function itemDetails(item: FormItem, fs: FormSet, form: Form, { model }: AnalysisResult, language: string): [string, ReactNode][] {
  const text = (id: number): string => textOf(model, fs, id, language);
  const rows: [string, ReactNode][] = [];
  const help = text(item.helpId);
  if (help) rows.push(['Help', help]);
  rows.push(['Form', `${text(form.titleId) || '(no title)'} ${hex(form.formId)}`]);
  const { access, suppressIf, grayOutIf, disableIf } = item.visibility;
  rows.push(['Access level', access ? `${hex(access.raw)}, ${access.shown ? 'shown' : 'hidden'} on the board` : 'unknown, no AMI record']);
  const conditions = [[suppressIf.length, 'can hide it'], [grayOutIf.length, 'can lock it'], [disableIf.length, 'can disable it']] as const;
  const used = conditions.filter(([n]) => n > 0).map(([n, what]) => `${n} ${what}`);
  if (used.length > 0) rows.push(['Conditions', used.join(', ')]);
  if (item.kind === 'subtitle') return rows;
  if (item.kind === 'text') { rows.push(['Right column', text(item.textId) || '(empty)']); return rows; }
  if (item.storage) {
    const store = model.varStores.find((v) => v.id === item.storage!.varStoreId);
    const bits = item.storage.bitWidth ? `, bits ${item.storage.bitOffset}..${item.storage.bitOffset! + item.storage.bitWidth - 1}` : '';
    rows.push(['Stored in', `${store?.name ?? item.storage.varStoreId}, offset ${hex(item.storage.offset)}, ${item.storage.width} byte${item.storage.width === 1 ? '' : 's'}${bits}`]);
  }
  if (item.range) rows.push(['Range', `${item.range.min} to ${item.range.max}, step ${item.range.step}`]);
  if (item.options) {
    rows.push(['Options', <ul key="o" className="option-list">{item.options.slice(0, 200).map((o, i) => <li key={i}><code>{typeof o.value === 'number' ? hex(o.value) : String(o.value)}</code> {text(o.textId) || '(no text)'}{o.suppressIf.length > 0 ? <span className="muted"> conditional</span> : null}</li>)}</ul>]);
  }
  const { defaults } = item;
  if (defaults.standard !== undefined) rows.push(['Default', `${String(defaults.standard)} (${defaults.source})`]);
  if (defaults.failsafe !== undefined) rows.push(['Failsafe', String(defaults.failsafe)]);
  if (item.target) rows.push(['Opens', `form ${hex(item.target.formId)}${item.target.formSetGuid ? ` in ${item.target.formSetGuid}` : ''}`]);
  return rows;
}
