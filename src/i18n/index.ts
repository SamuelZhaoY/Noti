import { en } from './en';
import { zh } from './zh';

export type Locale = 'zh' | 'en';
/** What the user chose: a language, or whatever the browser uses. */
export type LocaleSetting = 'auto' | Locale;
export type MessageKey = keyof typeof zh;

export const LOCALE_SETTINGS: LocaleSetting[] = ['auto', 'zh', 'en'];
/** Each language is named in itself, so it can be found whatever is shown now. */
export const LOCALE_NAMES: Record<Locale, string> = { zh: '中文', en: 'English' };

const MESSAGES: Record<Locale, Record<MessageKey, string>> = { zh, en };
// In chrome.storage.sync, which content scripts can read (unlike storage.local), and which
// follows the user to their other devices.
const STORAGE_KEY = 'locale';

const hasStorage = () => typeof chrome !== 'undefined' && !!chrome.storage?.sync;

export function browserLocale(): Locale {
  const language =
    (typeof chrome !== 'undefined' && chrome.i18n?.getUILanguage?.()) ||
    (typeof navigator !== 'undefined' ? navigator.language : '');
  return language.toLowerCase().startsWith('zh') ? 'zh' : 'en';
}

export const toLocaleSetting = (value: unknown): LocaleSetting =>
  value === 'zh' || value === 'en' ? value : 'auto';

export const resolveLocale = (setting: LocaleSetting): Locale =>
  setting === 'auto' ? browserLocale() : setting;

let setting: LocaleSetting = 'auto';
let current: Locale = browserLocale();
const listeners = new Set<() => void>();

/** Switches the language in this page only. Tests use it directly. */
export function applyLocale(next: LocaleSetting): void {
  const changed = next !== setting;
  setting = next;
  const resolved = resolveLocale(next);
  // Only in the extension's own pages: a content script must not touch the web page.
  if (typeof document !== 'undefined' && location.protocol === 'chrome-extension:') {
    document.documentElement.lang = resolved === 'zh' ? 'zh-CN' : 'en';
  }
  if (resolved === current && !changed) return;
  current = resolved;
  for (const listener of listeners) listener();
}

export const locale = (): Locale => current;
export const localeSetting = (): LocaleSetting => setting;

/** The text for `key` in the current language, with `{name}` filled in from `params`. */
export function t(key: MessageKey, params?: Record<string, string | number>): string {
  const text = MESSAGES[current][key] ?? zh[key];
  if (!params) return text;
  return text.replace(/\{(\w+)\}/g, (match, name: string) =>
    Object.hasOwn(params, name) ? String(params[name]) : match,
  );
}

/**
 * Calls back after the language or the user's choice changes, in this page or in any other
 * part of the extension.
 */
export function onLocaleChange(listener: () => void): () => void {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

let started: Promise<void> | null = null;

/** Loads the user's choice and follows changes to it. Safe to call more than once. */
export function initLocale(): Promise<void> {
  started ??= (async () => {
    if (!hasStorage()) return;
    chrome.storage.onChanged.addListener((changes, area) => {
      if (area === 'sync' && STORAGE_KEY in changes) {
        applyLocale(toLocaleSetting(changes[STORAGE_KEY].newValue));
      }
    });
    try {
      const stored = await chrome.storage.sync.get(STORAGE_KEY);
      applyLocale(toLocaleSetting(stored[STORAGE_KEY]));
    } catch {
      // Storage is unavailable, e.g. the extension was just reloaded: use the browser's.
    }
  })();
  return started;
}

export async function saveLocaleSetting(next: LocaleSetting): Promise<void> {
  applyLocale(next);
  if (hasStorage()) await chrome.storage.sync.set({ [STORAGE_KEY]: next });
}
