import { t } from '../i18n';
import type { EditorSize } from './editor-size';
import type { Color, Highlight, HighlightDraft, NoteDoc, PageHighlight } from './types';

/** Requests handled by the service worker, mapped to their results. */
export interface Requests {
  // From web pages (and the extension's own pages):
  'page:load': {
    payload: { url: string };
    result: { highlights: PageHighlight[]; revealId: string | null; editorSize: EditorSize };
  };
  'highlight:create': { payload: HighlightDraft; result: PageHighlight };
  'highlight:color': { payload: { id: string; color: Color }; result: null };
  'highlight:delete': { payload: { id: string }; result: null };
  'editor:size': { payload: EditorSize; result: null };
  'panel:open': { payload: null; result: null };
  // Only from the extension's own pages:
  'note:save': { payload: { id: string; note: NoteDoc | null; tags: string[] }; result: null };
  'highlight:reveal': { payload: { id: string }; result: null };
  'data:imported': { payload: null; result: null };
}

export type RequestType = keyof Requests;

export type RequestMessage = {
  [T in RequestType]: { type: T; payload: Requests[T]['payload'] };
}[RequestType];

export type Response<T extends RequestType> =
  | { ok: true; result: Requests[T]['result'] }
  | { ok: false; error: string };

/** Messages the service worker sends to content scripts. */
export type TabMessage =
  | { type: 'tab:highlight-selection' }
  | { type: 'tab:frame-unsupported' }
  | { type: 'tab:refresh' }
  | { type: 'tab:reveal'; id: string };

/** Messages the editor iframe posts to the content script that hosts it. */
export type EditorMessage = { type: 'editor:resize'; height: number } | { type: 'editor:close' };

/** Sent from the web page to the note editor's iframe. */
export type HostMessage = { type: 'host:focus' };

/**
 * Sent from the panel to the note editors in every tab, through the extension rather than
 * the web page, so a page cannot fake it. The editor in tab `tabId` answers `true`.
 */
export type PanelMessage = { type: 'editor:insert'; tabId: number; markdown: string };

export async function request<T extends RequestType>(
  type: T,
  payload: Requests[T]['payload'],
): Promise<Requests[T]['result']> {
  const response: Response<T> | undefined = await chrome.runtime.sendMessage({ type, payload });
  if (!response) throw new Error(t('error.noResponse'));
  if (!response.ok) throw new Error(response.error);
  return response.result;
}

export function toPageHighlight(h: Highlight): PageHighlight {
  return { id: h.id, pageKey: h.pageKey, text: h.text, anchor: h.anchor, color: h.color };
}
