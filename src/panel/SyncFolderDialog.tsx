import { useEffect, useRef } from 'preact/hooks';
import { t } from '../i18n';
import { SYNC_FILE_NAME, type SyncFolder } from '../transfer/sync-folder';

interface Props {
  folder: SyncFolder | undefined;
  onChoose: () => void;
  onClear: () => void;
  onImportFile: () => void;
  onClose: () => void;
}

export function SyncFolderDialog({ folder, onChoose, onClear, onImportFile, onClose }: Props) {
  const ref = useRef<HTMLDialogElement>(null);
  useEffect(() => ref.current?.showModal(), []);

  return (
    <dialog ref={ref} class="sync-folder" onClose={onClose}>
      <h2>{t('sync.title')}</h2>
      <p>{t('sync.intro', { file: SYNC_FILE_NAME })}</p>
      <p class="current">
        {folder ? t('sync.current', { folder: folder.name }) : t('sync.none')}
      </p>
      <button type="button" class="choice primary" onClick={onChoose}>
        <strong>{folder ? t('sync.change') : t('sync.choose')}</strong>
        <span>{t('sync.chooseHint')}</span>
      </button>
      {folder && (
        <>
          <button type="button" class="choice" onClick={onImportFile}>
            <strong>{t('sync.importFile')}</strong>
            <span>{t('sync.importFileHint')}</span>
          </button>
          <button type="button" class="choice" onClick={onClear}>
            <strong>{t('sync.clear')}</strong>
            <span>{t('sync.clearHint')}</span>
          </button>
        </>
      )}
      <button type="button" class="cancel" onClick={onClose}>
        {t('common.close')}
      </button>
    </dialog>
  );
}
