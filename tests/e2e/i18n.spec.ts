import { clickInOverlay, dragOver, expect, locateInOverlay, openEditor, painted, test } from './fixtures';

test('switches the whole extension between Chinese and English', async ({ page, panel }) => {
  await page.goto('/doc');
  const language = panel.getByRole('combobox', { name: /Language/ });
  await language.selectOption('en');

  await expect(panel.getByRole('heading', { name: 'Web Notes' })).toBeVisible();
  await expect(panel).toHaveTitle('Web Notes');
  await expect(panel.locator('html')).toHaveAttribute('lang', 'en');
  await expect(panel.getByPlaceholder('Search sites, pages or notes')).toBeVisible();
  await expect(panel.getByRole('region', { name: 'AI Chat' })).toBeVisible();
  await expect(panel.getByText('No notes yet.', { exact: false })).toBeVisible();

  // The page that was already open follows, without a reload.
  const box = await dragOver(page, '#second', 'Replacing an existing key');
  await expect.poll(() => locateInOverlay(page, '.pen[title="Highlight and save"]')).not.toBeNull();
  await clickInOverlay(page, '.pen');
  await expect.poll(async () => (await painted(page)).length).toBe(1);
  await expect(panel.getByRole('button', { name: 'Go to source' })).toBeVisible();
  const point = { x: (box.left + box.right) / 2, y: box.y };
  let editor = await openEditor(page, point);
  await expect(editor.getByRole('button', { name: 'Bold' })).toBeVisible();
  await expect(editor.getByRole('textbox', { name: 'Add tag' })).toBeVisible();

  await language.selectOption('zh');
  await expect(panel.getByRole('heading', { name: '网页笔记' })).toBeVisible();
  await expect(panel.getByRole('button', { name: '跳转到原文' })).toBeVisible();
  // The overlay is rebuilt in the new language, which closes the open note.
  await expect.poll(() => page.frames().some((f) => f.url().includes('/editor.html'))).toBe(false);
  editor = await openEditor(page, point);
  await expect(editor.getByRole('button', { name: '粗体' })).toBeVisible();
});
