import type { HostRequest, KeyBarEntry, SceneRegion } from '@aptio/contracts';
import { useEffect, useImperativeHandle, useRef, useState, type ReactNode, type Ref } from 'react';
import { mountView, type MountedView } from '../adapters/renderer.ts';
import type { Simulation } from '../sim/simulation.ts';

export interface StageHandle {
  sendKey(key: string): void;
  screenshot(): Uint8Array | null;
  focus(): void;
}

export interface StageProps {
  simulation: Simulation;
  canvasKit: unknown;
  scale: 'fit' | 'integer';
  overlay: boolean;
  onRequest(request: HostRequest): void;
  onFault(code: string, message: string): void;
  /** The element under the pointer, or the focused one after a key press. Only while the overlay is on. */
  onRegion(region: SceneRegion | null): void;
  /** Keys as the firmware's own legend names them, or the pack's list when it has none. */
  onKeys(keys: KeyBarEntry[]): void;
  ref: Ref<StageHandle>;
}

/** Smallest region at a point: the most specific one. */
export function regionAt(regions: readonly SceneRegion[], x: number, y: number): SceneRegion | null {
  let best: SceneRegion | null = null;
  for (const r of regions) {
    const { rect } = r;
    if (x < rect.x || y < rect.y || x >= rect.x + rect.width || y >= rect.y + rect.height) continue;
    if (!best || rect.width * rect.height <= best.rect.width * best.rect.height) best = r;
  }
  return best;
}

export function BiosStage({ simulation, canvasKit, scale, overlay, onRequest, onFault, onRegion, onKeys, ref }: StageProps): ReactNode {
  const box = useRef<HTMLDivElement>(null);
  const canvas = useRef<HTMLCanvasElement>(null);
  const mounted = useRef<MountedView | null>(null);
  const regions = useRef<SceneRegion[]>([]);
  const [drawn, setDrawn] = useState<{ regions: SceneRegion[]; scale: number }>({ regions: [], scale: 1 });
  const [active, setActive] = useState(false);
  const live = useRef({ onRequest, onFault, onRegion, onKeys, overlay });
  live.current = { onRequest, onFault, onRegion, onKeys, overlay };
  const size = simulation.pack.sizes[0] ?? { width: 1024, height: 768 };

  useEffect(() => {
    const element = canvas.current;
    const space = box.current;
    if (!element || !space) return;
    const { session, hardware, model, pack } = simulation;
    let view: MountedView;
    let keys = pack.keyBar;
    delete element.dataset.ready;
    try {
      view = mountView(element, (requestRedraw) => {
        const packView = pack.createView({
        session, hardware, resources: model.resources, identity: model.identity, interface: model.interface,
        canvasKit, size, requestRedraw, request: (r) => live.current.onRequest(r),
        });
        keys = packView.keyBar?.() ?? pack.keyBar;
        return packView;
      }, {
        canvasKit, size, scale,
        available: () => ({ width: space.clientWidth, height: space.clientHeight }),
        onFrame: (info) => {
          element.dataset.ready = 'true';
          regions.current = info.regions;
          if (live.current.overlay) setDrawn({ regions: info.regions, scale: info.scale });
        },
        onError: (e) => live.current.onFault('draw', e instanceof Error ? e.message : String(e)),
      });
    } catch (e) {
      live.current.onFault('mount', e instanceof Error ? e.message : String(e));
      return;
    }
    mounted.current = view;
    live.current.onKeys(keys);
    const mark = (): void => {
      element.dataset.changed = String(session.changes().length);
      element.dataset.saves = String(simulation.saves());
    };
    mark();
    const offs = [
      hardware.subscribe(() => view.requestRedraw()),
      session.subscribe(() => { view.requestRedraw(); }),
      simulation.subscribeSettings(() => { mark(); view.requestRedraw(); }),
    ];
    const observer = new ResizeObserver(() => view.resize());
    observer.observe(space);
    element.focus({ preventScroll: true });
    return () => {
      observer.disconnect();
      for (const off of offs) off();
      mounted.current = null;
      view.dispose();
    };
    // `scale` changes are applied below without mounting again.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [simulation, canvasKit]);

  useEffect(() => { mounted.current?.setScale(scale); mounted.current?.requestRedraw(); }, [scale]);
  useEffect(() => {
    if (overlay) mounted.current?.requestRedraw();
    else live.current.onRegion(null);
  }, [overlay]);

  useImperativeHandle(ref, () => ({
    sendKey(key) {
      mounted.current?.sendKey(key);
      mounted.current?.requestRedraw();
      canvas.current?.focus({ preventScroll: true });
    },
    screenshot: () => mounted.current?.screenshot() ?? null,
    focus: () => canvas.current?.focus({ preventScroll: true }),
  }), []);

  return (
    <div className={active ? 'stage active' : 'stage'} ref={box}>
      <div className="picture">
        <canvas ref={canvas} data-testid="bios-screen" data-pack={simulation.pack.id} tabIndex={0}
          aria-label="BIOS setup picture. Keys go to the BIOS while it has the focus. Press Ctrl and M to leave it."
          onFocus={() => setActive(true)} onBlur={() => setActive(false)}
          onPointerMove={overlay ? (e) => {
            const at = mounted.current?.toNative(e.clientX, e.clientY);
            if (at) onRegion(regionAt(regions.current, at.x, at.y));
          } : undefined}
          onKeyUp={overlay ? () => onRegion(regions.current.find((r) => r.focused) ?? null) : undefined} />
        {overlay ? <OriginLayer regions={drawn.regions} width={size.width} height={size.height} /> : null}
      </div>
    </div>
  );
}

/** Lies above the canvas as its own element, so the BIOS picture stays untouched (rule R1). */
function OriginLayer({ regions, width, height }: { regions: SceneRegion[]; width: number; height: number }): ReactNode {
  return (
    <svg className="origin-layer" viewBox={`0 0 ${width} ${height}`} aria-hidden="true" data-testid="origin-layer">
      {regions.filter((r) => r.origin).map((r, i) => (
        <g key={`${r.id}-${i}`} className={`mark origin-${r.origin!.tag}`}>
          <rect className="mark-back" x={r.rect.x + 0.5} y={r.rect.y + 0.5} width={Math.max(0, r.rect.width - 1)} height={Math.max(0, r.rect.height - 1)} />
          <rect className="mark-line" x={r.rect.x + 0.5} y={r.rect.y + 0.5} width={Math.max(0, r.rect.width - 1)} height={Math.max(0, r.rect.height - 1)} />
        </g>
      ))}
    </svg>
  );
}
