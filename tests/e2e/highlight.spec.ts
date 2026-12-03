import type { Page } from '@playwright/test';
import {
  clickInOverlay, closeEditor, dragOver, expect, highlightText, locateInOverlay, openEditor, painted, paste,
  readTable, test,
} from './fixtures';

const QUOTE = 'Replacing an existing key';

test('highlights a selection and restores it after a reload', async ({ page, worker }) => {
  await page.goto('/doc?utm_source=mail');
  await highlightText(page, '#second', QUOTE);
  expect(await painted(page)).toEqual([['yellow', QUOTE]]);
  expect(await locateInOverlay(page, '.pen')).toBeNull();
  expect(await page.evaluate(() => getSelection()!.isCollapsed)).toBe(true);
  // The pen also opens the note, ready for typing.
  const editor = page.frames().find((frame) => frame.url().includes('/editor.html'));
  await expect(editor!.locator('.tiptap')).toBeFocused();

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

/** The note window's position and size. */
async function windowBox(page: Page) {
  const box = (await locateInOverlay(page, '.window:not([hidden])'))!;
  const { left, top, right, bottom } = box;
  return { left, top, width: right - left, height: bottom - top };
}

async function dragInOverlay(page: Page, selector: string, dx: number, dy: number) {
  const { x, y } = (await locateInOverlay(page, selector))!;
  await page.mouse.move(x, y);
  await page.mouse.down();
  await page.mouse.move(x + dx, y + dy, { steps: 10 });
  await page.mouse.up();
}

test('resizes the note window from its edges and corners', async ({ page }) => {
  await page.goto('/doc');
  const editor = await openEditor(page, await highlightText(page, '#second', QUOTE));
  const initial = await windowBox(page);
  expect(initial.width).toBe(340);
  const toolbarTop = (await locateInOverlay(page, '.toolbar'))!.top;

  await dragInOverlay(page, '.handle-right', 200, 0);
  expect(await windowBox(page)).toEqual({ ...initial, width: 540 });

  // Inwards, so the pointer travels across the editor's iframe.
  await dragInOverlay(page, '.handle-right', -120, 0);
  expect(await windowBox(page)).toEqual({ ...initial, width: 420 });

  await dragInOverlay(page, '.handle-left', -60, 0);
  expect(await windowBox(page)).toEqual({ ...initial, left: initial.left - 60, width: 480 });

  await dragInOverlay(page, '.handle-bottom', 0, 150);
  const taller = { ...initial, left: initial.left - 60, width: 480, height: initial.height + 150 };
  expect(await windowBox(page)).toEqual(taller);

  await dragInOverlay(page, '.handle-bottom-right', 50, -40);
  expect(await windowBox(page)).toEqual({ ...taller, width: 530, height: taller.height - 40 });

  await dragInOverlay(page, '.handle-bottom-left', 30, 20);
  expect(await windowBox(page)).toEqual({
    ...taller, left: taller.left + 30, width: 500, height: taller.height - 20,
  });

  // Resizing does not make the toolbar jump over the highlighted text.
  expect((await locateInOverlay(page, '.toolbar'))!.top).toBe(toolbarTop);

  // The editor uses all the space: the format buttons are at the bottom, and clicking the
  // empty space below the text goes on editing.
  const format = (await editor.locator('#format').boundingBox())!;
  const current = await windowBox(page);
  expect(Math.round(format.y + format.height)).toBe(Math.round(current.top + current.height));
  await page.keyboard.type('still typing');
  await page.mouse.click(current.left + 200, format.y - 10);
  await page.keyboard.type('!');
  await expect(editor.locator('.tiptap')).toHaveText('still typing!');

  // Nothing on the page was selected.
  expect(await page.evaluate(() => String(getSelection()))).toBe('');
  expect(await locateInOverlay(page, '.pen')).toBeNull();

  // Stops at the minimum size, and at the edges of the screen.
  await dragInOverlay(page, '.handle-bottom-right', -900, -900);
  expect(await windowBox(page)).toMatchObject({ width: 320, height: 160 });
  await dragInOverlay(page, '.handle-bottom-right', 2000, 2000);
  const largest = await windowBox(page);
  expect(largest.left + largest.width).toBe(1000 - 8);
  expect(largest.top + largest.height).toBe(800 - 8);
});

test('moves the note window, which then stays in place while the page scrolls', async ({ page }) => {
  await page.goto('/doc');
  const editor = await openEditor(page, await highlightText(page, '#second', QUOTE));
  const initial = await windowBox(page);
  const offsetToToolbar = async () =>
    (await windowBox(page)).top - (await locateInOverlay(page, '.toolbar'))!.bottom;

  // Until it is moved, the window follows the text.
  await page.evaluate(() => window.scrollTo(0, 50));
  await expect.poll(() => windowBox(page)).toEqual({ ...initial, top: initial.top - 50 });
  await page.evaluate(() => window.scrollTo(0, 0));
  await expect.poll(() => windowBox(page)).toEqual(initial);

  // Downwards, so the pointer travels across the editor's iframe.
  await dragInOverlay(page, '.bar', 250, 120);
  const moved = { ...initial, left: initial.left + 250, top: initial.top + 120 };
  expect(await windowBox(page)).toEqual(moved);
  expect(await offsetToToolbar()).toBe(6);
  expect((await locateInOverlay(page, '.toolbar'))!.left).toBe(moved.left);

  await page.evaluate(() => window.scrollTo(0, 300));
  await page.waitForTimeout(200);
  expect(await windowBox(page)).toEqual(moved);
  await page.evaluate(() => window.scrollTo(0, 0));

  await expect(editor.locator('.tiptap')).toBeFocused();
  await page.keyboard.type('moved');
  await expect(editor.locator('.tiptap')).toHaveText('moved');

  // It cannot leave the screen, and the toolbar stays visible.
  await dragInOverlay(page, '.bar', -3000, -3000);
  expect(await windowBox(page)).toMatchObject({ left: 8, top: 8 + 36 + 6 });
  expect((await locateInOverlay(page, '.toolbar'))!.top).toBe(8);
  await dragInOverlay(page, '.bar', 3000, 3000);
  const corner = await windowBox(page);
  expect([corner.left + corner.width, corner.top + corner.height]).toEqual([992, 792]);

  // A double click puts everything back.
  await dragInOverlay(page, '.bar', -200, -300);
  await dragInOverlay(page, '.handle-bottom-right', 100, 100);
  const bar = (await locateInOverlay(page, '.bar'))!;
  await page.mouse.dblclick(bar.x, bar.y);
  await expect.poll(() => windowBox(page)).toEqual(initial);
});

test('remembers the size on every site, but not the position', async ({
  context, page, worker, port,
}) => {
  const savedSize = () =>
    worker.evaluate(async () => (await chrome.storage.local.get('editorSize')).editorSize);

  // A second site is already open, and must use the new size without being reloaded.
  const other = await context.newPage();
  await other.goto(`http://127.0.0.1:${port}/other`);
  const otherPoint = await highlightText(other, '#first', 'another page');
  await closeEditor(other); // A note that is already open keeps its size.

  await page.goto('/doc');
  await page.bringToFront();
  const point = await highlightText(page, '#second', QUOTE);
  // The pen opens the note where the drag ended; compare with one opened by a click.
  await closeEditor(page);
  await openEditor(page, point);
  const initial = await windowBox(page);

  // Neither a click on a handle nor moving the window changes the size.
  await dragInOverlay(page, '.handle-right', 0, 0);
  await dragInOverlay(page, '.bar', 200, 100);
  expect(await savedSize()).toBeUndefined();

  // Changing only the width leaves the height automatic.
  await dragInOverlay(page, '.handle-right', 60, 0);
  await expect.poll(savedSize).toEqual({ width: 400, height: null });
  await dragInOverlay(page, '.handle-bottom-right', 60, 100);
  const size = { width: 460, height: initial.height + 100 };
  await expect.poll(savedSize).toEqual(size);

  await openEditor(other, otherPoint);
  expect(await windowBox(other)).toMatchObject(size);

  await page.bringToFront();
  await page.reload();
  await expect.poll(() => painted(page)).toHaveLength(1);
  await openEditor(page, point);
  expect(await windowBox(page)).toEqual({ ...initial, ...size });

  // A small browser window limits the size for now, but does not change the saved one.
  await page.setViewportSize({ width: 400, height: 250 });
  await expect.poll(() => windowBox(page)).toEqual({ left: 8, top: 50, width: 384, height: 192 });
  await page.setViewportSize({ width: 1000, height: 800 });
  await expect.poll(() => windowBox(page)).toMatchObject(size);
  expect(await savedSize()).toEqual(size);
});

test('pages that are already open keep working after the extension is refreshed', async ({
  context, page, extensionId, worker: _worker,
}) => {
  await page.goto('/doc');
  const point = await highlightText(page, '#second', QUOTE);

  // Uses the same button as a user, because chrome.runtime.reload() does not start an
  // extension again that was loaded from the command line.
  const extensions = await context.newPage();
  await extensions.goto('chrome://extensions');
  await extensions.evaluate(() =>
    (chrome as any).developerPrivate.updateProfileConfiguration({ inDeveloperMode: true }));
  const restarted = context.waitForEvent('serviceworker');
  await extensions.locator(`extensions-item#${extensionId} #dev-reload-button`).click();
  await restarted;

  // The old copy removes its element, and the new one adds its own when it needs it.
  await expect.poll(() => page.locator('gz-highlighter').count()).toBe(0);
  await expect.poll(() => painted(page)).toEqual([['yellow', QUOTE]]);
  await openEditor(page, point);
  expect(await page.locator('gz-highlighter').count()).toBe(1);
});

test('a code block has a language menu, with colors in the editor and the panel', async ({
  page, panel, worker,
}) => {
  await page.goto('/doc');
  const point = await highlightText(page, '#second', QUOTE);
  let editor = await openEditor(page, point);
  const content = editor.locator('.tiptap');
  const menu = editor.getByRole('combobox', { name: '代码语言' });
  const savedLanguage = async () =>
    (await readTable(worker, 'highlights'))[0].note?.content
      .find((node: any) => node.type === 'codeBlock')?.attrs.language;

  // Not guessed: code without a language stays plain.
  await paste(editor, { 'text/plain': '```\nconst a = 1\n```\n\nafter' });
  await expect(menu).toHaveValue('');
  await expect(content.locator('pre span')).toHaveCount(0);

  // The colors must also update when the cursor is outside the code block.
  await content.getByText('after').click();
  await menu.selectOption({ label: 'JavaScript' });
  await expect(content.locator('.hljs-keyword')).toHaveText('const');
  await expect(content).toBeFocused();
  await expect.poll(savedLanguage).toBe('javascript');

  // Typing in the code updates the colors.
  await content.locator('pre code').click();
  await page.keyboard.press('End');
  await page.keyboard.type('; let b');
  await expect(content.locator('.hljs-keyword')).toHaveText(['const', 'let']);
  await expect(content.locator('pre code')).toHaveText('const a = 1; let b');

  await expect(panel.locator('.card-note pre')).toHaveAttribute('data-language', 'JavaScript');
  await expect(panel.locator('.card-note .hljs-keyword')).toHaveText(['const', 'let']);

  await page.keyboard.press('Escape');
  await expect.poll(() => page.frames().length).toBe(1);
  editor = await openEditor(page, point);
  await expect(editor.getByRole('combobox', { name: '代码语言' })).toHaveValue('javascript');
  await editor.getByRole('combobox', { name: '代码语言' }).selectOption({ label: '纯文本' });
  await expect(editor.locator('.tiptap pre span')).toHaveCount(0);
  await expect.poll(savedLanguage).toBeNull();
});

test('the language menu recognizes short names and keeps unknown languages', async ({ page }) => {
  await page.goto('/doc');
  const editor = await openEditor(page, await highlightText(page, '#second', QUOTE));
  await paste(editor, { 'text/plain': '```py\nimport os\n```\n\n```mermaid\ngraph TD\n```' });
  const menus = editor.getByRole('combobox', { name: '代码语言' });
  await expect(menus).toHaveCount(2);
  await expect(menus.nth(0)).toHaveValue('python');
  await expect(menus.nth(1)).toHaveValue('mermaid');
  await expect(editor.locator('.hljs-keyword')).toHaveText(['import']);
});

test('pastes from VS Code according to the language and length', async ({ page }) => {
  await page.goto('/doc');
  const editor = await openEditor(page, await highlightText(page, '#second', QUOTE));
  const content = editor.locator('.tiptap');
  const pasteFromVSCode = (mode: string, text: string) =>
    paste(editor, {
      'text/plain': text,
      'text/html': `<div style="color:#fff"><span>${text}</span></div>`,
      'vscode-editor-data': JSON.stringify({ version: 1, mode }),
    });
  const clear = async () => {
    await content.press('ControlOrMeta+a');
    await content.press('Backspace');
    await content.press('Backspace');
    await expect(content.locator('pre, h1, strong')).toHaveCount(0);
  };

  await pasteFromVSCode('python', '# a comment\nimport os');
  await expect(content.locator('h1')).toHaveCount(0);
  await expect(content.locator('pre code')).toHaveText('# a comment\nimport os');
  await expect(editor.getByRole('combobox', { name: '代码语言' })).toHaveValue('python');
  await clear();

  await page.keyboard.type('call ');
  await pasteFromVSCode('python', 'my_function');
  await expect(content.locator('pre')).toHaveCount(0);
  await expect(content.locator('p').first()).toHaveText('call my_function');
  await clear();

  await pasteFromVSCode('markdown', '# Title\n\n**bold**');
  await expect(content.locator('h1')).toHaveText('Title');
  await expect(content.locator('strong')).toHaveText('bold');
});

test('scrolling in the editor does not scroll the page behind it', async ({ page }) => {
  await page.goto('/doc');
  const editor = await openEditor(page, await highlightText(page, '#second', QUOTE));
  await page.keyboard.type('short note');
  const box = (await editor.locator('.tiptap').boundingBox())!;
  await page.mouse.move(box.x + 40, box.y + 20);
  await page.mouse.wheel(0, 400);
  await page.keyboard.press('PageDown');
  await page.keyboard.press('End');
  await page.waitForTimeout(800); // Scrolling is animated.
  expect(await page.evaluate(() => scrollY)).toBe(0);
});

test('Home and End move within the line, and Shift selects', async ({ page }) => {
  await page.goto('/doc');
  const editor = await openEditor(page, await highlightText(page, '#second', QUOTE));
  const content = editor.locator('.tiptap');
  await paste(editor, { 'text/plain': '```js\nlet a\nlet b\n```\n\nafter' });
  const code = content.locator('pre code');

  // On the first of two lines, so moving to the edge of the whole block would be noticed.
  await code.click({ position: { x: 12, y: 8 } });
  await page.keyboard.press('End');
  await page.keyboard.type('1');
  await page.keyboard.press('Home');
  await page.keyboard.type('/**/');
  await expect(code).toHaveText('/**/let a1\nlet b');

  await page.keyboard.press('Shift+End');
  await page.keyboard.type('x');
  await expect(code).toHaveText('/**/x\nlet b');

  await content.getByText('after').click();
  await page.keyboard.press('Home');
  await page.keyboard.type('<');
  await page.keyboard.press('End');
  await page.keyboard.type('>');
  await expect(content.getByText('<after>')).toBeVisible();
  expect(await page.evaluate(() => scrollY)).toBe(0);
});
