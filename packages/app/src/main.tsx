import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { ANALYSER_VERSION } from 'virtual:analyser-version';
import { startOffline } from './offline.ts';
import { createAppStore } from './state/app-store.ts';
import { memoryStorage, openStorage } from './storage/storage.ts';
import './styles.css';
import { App } from './ui/App.tsx';
import { AppContext } from './ui/context.ts';
import { createAnalysisWorker } from './worker/client.ts';

const storage = await openStorage().catch(() => memoryStorage());
const store = await createAppStore({ storage, createWorker: createAnalysisWorker, version: __APP_VERSION__, analyser: ANALYSER_VERSION, now: () => Date.now() });

window.addEventListener('error', (e) => store.getState().logFault('window', e.message));
window.addEventListener('unhandledrejection', (e) => store.getState().logFault('promise', e.reason instanceof Error ? e.reason.message : String(e.reason)));

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <AppContext value={{ store, storage, version: __APP_VERSION__ }}><App /></AppContext>
  </StrictMode>,
);

if (__DEV_TOOLS__) {
  const { openFromAddress } = await import('./dev/dev-open.ts');
  void openFromAddress(store);
} else {
  void startOffline((status) => store.getState().setOffline(status));
}
