import {
  DEFAULT_EDITOR_SIZE, EDITOR_HEIGHT, EDITOR_WIDTH, type EditorSize,
} from '../shared/editor-size';
import { createIcon, type IconName } from '../shared/icons';
import type { EditorMessage, HostMessage } from '../shared/messages';
import { t } from '../i18n';
import { COLORS, COLOR_HEX, type Color } from '../shared/types';

const MARGIN = 8;
const GAP = 6;
const PEN_SIZE = 36;
const TOOLBAR_HEIGHT = 36;
const BAR_HEIGHT = 18;
/** Limits for a window whose height follows its content. */
const AUTO_MIN_HEIGHT = BAR_HEIGHT + 130;
const AUTO_MAX_HEIGHT = BAR_HEIGHT + 340;
/** The toolbar always stays above the window, so the window cannot go higher than this. */
const MIN_TOP = MARGIN + TOOLBAR_HEIGHT + GAP;
const TOAST_MS = 3500;
/** A closed editor stays hidden this long before removal, so its last save can finish. */
const EDITOR_LINGER_MS = 1500;

const STYLES = `
:host { all: initial !important; }
* { box-sizing: border-box; }
.layer { position: fixed; z-index: 2147483647; font: 13px/1.4 system-ui, sans-serif; color: #e6e8ee; }
[hidden] { display: none !important; }
button { all: unset; box-sizing: border-box; display: grid; place-items: center; cursor: pointer; }
button:focus-visible { outline: 2px solid #35c58b; outline-offset: 1px; }
.icon { width: 18px; height: 18px; fill: none; stroke: currentColor; stroke-width: 1.8;
  stroke-linecap: round; stroke-linejoin: round; }
.pen { width: ${PEN_SIZE}px; height: ${PEN_SIZE}px; border-radius: 10px; background: #1b1f2a;
  color: #fff59d; box-shadow: 0 4px 14px rgb(0 0 0 / .35); }
.pen:hover { background: #0f9d66; color: #fff; }
.toolbar { display: flex; align-items: center; gap: 2px; height: ${TOOLBAR_HEIGHT}px; padding: 0 4px;
  border-radius: 8px; background: #1b1f2a; box-shadow: 0 4px 14px rgb(0 0 0 / .35); }
.toolbar button { width: 28px; height: 28px; border-radius: 6px; }
.toolbar button:hover { background: #2d3342; }
.toolbar .delete:hover { background: #b3363e; color: #fff; }
.swatch { width: 16px; height: 16px; border-radius: 4px; }
.palette { display: flex; gap: 2px; }
.palette [aria-pressed="true"] { background: #2d3342; }
.window { display: flex; flex-direction: column; border-radius: 8px; background: #1b1f2a;
  box-shadow: 0 6px 22px rgb(0 0 0 / .4); }
.bar { flex: none; display: grid; place-items: center; height: ${BAR_HEIGHT}px; border-radius: 8px 8px 0 0;
  cursor: move; touch-action: none; }
.bar::after { content: ''; width: 40px; height: 4px; border-radius: 2px; background: #6b7387; }
.bar:hover { background: #2d3342; }
.bar:hover::after, .bar.dragging::after { background: #35c58b; }
iframe { flex: 1; min-height: 0; width: 100%; border: 0; border-radius: 0 0 8px 8px;
  background: #1b1f2a; color-scheme: dark; }
/* Otherwise the editor would receive the pointer's events during a drag. */
.window.dragging iframe { pointer-events: none; }

/* The resize handles mostly lie outside the window, so they do not cover the editor. */
.handle { position: absolute; display: grid; place-items: center; touch-action: none; }
.handle-left, .handle-right { top: 0; bottom: 0; width: 12px; cursor: ew-resize; }
.handle-left { left: -9px; }
.handle-right { right: -9px; }
.handle-bottom { left: 0; right: 0; bottom: -9px; height: 12px; cursor: ns-resize; }
.handle-left::after, .handle-right::after, .handle-bottom::after { content: ''; border-radius: 2px;
  background: #8d95a7; opacity: .8; }
.handle-left::after, .handle-right::after { width: 4px; height: 32px; }
.handle-bottom::after { width: 32px; height: 4px; }
.handle:hover::after, .handle.dragging::after { background: #35c58b; opacity: 1; }
.handle-bottom-left, .handle-bottom-right { bottom: -8px; width: 24px; height: 24px; }
.handle-bottom-left { left: -8px; cursor: nesw-resize; }
.handle-bottom-right { right: -8px; cursor: nwse-resize; }
/* The visible grip in the bottom right corner. */
.handle-bottom-right::after { content: ''; width: 10px; height: 10px; border: solid #8d95a7;
  border-width: 0 2px 2px 0; border-radius: 0 0 4px 0; transform: translate(-3px, -3px); }
.handle-bottom-right:hover::after, .handle-bottom-right.dragging::after { background: none;
  border-color: #35c58b; }
.toast { left: 50%; bottom: 32px; transform: translateX(-50%); max-width: 80vw; padding: 10px 16px;
  border-radius: 8px; background: #1b1f2a; box-shadow: 0 4px 14px rgb(0 0 0 / .35); }
`;

/** Returns the current position of what a floating element is attached to. */
export type Locate = () => DOMRect | null;

export interface NoteActions {
  onOpenPanel(): void;
  /** Called once, when the user has finished resizing. */
  onResize(size: EditorSize): void;
  onColor(color: Color): void;
  onCopy(): void;
  onCopyQuote(): void;
  onDelete(): void;
}

const RESIZE_HANDLES = ['left', 'right', 'bottom', 'bottom-left', 'bottom-right'] as const;

interface OpenNote {
  id: string;
  toolbar: HTMLElement;
  /** Contains the drag bar, the editor's iframe and the resize handles. */
  window: HTMLElement;
  frame: HTMLIFrameElement;
  /** The height that fits the content. */
  contentHeight: number;
  setColor(color: Color): void;
  place(): void;
}

interface Box {
  left: number;
  top: number;
  width: number;
  height: number;
}

const clamp = (value: number, min: number, max: number) => Math.max(min, Math.min(value, max));

function moveTo(element: HTMLElement, left: number, top: number): void {
  element.style.left = `${Math.round(left)}px`;
  element.style.top = `${Math.round(top)}px`;
}

function createButton(icon: IconName, label: string, onClick: () => void): HTMLButtonElement {
  const button = document.createElement('button');
  button.type = 'button';
  button.title = label;
  button.setAttribute('aria-label', label);
  button.append(createIcon(icon));
  button.addEventListener('click', onClick);
  return button;
}

/**
 * Makes `handle` draggable. `onStart` returns the function that is called, for every move,
 * with the distance from where the drag began. `onEnd` is called only if there was a move.
 */
function makeDraggable(
  handle: HTMLElement,
  container: HTMLElement,
  onStart: () => (dx: number, dy: number) => void,
  onEnd?: () => void,
): void {
  handle.addEventListener('pointerdown', (down) => {
    if (down.button !== 0) return;
    const onMove = onStart();
    let moved = false;
    const drag = new AbortController();
    const { signal } = drag;
    // Keeps the events coming when the pointer leaves the handle or the browser window.
    handle.setPointerCapture(down.pointerId);
    for (const element of [handle, container]) element.classList.add('dragging');

    handle.addEventListener('pointermove', (move) => {
      const dx = move.clientX - down.clientX;
      const dy = move.clientY - down.clientY;
      if (!moved && !dx && !dy) return;
      moved = true;
      onMove(dx, dy);
    }, { signal });
    // Also fires when the drag is cancelled.
    handle.addEventListener('lostpointercapture', () => {
      drag.abort();
      for (const element of [handle, container]) element.classList.remove('dragging');
      if (moved) onEnd?.();
    }, { signal });
  });
}

/** Everything the extension shows on top of the page, isolated in a closed shadow root. */
export class Overlay {
  private readonly host = document.createElement('gz-highlighter');
  private readonly root = this.host.attachShadow({ mode: 'closed' });
  private readonly pen: HTMLButtonElement;
  private readonly toast = document.createElement('div');
  private readonly extensionOrigin = new URL(chrome.runtime.getURL('')).origin;
  private placePen: (() => void) | null = null;
  private onPenClick: (() => void) | null = null;
  private toastTimer = 0;
  private frameRequested = false;
  private note: OpenNote | null = null;
  private editorSize = DEFAULT_EDITOR_SIZE;

  constructor(signal: AbortSignal) {
    const sheet = new CSSStyleSheet();
    sheet.replaceSync(STYLES);
    this.root.adoptedStyleSheets = [sheet];

    this.pen = createButton('pen', t('overlay.pen'), () => {
      const action = this.onPenClick;
      this.hidePen();
      action?.();
    });
    this.pen.classList.add('layer', 'pen');
    this.pen.hidden = true;
    this.toast.className = 'layer toast';
    this.toast.setAttribute('role', 'status');
    this.toast.hidden = true;
    this.root.append(this.pen, this.toast);

    // Pressing a button must not clear the page's selection or reach the page's handlers.
    this.root.addEventListener('mousedown', (event) => event.preventDefault());
    for (const type of ['pointerdown', 'pointerup', 'mousedown', 'mouseup', 'click']) {
      this.root.addEventListener(type, (event) => event.stopPropagation());
    }

    const reposition = () => this.schedulePlacement();
    window.addEventListener('scroll', reposition, { capture: true, passive: true, signal });
    window.addEventListener('resize', reposition, { passive: true, signal });
    window.addEventListener('message', (event) => this.onMessage(event), { signal });
  }

  get openNoteId(): string | null {
    return this.note?.id ?? null;
  }

  /** Sets the size of notes opened from now on. */
  setEditorSize(size: EditorSize): void {
    this.editorSize = size;
  }

  contains(event: Event): boolean {
    return event.composedPath().includes(this.host);
  }

  /** Shows the pen just above the pointer, then keeps it attached to the selection. */
  showPen(x: number, y: number, locate: Locate, onClick: () => void): void {
    this.attach();
    const origin = locate();
    const dx = x - PEN_SIZE / 2 - (origin?.left ?? 0);
    const dy = y - PEN_SIZE - 12 - (origin?.top ?? 0);
    this.placePen = () => {
      const rect = locate();
      const left = clamp((rect?.left ?? 0) + dx, MARGIN, innerWidth - PEN_SIZE - MARGIN);
      const top = clamp((rect?.top ?? 0) + dy, MARGIN, innerHeight - PEN_SIZE - MARGIN);
      moveTo(this.pen, left, top);
    };
    this.onPenClick = onClick;
    this.pen.hidden = false;
    this.placePen();
  }

  hidePen(): void {
    this.pen.hidden = true;
    this.placePen = null;
    this.onPenClick = null;
  }

  openNote(id: string, color: Color, x: number, locate: Locate, actions: NoteActions): void {
    this.closeNote();
    this.attach();

    const { toolbar, setColor } = this.createToolbar(color, actions);
    const noteWindow = document.createElement('div');
    noteWindow.className = 'layer window';
    const bar = document.createElement('div');
    bar.className = 'bar';
    bar.title = t('overlay.drag');
    const frame = document.createElement('iframe');
    frame.title = t('overlay.note');
    frame.src = `${chrome.runtime.getURL('editor.html')}#${encodeURIComponent(id)}`;
    frame.addEventListener('load', () => frame.focus());

    // What the user chose. A small browser window can limit it for the time being.
    let size = this.editorSize;
    // Moving the window detaches it from the highlighted text, so it stays where it was put
    // while the page scrolls. Resizing it does not.
    let detached = false;
    // Set by moving or resizing. Relative to the text, or to the screen once detached.
    let offset: { left: number; top: number } | null = null;

    // The layout is chosen once, so it does not jump around while the user types.
    const initial = locate();
    const expectedHeight = size.height ?? AUTO_MAX_HEIGHT;
    const split =
      initial !== null &&
      initial.top - MARGIN - TOOLBAR_HEIGHT >= MARGIN &&
      initial.bottom + MARGIN + expectedHeight <= innerHeight - MARGIN;
    const stackHeight = TOOLBAR_HEIGHT + GAP + expectedHeight;
    const above =
      initial !== null &&
      initial.bottom + MARGIN + stackHeight > innerHeight - MARGIN &&
      initial.top - MARGIN - stackHeight >= MARGIN;

    let last = initial ?? new DOMRect(x, innerHeight / 3, 0, 0);
    const offsetX = x - 24 - last.left;

    /** Keeps the window on the screen. */
    const fit = (box: Box): Box => {
      const width = Math.min(box.width, innerWidth - 2 * MARGIN);
      const height = Math.min(box.height, Math.max(0, innerHeight - MIN_TOP - MARGIN));
      return {
        width,
        height,
        left: clamp(box.left, MARGIN, innerWidth - width - MARGIN),
        top: clamp(box.top, MIN_TOP, innerHeight - height - MARGIN),
      };
    };

    const origin = () => (detached ? { left: 0, top: 0 } : { left: last.left, top: last.top });

    const setPosition = (left: number, top: number) => {
      offset = { left: left - origin().left, top: top - origin().top };
    };

    const measure = (): Box => {
      const height = size.height ?? note.contentHeight;
      if (offset) {
        const left = origin().left + offset.left;
        const top = origin().top + offset.top;
        return fit({ left, top, width: size.width, height });
      }
      let top = last.bottom + MARGIN;
      if (above) top = last.top - MARGIN - height;
      else if (!split) top += TOOLBAR_HEIGHT + GAP;
      return fit({ left: last.left + offsetX, top, width: size.width, height });
    };

    const place = () => {
      last = locate() ?? last;
      const { left, top, width, height } = measure();
      const toolbarTop = top - GAP - TOOLBAR_HEIGHT;
      noteWindow.style.width = `${width}px`;
      noteWindow.style.height = `${height}px`;
      moveTo(noteWindow, left, top);
      // Next to the text, the toolbar can be above it while the window is below it.
      moveTo(toolbar, left, split && !detached
        ? clamp(last.top - MARGIN - TOOLBAR_HEIGHT, MARGIN, toolbarTop)
        : toolbarTop);
    };

    makeDraggable(bar, noteWindow, () => {
      const start = measure();
      return (dx, dy) => {
        const { left, top } = fit({ ...start, left: start.left + dx, top: start.top + dy });
        detached = true;
        setPosition(left, top);
        place();
      };
    });
    bar.addEventListener('dblclick', () => {
      size = DEFAULT_EDITOR_SIZE;
      offset = null;
      detached = false;
      place();
      saveSize();
    });

    const saveSize = () => {
      this.editorSize = size;
      actions.onResize(size);
    };

    const handles = RESIZE_HANDLES.map((name) => {
      const handle = document.createElement('div');
      handle.className = `handle handle-${name}`;
      handle.title = t('overlay.resize');
      const fromLeft = name.endsWith('left');
      const fromRight = name.endsWith('right');
      const fromBottom = name.startsWith('bottom');

      // Moves the dragged edges and keeps the others where they are.
      makeDraggable(handle, noteWindow, () => {
        const start = measure();
        const right = start.left + start.width;
        const resize = (value: number, limits: { min: number; max: number }, space: number) => {
          const max = Math.min(limits.max, space);
          return Math.round(clamp(value, Math.min(limits.min, max), max));
        };
        return (dx, dy) => {
          let { left, width } = start;
          if (fromLeft) {
            width = resize(start.width - dx, EDITOR_WIDTH, right - MARGIN);
            left = right - width;
          } else if (fromRight) {
            width = resize(start.width + dx, EDITOR_WIDTH, innerWidth - MARGIN - left);
          }
          // Until the height is changed, it keeps following the content.
          const height = fromBottom && (dy !== 0 || size.height !== null)
            ? resize(start.height + dy, EDITOR_HEIGHT, innerHeight - MARGIN - start.top)
            : size.height;
          size = { width: fromLeft || fromRight ? width : size.width, height };
          // Fixes the other edges, which the automatic position could move.
          setPosition(left, start.top);
          place();
        };
      }, saveSize);
      return handle;
    });

    const note: OpenNote = {
      id,
      toolbar,
      window: noteWindow,
      frame,
      contentHeight: AUTO_MIN_HEIGHT,
      setColor,
      place,
    };
    this.note = note;
    noteWindow.append(bar, frame, ...handles);
    this.root.append(noteWindow, toolbar);
    place();
  }

  /** Gives the focus back to the editor, where the user left the cursor. */
  focusNote(): void {
    if (!this.note) return;
    const { frame } = this.note;
    frame.focus();
    frame.contentWindow?.postMessage({ type: 'host:focus' } satisfies HostMessage, this.extensionOrigin);
  }

  setNoteColor(color: Color): void {
    this.note?.setColor(color);
  }

  closeNote(): void {
    if (!this.note) return;
    const { toolbar, window: noteWindow, frame } = this.note;
    this.note = null;
    toolbar.remove();
    noteWindow.hidden = true;
    frame.blur();
    setTimeout(() => noteWindow.remove(), EDITOR_LINGER_MS);
  }

  showToast(message: string): void {
    this.attach();
    this.toast.textContent = message;
    this.toast.hidden = false;
    clearTimeout(this.toastTimer);
    this.toastTimer = window.setTimeout(() => (this.toast.hidden = true), TOAST_MS);
  }

  destroy(): void {
    clearTimeout(this.toastTimer);
    this.host.remove();
  }

  private createToolbar(color: Color, actions: NoteActions) {
    const toolbar = document.createElement('div');
    toolbar.className = 'layer toolbar';
    toolbar.setAttribute('role', 'toolbar');

    const palette = document.createElement('div');
    palette.className = 'palette';
    const swatches = COLORS.map((option) => {
      const button = document.createElement('button');
      const swatch = document.createElement('span');
      button.type = 'button';
      button.title = t(`color.${option}`);
      button.setAttribute('aria-label', t(`color.${option}`));
      swatch.className = 'swatch';
      swatch.style.background = COLOR_HEX[option];
      button.append(swatch);
      button.addEventListener('click', () => {
        // As in the design, only the current color shows until it is clicked.
        if (expanded) actions.onColor(option);
        expanded = !expanded;
        update();
      });
      return { option, button };
    });
    palette.append(...swatches.map(({ button }) => button));

    let current = color;
    let expanded = false;
    const update = () => {
      for (const { option, button } of swatches) {
        button.hidden = !expanded && option !== current;
        button.setAttribute('aria-pressed', String(expanded && option === current));
      }
    };
    update();

    const remove = createButton('trash', t('common.delete'), actions.onDelete);
    remove.classList.add('delete');
    toolbar.append(
      createButton('panel', t('overlay.openPanel'), actions.onOpenPanel),
      palette,
      createButton('copy', t('overlay.copy'), actions.onCopy),
      createButton('quote', t('overlay.copyQuote'), actions.onCopyQuote),
      remove,
    );
    return {
      toolbar,
      setColor: (next: Color) => {
        current = next;
        update();
      },
    };
  }

  private onMessage(event: MessageEvent<EditorMessage>): void {
    const { note } = this;
    // The page cannot forge both of these.
    if (!note || event.source !== note.frame.contentWindow) return;
    if (event.origin !== this.extensionOrigin) return;
    if (event.data.type === 'editor:close') {
      this.closeNote();
    } else if (event.data.type === 'editor:resize') {
      note.contentHeight = clamp(event.data.height + BAR_HEIGHT, AUTO_MIN_HEIGHT, AUTO_MAX_HEIGHT);
      note.place();
    }
  }

  private schedulePlacement(): void {
    if (this.frameRequested || (!this.placePen && !this.note)) return;
    this.frameRequested = true;
    requestAnimationFrame(() => {
      this.frameRequested = false;
      this.placePen?.();
      this.note?.place();
    });
  }

  /** Some frameworks replace the whole document, which removes our element with it. */
  private attach(): void {
    if (!this.host.isConnected) document.documentElement.append(this.host);
  }
}
