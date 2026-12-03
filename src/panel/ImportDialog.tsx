import { useEffect, useRef, useState } from 'preact/hooks';
import type { Snapshot } from '../db/store';
import { t } from '../i18n';

interface Props {
  incoming: Snapshot;
  localCount: number;
  onMerge: () => void;
  onReplace: () => void;
  onCancel: () => void;
}

export function ImportDialog({ incoming, localCount, onMerge, onReplace, onCancel }: Props) {
  const ref = useRef<HTMLDialogElement>(null);
  const [confirming, setConfirming] = useState(false);
  useEffect(() => ref.current?.showModal(), []);

  return (
    <dialog ref={ref} onClose={onCancel}>
      <h2>{t('import.title')}</h2>
      <p>
        {t('import.summary', { pages: incoming.pages.length, notes: incoming.highlights.length })}
      </p>
      <button type="button" class="choice primary" onClick={onMerge}>
        <strong>{t('import.merge')}</strong>
        <span>{t('import.mergeHint')}</span>
      </button>
      {confirming ? (
        <button type="button" class="choice danger" onClick={onReplace}>
          <strong>{t('import.confirmReplace')}</strong>
          <span>{t('import.replaceWarning', { count: localCount })}</span>
        </button>
      ) : (
        <button type="button" class="choice" onClick={() => setConfirming(true)}>
          <strong>{t('import.replace')}</strong>
          <span>{t('import.replaceHint')}</span>
        </button>
      )}
      <button type="button" class="cancel" onClick={onCancel}>
        {t('common.cancel')}
      </button>
    </dialog>
  );
}
