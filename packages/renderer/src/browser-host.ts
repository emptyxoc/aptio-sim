import type { PackView, PointerInput, Rect, SceneRegion, Size } from '@aptio/contracts';
import { createRasterHost } from './raster-host.ts';

/** 'fit' fills the space given, 'integer' uses whole device pixels per screen pixel, a number is a fixed factor. */
export type ScaleMode = 'fit' | 'integer' | number;

export interface MountOptions {
  canvasKit: unknown;
  size: Size;
  scale?: ScaleMode;
  /** Space the picture may use, in CSS pixels. Default: the canvas element's parent. */
  available?: () => Size;
  /** Where key presses are listened for. Default: the canvas element. */
  keyTarget?: EventTarget;
  /** 'smooth' (default) or 'pixelated' when the picture is not shown 1:1. */
  scaling?: 'smooth' | 'pixelated';
  /** Called after each drawn frame, for the origin overlay. */
  onFrame?: (info: { regions: SceneRegion[]; masks: Rect[]; drawMs: number; scale: number }) => void;
  onError?: (error: unknown) => void;
}

export interface MountedView {
  /** Ask for a new frame. Cheap: several calls give one frame. Hand this to `PackContext.requestRedraw`. */
  requestRedraw(): void;
  setScale(scale: ScaleMode): void;
  /** Re-reads the available space. Called by itself when the parent changes size. */
  resize(): void;
  /** Native screen pixels for a position in CSS pixels relative to the viewport. */
  toNative(clientX: number, clientY: number): { x: number; y: number };
  /** Current CSS pixels per native pixel. */
  scale(): number;
  screenshot(): Uint8Array;
  /** Sends a key as if it was pressed: for the key bar outside the picture. */
  sendKey(key: string, modifiers?: { shift?: boolean; ctrl?: boolean; alt?: boolean }): boolean;
  view(): PackView;
  dispose(): void;
}

/**
 * Shows a view in a canvas element. The picture is always drawn at native size and scaled as a
 * whole, so the element only blits: no browser text or layout is involved.
 */
export function mountView(
  element: HTMLCanvasElement,
  viewOrFactory: PackView | ((requestRedraw: () => void) => PackView),
  options: MountOptions,
): MountedView {
  const { size } = options;
  const host = createRasterHost({ canvasKit: options.canvasKit, size });
  const target = element.getContext('2d', { alpha: false, colorSpace: 'srgb' });
  if (!target) {
    host.dispose();
    throw new Error('This browser gives no 2D canvas.');
  }
  element.width = size.width;
  element.height = size.height;
  if (element.tabIndex < 0) element.tabIndex = 0;
  element.style.touchAction = 'none';

  let disposed = false;
  let frame = 0;
  let mode: ScaleMode = options.scale ?? 'fit';
  let factor = 1;
  const requestRedraw = (): void => {
    if (disposed || frame !== 0) return;
    frame = requestAnimationFrame(render);
  };
  const view = typeof viewOrFactory === 'function' ? viewOrFactory(requestRedraw) : viewOrFactory;

  function render(time: number): void {
    frame = 0;
    if (disposed || !target) return;
    const start = performance.now();
    try {
      host.draw(view, time);
    } catch (error) {
      if (options.onError) options.onError(error);
      else throw error;
      return;
    }
    target.putImageData(new ImageData(host.pixels() as Uint8ClampedArray<ArrayBuffer>, size.width, size.height), 0, 0);
    element.style.cursor = view.cursor();
    options.onFrame?.({ regions: view.regions(), masks: view.masks(), drawMs: performance.now() - start, scale: factor });
  }

  /** A press or key is matched with what the last frame drew, so a page that was changed since then is drawn first. */
  const catchUp = (): void => {
    if (frame === 0) return;
    cancelAnimationFrame(frame);
    render(performance.now());
  };

  const available = options.available ?? (() => {
    const p = element.parentElement;
    return p ? { width: p.clientWidth, height: p.clientHeight } : size;
  });
  const resize = (): void => {
    if (disposed) return;
    const space = available();
    const dpr = globalThis.devicePixelRatio || 1;
    const fit = Math.min(space.width / size.width, space.height / size.height);
    if (typeof mode === 'number') factor = mode;
    else if (mode === 'integer') factor = Math.max(1, Math.floor(fit * dpr)) / dpr;
    else factor = fit > 0 && Number.isFinite(fit) ? fit : 1;
    element.style.width = `${size.width * factor}px`;
    element.style.height = `${size.height * factor}px`;
    const whole = Math.abs(factor * dpr - Math.round(factor * dpr)) < 1e-6;
    element.style.imageRendering = whole || options.scaling === 'pixelated' ? 'pixelated' : 'auto';
  };

  const toNative = (clientX: number, clientY: number): { x: number; y: number } => {
    const box = element.getBoundingClientRect();
    return {
      x: Math.floor(((clientX - box.left) * size.width) / (box.width || 1)),
      y: Math.floor(((clientY - box.top) * size.height) / (box.height || 1)),
    };
  };
  const pointer = (type: PointerInput['type']) => (e: Event): void => {
    const m = e as PointerEvent & WheelEvent;
    const { x, y } = toNative(m.clientX, m.clientY);
    const button = m.button === 1 ? 1 : m.button === 2 ? 2 : 0;
    if (type === 'down') {
      element.focus({ preventScroll: true });
      try { element.setPointerCapture(m.pointerId); } catch { /* the pointer is already gone */ }
    }
    if (type === 'down') catchUp();
    if (type === 'down' || type === 'wheel') e.preventDefault();
    view.pointer({ type, x, y, button, ...(type === 'wheel' ? { deltaY: m.deltaY } : {}) });
    element.style.cursor = view.cursor();
  };
  const onKey = (e: Event): void => {
    const k = e as KeyboardEvent;
    if (k.isComposing || k.metaKey) return;
    catchUp();
    if (view.key({ key: k.key, shift: k.shiftKey, ctrl: k.ctrlKey, alt: k.altKey })) {
      e.preventDefault();
      e.stopPropagation();
    }
  };
  const noMenu = (e: Event): void => e.preventDefault();

  const keyTarget = options.keyTarget ?? element;
  const listeners: [EventTarget, string, (e: Event) => void, AddEventListenerOptions?][] = [
    [element, 'pointermove', pointer('move')],
    [element, 'pointerdown', pointer('down')],
    [element, 'pointerup', pointer('up')],
    [element, 'pointerleave', pointer('leave')],
    [element, 'pointercancel', pointer('leave')],
    [element, 'wheel', pointer('wheel'), { passive: false }],
    [element, 'contextmenu', noMenu],
    [keyTarget, 'keydown', onKey],
  ];
  for (const [t, name, fn, opts] of listeners) t.addEventListener(name, fn, opts);
  const observer = typeof ResizeObserver === 'function' && element.parentElement ? new ResizeObserver(resize) : null;
  if (observer && element.parentElement) observer.observe(element.parentElement);

  resize();
  requestRedraw();

  return {
    requestRedraw,
    setScale(next) { mode = next; resize(); },
    resize,
    toNative,
    scale: () => factor,
    screenshot: () => host.png(),
    sendKey: (key, m = {}) => { catchUp(); return view.key({ key, shift: m.shift ?? false, ctrl: m.ctrl ?? false, alt: m.alt ?? false }); },
    view: () => view,
    dispose() {
      if (disposed) return;
      disposed = true;
      if (frame !== 0) cancelAnimationFrame(frame);
      observer?.disconnect();
      for (const [t, name, fn, opts] of listeners) t.removeEventListener(name, fn, opts);
      view.dispose();
      host.dispose();
    },
  };
}
