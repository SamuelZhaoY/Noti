import * as store from '../db/store';
import { db } from '../db/db';
import { initLocale, onLocaleChange, t, type MessageKey } from '../i18n';
import { toEditorSize, type EditorSize } from '../shared/editor-size';
import {
  toPageHighlight,
  type RequestMessage,
  type Requests,
  type RequestType,
  type TabMessage,
} from '../shared/messages';
import { COLORS, type Color, type Highlight } from '../shared/types';
import { isWebUrl, toPageKey } from '../shared/url';
import { isAnchor, isObject, isString } from '../shared/validate';

type Sender = chrome.runtime.MessageSender;
type Handlers = {
  [T in RequestType]: (
    payload: Requests[T]['payload'],
    sender: Sender,
  ) => Promise<Requests[T]['result']>;
};

const MENU_ID = 'highlight-selection';
const REVEAL_TIMEOUT_MS = 60_000;
const MAX_TEXT_LENGTH = 200_000;

// ---- Who may do what ----

// Error messages and the menu use the language the user chose.
const localeReady = initLocale();
onLocaleChange(() => {
  chrome.contextMenus.update(MENU_ID, { title: t('menu.highlight') }, () => void chrome.runtime.lastError);
});

const EXTENSION_ORIGIN = new URL(chrome.runtime.getURL('')).origin;
const isExtensionPage = (sender: Sender) => sender.origin === EXTENSION_ORIGIN;

/** An error for the user, translated when it is sent: the language may still be loading. */
class UserError extends Error {
  constructor(readonly key: MessageKey) {
    super(key);
  }
}

function assert(condition: unknown, key: MessageKey): asserts condition {
  if (!condition) throw new UserError(key);
}

/** A web page may only act on its own site's data, even if its content script is compromised. */
function assertUrlAllowed(url: unknown, sender: Sender): asserts url is string {
  assert(isWebUrl(url), 'error.unsupportedPage');
  assert(isExtensionPage(sender) || new URL(url).origin === sender.origin, 'error.forbidden');
}

async function assertHighlightAllowed(id: unknown, sender: Sender): Promise<void> {
  assert(isString(id), 'error.badRequest');
  const highlight = await db.highlights.get(id);
  assert(highlight, 'error.noteDeleted');
  assertUrlAllowed(highlight.pageKey, sender);
}

// ---- Settings and pending reveals ----

async function getLastColor(): Promise<Color> {
  const { lastColor } = await chrome.storage.local.get('lastColor');
  return COLORS.find((color) => color === lastColor) ?? COLORS[0];
}

async function getEditorSize(): Promise<EditorSize> {
  const { editorSize } = await chrome.storage.local.get('editorSize');
  return toEditorSize(editorSize);
}

interface PendingReveal {
  id: string;
  pageKey: string;
  expiresAt: number;
}

/** Returns the highlight this page was opened to show, once. */
async function takePendingReveal(pageKey: string): Promise<string | null> {
  const { pendingReveal } = await chrome.storage.session.get('pendingReveal');
  const pending = pendingReveal as PendingReveal | undefined;
  if (pending?.pageKey !== pageKey) return null;
  await chrome.storage.session.remove('pendingReveal');
  return pending.expiresAt > Date.now() ? pending.id : null;
}

// ---- Talking to tabs ----

async function sendToTab(tabId: number, message: TabMessage): Promise<boolean> {
  try {
    await chrome.tabs.sendMessage(tabId, message, { frameId: 0 });
    return true;
  } catch {
    return false; // No content script there, e.g. a chrome:// page or an unloaded tab.
  }
}

async function tabsShowing(pageKey?: string): Promise<(chrome.tabs.Tab & { id: number })[]> {
  const tabs = await chrome.tabs.query({ url: ['http://*/*', 'https://*/*'] });
  return tabs.filter(
    (tab): tab is chrome.tabs.Tab & { id: number } =>
      tab.id !== undefined && (!pageKey || (isWebUrl(tab.url) && toPageKey(tab.url) === pageKey)),
  );
}

async function refreshTabs(pageKey?: string): Promise<void> {
  const tabs = await tabsShowing(pageKey);
  await Promise.all(tabs.map((tab) => sendToTab(tab.id, { type: 'tab:refresh' })));
}

async function reveal(highlight: Highlight): Promise<void> {
  const page = await db.pages.get(highlight.pageKey);
  assert(page, 'error.pageMissing');
  const pendingReveal: PendingReveal = {
    id: highlight.id,
    pageKey: highlight.pageKey,
    expiresAt: Date.now() + REVEAL_TIMEOUT_MS,
  };
  // Saved before the tab opens, so the page cannot load before this is ready.
  await chrome.storage.session.set({ pendingReveal });

  const tabs = await tabsShowing(highlight.pageKey);
  const tab = tabs.find((candidate) => candidate.active) ?? tabs[0];
  if (!tab) {
    await chrome.tabs.create({ url: page.url });
    return;
  }
  await chrome.tabs.update(tab.id, { active: true });
  await chrome.windows.update(tab.windowId, { focused: true });
  // If the tab was unloaded, it reloads and picks up `pendingReveal` by itself.
  if (await sendToTab(tab.id, { type: 'tab:reveal', id: highlight.id })) {
    await chrome.storage.session.remove('pendingReveal');
  }
}

// ---- Requests ----

const handlers: Handlers = {
  async 'page:load'({ url }, sender) {
    assertUrlAllowed(url, sender);
    const pageKey = toPageKey(url);
    const highlights = await store.listByPage(pageKey);
    return {
      highlights: highlights.map(toPageHighlight),
      revealId: await takePendingReveal(pageKey),
      editorSize: await getEditorSize(),
    };
  },

  async 'highlight:create'(draft, sender) {
    assert(isObject(draft) && isObject(draft.page), 'error.badRequest');
    const { page, text, anchor } = draft;
    assertUrlAllowed(page.url, sender);
    assert(isString(page.title) && isString(page.siteName) && isString(text), 'error.badRequest');
    assert(isAnchor(anchor), 'error.badRequest');
    assert(
      text.length <= MAX_TEXT_LENGTH && anchor.exact.length <= MAX_TEXT_LENGTH,
      'error.selectionTooLong',
    );
    const highlight = await store.createHighlight(draft, await getLastColor());
    // Other tabs may be showing the same page.
    void refreshTabs(highlight.pageKey);
    return toPageHighlight(highlight);
  },

  async 'highlight:color'({ id, color }, sender) {
    assert(COLORS.includes(color), 'error.badRequest');
    await assertHighlightAllowed(id, sender);
    const updated = await store.updateHighlight(id, { color });
    assert(updated, 'error.noteDeleted');
    await chrome.storage.local.set({ lastColor: color });
    void refreshTabs(updated.pageKey);
    return null;
  },

  async 'highlight:delete'({ id }, sender) {
    await assertHighlightAllowed(id, sender);
    const deleted = await store.deleteHighlight(id);
    if (deleted) void refreshTabs(deleted.pageKey);
    return null;
  },

  async 'editor:size'(size) {
    await chrome.storage.local.set({ editorSize: toEditorSize(size) });
    void refreshTabs(); // Every open page should use the new size.
    return null;
  },

  async 'panel:open'(_payload, sender) {
    assert(sender.tab, 'error.badRequest');
    // Must be called synchronously: it needs the user gesture behind the message.
    await chrome.sidePanel.open({ windowId: sender.tab.windowId });
    return null;
  },

  async 'note:save'({ id, note, tags }, sender) {
    assert(isExtensionPage(sender), 'error.forbidden');
    const updated = await store.updateHighlight(id, { note, tags });
    assert(updated, 'error.noteDeleted');
    return null;
  },

  async 'highlight:reveal'({ id }, sender) {
    assert(isExtensionPage(sender), 'error.forbidden');
    const highlight = await db.highlights.get(id);
    assert(highlight, 'error.noteDeleted');
    await reveal(highlight);
    return null;
  },

  async 'data:imported'(_payload, sender) {
    assert(isExtensionPage(sender), 'error.forbidden');
    await refreshTabs();
    return null;
  },
};

chrome.runtime.onMessage.addListener((message: RequestMessage, sender, sendResponse) => {
  if (sender.id !== chrome.runtime.id || !Object.hasOwn(handlers, message?.type)) return false;
  const handler = handlers[message.type] as (
    payload: unknown,
    sender: Sender,
  ) => Promise<unknown>;
  handler(message.payload, sender).then(
    (result) => sendResponse({ ok: true, result }),
    async (error: unknown) => {
      console.error(message.type, error);
      await localeReady;
      const text =
        error instanceof UserError ? t(error.key) : error instanceof Error ? error.message : String(error);
      sendResponse({ ok: false, error: text });
    },
  );
  return true; // Keeps the channel open for the asynchronous response.
});

// ---- Browser integration ----

chrome.contextMenus.onClicked.addListener((info, tab) => {
  if (info.menuItemId !== MENU_ID || tab?.id === undefined) return;
  void sendToTab(tab.id, {
    type: info.frameId ? 'tab:frame-unsupported' : 'tab:highlight-selection',
  });
});

chrome.runtime.onInstalled.addListener(async () => {
  await Promise.all([chrome.contextMenus.removeAll(), localeReady]);
  chrome.contextMenus.create({
    id: MENU_ID,
    title: t('menu.highlight'),
    contexts: ['selection'],
    documentUrlPatterns: ['http://*/*', 'https://*/*'],
  });

  // Pages that are already open should work without a reload.
  for (const tab of await tabsShowing()) {
    if (tab.discarded) continue;
    const target = { tabId: tab.id };
    try {
      await chrome.scripting.insertCSS({ target, files: ['content.css'] });
      await chrome.scripting.executeScript({ target, files: ['content.js'] });
    } catch {
      // Some pages, such as the Chrome Web Store, do not allow content scripts.
    }
  }
});

void chrome.sidePanel.setPanelBehavior({ openPanelOnActionClick: true });
// Content scripts never need these areas; keep compromised pages away from them.
void chrome.storage.local.setAccessLevel({ accessLevel: 'TRUSTED_CONTEXTS' });
