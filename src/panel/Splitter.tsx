import type { RefObject } from 'preact';
import { useEffect, useLayoutEffect, useState } from 'preact/hooks';
import { t } from '../i18n';

const STEP = 24;

interface Options {
  /** Where the height is remembered, in this panel's localStorage. */
  storageKey: string;
  initial: number;
  min: number;
  /** Room kept below the resized element, so what follows it stays usable. */
  reserved: number;
}

/** A height the user sets by dragging a splitter below the element, kept within the window. */
export function useSplitHeight(target: RefObject<HTMLElement | null>, options: Options) {
  const { storageKey, initial, min, reserved } = options;
  const [stored, setStored] = useState(() => Number(localStorage.getItem(storageKey)) || initial);
  const [, setLayout] = useState(0);

  // The limit depends on the window and on where the element starts, which is only known
  // after it is shown.
  useLayoutEffect(() => setLayout((n) => n + 1), []);
  useEffect(() => {
    const update = () => setLayout((n) => n + 1);
    window.addEventListener('resize', update);
    return () => window.removeEventListener('resize', update);
  }, []);

  const max = () => {
    const top = target.current?.getBoundingClientRect().top ?? 0;
    return Math.max(min, Math.floor(window.innerHeight - top - reserved));
  };
  const clamp = (value: number) => Math.round(Math.min(Math.max(value, min), max()));
  const height = clamp(stored);

  const save = (value: number | null) => {
    if (value === null) localStorage.removeItem(storageKey);
    else localStorage.setItem(storageKey, String(value));
  };

  const onPointerDown = (event: PointerEvent) => {
    if (event.button !== 0) return;
    event.preventDefault(); // No text selection while dragging.
    const handle = event.currentTarget as HTMLElement;
    handle.setPointerCapture(event.pointerId);
    document.body.classList.add('resizing');
    const startY = event.clientY;
    let last = height;
    const move = (e: PointerEvent) => {
      last = clamp(height + e.clientY - startY);
      setStored(last);
    };
    const end = () => {
      handle.removeEventListener('pointermove', move);
      handle.removeEventListener('pointerup', end);
      handle.removeEventListener('pointercancel', end);
      document.body.classList.remove('resizing');
      save(last);
    };
    handle.addEventListener('pointermove', move);
    handle.addEventListener('pointerup', end);
    handle.addEventListener('pointercancel', end);
  };

  const setTo = (value: number) => {
    const next = clamp(value);
    setStored(next);
    save(next);
  };

  const onKeyDown = (event: KeyboardEvent) => {
    const moves: Record<string, number> = {
      ArrowUp: height - STEP,
      ArrowDown: height + STEP,
      Home: min,
      End: max(),
    };
    if (!(event.key in moves)) return;
    event.preventDefault();
    setTo(moves[event.key]);
  };

  const reset = () => {
    setStored(initial);
    save(null);
  };

  return {
    height,
    splitter: (
      <div
        class="splitter"
        role="separator"
        tabIndex={0}
        aria-orientation="horizontal"
        aria-label={t('ai.resize')}
        title={t('ai.resizeHint')}
        aria-valuemin={min}
        aria-valuemax={max()}
        aria-valuenow={height}
        onPointerDown={onPointerDown}
        onKeyDown={onKeyDown}
        onDblClick={reset}
      />
    ),
  };
}
