import { isObject, isString } from '../shared/validate';
import type { ChatMessage, Selection } from './chat';

const STORAGE_KEY = 'aiChat';
/** The panel keeps a little more than the model sees, so earlier answers can be reread. */
export const MAX_STORED = 100;

function toSelection(value: unknown): Selection | undefined {
  if (!isObject(value) || !isString(value.text)) return undefined;
  return {
    text: value.text,
    title: isString(value.title) ? value.title : '',
    url: isString(value.url) ? value.url : '',
  };
}

export function toHistory(value: unknown): ChatMessage[] {
  if (!Array.isArray(value)) return [];
  return value.flatMap((m): ChatMessage[] => {
    if (!isObject(m) || !isString(m.id) || !isString(m.content)) return [];
    if (m.role !== 'user' && m.role !== 'assistant') return [];
    const selection = toSelection(m.selection);
    return [
      {
        id: m.id,
        role: m.role,
        content: m.content,
        ...(selection && { selection }),
        ...(m.stopped === true && { stopped: true }),
      },
    ];
  });
}

export async function loadHistory(): Promise<ChatMessage[]> {
  const stored = await chrome.storage.local.get(STORAGE_KEY);
  return toHistory(stored[STORAGE_KEY]);
}

export async function saveHistory(messages: ChatMessage[]): Promise<void> {
  await chrome.storage.local.set({ [STORAGE_KEY]: messages.slice(-MAX_STORED) });
}

/** Calls back when another window's panel changes the conversation. */
export function onHistoryChanged(callback: (messages: ChatMessage[]) => void): () => void {
  const listener = (changes: Record<string, chrome.storage.StorageChange>, area: string) => {
    if (area === 'local' && STORAGE_KEY in changes) callback(toHistory(changes[STORAGE_KEY].newValue));
  };
  chrome.storage.onChanged.addListener(listener);
  return () => chrome.storage.onChanged.removeListener(listener);
}
