import { afterEach, expect, test, vi } from 'vitest';
import {
  buildRequest,
  contextWindow,
  readEvents,
  streamReply,
  toPrompt,
  type ChatMessage,
} from '../../src/ai/chat';
import { toHistory } from '../../src/ai/history';
import { renderReply } from '../../src/ai/markdown';
import { toNoteMarkdown } from '../../src/ai/note-format';
import { markdownToHtml, noteToMarkdown } from '../../src/note/markdown';
import { DEFAULT_SETTINGS, toAiSettings, type AiSettings } from '../../src/ai/settings';

const message = (i: number, role: ChatMessage['role'] = i % 2 ? 'assistant' : 'user'): ChatMessage => ({
  id: String(i),
  role,
  content: `m${i}`,
});

function streamOf(...chunks: string[]): ReadableStream<Uint8Array> {
  const encoder = new TextEncoder();
  return new ReadableStream({
    start(controller) {
      for (const chunk of chunks) controller.enqueue(encoder.encode(chunk));
      controller.close();
    },
  });
}

async function collect<T>(iterable: AsyncIterable<T>): Promise<T[]> {
  const items: T[] = [];
  for await (const item of iterable) items.push(item);
  return items;
}

const settings = (provider: AiSettings['provider']): AiSettings =>
  toAiSettings({ provider, openai: { apiKey: 'sk-test' }, gemini: { apiKey: 'g-test' } });

afterEach(() => vi.unstubAllGlobals());

test('keeps the latest 20 messages, starting with a question', () => {
  const messages = Array.from({ length: 25 }, (_, i) => message(i));
  const window = contextWindow(messages);
  // The 20 latest start with an answer (m5), which is dropped.
  expect(window.map((m) => m.content)).toEqual(messages.slice(6).map((m) => m.content));
  expect(window[0].role).toBe('user');
  expect(contextWindow(messages.slice(0, 4))).toHaveLength(4);
  expect(contextWindow([message(1, 'assistant')])).toEqual([]);
});

test('quotes the selection above the question', () => {
  const prompt = toPrompt({
    ...message(0),
    content: '这是什么意思？',
    selection: { text: 'Replacing a key', title: 'Docs', url: 'https://a.com/p' },
  });
  expect(prompt).toContain('《Docs》 (https://a.com/p)');
  expect(prompt).toMatch(/"""\nReplacing a key\n"""\n\n这是什么意思？$/);
  expect(toPrompt({ ...message(1), selection: { text: 'x', title: '', url: '' } })).toBe('m1');
});

test('reads server-sent events split across chunks', async () => {
  const events = await collect(
    readEvents(streamOf('data: {"a"', ':1}\r', '\n\r\n: keep-alive\n\ndata: x\ndata: y\n\n', 'data: [DONE]')),
  );
  expect(events).toEqual(['{"a":1}', 'x\ny', '[DONE]']);
});

test('builds requests for OpenAI and Gemini', () => {
  const messages = [message(0), message(1), message(2)];
  const openai = buildRequest(
    toAiSettings({ openai: { apiKey: 'k', baseUrl: 'https://proxy.dev/v1/' } }),
    messages,
  );
  expect(openai.url).toBe('https://proxy.dev/v1/chat/completions');
  expect(openai.headers).toEqual({ Authorization: 'Bearer k' });
  expect(openai.body).toMatchObject({
    model: DEFAULT_SETTINGS.openai.model,
    stream: true,
    messages: [{ role: 'system' }, { role: 'user', content: 'm0' }, { role: 'assistant' }, { role: 'user' }],
  });

  const gemini = buildRequest(settings('gemini'), messages);
  expect(gemini.url).toBe(
    `${DEFAULT_SETTINGS.gemini.baseUrl}/models/${DEFAULT_SETTINGS.gemini.model}:streamGenerateContent?alt=sse`,
  );
  expect(gemini.headers).toEqual({ 'x-goog-api-key': 'g-test' });
  expect(gemini.body).toMatchObject({
    contents: [
      { role: 'user', parts: [{ text: 'm0' }] },
      { role: 'model', parts: [{ text: 'm1' }] },
      { role: 'user', parts: [{ text: 'm2' }] },
    ],
  });
});

test('streams an OpenAI reply', async () => {
  const fetch = vi.fn(async () =>
    new Response(
      streamOf(
        'data: {"choices":[{"delta":{"role":"assistant"}}]}\n\n',
        'data: {"choices":[{"delta":{"content":"Hel"}}]}\n\ndata: {"choices":[{"delta":{"content":"lo"}}]}\n\n',
        'data: [DONE]\n\n',
      ),
    ),
  );
  vi.stubGlobal('fetch', fetch);
  const chunks = await collect(streamReply(settings('openai'), [message(0)], new AbortController().signal));
  expect(chunks).toEqual(['Hel', 'lo']);
});

test('streams a Gemini reply, without its thoughts', async () => {
  const part = (text: string, thought = false) =>
    `data: ${JSON.stringify({ candidates: [{ content: { parts: [{ text, thought }] } }] })}\r\n\r\n`;
  vi.stubGlobal('fetch', vi.fn(async () => new Response(streamOf(part('hmm', true), part('你'), part('好')))));
  const chunks = await collect(streamReply(settings('gemini'), [message(0)], new AbortController().signal));
  expect(chunks).toEqual(['你', '好']);
});

test('explains failures', async () => {
  vi.stubGlobal(
    'fetch',
    vi.fn(async () => new Response(JSON.stringify({ error: { message: 'Incorrect API key' } }), { status: 401 })),
  );
  await expect(
    collect(streamReply(settings('openai'), [message(0)], new AbortController().signal)),
  ).rejects.toThrow('请求失败（401，请检查 API Key）：Incorrect API key');

  await expect(
    collect(streamReply(toAiSettings({}), [message(0)], new AbortController().signal)),
  ).rejects.toThrow('API Key');
});

test('falls back to defaults for missing or broken settings', () => {
  expect(toAiSettings(null)).toEqual(DEFAULT_SETTINGS);
  const parsed = toAiSettings({ provider: 'gemini', gemini: { apiKey: ' k ', model: '  ' } });
  expect(parsed.provider).toBe('gemini');
  expect(parsed.gemini).toEqual({ ...DEFAULT_SETTINGS.gemini, apiKey: 'k' });
});

test('drops malformed history entries', () => {
  expect(
    toHistory([
      { id: '1', role: 'user', content: 'q', selection: { text: 's' } },
      { id: '2', role: 'system', content: 'x' },
      { id: 3, role: 'user', content: 'x' },
      { id: '4', role: 'assistant', content: 'a', stopped: true },
    ]),
  ).toEqual([
    { id: '1', role: 'user', content: 'q', selection: { text: 's', title: '', url: '' } },
    { id: '4', role: 'assistant', content: 'a', stopped: true },
  ]);
});

test('renders replies without raw HTML or script links', () => {
  const html = renderReply('**hi** <img src=x onerror=alert(1)> [a](javascript:alert(1)) [b](https://x.dev)');
  expect(html).toContain('<strong>hi</strong>');
  expect(html).toContain('&lt;img');
  expect(html).not.toContain('href="javascript');
  expect(html).toContain('<a href="https://x.dev" target="_blank" rel="noopener noreferrer">b</a>');
});

test('colors code blocks in replies, and labels their language', () => {
  const html = renderReply('```ts\nconst a = "<b>";\n```\n\n```mermaid\ngraph TD\n```\n\n```\nplain\n```');
  expect(html).toContain('<pre data-language="TypeScript"><code><span class="hljs-keyword">const</span>');
  expect(html).toContain('<span class="hljs-string">&quot;&lt;b&gt;&quot;</span>;</code></pre>');
  expect(html).toContain('<pre data-language="mermaid"><code>graph TD</code></pre>');
  expect(html).toContain('<pre><code>plain</code></pre>');
  expect(html).not.toContain('<b>');
});

test('formats a question and its answer for a note', () => {
  const note = toNoteMarkdown(' 什么是 *map*？a == b\n第二行\n\n<b>x</b> ', '**答案**\n\n- 一');
  expect(note).toBe(
    [
      '==**问：**==',
      '<span data-note="question">什么是 \\*map\\*？a \\=\\= b\n第二行</span>',
      '<span data-note="question">\\<b\\>x\\</b\\></span>',
      '==**答：**==',
      '**答案**',
      '- 一',
    ].join('\n\n'),
  );
  // Both labels are highlighted, and the question is colored; its own `==` and tags are text.
  const html = markdownToHtml(note);
  expect(html).toContain('<p><mark><strong>问：</strong></mark></p>');
  expect(html).toContain('<p><span data-note="question">什么是 *map*？a == b<br>\n第二行</span></p>');
  expect(html).toContain('<p><span data-note="question">&lt;b&gt;x&lt;/b&gt;</span></p>');
  expect(html).toContain('<p><mark><strong>答：</strong></mark></p>');
});

test('exports a question in a note as Markdown it can read back', () => {
  const text = (value: string, marks: string[]) => ({ type: 'text', text: value, marks: marks.map((type) => ({ type })) });
  const markdown = noteToMarkdown({
    type: 'doc',
    content: [
      { type: 'paragraph', content: [text('问：', ['bold', 'highlight'])] },
      { type: 'paragraph', content: [text('a < b?', ['question'])] },
    ],
  });
  expect(markdown).toBe('**<mark>问：</mark>**\n\n<span data-note="question">a \\< b?</span>');
  expect(markdownToHtml(markdown)).toContain('<span data-note="question">a &lt; b?</span>');
});
