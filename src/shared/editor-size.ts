/** Sizes of the note window in CSS pixels. The minimum still fits all the format buttons. */
export const EDITOR_WIDTH = { min: 320, default: 340, max: 1200 } as const;
export const EDITOR_HEIGHT = { min: 160, max: 1200 } as const;

export interface EditorSize {
  width: number;
  /** null: the height follows the content. */
  height: number | null;
}

export const DEFAULT_EDITOR_SIZE: EditorSize = { width: EDITOR_WIDTH.default, height: null };

const within = (value: unknown, { min, max }: { min: number; max: number }) =>
  typeof value === 'number' && Number.isFinite(value)
    ? Math.round(Math.max(min, Math.min(value, max)))
    : null;

/** Makes any stored or received value a usable size. */
export function toEditorSize(value: unknown): EditorSize {
  const { width, height } = (value ?? {}) as Partial<EditorSize>;
  return {
    width: within(width, EDITOR_WIDTH) ?? EDITOR_WIDTH.default,
    height: within(height, EDITOR_HEIGHT),
  };
}
