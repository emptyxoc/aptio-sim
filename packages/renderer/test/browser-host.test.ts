import type { PackView } from '@aptio/contracts';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { loadCanvasKit, mountView } from '../src/index.ts';

beforeEach(() => {
  vi.stubGlobal('requestAnimationFrame', () => 1);
  vi.stubGlobal('cancelAnimationFrame', () => {});
  vi.stubGlobal('ImageData', class {});
});
afterEach(() => { vi.unstubAllGlobals(); });

it('draws a changed page before it hands on the next key, also when the browser draws no frames', async () => {
  const log: string[] = [];
  const element = Object.assign(new EventTarget(), {
    style: {}, tabIndex: 0, parentElement: null, getContext: () => ({ putImageData() {} }),
  }) as unknown as HTMLCanvasElement;
  const mounted = mountView(element, (redraw) => ({
    draw() { log.push('draw'); },
    key(k: { key: string }) { log.push(k.key); redraw(); return true; },
    pointer() {}, regions: () => [], masks: () => [], cursor: () => 'default', dispose() {},
  }) as unknown as PackView, { canvasKit: await loadCanvasKit(), size: { width: 8, height: 8 } });
  mounted.sendKey('F8');
  element.dispatchEvent(Object.assign(new Event('keydown'), { key: 'Enter' }));
  mounted.sendKey('Escape');
  expect(log).toEqual(['draw', 'F8', 'draw', 'Enter', 'draw', 'Escape']);
  mounted.dispose();
});
