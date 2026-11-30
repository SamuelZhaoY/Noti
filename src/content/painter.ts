import { COLORS, type Color } from '../shared/types';

const FLASH_MS = 1400;
const nameOf = (key: Color | 'flash') => `gz-highlighter-${key}`;

export function paint(items: Iterable<{ color: Color; ranges: Range[] }>): void {
  const byColor = new Map<Color, Range[]>(COLORS.map((color) => [color, []]));
  for (const { color, ranges } of items) byColor.get(color)?.push(...ranges);
  for (const [color, ranges] of byColor) {
    if (ranges.length) CSS.highlights.set(nameOf(color), new Highlight(...ranges));
    else CSS.highlights.delete(nameOf(color));
  }
}

export function flash(ranges: Range[]): void {
  const highlight = new Highlight(...ranges);
  highlight.priority = 1;
  CSS.highlights.set(nameOf('flash'), highlight);
  setTimeout(() => {
    if (CSS.highlights.get(nameOf('flash')) === highlight) CSS.highlights.delete(nameOf('flash'));
  }, FLASH_MS);
}

export function clearPaint(): void {
  for (const key of [...COLORS, 'flash'] as const) CSS.highlights.delete(nameOf(key));
}

/** True if the click landed on this text, and not on something covering it. */
export function isClickOn(ranges: Range[], event: MouseEvent): boolean {
  const target = event.composedPath()[0];
  if (!(target instanceof Node)) return false;
  return ranges.some(
    (range) =>
      target.contains(range.startContainer) &&
      [...range.getClientRects()].some(
        (rect) =>
          event.clientX >= rect.left &&
          event.clientX <= rect.right &&
          event.clientY >= rect.top &&
          event.clientY <= rect.bottom,
      ),
  );
}

/** Bounding box of all the ranges, or null if none of them is visible. */
export function boundsOf(ranges: Range[]): DOMRect | null {
  const rects = ranges
    .map((range) => range.getBoundingClientRect())
    .filter((rect) => rect.width > 0 && rect.height > 0);
  if (!rects.length) return null;
  const left = Math.min(...rects.map((rect) => rect.left));
  const top = Math.min(...rects.map((rect) => rect.top));
  const right = Math.max(...rects.map((rect) => rect.right));
  const bottom = Math.max(...rects.map((rect) => rect.bottom));
  return new DOMRect(left, top, right - left, bottom - top);
}
