import Dexie, { type EntityTable } from 'dexie';
import { t } from '../i18n';

/**
 * The file every device reads and writes in the sync folder. It is not translated, so
 * devices that use different languages still find the same file.
 */
export const SYNC_FILE_NAME = 'gz-web-highlighter-backup.json';

// Parts of the File System Access API that lib.dom does not declare yet.
type PermissionMode = { mode: 'read' | 'readwrite' };
export interface SyncFolder extends FileSystemDirectoryHandle {
  queryPermission(options: PermissionMode): Promise<PermissionState>;
  requestPermission(options: PermissionMode): Promise<PermissionState>;
}
declare global {
  interface Window {
    showDirectoryPicker?: (options?: { id?: string; mode?: 'read' | 'readwrite' }) => Promise<SyncFolder>;
  }
}

// A database of its own, so the notes database and its backups never hold a folder handle.
const settings = new Dexie('gz-web-highlighter-sync') as Dexie & {
  handles: EntityTable<{ key: string; handle: SyncFolder }, 'key'>;
};
settings.version(1).stores({ handles: 'key' });
const KEY = 'syncFolder';

export const canPickFolder = () => typeof window.showDirectoryPicker === 'function';

export async function loadSyncFolder(): Promise<SyncFolder | undefined> {
  return (await settings.handles.get(KEY))?.handle;
}

/** Asks the user for a folder and remembers it. Returns undefined if they cancel. */
export async function chooseSyncFolder(): Promise<SyncFolder | undefined> {
  let handle: SyncFolder;
  try {
    handle = await window.showDirectoryPicker!({ id: 'gz-sync', mode: 'readwrite' });
  } catch (error) {
    if (error instanceof DOMException && error.name === 'AbortError') return undefined;
    throw error;
  }
  await settings.handles.put({ key: KEY, handle });
  return handle;
}

export async function clearSyncFolder(): Promise<void> {
  await settings.handles.delete(KEY);
}

/**
 * Chrome forgets the grant when the browser restarts, so it may have to be asked again.
 * Call this while handling a click: the prompt needs a user gesture.
 */
async function ensureAccess(folder: SyncFolder): Promise<void> {
  const mode: PermissionMode = { mode: 'readwrite' };
  if ((await folder.queryPermission(mode)) === 'granted') return;
  if ((await folder.requestPermission(mode)) !== 'granted') {
    throw new Error(t('sync.denied', { folder: folder.name }));
  }
}

const isNotFound = (error: unknown) => error instanceof DOMException && error.name === 'NotFoundError';

/** Replaces the sync file. The browser writes a temporary file first and swaps it in. */
export async function writeSyncFile(folder: SyncFolder, content: string): Promise<void> {
  await ensureAccess(folder);
  try {
    const file = await folder.getFileHandle(SYNC_FILE_NAME, { create: true });
    const writable = await file.createWritable();
    await writable.write(content);
    await writable.close();
  } catch (error) {
    if (isNotFound(error)) throw new Error(t('sync.folderMissing', { folder: folder.name }));
    throw error;
  }
}

export async function readSyncFile(
  folder: SyncFolder,
): Promise<{ content: string; lastModified: number }> {
  await ensureAccess(folder);
  try {
    const file = await (await folder.getFileHandle(SYNC_FILE_NAME)).getFile();
    return { content: await file.text(), lastModified: file.lastModified };
  } catch (error) {
    if (isNotFound(error)) {
      throw new Error(t('sync.fileMissing', { folder: folder.name, file: SYNC_FILE_NAME }));
    }
    throw error;
  }
}

