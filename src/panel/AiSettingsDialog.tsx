import { useEffect, useRef, useState } from 'preact/hooks';
import { t } from '../i18n';
import {
  DEFAULT_SETTINGS,
  PROVIDER_NAMES,
  type AiSettings,
  type Provider,
  type ProviderSettings,
} from '../ai/settings';

interface Props {
  settings: AiSettings;
  onSave: (settings: AiSettings) => void;
  onCancel: () => void;
}

const PROVIDERS: Provider[] = ['openai', 'gemini'];

export function AiSettingsDialog({ settings, onSave, onCancel }: Props) {
  const ref = useRef<HTMLDialogElement>(null);
  const [draft, setDraft] = useState(settings);
  useEffect(() => ref.current?.showModal(), []);

  const { provider } = draft;
  const current = draft[provider];
  const update = (field: keyof ProviderSettings, value: string) =>
    setDraft({ ...draft, [provider]: { ...current, [field]: value } });

  return (
    <dialog ref={ref} class="ai-settings" onClose={onCancel}>
      <form
        method="dialog"
        onSubmit={(event) => {
          event.preventDefault();
          onSave(draft);
        }}
      >
        <h2>{t('ai.settingsTitle')}</h2>
        <div class="tabs" role="group" aria-label={t('ai.service')}>
          {PROVIDERS.map((p) => (
            <button
              key={p}
              type="button"
              aria-pressed={provider === p}
              onClick={() => setDraft({ ...draft, provider: p })}
            >
              {PROVIDER_NAMES[p]}
            </button>
          ))}
        </div>
        <label class="field">
          <span>API Key</span>
          <input
            type="password"
            autocomplete="off"
            spellcheck={false}
            placeholder={provider === 'openai' ? 'sk-…' : 'AIza…'}
            value={current.apiKey}
            onInput={(event) => update('apiKey', event.currentTarget.value)}
          />
        </label>
        <label class="field">
          <span>{t('ai.model')}</span>
          <input
            type="text"
            spellcheck={false}
            placeholder={DEFAULT_SETTINGS[provider].model}
            value={current.model}
            onInput={(event) => update('model', event.currentTarget.value)}
          />
        </label>
        <label class="field">
          <span>{t('ai.baseUrl')}</span>
          <input
            type="url"
            spellcheck={false}
            placeholder={DEFAULT_SETTINGS[provider].baseUrl}
            value={current.baseUrl}
            onInput={(event) => update('baseUrl', event.currentTarget.value)}
          />
        </label>
        <p class="hint">{t('ai.keyHint')}</p>
        <button type="submit" class="choice primary">
          <strong>{t('ai.save')}</strong>
        </button>
        <button type="button" class="cancel" onClick={onCancel}>
          {t('common.cancel')}
        </button>
      </form>
    </dialog>
  );
}
