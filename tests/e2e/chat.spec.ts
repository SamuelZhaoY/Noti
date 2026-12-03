import { expect, highlightText, openEditor, readTable, test } from './fixtures';

const API = 'https://api.openai.com/v1/chat/completions';

const sse = (...texts: string[]) =>
  [...texts.map((content) => `data: ${JSON.stringify({ choices: [{ delta: { content } }] })}\n\n`), 'data: [DONE]\n\n'].join('');

test('asks the configured model and keeps one conversation', async ({ context, panel }) => {
  const bodies: { messages: { role: string; content: string }[] }[] = [];
  await context.route(API, async (route) => {
    bodies.push(route.request().postDataJSON());
    expect(route.request().headers().authorization).toBe('Bearer sk-test');
    await route.fulfill({ contentType: 'text/event-stream', body: sse('**你好**', '，世界') });
  });

  const chat = panel.getByRole('region', { name: 'AI 问答' });
  const input = chat.getByRole('textbox', { name: '向 AI 提问' });
  await expect(input).toBeDisabled();
  await chat.getByRole('button', { name: '设置 API Key' }).click();
  await panel.getByLabel('API Key').fill('sk-test');
  await panel.getByRole('button', { name: '保存' }).click();

  await input.fill('第一个问题');
  await input.press('Enter');
  await expect(chat.locator('.chat-msg.assistant strong')).toHaveText('你好');
  await expect(chat.locator('.chat-msg.user .chat-bubble')).toHaveText('第一个问题');
  await expect(input).toHaveValue('');

  await input.fill('第二个问题');
  await chat.getByRole('button', { name: '发送' }).click();
  await expect(chat.locator('.chat-msg.assistant strong')).toHaveCount(2);
  await expect(chat.getByRole('button', { name: '停止' })).toHaveCount(0);
  expect(bodies[1].messages.map((m) => m.role)).toEqual(['system', 'user', 'assistant', 'user']);
  expect(bodies[1].messages[2].content).toBe('**你好**，世界');

  // The conversation survives the panel being closed.
  await panel.reload();
  await expect(chat.locator('.chat-msg')).toHaveCount(4);
  await chat.getByRole('button', { name: '清空会话' }).click();
  await expect(chat.locator('.chat-msg')).toHaveCount(0);
});

test('gives the question back when the request fails', async ({ context, panel }) => {
  await context.route(API, (route) =>
    route.fulfill({ status: 401, contentType: 'application/json', body: '{"error":{"message":"bad key"}}' }),
  );
  const chat = panel.getByRole('region', { name: 'AI 问答' });
  await chat.getByRole('button', { name: 'AI 设置' }).click();
  await panel.getByLabel('API Key').fill('sk-wrong');
  await panel.getByRole('button', { name: '保存' }).click();

  const input = chat.getByRole('textbox', { name: '向 AI 提问' });
  await input.fill('问题');
  await input.press('Enter');
  await expect(chat.getByRole('alert')).toContainText('请检查 API Key');
  await expect(input).toHaveValue('问题');
  await expect(chat.locator('.chat-msg')).toHaveCount(0);
});

test('sends the text selected in the active tab with the question', async ({ context, page, panel }) => {
  const bodies: { messages: { role: string; content: string }[] }[] = [];
  await context.route(API, async (route) => {
    bodies.push(route.request().postDataJSON());
    await route.fulfill({ contentType: 'text/event-stream', body: sse('好的') });
  });
  await panel.evaluate(() =>
    chrome.storage.local.set({ aiSettings: { provider: 'openai', openai: { apiKey: 'sk-test' } } }),
  );
  await panel.reload();

  await page.goto('/doc');
  await page.evaluate(() => {
    const range = document.createRange();
    range.selectNodeContents(document.querySelector('#second')!);
    getSelection()!.removeAllRanges();
    getSelection()!.addRange(range);
  });
  const selected = await page.evaluate(() => getSelection()!.toString().trim());
  await page.bringToFront(); // The panel reads the active tab of its own window.

  const chat = panel.getByRole('region', { name: 'AI 问答' });
  await chat.hover();
  await expect(chat.locator('.chat-attached span')).toHaveText(selected);

  const input = chat.getByRole('textbox', { name: '向 AI 提问' });
  await input.fill('解释一下');
  await input.press('Enter');
  await expect(chat.locator('.chat-quote')).toHaveText(selected);
  await expect(chat.locator('.chat-msg.assistant .chat-bubble')).toHaveText('好的');
  const question = bodies[0].messages.at(-1)!.content;
  expect(question).toContain(`"""\n${selected}\n"""`);
  expect(question).toContain('《Data model》');
  expect(question.endsWith('解释一下')).toBe(true);

  // A dismissed selection is not sent.
  await chat.getByRole('button', { name: '不附带选中的文字' }).click();
  await expect(chat.locator('.chat-attached')).toHaveCount(0);
  await input.fill('再问一次');
  await input.press('Enter');
  await expect(chat.locator('.chat-msg.assistant')).toHaveCount(2);
  expect(bodies[1].messages.at(-1)!.content).toBe('再问一次');
});

test('the divider below the chat resizes it, within the window', async ({ panel }) => {
  await panel.setViewportSize({ width: 460, height: 900 });
  const chat = panel.getByRole('region', { name: 'AI 问答' });
  const splitter = panel.getByRole('separator', { name: '调整 AI 问答与笔记列表的高度' });
  const height = async () => (await chat.boundingBox())!.height;
  await expect.poll(height).toBe(280);

  const box = (await splitter.boundingBox())!;
  const x = box.x + box.width / 2;
  const y = box.y + box.height / 2;
  await panel.mouse.move(x, y);
  await panel.mouse.down();
  await panel.mouse.move(x, y + 100, { steps: 5 });
  await panel.mouse.up();
  await expect.poll(height).toBe(380);

  // It cannot squeeze out the notes list, nor become too small for the input.
  await panel.mouse.move(x, y + 100);
  await panel.mouse.down();
  await panel.mouse.move(x, 2000, { steps: 5 });
  await panel.mouse.up();
  const largest = await height();
  expect(largest).toBeLessThan(900 - 240);
  await expect(panel.locator('main')).toBeVisible();

  await panel.reload(); // The height is remembered.
  await expect.poll(height).toBe(largest);

  await splitter.focus();
  await panel.keyboard.press('Home');
  await expect.poll(height).toBe(150);
  await panel.keyboard.press('ArrowDown');
  await expect.poll(height).toBe(174);
  await splitter.dblclick();
  await expect.poll(height).toBe(280);

  await chat.getByRole('button', { name: '收起' }).click();
  await expect(splitter).toHaveCount(0);
  expect(await height()).toBeLessThan(60);
});

test('an answer can be inserted into the note open in the page', async ({ page, panel, worker }) => {
  await panel.evaluate(() =>
    chrome.storage.local.set({
      aiSettings: { provider: 'openai', openai: { apiKey: 'sk-test' } },
      aiChat: [
        { id: 'q', role: 'user', content: '解释一下' },
        { id: 'a', role: 'assistant', content: '**要点**：顺序不变\n\n- 第一条' },
      ],
    }),
  );
  await panel.reload();
  const chat = panel.getByRole('region', { name: 'AI 问答' });
  const insert = chat.getByRole('button', { name: '插入到笔记' });

  await page.goto('/doc');
  await page.bringToFront();
  await insert.click();
  await expect(chat.getByRole('alert')).toContainText('没有打开的笔记');
  await chat.getByRole('alert').getByRole('button').click();

  const point = await highlightText(page, '#second', 'Replacing an existing key');
  const editor = await openEditor(page, point);
  await page.keyboard.type('我的笔记');
  await insert.click();
  await expect(chat.getByRole('button', { name: '已插入笔记' })).toBeVisible();
  // The note's own text, a divider, the labeled question, then the labeled answer.
  const note = editor.locator('.tiptap');
  const blocks = () =>
    note.evaluate((el) => [...el.children].map((child) => `${child.tagName} ${child.textContent}`));
  // The empty paragraph at the end is Tiptap's, so typing can go on below the list.
  await expect
    .poll(blocks)
    .toEqual(['P 我的笔记', 'HR ', 'P 问：', 'P 解释一下', 'P 答：', 'P 要点：顺序不变', 'UL 第一条', 'P ']);
  await expect(note.locator('> p').first()).toHaveText('我的笔记');
  await expect(note.locator('> hr')).toHaveCount(1);
  await expect(note.locator('[data-note="question"]')).toHaveText('解释一下');
  await expect(note.locator('[data-note="question"]')).toHaveCSS('color', 'rgb(245, 215, 110)');
  // Both labels are bold and highlighted, whichever mark Tiptap puts outside.
  await expect(note.locator('mark')).toHaveText(['问：', '答：']);
  await expect(note.locator(':is(mark strong, strong mark)')).toHaveCount(2);
  await expect(note.locator('> p strong')).toHaveText(['问：', '答：', '要点']);
  await expect(note.locator('li')).toHaveText('第一条');

  // Each pair gets its own divider.
  await panel.waitForTimeout(1600); // The check mark goes back to the button.
  await insert.click();
  await expect(note.locator('> hr')).toHaveCount(2);
  await expect(note.locator('[data-note="question"]')).toHaveCount(2);
  await expect
    .poll(async () => JSON.stringify((await readTable(worker, 'highlights'))[0].note))
    .toContain('第一条');
});

test('the input is one line high until the text needs more', async ({ panel }) => {
  await panel.evaluate(() =>
    chrome.storage.local.set({ aiSettings: { provider: 'openai', openai: { apiKey: 'sk-test' } } }),
  );
  // Opened narrow, as the side panel can be, so the placeholder wraps; then widened.
  await panel.setViewportSize({ width: 120, height: 900 });
  await panel.reload();
  const input = panel.getByRole('textbox', { name: '向 AI 提问' });
  await expect(input).toBeEnabled();
  await panel.setViewportSize({ width: 460, height: 900 });
  const height = async () => (await input.boundingBox())!.height;
  const oneLine = await height();
  expect(oneLine).toBeLessThan(32);

  await input.fill('a\nb\nc');
  await expect.poll(height).toBeGreaterThan(oneLine * 2);
  await input.fill('a\nb\nc\nd\ne\nf\ng');
  await expect.poll(height).toBe(96);
  await input.fill('');
  await expect.poll(height).toBe(oneLine);
});
