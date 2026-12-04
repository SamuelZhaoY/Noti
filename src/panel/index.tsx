import { render, type ComponentChildren } from 'preact';
import { useEffect, useMemo, useRef, useState } from 'preact/hooks';
import { mergeAll, readSnapshot, replaceAll, type Snapshot } from '../db/store';
import {
  initLocale,
  LOCALE_NAMES,
  LOCALE_SETTINGS,
  localeSetting,
  onLocaleChange,
  saveLocaleSetting,
  t,
  toLocaleSetting,
} from '../i18n';
import { formatDate, formatDateTime } from '../shared/format';
import { groupByPage, groupBySite, type PageGroup } from '../shared/group';
import { request } from '../shared/messages';
import { parseBackup, toBackup } from '../transfer/backup';
import { toMarkdown } from '../transfer/markdown-export';
import {
  canPickFolder,
  chooseSyncFolder,
  clearSyncFolder,
  loadSyncFolder,
  readSyncFile,
  SYNC_FILE_NAME,
  writeSyncFile,
  type SyncFolder,
} from '../transfer/sync-folder';
import { ChatPanel } from './ChatPanel';
import { HighlightCard } from './HighlightCard';
import { useCurrentPageKey, useSnapshot } from './hooks';
import { Icon } from './Icon';
import { ImportDialog } from './ImportDialog';
import { decodeUrl, searchSites } from './search';
import { SideHint } from './SideHint';
import { SyncFolderDialog } from './SyncFolderDialog';

type View = 'site' | 'page';
type Notice = { kind: 'info' | 'error'; text: string };

function download(name: string, type: string, content: string): void {
  const url = URL.createObjectURL(new Blob([content], { type }));
  const anchor = document.createElement('a');
  anchor.href = url;
  anchor.download = name;
  anchor.click();
  setTimeout(() => URL.revokeObjectURL(url), 10_000);
}

const faviconUrl = (pageUrl: string) =>
  chrome.runtime.getURL(`_favicon/?pageUrl=${encodeURIComponent(pageUrl)}&size=32`);

interface SectionProps {
  class: string;
  open: boolean;
  onToggle: () => void;
  header: ComponentChildren;
  children: ComponentChildren;
}

function Section(props: SectionProps) {
  return (
    <section class={props.class}>
      <button
        type="button"
        class="section-header"
        aria-expanded={props.open}
        onClick={props.onToggle}
      >
        <Icon name="chevron" />
        {props.header}
      </button>
      {props.open && <div class="section-body">{props.children}</div>}
    </section>
  );
}

/** Re-renders the panel when the language changes, here or in another window. */
function useLocale(): void {
  const [, setVersion] = useState(0);
  useEffect(
    () =>
      onLocaleChange(() => {
        document.title = t('app.name');
        setVersion((v) => v + 1);
      }),
    [],
  );
}

function LanguageSelect() {
  return (
    <select
      class="language"
      aria-label={t('lang.label')}
      title={t('lang.label')}
      value={localeSetting()}
      onChange={(event) => void saveLocaleSetting(toLocaleSetting(event.currentTarget.value))}
    >
      {LOCALE_SETTINGS.map((value) => (
        <option key={value} value={value}>
          {value === 'auto' ? t('lang.auto') : LOCALE_NAMES[value]}
        </option>
      ))}
    </select>
  );
}

function App() {
  useLocale();
  const [view, setView] = useState<View>('site');
  const [query, setQuery] = useState('');
  const [toggled, setToggled] = useState<Record<string, boolean>>({});
  const [incoming, setIncoming] = useState<Snapshot | null>(null);
  const [notice, setNotice] = useState<Notice | null>(null);
  const fileInput = useRef<HTMLInputElement>(null);
  const [syncFolder, setSyncFolder] = useState<SyncFolder>();
  const [syncOpen, setSyncOpen] = useState(false);

  const showError = (error: unknown) =>
    setNotice({ kind: 'error', text: error instanceof Error ? error.message : String(error) });
  const run = (action: () => Promise<unknown>) => {
    setNotice(null);
    action().catch(showError);
  };

  useEffect(() => {
    if (canPickFolder()) loadSyncFolder().then(setSyncFolder, showError);
  }, []);

  const snapshot = useSnapshot(showError);
  const currentKey = useCurrentPageKey();
  const { sites, latestKey } = useMemo(() => {
    const groups = snapshot ? groupByPage(snapshot.pages, snapshot.highlights) : [];
    return { sites: groupBySite(groups), latestKey: groups[0]?.page.pageKey };
  }, [snapshot]);
  const results = useMemo(() => searchSites(sites, query), [sites, query]);

  const searching = query.trim() !== '';
  const total = snapshot?.highlights.length ?? 0;

  /** Search results start expanded and are toggled separately from the normal list. */
  const sectionState = (key: string, openByDefault: boolean) => {
    const stateKey = searching ? `search ${key}` : key;
    const open = toggled[stateKey] ?? (searching || openByDefault);
    return { open, onToggle: () => setToggled({ ...toggled, [stateKey]: !open }) };
  };

  const exportMarkdown = () =>
    run(async () => {
      const content = toMarkdown(await readSnapshot());
      download(`${t('export.fileName')}-${formatDate(Date.now())}.md`, 'text/markdown', content);
    });

  const exportBackup = () =>
    run(async () => {
      const content = toBackup(await readSnapshot());
      if (syncFolder) {
        await writeSyncFile(syncFolder, content);
        setNotice({
          kind: 'info',
          text: t('sync.saved', { folder: syncFolder.name, file: SYNC_FILE_NAME }),
        });
        return;
      }
      download(`${t('export.fileName')}-${formatDate(Date.now())}.json`, 'application/json', content);
    });

  /** With a sync folder, one click merges its file; there is nothing to overwrite by mistake. */
  const importBackup = () => {
    if (!syncFolder) {
      fileInput.current?.click();
      return;
    }
    run(async () => {
      const { content, lastModified } = await readSyncFile(syncFolder);
      const { added, updated, deleted } = await mergeAll(parseBackup(content));
      setNotice({
        kind: 'info',
        text: t('sync.merged', { time: formatDateTime(lastModified), added, updated, deleted }),
      });
      await request('data:imported', null);
    });
  };

  const chooseFolder = () =>
    run(async () => {
      const folder = await chooseSyncFolder();
      if (!folder) return;
      setSyncFolder(folder);
      setSyncOpen(false);
      setNotice({ kind: 'info', text: t('sync.current', { folder: folder.name }) });
    });

  const clearFolder = () =>
    run(async () => {
      await clearSyncFolder();
      setSyncFolder(undefined);
      setSyncOpen(false);
    });

  const readFile = (input: HTMLInputElement) => {
    const file = input.files?.[0];
    if (!file) return;
    run(async () => {
      try {
        setIncoming(parseBackup(await file.text()));
      } finally {
        input.value = ''; // Allows the same file to be chosen again.
      }
    });
  };

  const finishImport = (action: (data: Snapshot) => Promise<string>) => {
    const data = incoming;
    if (!data) return;
    setIncoming(null);
    run(async () => {
      const text = await action(data);
      setNotice({ kind: 'info', text });
      await request('data:imported', null);
    });
  };

  const merge = () =>
    finishImport(async (data) => {
      const { added, updated, deleted } = await mergeAll(data);
      return t('panel.merged', { added, updated, deleted });
    });

  const replace = () =>
    finishImport(async (data) => {
      await replaceAll(data);
      return t('panel.restored', { count: data.highlights.length });
    });

  const renderPage = ({ page, highlights }: PageGroup, siteName?: string) => {
    const isCurrent = page.pageKey === currentKey;
    return (
      <Section
        key={page.pageKey}
        class="page"
        {...sectionState(`page ${page.pageKey}`, isCurrent || page.pageKey === latestKey)}
        header={
          <>
            {siteName && <img src={faviconUrl(page.url)} alt="" />}
            <span class="titles" title={decodeUrl(page.url)}>
              <span class="title">{page.title || decodeUrl(page.url)}</span>
              {siteName && <span class="subtitle">{siteName}</span>}
            </span>
            {isCurrent && <span class="badge">{t('panel.currentPage')}</span>}
            <span class="count">{highlights.length}</span>
          </>
        }
      >
        {highlights.map((highlight) => (
          <HighlightCard key={highlight.id} highlight={highlight} run={run} />
        ))}
      </Section>
    );
  };

  const renderSites = () =>
    results.map((site) => (
      <Section
        key={site.host}
        class="site"
        {...sectionState(`site ${site.host}`, true)}
        header={
          <>
            <img src={faviconUrl(site.pages[0].page.url)} alt="" />
            <span class="titles">
              <span class="title">{site.name}</span>
              {site.name !== site.host && <span class="subtitle">{site.host}</span>}
            </span>
            <span class="count">{site.count}</span>
          </>
        }
      >
        {site.pages.map((group) => renderPage(group))}
      </Section>
    ));

  const renderPages = () =>
    results
      .flatMap((site) => site.pages.map((group) => ({ group, name: site.name })))
      .sort((a, b) => b.group.latest - a.group.latest)
      .map(({ group, name }) => renderPage(group, name));

  return (
    <>
      <header class="top">
        <div class="bar">
          <h1>{t('app.name')}</h1>
          <span class="count">{total}</span>
          <LanguageSelect />
        </div>
        <SideHint />
        {notice && (
          <div class={`notice ${notice.kind}`} role="status">
            <span>{notice.text}</span>
            <button type="button" aria-label={t('common.dismiss')} onClick={() => setNotice(null)}>
              <Icon name="close" />
            </button>
          </div>
        )}
      </header>

      <ChatPanel />

      <section class="notes">
        <div class="notes-tools">
          <label class="search">
            <Icon name="search" />
            <input
              type="search"
              placeholder={t('panel.search')}
              value={query}
              onInput={(event) => setQuery(event.currentTarget.value)}
            />
          </label>
          <div class="tabs" role="group" aria-label={t('panel.groupBy')}>
            <button type="button" aria-pressed={view === 'site'} onClick={() => setView('site')}>
              {t('panel.bySite')}
            </button>
            <button type="button" aria-pressed={view === 'page'} onClick={() => setView('page')}>
              {t('panel.byPage')}
            </button>
          </div>
        </div>
        <main>
          {view === 'site' ? renderSites() : renderPages()}
          {snapshot && results.length === 0 && (
            <p class="empty">{searching ? t('panel.noResults') : t('panel.empty')}</p>
          )}
        </main>
      </section>

      <footer class="actions">
        <button type="button" disabled={!total} onClick={exportMarkdown}>
          <Icon name="download" /> Markdown
        </button>
        <button
          type="button"
          disabled={!snapshot}
          title={syncFolder && t('sync.saveTo', { folder: syncFolder.name })}
          onClick={exportBackup}
        >
          <Icon name="download" /> {t('panel.backup')}
        </button>
        <button
          type="button"
          disabled={!snapshot}
          title={syncFolder && t('sync.loadFrom', { folder: syncFolder.name })}
          onClick={importBackup}
        >
          <Icon name="upload" /> {t('panel.import')}
        </button>
        {canPickFolder() && (
          <button
            type="button"
            class={`sync-button${syncFolder ? ' active' : ''}`}
            aria-label={t('sync.title')}
            title={syncFolder ? t('sync.current', { folder: syncFolder.name }) : t('sync.title')}
            onClick={() => setSyncOpen(true)}
          >
            <Icon name="folder" />
          </button>
        )}
        <input
          ref={fileInput}
          type="file"
          accept=".json,application/json"
          hidden
          onChange={(event) => readFile(event.currentTarget)}
        />
      </footer>

      {syncOpen && (
        <SyncFolderDialog
          folder={syncFolder}
          onChoose={chooseFolder}
          onClear={clearFolder}
          onImportFile={() => {
            setSyncOpen(false);
            fileInput.current?.click();
          }}
          onClose={() => setSyncOpen(false)}
        />
      )}

      {incoming && (
        <ImportDialog
          incoming={incoming}
          localCount={total}
          onMerge={merge}
          onReplace={replace}
          onCancel={() => setIncoming(null)}
        />
      )}
    </>
  );
}

void initLocale().then(() => {
  document.title = t('app.name');
  render(<App />, document.getElementById('app')!);
});
