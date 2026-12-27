import type { OfflineStatus } from './state/app-store.ts';

interface CacheStatus { version: string; cached: number; expected: number }

/** Asks the active service worker whether the whole build is in its cache. */
function cacheStatus(worker: ServiceWorker): Promise<CacheStatus> {
  return new Promise((resolve, reject) => {
    const channel = new MessageChannel();
    const timer = setTimeout(() => reject(new Error('no answer from the service worker')), 5000);
    channel.port1.onmessage = (e: MessageEvent<CacheStatus>) => { clearTimeout(timer); resolve(e.data); };
    worker.postMessage('aptio-status', [channel.port2]);
  });
}

/** Registers the service worker of the build. "ready" means: controls this page and everything is cached. */
export async function startOffline(report: (status: OfflineStatus) => void): Promise<void> {
  if (!('serviceWorker' in navigator)) return;
  report('preparing');
  try {
    await navigator.serviceWorker.register('./sw.js', { scope: './', updateViaCache: 'none' });
    await navigator.serviceWorker.ready;
    if (!navigator.serviceWorker.controller) {
      const controlled = await new Promise<boolean>((resolve) => {
        navigator.serviceWorker.addEventListener('controllerchange', () => resolve(true), { once: true });
        // After a forced reload the browser leaves the page without the worker until the next visit.
        setTimeout(() => resolve(false), 15_000);
      });
      if (!controlled) { report('off'); return; }
    }
    const status = await cacheStatus(navigator.serviceWorker.controller!);
    report(status.cached >= status.expected ? 'ready' : 'failed');
  } catch {
    report('failed');
  }
}
