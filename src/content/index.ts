import { initLocale, locale, onLocaleChange, t } from '../i18n';
import { request, type TabMessage } from '../shared/messages';
import type { Color, PageHighlight, PageMeta } from '../shared/types';
import { toPageKey } from '../shared/url';
import { buildTextModel, describeRange, isIntact, resolveAnchor } from './anchor';
import { copyText } from './clipboard';
import { Overlay } from './overlay';
import { boundsOf, clearPaint, flash, isClickOn, paint } from './painter';

interface Item {
  highlight: PageHighlight;
  /** null while the text cannot be found in the page. */
  ranges: Range[] | null;
}

const MIN_CHECK_DELAY_MS = 300;
/** Keeps re-checking a constantly changing page below about 5% of one CPU core. */
const CHECK_COST_FACTOR = 20;
const REVEAL_TIMEOUT_MS = 10_000;

function start(): void {
  // After an update or a second injection, the previous copy must let go of the page.
  const teardownEvent = `gz-highlighter:teardown:${chrome.runtime.id}`;
  document.dispatchEvent(new CustomEvent(teardownEvent));

  const lifetime = new AbortController();
  const { signal } = lifetime;
  const overlay = new Overlay(signal);
  const items = new Map<string, Item>();

  let pageKey = toPageKey(location.href);
  let loadCount = 0;
  let checkTimer = 0;
  let checkCost = 0;
  let observing = false;
  let reveal: { id: string; timer: number } | null = null;

  // ---- Lifecycle ----

  function teardown(): void {
    lifetime.abort();
    observer.disconnect();
    clearTimeout(checkTimer);
    if (reveal) clearTimeout(reveal.timer);
    clearPaint();
    overlay.destroy();
    try {
      chrome.runtime.onMessage.removeListener(onMessage);
    } catch {
      // The extension was reloaded, so its APIs are already gone.
    }
  }

  /** False once the extension has been reloaded, updated or removed. */
  function isAlive(): boolean {
    if (chrome.runtime?.id) return true;
    if (!signal.aborted) teardown();
    return false;
  }

  async function attempt(action: () => Promise<unknown>): Promise<void> {
    if (!isAlive()) return;
    try {
      await action();
    } catch (error) {
      if (isAlive()) overlay.showToast(error instanceof Error ? error.message : String(error));
    }
  }

  // ---- Loading and anchoring ----

  async function load(): Promise<void> {
    const requestId = ++loadCount;
    const url = location.href;
    const result = await request('page:load', { url });
    if (signal.aborted || requestId !== loadCount || toPageKey(url) !== pageKey) return;

    overlay.setEditorSize(result.editorSize);
    const previous = new Map(items);
    items.clear();
    for (const highlight of result.highlights) {
      const ranges = previous.get(highlight.id)?.ranges ?? null;
      items.set(highlight.id, { highlight, ranges });
    }
    syncOpenNote();
    updateObserver();
    anchorItems();
    if (result.revealId) startReveal(result.revealId);
  }

  function syncOpenNote(): void {
    if (!overlay.openNoteId) return;
    const open = items.get(overlay.openNoteId);
    if (open) overlay.setNoteColor(open.highlight.color);
    else overlay.closeNote();
  }

  function anchorItems(): void {
    const startedAt = performance.now();
    for (const item of items.values()) {
      if (item.ranges && !isIntact(item.ranges, item.highlight.anchor)) item.ranges = null;
    }
    const missing = [...items.values()].filter((item) => !item.ranges);
    if (missing.length && document.body) {
      const model = buildTextModel(document.body);
      for (const item of missing) item.ranges = resolveAnchor(model, item.highlight.anchor);
    }
    repaint();
    checkCost = performance.now() - startedAt;
    if (reveal) tryReveal();
  }

  function repaint(): void {
    paint(
      [...items.values()].flatMap(({ highlight, ranges }) =>
        ranges ? [{ color: highlight.color, ranges }] : [],
      ),
    );
  }

  // Content can arrive late or be re-rendered, so check again whenever the page changes.
  const observer = new MutationObserver(() => {
    if (checkTimer) return;
    checkTimer = window.setTimeout(() => {
      checkTimer = 0;
      if (isAlive()) anchorItems();
    }, Math.max(MIN_CHECK_DELAY_MS, checkCost * CHECK_COST_FACTOR));
  });

  function updateObserver(): void {
    if (items.size > 0 === observing) return;
    observing = !observing;
    if (observing) {
      observer.observe(document, { childList: true, characterData: true, subtree: true });
    } else {
      observer.disconnect();
    }
  }

  function onUrlChange(): void {
    if (!isAlive()) return;
    const next = toPageKey(location.href);
    if (next === pageKey) return;
    pageKey = next;
    items.clear();
    overlay.hidePen();
    overlay.closeNote();
    cancelReveal();
    updateObserver();
    repaint();
    void attempt(load);
  }

  // ---- Scrolling to a highlight ----

  function cancelReveal(): void {
    if (reveal) clearTimeout(reveal.timer);
    reveal = null;
  }

  function startReveal(id: string): void {
    cancelReveal();
    const timer = window.setTimeout(() => {
      reveal = null;
      overlay.showToast(t('content.anchorLost'));
    }, REVEAL_TIMEOUT_MS);
    reveal = { id, timer };
    tryReveal();
  }

  function tryReveal(): void {
    const ranges = reveal && items.get(reveal.id)?.ranges;
    if (!ranges) return;
    cancelReveal();
    ranges[0].startContainer.parentElement?.scrollIntoView({ block: 'center', behavior: 'instant' });
    // A single text node can be taller than the screen, for example in a long code block.
    const rect = ranges[0].getBoundingClientRect();
    if (rect.top < 0 || rect.top > innerHeight) {
      window.scrollBy({ top: rect.top - innerHeight / 2, behavior: 'instant' });
    }
    flash(ranges);
  }

  // ---- Creating highlights ----

  function readSelection(): { range: Range; text: string } | null {
    const selection = getSelection();
    if (!selection?.rangeCount || selection.isCollapsed) return null;
    const text = selection.toString().trim();
    if (!text) return null;
    const range = selection.getRangeAt(0).cloneRange();
    const container = range.commonAncestorContainer;
    const element = container instanceof Element ? container : container.parentElement;
    if (element instanceof HTMLElement && element.isContentEditable) return null;
    return { range, text };
  }

  function readPageMeta(): PageMeta {
    const siteName = ['og:site_name', 'application-name', 'apple-mobile-web-app-title']
      .map((name) =>
        document
          .querySelector<HTMLMetaElement>(`meta[property="${name}"], meta[name="${name}"]`)
          ?.content.trim(),
      )
      .find(Boolean);
    return { url: location.href, title: document.title.trim(), siteName: siteName ?? '' };
  }

  /** Returns the new highlight, or the one that already covers the same text. */
  async function createHighlight(
    { range, text }: { range: Range; text: string },
  ): Promise<Item | undefined> {
    const anchor = document.body && describeRange(buildTextModel(document.body), range);
    if (!anchor) throw new Error(t('content.unsupported'));

    let item = [...items.values()].find(({ highlight: { anchor: other } }) =>
      other.exact === anchor.exact && other.start === anchor.start);
    if (!item) {
      const highlight = await request('highlight:create', { page: readPageMeta(), text, anchor });
      if (signal.aborted) return undefined;
      if (highlight.pageKey === pageKey) {
        item = { highlight, ranges: null };
        items.set(highlight.id, item);
        updateObserver();
        anchorItems();
      }
    }
    getSelection()?.removeAllRanges();
    return item;
  }

  function showPenAt(event: MouseEvent): void {
    if (!isAlive() || overlay.contains(event)) return;
    const { clientX, clientY } = event;
    // The browser updates the selection only after this event.
    setTimeout(() => {
      const selected = readSelection();
      if (signal.aborted || !selected) return;
      overlay.showPen(clientX, clientY, () => boundsOf([selected.range]), () => {
        void attempt(async () => {
          const item = await createHighlight(selected);
          // The pen looks like an edit button, so it also opens the note.
          if (item && items.get(item.highlight.id) === item) openNote(item, clientX);
        });
      });
    });
  }

  // ---- Opening notes ----

  function findClicked(event: MouseEvent): Item | undefined {
    // Where highlights overlap, the shortest one is otherwise the hardest to reach.
    return [...items.values()]
      .filter(({ ranges }) => ranges && isClickOn(ranges, event))
      .sort((a, b) => a.highlight.anchor.exact.length - b.highlight.anchor.exact.length)[0];
  }

  function openNote({ highlight }: Item, x: number): void {
    const { id, text } = highlight;
    const locate = () => {
      const ranges = items.get(id)?.ranges;
      return ranges ? boundsOf(ranges) : null;
    };
    const copy = (value: string) =>
      attempt(async () => {
        await copyText(value);
        overlay.showToast(t('content.copied'));
      });

    overlay.openNote(id, highlight.color, x, locate, {
      onOpenPanel: () => void attempt(() => request('panel:open', null)),
      onResize: (size) => void attempt(() => request('editor:size', size)),
      onColor: (color: Color) =>
        void attempt(async () => {
          await request('highlight:color', { id, color });
          const item = items.get(id);
          if (!item) return;
          item.highlight = { ...item.highlight, color };
          syncOpenNote();
          repaint();
        }),
      onCopy: () => void copy(text),
      onCopyQuote: () => {
        const quote = text.replace(/^/gm, '> ');
        void copy(`${quote}\n\n[${document.title || location.href}](<${location.href}>)`);
      },
      onDelete: () =>
        void attempt(async () => {
          await request('highlight:delete', { id });
          items.delete(id);
          syncOpenNote();
          updateObserver();
          repaint();
        }),
    });
  }

  function onClick(event: MouseEvent): void {
    if (overlay.contains(event) || event.button !== 0 || !isAlive()) return;
    if (event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
    if (readSelection()) return; // The end of a drag, not a click.
    const item = findClicked(event);
    if (!item) return;
    // A plain click on highlighted link text opens the note; Cmd/Ctrl+click follows the link.
    if (event.target instanceof Element && event.target.closest('a[href]')) {
      event.preventDefault();
      event.stopImmediatePropagation();
    }
    if (item.highlight.id !== overlay.openNoteId) openNote(item, event.clientX);
    else overlay.focusNote(); // The click took the focus away from the editor.
  }

  // ---- Wiring ----

  function onMessage(message: TabMessage): void {
    switch (message.type) {
      case 'tab:refresh':
        void attempt(load);
        break;
      case 'tab:reveal':
        startReveal(message.id);
        break;
      case 'tab:frame-unsupported':
        overlay.showToast(t('content.frameUnsupported'));
        break;
      case 'tab:highlight-selection': {
        overlay.hidePen();
        const selected = readSelection();
        if (selected) void attempt(() => createHighlight(selected));
        else overlay.showToast(t('content.unsupported'));
        break;
      }
    }
  }

  const capture = { capture: true, signal };
  document.addEventListener(teardownEvent, teardown, { signal });
  chrome.runtime.onMessage.addListener(onMessage);
  window.addEventListener('pointerdown', (event) => {
    if (overlay.contains(event)) return;
    overlay.hidePen();
    // Clicking the same highlight again must not reload the editor while it is saving.
    if (findClicked(event)?.highlight.id !== overlay.openNoteId) overlay.closeNote();
  }, capture);
  window.addEventListener('mouseup', showPenAt, capture);
  window.addEventListener('contextmenu', showPenAt, capture);
  window.addEventListener('click', onClick, capture);
  window.addEventListener('keydown', (event) => {
    if (event.key !== 'Escape') return;
    overlay.hidePen();
    overlay.closeNote();
  }, capture);
  document.addEventListener('selectionchange', () => {
    if (getSelection()?.isCollapsed) overlay.hidePen();
  }, { signal });
  // Single-page apps change the URL without loading a new page.
  window.navigation?.addEventListener('currententrychange', onUrlChange, { signal });
  window.addEventListener('popstate', onUrlChange, { signal });
  window.addEventListener('hashchange', onUrlChange, { signal });
  // Pages restored from the back/forward cache may be out of date.
  window.addEventListener('pageshow', (event) => {
    if (event.persisted) void attempt(load);
  }, { signal });

  void attempt(load);
}

// The overlay's labels are set as it is built, so a new language rebuilds it.
void initLocale().then(() => {
  let shown = locale();
  start();
  onLocaleChange(() => {
    if (locale() === shown) return;
    shown = locale();
    start();
  });
});
