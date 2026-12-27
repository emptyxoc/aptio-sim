import { useCallback, useEffect, useState, type RefObject } from 'react';

interface KeyboardApi { lock?(keys?: string[]): Promise<void>; unlock?(): void }
const keyboard = (): KeyboardApi | undefined => (navigator as Navigator & { keyboard?: KeyboardApi }).keyboard;

export type KeyLock = 'locked' | 'not-supported';

/**
 * Real fullscreen. Esc normally leaves it, but Esc is "back" in setup, so the keyboard is locked
 * where the browser can: Keyboard Lock API (Chromium) or the `keyboardLock` option (Safari, Firefox).
 * Support is seen at run time: an option the browser knows is read from the options object.
 */
export async function enterFullscreen(element: HTMLElement): Promise<KeyLock> {
  let optionRead = false;
  const options = { navigationUI: 'hide' } as FullscreenOptions;
  Object.defineProperty(options, 'keyboardLock', { enumerable: true, get() { optionRead = true; return 'browser'; } });
  await element.requestFullscreen(options);
  const api = keyboard();
  if (api?.lock) {
    try {
      await api.lock();
      return 'locked';
    } catch { /* not allowed here */ }
  }
  return optionRead ? 'locked' : 'not-supported';
}

export function useFullscreen(target: RefObject<HTMLElement | null>): { active: boolean; lock: KeyLock | null; available: boolean; toggle(): Promise<void> } {
  const [active, setActive] = useState(false);
  const [lock, setLock] = useState<KeyLock | null>(null);
  useEffect(() => {
    const update = (): void => {
      const on = document.fullscreenElement !== null;
      setActive(on);
      if (!on) { keyboard()?.unlock?.(); setLock(null); }
    };
    document.addEventListener('fullscreenchange', update);
    return () => document.removeEventListener('fullscreenchange', update);
  }, []);
  const toggle = useCallback(async () => {
    if (document.fullscreenElement) { await document.exitFullscreen(); return; }
    if (target.current) setLock(await enterFullscreen(target.current));
  }, [target]);
  return { active, lock, available: typeof document !== 'undefined' && document.fullscreenEnabled, toggle };
}
