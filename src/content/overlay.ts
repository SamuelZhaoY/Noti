import { createIcon, type IconName } from '../shared/icons';
import type { EditorMessage } from '../shared/messages';
import { COLORS, COLOR_HEX, COLOR_LABEL, type Color } from '../shared/types';

const MARGIN = 8;
const GAP = 6;
const PEN_SIZE = 36;
const TOOLBAR_HEIGHT = 36;
const EDITOR_WIDTH = 340;
const EDITOR_MIN_HEIGHT = 130;
const EDITOR_MAX_HEIGHT = 340;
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
iframe { display: block; width: ${EDITOR_WIDTH}px; border: 0; border-radius: 8px; background: #1b1f2a;
  box-shadow: 0 6px 22px rgb(0 0 0 / .4); color-scheme: dark; }
.toast { left: 50%; bottom: 32px; transform: translateX(-50%); max-width: 80vw; padding: 10px 16px;
  border-radius: 8px; background: #1b1f2a; box-shadow: 0 4px 14px rgb(0 0 0 / .35); }
`;

/** Returns the current position of what a floating element is attached to. */
export type Locate = () => DOMRect | null;

export interface NoteActions {
  onOpenPanel(): void;
  onColor(color: Color): void;
  onCopy(): void;
  onCopyQuote(): void;
  onDelete(): void;
}

interface OpenNote {
  id: string;
  toolbar: HTMLElement;
  frame: HTMLIFrameElement;
  frameHeight: number;
  setColor(color: Color): void;
  place(): void;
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

  constructor(signal: AbortSignal) {
    const sheet = new CSSStyleSheet();
    sheet.replaceSync(STYLES);
    this.root.adoptedStyleSheets = [sheet];

    this.pen = createButton('pen', '高亮并保存', () => {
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
    const frame = document.createElement('iframe');
    frame.className = 'layer';
    frame.title = '笔记';
    frame.src = `${chrome.runtime.getURL('editor.html')}#${encodeURIComponent(id)}`;
    frame.addEventListener('load', () => frame.focus());

    // The layout is chosen once, so it does not jump around while the user types.
    const initial = locate();
    const split =
      initial !== null &&
      initial.top - MARGIN - TOOLBAR_HEIGHT >= MARGIN &&
      initial.bottom + MARGIN + EDITOR_MAX_HEIGHT <= innerHeight - MARGIN;
    const stackHeight = TOOLBAR_HEIGHT + GAP + EDITOR_MAX_HEIGHT;
    const above =
      initial !== null &&
      initial.bottom + MARGIN + stackHeight > innerHeight - MARGIN &&
      initial.top - MARGIN - stackHeight >= MARGIN;

    const offsetX = x - 24 - (initial?.left ?? 0);
    let last = initial ?? new DOMRect(x, innerHeight / 3, 0, 0);

    const place = () => {
      last = locate() ?? last;
      const height = note.frameHeight;
      const left = clamp(
        last.left + offsetX,
        MARGIN,
        Math.max(MARGIN, innerWidth - EDITOR_WIDTH - MARGIN),
      );
      let toolbarTop: number;
      let frameTop: number;
      if (split) {
        toolbarTop = last.top - MARGIN - TOOLBAR_HEIGHT;
        frameTop = last.bottom + MARGIN;
      } else {
        toolbarTop = above
          ? last.top - MARGIN - height - GAP - TOOLBAR_HEIGHT
          : last.bottom + MARGIN;
        frameTop = toolbarTop + TOOLBAR_HEIGHT + GAP;
      }
      frameTop = clamp(
        frameTop,
        MARGIN + TOOLBAR_HEIGHT + GAP,
        Math.max(MARGIN + TOOLBAR_HEIGHT + GAP, innerHeight - height - MARGIN),
      );
      toolbarTop = split
        ? clamp(toolbarTop, MARGIN, frameTop - TOOLBAR_HEIGHT - GAP)
        : frameTop - TOOLBAR_HEIGHT - GAP;
      frame.style.height = `${height}px`;
      moveTo(toolbar, left, toolbarTop);
      moveTo(frame, left, frameTop);
    };

    const note: OpenNote = {
      id,
      toolbar,
      frame,
      frameHeight: EDITOR_MIN_HEIGHT,
      setColor,
      place,
    };
    this.note = note;
    this.root.append(toolbar, frame);
    place();
  }

  setNoteColor(color: Color): void {
    this.note?.setColor(color);
  }

  closeNote(): void {
    if (!this.note) return;
    const { toolbar, frame } = this.note;
    this.note = null;
    toolbar.remove();
    frame.hidden = true;
    frame.blur();
    setTimeout(() => frame.remove(), EDITOR_LINGER_MS);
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
      button.title = COLOR_LABEL[option];
      button.setAttribute('aria-label', COLOR_LABEL[option]);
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

    const remove = createButton('trash', '删除', actions.onDelete);
    remove.classList.add('delete');
    toolbar.append(
      createButton('panel', '打开笔记汇总', actions.onOpenPanel),
      palette,
      createButton('copy', '复制文字', actions.onCopy),
      createButton('quote', '复制为 Markdown 引用', actions.onCopyQuote),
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
      note.frameHeight = clamp(event.data.height, EDITOR_MIN_HEIGHT, EDITOR_MAX_HEIGHT);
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
