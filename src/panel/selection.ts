import { useEffect, useRef, useState } from 'preact/hooks';
import { MAX_SELECTION_LENGTH, type Selection } from '../ai/chat';
import { isWebUrl } from '../shared/url';

function readPageSelection(): string {
  return getSelection()?.toString() ?? '';
}

function tidy(text: string): string {
  const clean = text.replace(/[ \t]+\n/g, '\n').replace(/\n{3,}/g, '\n\n').trim();
  return clean.length > MAX_SELECTION_LENGTH ? `${clean.slice(0, MAX_SELECTION_LENGTH)}…` : clean;
}

/** The text selected in this window's active tab, from the top page or any frame in it. */
export async function readSelection(): Promise<Selection | null> {
  const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
  const tabId = tab?.id;
  if (tabId === undefined || !isWebUrl(tab.url)) return null;
  const run = (allFrames: boolean) =>
    chrome.scripting.executeScript({ target: { tabId, allFrames }, func: readPageSelection });
  let results: Awaited<ReturnType<typeof run>>;
  try {
    results = await run(true);
  } catch {
    try {
      results = await run(false); // A frame refused the script; the top page may not.
    } catch {
      return null; // Pages such as the Chrome Web Store allow no scripts at all.
    }
  }
  const texts = results
    .sort((a, b) => a.frameId - b.frameId)
    .map((r) => (typeof r.result === 'string' ? tidy(r.result) : ''));
  const text = texts.find(Boolean);
  return text ? { text, title: tab.title ?? '', url: tab.url ?? '' } : null;
}

/**
 * Follows the selection in the active tab. Chrome has no event for a selection in another
 * document, so it is read again whenever the user may have changed it: on returning to the
 * panel, on switching tabs, and through `refresh`.
 */
export function usePageSelection(): {
  selection: Selection | null;
  refresh: () => Promise<Selection | null>;
} {
  const [selection, setSelection] = useState<Selection | null>(null);
  const latest = useRef(0);

  const refresh = async () => {
    const id = ++latest.current;
    const next = await readSelection().catch(() => null);
    if (id === latest.current) {
      setSelection((previous) =>
        previous?.text === next?.text && previous?.url === next?.url ? previous : next,
      );
    }
    return next;
  };

  useEffect(() => {
    const update = () => void refresh();
    const onUpdated = (_tabId: number, change: chrome.tabs.OnUpdatedInfo) => {
      if (change.url || change.status === 'complete') update();
    };
    update();
    window.addEventListener('focus', update);
    chrome.tabs.onActivated.addListener(update);
    chrome.tabs.onUpdated.addListener(onUpdated);
    return () => {
      window.removeEventListener('focus', update);
      chrome.tabs.onActivated.removeListener(update);
      chrome.tabs.onUpdated.removeListener(onUpdated);
    };
  }, []);

  return { selection, refresh };
}
