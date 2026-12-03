import { t } from '../i18n';
import { isObject, isString } from '../shared/validate';
import { activeSettings, type AiSettings } from './settings';

/** Text the user had selected in the page when they asked. */
export interface Selection {
  text: string;
  title: string;
  url: string;
}

export interface ChatMessage {
  id: string;
  role: 'user' | 'assistant';
  content: string;
  selection?: Selection;
  /** The user stopped the reply before it was finished. */
  stopped?: boolean;
}

/** The model only sees this many of the latest messages, the new question included. */
export const CONTEXT_LIMIT = 20;
/** Longer selections are cut, so one page cannot use up the whole request. */
export const MAX_SELECTION_LENGTH = 8000;


/** The messages to send: the latest ones, starting with a question. */
export function contextWindow(messages: ChatMessage[], limit = CONTEXT_LIMIT): ChatMessage[] {
  const recent = messages.filter((m) => m.content.trim()).slice(-limit);
  const first = recent.findIndex((m) => m.role === 'user');
  return first < 0 ? [] : recent.slice(first);
}

/** What the model reads for one message: the question, with the selection quoted above it. */
export function toPrompt(message: ChatMessage): string {
  const { selection } = message;
  if (message.role !== 'user' || !selection?.text.trim()) return message.content;
  const source = [
    selection.title && t('ai.sourceTitle', { title: selection.title }),
    selection.url && `(${selection.url})`,
  ]
    .filter(Boolean)
    .join(' ');
  return [
    t('ai.selectionIntro', { source: source ? ` ${source} ` : '' }).replace(/ :$/, ':'),
    '"""',
    selection.text,
    '"""',
    '',
    message.content,
  ].join('\n');
}

// ---- Server-sent events ----

/** Yields the `data` of each event in a streamed response. */
export async function* readEvents(body: ReadableStream<Uint8Array>): AsyncGenerator<string> {
  const reader = body.getReader();
  const decoder = new TextDecoder();
  let buffer = '';
  let data: string[] = [];
  const takeLine = (line: string): string | null => {
    if (line === '') {
      const event = data.length ? data.join('\n') : null;
      data = [];
      return event;
    }
    if (line.startsWith('data:')) data.push(line.slice(5).replace(/^ /, ''));
    return null;
  };
  try {
    for (;;) {
      const { value, done } = await reader.read();
      if (done) break;
      buffer += decoder.decode(value, { stream: true });
      // A `\r` at the end may be the first half of `\r\n`, so it waits for the next chunk.
      const lines = buffer.split(/\r\n|\r(?!$)|\n/);
      buffer = lines.pop() ?? '';
      for (const line of lines) {
        const event = takeLine(line);
        if (event !== null) yield event;
      }
    }
    buffer += decoder.decode();
    for (const line of [...buffer.split(/\r\n|\r|\n/), '']) {
      const event = takeLine(line);
      if (event !== null) yield event;
    }
  } finally {
    reader.releaseLock();
  }
}

// ---- Providers ----

interface ProviderRequest {
  url: string;
  headers: Record<string, string>;
  body: unknown;
  /** The text in one streamed event, or null for an event without any. */
  parse: (event: Record<string, unknown>) => string | null;
}

const trimSlash = (url: string) => url.replace(/\/+$/, '');

function openaiRequest(settings: AiSettings, messages: ChatMessage[]): ProviderRequest {
  const { apiKey, model, baseUrl } = settings.openai;
  return {
    url: `${trimSlash(baseUrl)}/chat/completions`,
    headers: { Authorization: `Bearer ${apiKey}` },
    body: {
      model,
      stream: true,
      messages: [
        { role: 'system', content: t('ai.systemPrompt') },
        ...messages.map((m) => ({ role: m.role, content: toPrompt(m) })),
      ],
    },
    parse: (event) => {
      const choice = Array.isArray(event.choices) ? event.choices[0] : null;
      const content = isObject(choice) && isObject(choice.delta) ? choice.delta.content : null;
      return isString(content) ? content : null;
    },
  };
}

function geminiRequest(settings: AiSettings, messages: ChatMessage[]): ProviderRequest {
  const { apiKey, model, baseUrl } = settings.gemini;
  return {
    url: `${trimSlash(baseUrl)}/models/${encodeURIComponent(model)}:streamGenerateContent?alt=sse`,
    headers: { 'x-goog-api-key': apiKey },
    body: {
      systemInstruction: { parts: [{ text: t('ai.systemPrompt') }] },
      contents: messages.map((m) => ({
        role: m.role === 'user' ? 'user' : 'model',
        parts: [{ text: toPrompt(m) }],
      })),
    },
    parse: (event) => {
      const candidate = Array.isArray(event.candidates) ? event.candidates[0] : null;
      const content = isObject(candidate) ? candidate.content : null;
      const parts = isObject(content) && Array.isArray(content.parts) ? content.parts : [];
      const text = parts
        .map((part) => (isObject(part) && isString(part.text) && !part.thought ? part.text : ''))
        .join('');
      return text || null;
    },
  };
}

export function buildRequest(settings: AiSettings, messages: ChatMessage[]): ProviderRequest {
  return settings.provider === 'gemini'
    ? geminiRequest(settings, messages)
    : openaiRequest(settings, messages);
}

function errorMessage(json: unknown): string | null {
  const error = isObject(json) ? json.error : null;
  if (isString(error)) return error;
  return isObject(error) && isString(error.message) ? error.message : null;
}

async function describeFailure(response: Response): Promise<string> {
  const text = await response.text().catch(() => '');
  let detail: string | null = null;
  try {
    // Gemini may wrap the error in an array.
    const json: unknown = JSON.parse(text);
    detail = errorMessage(Array.isArray(json) ? json[0] : json);
  } catch {
    detail = text.trim().slice(0, 300) || null;
  }
  const hint = response.status === 401 || response.status === 403 ? t('ai.checkKey') : '';
  const params = { status: response.status, hint, detail: detail ?? '' };
  return detail ? t('ai.failedDetail', params) : t('ai.failed', params);
}

/**
 * Asks the configured model about the conversation and yields the reply as it streams in.
 * `messages` must end with the new question.
 */
export async function* streamReply(
  settings: AiSettings,
  messages: ChatMessage[],
  signal: AbortSignal,
): AsyncGenerator<string> {
  if (!activeSettings(settings).apiKey) throw new Error(t('ai.needKey'));
  const context = contextWindow(messages);
  if (!context.length) throw new Error(t('ai.nothingToSend'));

  const { url, headers, body, parse } = buildRequest(settings, context);
  let response: Response;
  try {
    response = await fetch(url, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', ...headers },
      body: JSON.stringify(body),
      signal,
    });
  } catch (error) {
    if (signal.aborted) throw error;
    throw new Error(t('ai.offline'));
  }
  if (!response.ok) throw new Error(await describeFailure(response));
  if (!response.body) throw new Error(t('ai.noBody'));

  for await (const data of readEvents(response.body)) {
    if (data === '[DONE]') return;
    let event: unknown;
    try {
      event = JSON.parse(data);
    } catch {
      continue; // Not JSON, such as a keep-alive comment.
    }
    if (!isObject(event)) continue;
    const failure = errorMessage(event);
    if (failure) throw new Error(failure);
    const text = parse(event);
    if (text) yield text;
  }
}
