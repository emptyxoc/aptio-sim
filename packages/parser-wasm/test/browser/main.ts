/** Used by browser.test.ts: one worker per image, terminated after its answer. */
import type { WorkerAnswer } from './worker.ts';

declare global {
  interface Window { unpackInWorker(url: string): Promise<WorkerAnswer> }
}

window.unpackInWorker = async (url) => {
  const bytes = await (await fetch(url)).arrayBuffer();
  const worker = new Worker(new URL('./worker.ts', import.meta.url), { type: 'module' });
  try {
    return await new Promise((resolve, reject) => {
      worker.onmessage = (event: MessageEvent<WorkerAnswer>) => resolve(event.data);
      worker.onerror = (event) => reject(new Error(event.message || 'worker failed'));
      worker.postMessage(bytes, [bytes]);
    });
  } finally {
    worker.terminate();
  }
};
