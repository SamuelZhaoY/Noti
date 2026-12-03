import { isObject, isString } from '../shared/validate';

export type Provider = 'openai' | 'gemini';

export interface ProviderSettings {
  apiKey: string;
  model: string;
  /** Lets a proxy or an OpenAI-compatible service be used instead. */
  baseUrl: string;
}

export interface AiSettings {
  provider: Provider;
  openai: ProviderSettings;
  gemini: ProviderSettings;
}

export const PROVIDER_NAMES: Record<Provider, string> = { openai: 'OpenAI', gemini: 'Gemini' };

export const DEFAULT_SETTINGS: AiSettings = {
  provider: 'openai',
  openai: { apiKey: '', model: 'gpt-4.1-mini', baseUrl: 'https://api.openai.com/v1' },
  gemini: {
    apiKey: '',
    model: 'gemini-2.5-flash',
    baseUrl: 'https://generativelanguage.googleapis.com/v1beta',
  },
};

const STORAGE_KEY = 'aiSettings';

function toProviderSettings(value: unknown, fallback: ProviderSettings): ProviderSettings {
  const v = isObject(value) ? value : {};
  const pick = (key: keyof ProviderSettings) => {
    const field = v[key];
    return isString(field) && field.trim() ? field.trim() : fallback[key];
  };
  return { apiKey: isString(v.apiKey) ? v.apiKey.trim() : '', model: pick('model'), baseUrl: pick('baseUrl') };
}

export function toAiSettings(value: unknown): AiSettings {
  const v = isObject(value) ? value : {};
  return {
    provider: v.provider === 'gemini' ? 'gemini' : 'openai',
    openai: toProviderSettings(v.openai, DEFAULT_SETTINGS.openai),
    gemini: toProviderSettings(v.gemini, DEFAULT_SETTINGS.gemini),
  };
}

// chrome.storage.local is closed to content scripts (see the service worker), so web pages
// cannot read the keys.
export async function loadAiSettings(): Promise<AiSettings> {
  const stored = await chrome.storage.local.get(STORAGE_KEY);
  return toAiSettings(stored[STORAGE_KEY]);
}

export async function saveAiSettings(settings: AiSettings): Promise<void> {
  await chrome.storage.local.set({ [STORAGE_KEY]: toAiSettings(settings) });
}

export const activeSettings = (settings: AiSettings): ProviderSettings =>
  settings[settings.provider];
