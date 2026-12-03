import type { PanelMessage } from '../shared/messages';

/** Adds Markdown to the note open in this window's active tab. False if none is open. */
export async function insertIntoOpenNote(markdown: string): Promise<boolean> {
  const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
  if (tab?.id === undefined) return false;
  const message: PanelMessage = { type: 'editor:insert', tabId: tab.id, markdown };
  try {
    return (await chrome.runtime.sendMessage(message)) === true;
  } catch {
    return false; // No editor answered.
  }
}
