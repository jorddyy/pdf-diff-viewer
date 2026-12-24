import type { RefObject } from 'preact';

export const SIDEBAR = { min: 240, initial: 340, max: 900 };

interface Props {
  /** The grid whose first column is resized through its `--side` variable. */
  grid: RefObject<HTMLElement | null>;
  width: number;
  /** While dragging the pages keep their size; they are fitted again at the end. */
  onDragging: (dragging: boolean) => void;
  onWidth: (width: number) => void;
}

/** The draggable edge between the sidebar and the pages. */
export function Splitter({ grid, width, onDragging, onWidth }: Props) {
  // What fits: the stylesheet leaves at least 40% of the window to the pages.
  const clamp = (w: number) => Math.round(Math.max(SIDEBAR.min, Math.min(SIDEBAR.max, (grid.current?.clientWidth ?? 1400) * 0.6, w)));
  const start = (e: PointerEvent) => {
    if (e.button !== 0) return;
    const handle = e.currentTarget as HTMLElement;
    handle.focus();
    handle.setPointerCapture(e.pointerId);
    const offset = e.clientX - handle.parentElement!.getBoundingClientRect().right;
    let next: number | null = null;
    const move = (ev: PointerEvent) => {
      next = clamp(ev.clientX - offset - grid.current!.getBoundingClientRect().left);
      grid.current!.style.setProperty('--side', `${next}px`);
    };
    const end = () => {
      handle.removeEventListener('pointermove', move);
      handle.removeEventListener('lostpointercapture', end);
      onDragging(false);
      if (next !== null) onWidth(next);
    };
    handle.addEventListener('pointermove', move);
    handle.addEventListener('lostpointercapture', end); // Also after pointerup and pointercancel.
    onDragging(true);
  };
  const shown = clamp(width);
  return (
    <div
      class="splitter"
      role="separator"
      aria-orientation="vertical"
      aria-label="Width of the sidebar"
      aria-valuemin={SIDEBAR.min}
      aria-valuemax={SIDEBAR.max}
      aria-valuenow={shown}
      tabIndex={0}
      title="Drag to resize, double-click to reset"
      onPointerDown={start}
      onMouseDown={(e) => e.preventDefault()} // No text selection.
      onDblClick={() => onWidth(SIDEBAR.initial)}
      onKeyDown={(e) => {
        const step = e.key === 'ArrowLeft' ? -20 : e.key === 'ArrowRight' ? 20 : 0;
        if (!step) return;
        e.preventDefault();
        onWidth(clamp(shown + step));
      }}
    />
  );
}
