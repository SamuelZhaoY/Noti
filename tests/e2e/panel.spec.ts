import { readFile } from 'node:fs/promises';
import type { Page } from '@playwright/test';
import { expect, highlightText, openEditor, painted, readTable, test } from './fixtures';

const QUOTE = 'Replacing an existing key';

async function exportFile(panel: Page, button: string): Promise<string> {
  const [download] = await Promise.all([
    panel.waitForEvent('download'),
    panel.getByRole('button', { name: button }).click(),
  ]);
  return readFile(await download.path(), 'utf8');
}

const importFile = (panel: Page, content: string) =>
  panel.locator('input[type=file]').setInputFiles({
    name: 'backup.json', mimeType: 'application/json', buffer: Buffer.from(content),
  });

test('updates live, groups, searches, and deletes', async ({ page, panel, port }) => {
  await expect(panel.getByText('还没有笔记')).toBeVisible();
  await page.goto('/doc');
  const point = await highlightText(page, '#second', QUOTE);
  await expect(panel.locator('.site .title').first()).toHaveText('Python Docs');
  await expect(panel.locator('.site .subtitle').first()).toHaveText(`localhost:${port}`);
  await expect(panel.locator('.card-quote')).toHaveText(QUOTE);
  await expect(panel.locator('.card time')).toHaveText(/^\d{4}-\d\d-\d\d \d\d:\d\d$/);

  await openEditor(page, point);
  await page.keyboard.type('**important** remark');
  await page.mouse.click(5, 5);
  await expect(panel.locator('.card-note strong')).toHaveText('important');

  await page.goto(`http://127.0.0.1:${port}/other`);
  await highlightText(page, '#first', 'another page');
  await expect(panel.locator('.site')).toHaveCount(2);

  const search = panel.getByRole('searchbox');
  await search.fill('127.0.0.1');
  await expect(panel.locator('.card-quote')).toHaveText(['another page']);
  await search.fill('/doc');
  await expect(panel.locator('.card-quote')).toHaveText([QUOTE]);
  await search.fill('remark');
  await expect(panel.locator('.card-quote')).toHaveText([QUOTE]);
  await search.fill('no such thing');
  await expect(panel.getByText('没有找到匹配的笔记')).toBeVisible();
  await search.fill('');

  await panel.getByRole('button', { name: '按页面' }).click();
  await expect(panel.locator('.site')).toHaveCount(0);
  await expect(panel.locator('.page')).toHaveCount(2);

  await search.fill('127.0.0.1');
  await panel.getByRole('button', { name: '删除', exact: true }).click();
  await panel.getByRole('button', { name: '确认删除' }).click();
  await expect(panel.locator('.card')).toHaveCount(0);
  await expect.poll(() => painted(page)).toEqual([]);
});

test('the link goes to the open tab, or opens the page and scrolls to the text', async ({
  context, page, panel,
}) => {
  await page.goto('/doc');
  await highlightText(page, '#second', QUOTE);
  const goToSource = panel.getByRole('button', { name: '跳转到原文' });

  await page.evaluate(() => window.scrollTo(0, 800));
  const count = context.pages().length;
  await goToSource.click();
  await expect(page.locator('#second')).toBeInViewport();
  expect(context.pages()).toHaveLength(count);

  await page.close();
  const [opened] = await Promise.all([context.waitForEvent('page'), goToSource.click()]);
  await opened.waitForURL('**/doc');
  await expect
    .poll(() => opened.evaluate(() => CSS.highlights.has('gz-highlighter-flash')))
    .toBe(true);
});

test('exports Markdown and a backup; merge and replace handle deletions correctly', async ({
  page, panel, worker,
}) => {
  await page.goto('/doc');
  const point = await highlightText(page, '#second', QUOTE);
  await openEditor(page, point);
  await page.keyboard.type('my remark');
  await page.mouse.click(5, 5);
  await expect(panel.locator('.card-note')).toHaveText('my remark');

  const markdown = await exportFile(panel, 'Markdown');
  expect(markdown).toContain('## Python Docs');
  expect(markdown).toContain(`> ${QUOTE}\n\nmy remark`);
  const backup = await exportFile(panel, '数据备份');
  const original = await readTable(worker, 'highlights');
  expect(JSON.parse(backup).highlights).toEqual(original);

  await panel.getByRole('button', { name: '删除', exact: true }).click();
  await panel.getByRole('button', { name: '确认删除' }).click();
  await expect.poll(() => painted(page)).toEqual([]);

  // Merging an older file must not bring back what was deleted here.
  await importFile(panel, backup);
  await panel.getByRole('button', { name: /合并/ }).click();
  await expect(panel.getByText('合并完成：新增 0 条，更新 0 条，删除 0 条')).toBeVisible();
  expect(await readTable(worker, 'highlights')).toEqual([]);

  // Replacing restores it, and pages that are already open show it again.
  await importFile(panel, backup);
  await panel.getByRole('button', { name: /覆盖本机数据/ }).click();
  await panel.getByRole('button', { name: /确认覆盖/ }).click();
  await expect(panel.locator('.card-quote')).toHaveText(QUOTE);
  expect(await readTable(worker, 'highlights')).toEqual(original);
  await expect.poll(() => painted(page)).toEqual([['yellow', QUOTE]]);

  await importFile(panel, '{"format":"something else"}');
  await expect(panel.getByText('这不是本插件导出的备份文件')).toBeVisible();
  expect(await readTable(worker, 'highlights')).toEqual(original);
});

test('a second device can import the first device\'s backup', async ({ panel, page, port }) => {
  const url = `http://localhost:${port}/doc`;
  const exact = QUOTE.replace(/\s/g, '');
  const backup = {
    format: 'gz-web-highlighter',
    version: 1,
    pages: [{ pageKey: url, url, title: 'Data model', siteName: 'Python Docs', updatedAt: 1 }],
    highlights: [{
      id: 'from-device-1', pageKey: url, text: QUOTE, color: 'blue', note: null, tags: ['t'],
      anchor: { exact, prefix: '', suffix: '', start: 0, end: exact.length },
      createdAt: 1, updatedAt: 1,
    }],
    tombstones: [],
  };
  await page.goto('/doc');
  await importFile(panel, JSON.stringify(backup));
  await panel.getByRole('button', { name: /合并/ }).click();
  await expect(panel.getByText('合并完成：新增 1 条')).toBeVisible();
  await expect.poll(() => painted(page)).toEqual([['blue', QUOTE]]);
});

test('a sync folder backs up and imports in one click', async ({ panel, page, port }) => {
  const url = `http://localhost:${port}/doc`;
  const exact = QUOTE.replace(/\s/g, '');
  const fromOtherDevice = {
    format: 'gz-web-highlighter',
    version: 1,
    pages: [{ pageKey: url, url, title: 'Data model', siteName: 'Python Docs', updatedAt: 1 }],
    highlights: [{
      id: 'from-device-1', pageKey: url, text: QUOTE, color: 'green', note: null, tags: [],
      anchor: { exact, prefix: '', suffix: '', start: 0, end: exact.length },
      createdAt: 1, updatedAt: 1,
    }],
    tombstones: [],
  };
  // The origin private file system stands in for a folder in iCloud Drive: its handles are
  // real, so they can be stored and written like the ones the folder picker returns.
  const stubPicker = () =>
    panel.evaluate(() => {
      window.showDirectoryPicker = () =>
        navigator.storage.getDirectory().then((root) =>
          root.getDirectoryHandle('iCloud', { create: true })) as never;
    });
  const syncFile = (content?: string) =>
    panel.evaluate(async (content) => {
      const dir = await (await navigator.storage.getDirectory()).getDirectoryHandle('iCloud');
      const handle = await dir.getFileHandle('gz-web-highlighter-backup.json', { create: true });
      if (content !== undefined) {
        const writable = await handle.createWritable();
        await writable.write(content);
        await writable.close();
      }
      return (await handle.getFile()).text();
    }, content);

  await stubPicker();
  await panel.getByRole('button', { name: '同步文件夹' }).click();
  await panel.getByRole('button', { name: /选择文件夹/ }).click();
  await expect(panel.getByText('同步文件夹：iCloud')).toBeVisible();

  await panel.getByRole('button', { name: '导入' }).click();
  await expect(panel.getByText('中还没有 gz-web-highlighter-backup.json')).toBeVisible();

  await syncFile(JSON.stringify(fromOtherDevice));
  await page.goto('/doc');
  await panel.getByRole('button', { name: '导入' }).click();
  await expect(panel.getByText(/已从同步文件夹合并.*新增 1 条/)).toBeVisible();
  await expect.poll(() => painted(page)).toEqual([['green', QUOTE]]);

  // The folder is remembered, and Backup writes there instead of downloading.
  await panel.reload();
  await panel.getByRole('button', { name: '数据备份' }).click();
  await expect(panel.getByText('已备份到 iCloud/gz-web-highlighter-backup.json')).toBeVisible();
  const saved = JSON.parse(await syncFile());
  expect(saved.highlights.map((h: { id: string }) => h.id)).toEqual(['from-device-1']);

  await panel.getByRole('button', { name: '同步文件夹' }).click();
  await panel.getByRole('button', { name: /停止使用同步文件夹/ }).click();
  expect(await exportFile(panel, '数据备份')).toContain('from-device-1');
});

test('points to the Chrome setting until the panel is on the left', async ({ context, panel }) => {
  const hint = panel.locator('.side-hint');
  await expect(hint).toBeVisible();
  const [settings] = await Promise.all([
    context.waitForEvent('page'),
    panel.getByRole('button', { name: '去设置' }).click(),
  ]);
  await settings.waitForURL('chrome://settings/appearance');

  // Found by its position, because the labels depend on Chrome's language: this is the
  // second of the two menus offering left and right, after the one for Google Search.
  const menus = settings.locator('settings-dropdown-menu select').filter({
    has: settings.locator('option', { hasText: /^\s*(Left|向左)\s*$/ }),
  });
  await expect(menus).toHaveCount(2);
  const left = menus.nth(1).locator('option', { hasText: /^\s*(Left|向左)\s*$/ });
  await menus.nth(1).selectOption((await left.getAttribute('value'))!);
  await expect.poll(() => panel.evaluate(() => chrome.sidePanel.getLayout())).toEqual({ side: 'left' });

  await panel.bringToFront();
  await expect(hint).toBeHidden();
});

test('the hint stays dismissed', async ({ panel }) => {
  await panel.getByRole('button', { name: '不再提示' }).click();
  await expect(panel.locator('.side-hint')).toBeHidden();
  await panel.reload();
  await expect(panel.getByRole('searchbox')).toBeVisible();
  await panel.waitForTimeout(300);
  await expect(panel.locator('.side-hint')).toBeHidden();
});
