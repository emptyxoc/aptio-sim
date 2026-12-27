/**
 * Development only, never part of a build (see main.tsx and the test "production build").
 * `/?dev-image=<id>` opens a file of LOCAL_IMAGES through the normal flow, `&launch=1` starts the
 * simulator afterwards, `/?dev-demo=1` opens the form engine's made-up demo model.
 */
import type { AnalysisResult } from '@aptio/contracts';
import { buildDemoModel } from '@aptio/form-engine';
import type { StoreApi } from 'zustand/vanilla';
import type { AppState } from '../state/app-store.ts';

export async function openFromAddress(store: StoreApi<AppState>): Promise<void> {
  const query = new URLSearchParams(location.search);
  const id = query.get('dev-image');
  const launchWhenReady = (): void => {
    if (!query.has('launch')) return;
    const off = store.subscribe((s) => { if (s.flow.step === 'report') { off(); store.getState().launch(); } });
  };
  if (query.has('dev-demo')) {
    const result: AnalysisResult = { model: buildDemoModel(), tree: [], privateData: [], timings: {} };
    store.setState({ flow: { step: 'report', file: { name: 'DEMO DATA, not a firmware', size: 0 }, result, stored: false } });
    if (query.has('launch')) store.getState().launch();
    return;
  }
  if (!id) return;
  const response = await fetch(`/__dev/image/${encodeURIComponent(id)}`);
  if (!response.ok) { store.getState().notify(`Development image "${id}": ${await response.text()}`); return; }
  const name = decodeURIComponent(response.headers.get('X-File-Name') ?? id);
  launchWhenReady();
  store.getState().openFile(new File([await response.blob()], name));
}
