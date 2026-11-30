import { liveQuery } from 'dexie';
import { useEffect, useState } from 'preact/hooks';
import { readSnapshot, type Snapshot } from '../db/store';
import { isWebUrl, toPageKey } from '../shared/url';

/** The whole database, kept up to date with changes made anywhere in the extension. */
export function useSnapshot(onError: (error: unknown) => void): Snapshot | null {
  const [snapshot, setSnapshot] = useState<Snapshot | null>(null);
  useEffect(() => {
    const subscription = liveQuery(readSnapshot).subscribe({ next: setSnapshot, error: onError });
    return () => subscription.unsubscribe();
  }, []);
  return snapshot;
}

/** The key of the page shown in this window's active tab. */
export function useCurrentPageKey(): string | null {
  const [pageKey, setPageKey] = useState<string | null>(null);
  useEffect(() => {
    const update = async () => {
      const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
      setPageKey(isWebUrl(tab?.url) ? toPageKey(tab.url) : null);
    };
    const onActivated = () => void update();
    const onUpdated = (_tabId: number, change: { url?: string }) => {
      if (change.url) void update();
    };
    void update();
    chrome.tabs.onActivated.addListener(onActivated);
    chrome.tabs.onUpdated.addListener(onUpdated);
    return () => {
      chrome.tabs.onActivated.removeListener(onActivated);
      chrome.tabs.onUpdated.removeListener(onUpdated);
    };
  }, []);
  return pageKey;
}
