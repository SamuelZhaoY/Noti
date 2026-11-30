import {
  clickInOverlay, dragOver, expect, highlightText, locateInOverlay, openEditor, painted, paste,
  readTable, test,
} from './fixtures';

const QUOTE = 'Replacing an existing key';

test('highlights a selection and restores it after a reload', async ({ page, worker }) => {
  await page.goto('/doc?utm_source=mail');
  await highlightText(page, '#second', QUOTE);
  expect(await painted(page)).toEqual([['yellow', QUOTE]]);
  expect(await locateInOverlay(page, '.pen')).toBeNull();
  expect(await page.evaluate(() => getSelection()!.isCollapsed)).toBe(true);

  await page.goto('/doc#section');
  await expect.poll(() => painted(page)).toEqual([['yellow', QUOTE]]);
  expect(await readTable(worker, 'pages')).toMatchObject([
    { siteName: 'Python Docs', title: 'Data model' },
  ]);
  // Nothing is stored in the website's own origin.
  expect(await page.evaluate(() => indexedDB.databases())).toEqual([]);
});

test('right-clicking a selection shows the pen', async ({ page }) => {
  await page.goto('/doc');
  const box = await dragOver(page, '#second', QUOTE);
  await expect.poll(() => locateInOverlay(page, '.pen')).not.toBeNull();
  await page.keyboard.press('Escape');
  await expect.poll(() => locateInOverlay(page, '.pen')).toBeNull();

  await page.mouse.click((box.left + box.right) / 2, box.y, { button: 'right' });
  await clickInOverlay(page, '.pen');
  await expect.poll(() => painted(page)).toEqual([['yellow', QUOTE]]);
});

test('the context menu item highlights the selection', async ({ page, worker }) => {
  await page.goto('/doc');
  await dragOver(page, '#second', QUOTE);
  await worker.evaluate(async () => {
    const [tab] = await chrome.tabs.query({ url: 'http://localhost/*' });
    (chrome.contextMenus.onClicked as any).dispatch(
      { menuItemId: 'highlight-selection', frameId: 0 }, tab,
    );
  });
  await expect.poll(() => painted(page)).toEqual([['yellow', QUOTE]]);
});

test('highlighting the same text twice keeps one copy', async ({ page, worker }) => {
  await page.goto('/doc');
  await highlightText(page, '#second', QUOTE);
  await dragOver(page, '#second', QUOTE);
  await clickInOverlay(page, '.pen');
  await page.waitForTimeout(300);
  expect(await readTable(worker, 'highlights')).toHaveLength(1);
});

test('writes a formatted note, and reopening does not change it', async ({ page, worker }) => {
  await page.goto('/doc');
  const point = await highlightText(page, '#second', QUOTE);
  let editor = await openEditor(page, point);
  await page.keyboard.type('hello ');
  await editor.getByRole('button', { name: '下划线' }).click();
  await page.keyboard.type('under');
  await editor.getByRole('textbox', { name: '添加标签' }).fill('python');
  await page.keyboard.press('Enter');
  await page.mouse.click(5, 5);
  await expect.poll(async () => (await readTable(worker, 'highlights'))[0].tags).toEqual(['python']);
  await expect.poll(() => page.frames().length).toBe(1);
  const [saved] = await readTable(worker, 'highlights');
  expect(JSON.stringify(saved.note)).toContain('"underline"');

  editor = await openEditor(page, point);
  await expect(editor.locator('.tiptap u')).toHaveText('under');
  await page.keyboard.press('Escape');
  await expect.poll(() => page.frames().length).toBe(1);
  expect((await readTable(worker, 'highlights'))[0]).toEqual(saved);
});

test('pastes Markdown, but leaves code and rich text alone', async ({ page }) => {
  await page.goto('/doc');
  const editor = await openEditor(page, await highlightText(page, '#second', QUOTE));
  const content = editor.locator('.tiptap');
  await paste(editor, { 'text/plain': '## Title\n\n- one\n- **two**\n\n++under++' });
  await expect(content.locator('h2')).toHaveText('Title');
  await expect(content.locator('ul li')).toHaveCount(2);
  await expect(content.locator('li strong')).toHaveText('two');
  await expect(content.locator('u')).toHaveText('under');

  await content.press('ControlOrMeta+a');
  await content.press('Backspace');
  await content.press('Backspace');
  await paste(editor, { 'text/plain': 'def __init__(self): pass' });
  await expect(content).toContainText('def __init__(self): pass');
  await expect(content.locator('strong')).toHaveCount(0);
});

test('keeps text typed just before the editor closes or the page unloads', async ({ page, worker }) => {
  await page.goto('/doc');
  const point = await highlightText(page, '#second', QUOTE);
  const note = async () => JSON.stringify((await readTable(worker, 'highlights'))[0].note);

  await openEditor(page, point);
  await page.keyboard.type('first');
  await page.mouse.click(5, 5);
  await expect.poll(note).toContain('first');
  await expect.poll(() => page.frames().length).toBe(1);

  await openEditor(page, point);
  await page.keyboard.type(' second');
  await page.goto('/other');
  await expect.poll(note).toContain('first second');

  await page.goto('/doc');
  await expect.poll(() => painted(page)).toHaveLength(1);
  await openEditor(page, point);
  await page.keyboard.type(' third');
  await page.close();
  await expect.poll(note).toContain('first second third');
});

test('changes color, remembers it, and deletes', async ({ page, worker }) => {
  await page.goto('/doc');
  const point = await highlightText(page, '#second', QUOTE);
  await openEditor(page, point);
  await clickInOverlay(page, '.palette button:not([hidden])');
  await clickInOverlay(page, '.palette button[title="绿色"]');
  await expect.poll(() => painted(page)).toEqual([['green', QUOTE]]);
  await clickInOverlay(page, '.delete');
  await expect.poll(() => painted(page)).toEqual([]);
  await expect.poll(() => locateInOverlay(page, '.toolbar')).toBeNull();
  expect(await readTable(worker, 'highlights')).toEqual([]);
  expect(await readTable(worker, 'pages')).toEqual([]);
  expect(await readTable(worker, 'tombstones')).toHaveLength(1);

  await highlightText(page, '#second', QUOTE);
  expect((await painted(page))[0][0]).toBe('green');
});

test('a click on highlighted link text opens the note', async ({ page }) => {
  await page.goto('/doc');
  const link = (await page.locator('#link').boundingBox())!;
  // Links cannot be selected by dragging, so select the text directly and right-click it.
  // Unlike a drag, this is fast enough to happen before the content script has started.
  await page.waitForTimeout(500);
  await page.evaluate(() => getSelection()!.selectAllChildren(document.getElementById('link')!));
  const point = { x: link.x + link.width / 2, y: link.y + link.height / 2 };
  await page.mouse.click(point.x, point.y, { button: 'right' });
  await clickInOverlay(page, '.pen');
  await expect.poll(() => painted(page)).toHaveLength(1);
  await openEditor(page, point);
  expect(new URL(page.url()).pathname).toBe('/doc');
});

test('works on pages with a strict CSP, Trusted Types and COEP', async ({ page, worker }) => {
  await page.goto('/strict');
  const point = await highlightText(page, '#second', QUOTE);
  await openEditor(page, point);
  await page.keyboard.type('strict note');
  await page.mouse.click(5, 5);
  await expect
    .poll(async () => JSON.stringify((await readTable(worker, 'highlights'))[0].note))
    .toContain('strict note');
});

test('page styles and keyboard handlers do not affect the editor', async ({ page }) => {
  await page.goto('/hostile');
  const editor = await openEditor(page, await highlightText(page, '#second', QUOTE));
  await page.keyboard.type('typed');
  await expect(editor.locator('.tiptap')).toHaveText('typed');
  expect(await page.evaluate(() => (window as any).keys)).toEqual([]);
});

test('restores highlights in late and re-rendered content', async ({ page }) => {
  await page.goto('/late');
  await page.locator('#second').waitFor();
  await highlightText(page, '#second', QUOTE);
  await page.reload();
  expect(await painted(page)).toEqual([]);
  await expect.poll(() => painted(page)).toEqual([['yellow', QUOTE]]);
  await page.evaluate(() => {
    const root = document.getElementById('root')!;
    root.innerHTML = `<p>New intro</p>${root.innerHTML}`;
  });
  await expect.poll(() => painted(page)).toEqual([['yellow', QUOTE]]);
});

test('follows navigation in single-page apps', async ({ page, worker }) => {
  await page.goto('/app');
  await highlightText(page, '#second', QUOTE);
  await page.evaluate(() => (window as any).go('/app/two'));
  await expect.poll(() => painted(page)).toEqual([]);
  await highlightText(page, '#first', 'Second view');
  await page.goBack();
  await expect.poll(() => painted(page)).toEqual([['yellow', QUOTE]]);
  const keys = (await readTable(worker, 'pages')).map((p) => new URL(p.pageKey).pathname);
  expect(keys.sort()).toEqual(['/app', '/app/two']);
});

test('the editor only opens on the site its note belongs to', async ({
  page, worker, extensionId, port,
}) => {
  await page.goto('/doc');
  await highlightText(page, '#second', QUOTE);
  const [{ id }] = await readTable(worker, 'highlights');

  const embed = async (origin: string) => {
    await page.goto(`${origin}/other`);
    await page.evaluate((src) => {
      const frame = document.createElement('iframe');
      frame.src = src;
      document.body.append(frame);
    }, `chrome-extension://${extensionId}/editor.html#${id}`);
    await expect.poll(() => page.frames().length).toBe(2);
    const frame = page.frames()[1];
    await frame.waitForLoadState();
    await page.waitForTimeout(500);
    return frame.locator('.tiptap').count();
  };
  expect(await embed(`http://localhost:${port}`)).toBe(1); // Shows that the check below works.
  expect(await embed(`http://127.0.0.1:${port}`)).toBe(0);
});

test('a content script cannot act on another site or use extension-only requests', async ({
  page, worker, port,
}) => {
  await page.goto('/doc');
  await highlightText(page, '#second', QUOTE);
  const [{ id }] = await readTable(worker, 'highlights');

  await page.goto(`http://127.0.0.1:${port}/other`);
  const send = (message: object) =>
    worker.evaluate(async (data) => {
      const [tab] = await chrome.tabs.query({ url: 'http://127.0.0.1/*' });
      const [{ result }] = await chrome.scripting.executeScript({
        target: { tabId: tab.id! },
        func: (m: object) => chrome.runtime.sendMessage(m),
        args: [data],
      });
      return result as any;
    }, message);

  const denied = { ok: false, error: '没有权限' };
  expect(await send({ type: 'highlight:delete', payload: { id } })).toEqual(denied);
  expect(await send({ type: 'highlight:color', payload: { id, color: 'pink' } })).toEqual(denied);
  expect(
    await send({ type: 'page:load', payload: { url: `http://localhost:${port}/doc` } }),
  ).toEqual(denied);
  expect(
    await send({ type: 'note:save', payload: { id, note: null, tags: [] } }),
  ).toEqual(denied);
  expect(await readTable(worker, 'highlights')).toMatchObject([{ id, color: 'yellow' }]);
});

test('the toolbar button opens the side panel, and so does the extension icon', async ({
  page, worker,
}) => {
  expect(await worker.evaluate(() => chrome.sidePanel.getPanelBehavior())).toMatchObject({
    openPanelOnActionClick: true,
  });
  await page.goto('/doc');
  await openEditor(page, await highlightText(page, '#second', QUOTE));
  const openPanels = () =>
    worker.evaluate(
      async () =>
        (await chrome.runtime.getContexts({
          contextTypes: ['SIDE_PANEL' as chrome.runtime.ContextType],
        })).length,
    );
  expect(await openPanels()).toBe(0);
  await clickInOverlay(page, '.toolbar button[title="打开笔记汇总"]');
  await expect.poll(openPanels).toBe(1);
});

test('injecting the content script again replaces the first copy', async ({ page, worker }) => {
  await page.goto('/doc');
  await highlightText(page, '#second', QUOTE);
  await worker.evaluate(async () => {
    const [tab] = await chrome.tabs.query({ url: 'http://localhost/*' });
    await chrome.scripting.executeScript({ target: { tabId: tab.id! }, files: ['content.js'] });
  });
  await expect.poll(() => painted(page)).toEqual([['yellow', QUOTE]]);
  await highlightText(page, '#first', 'Dictionaries preserve');
  expect(await page.locator('gz-highlighter').count()).toBe(1);
  expect(await readTable(worker, 'highlights')).toHaveLength(2);
});
