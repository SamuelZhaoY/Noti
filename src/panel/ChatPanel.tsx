import { useEffect, useLayoutEffect, useRef, useState } from 'preact/hooks';
import { t } from '../i18n';
import { CONTEXT_LIMIT, streamReply, type ChatMessage } from '../ai/chat';
import { loadHistory, onHistoryChanged, saveHistory } from '../ai/history';
import { renderReply } from '../ai/markdown';
import { toNoteMarkdown } from '../ai/note-format';
import {
  activeSettings,
  loadAiSettings,
  PROVIDER_NAMES,
  saveAiSettings,
  toAiSettings,
  type AiSettings,
} from '../ai/settings';
import { AiSettingsDialog } from './AiSettingsDialog';
import { Icon } from './Icon';
import { insertIntoOpenNote } from './insert-note';
import { usePageSelection } from './selection';
import { useSplitHeight } from './Splitter';

const OPEN_KEY = 'aiChatOpen';
const MAX_INPUT_HEIGHT = 96;
const HEIGHT = { storageKey: 'aiChatHeight', initial: 280, min: 150, reserved: 240 };

const errorText = (error: unknown) => (error instanceof Error ? error.message : String(error));

const DONE_MS = 1500;

function questionBefore(messages: ChatMessage[], index: number): string {
  for (let i = index - 1; i >= 0; i--) {
    if (messages[i].role === 'user') return messages[i].content;
  }
  return '';
}

/** Insert into the open note, and copy. Each shows a check for a moment after it worked. */
interface ReplyActionsProps {
  question: string;
  answer: string;
  onError: (text: string) => void;
}

function ReplyActions({ question, answer, onError }: ReplyActionsProps) {
  const [done, setDone] = useState<'insert' | 'copy' | null>(null);
  const timer = useRef(0);
  useEffect(() => () => clearTimeout(timer.current), []);

  const flash = (action: 'insert' | 'copy') => {
    setDone(action);
    clearTimeout(timer.current);
    timer.current = window.setTimeout(() => setDone(null), DONE_MS);
  };
  const insert = async () => {
    if (await insertIntoOpenNote(toNoteMarkdown(question, answer))) flash('insert');
    else onError(t('ai.noOpenNote'));
  };
  const copy = async () => {
    try {
      await navigator.clipboard.writeText(answer);
      flash('copy');
    } catch (e) {
      onError(errorText(e));
    }
  };

  const button = (
    action: 'insert' | 'copy',
    label: string,
    doneLabel: string,
    run: () => Promise<void>,
  ) => (
    <button
      type="button"
      class={done === action ? 'done' : undefined}
      aria-label={done === action ? doneLabel : label}
      title={done === action ? doneLabel : label}
      onClick={() => void run()}
    >
      <Icon name={done === action ? 'check' : action} />
      {action === 'insert' && <span>{done === action ? doneLabel : label}</span>}
    </button>
  );
  return (
    <div class="chat-actions">
      {button('insert', t('ai.insert'), t('ai.inserted'), insert)}
      {button('copy', t('ai.copy'), t('ai.copied'), copy)}
    </div>
  );
}

interface MessageProps {
  message: ChatMessage;
  /** For an answer: the question it answers. */
  question: string;
  /** False while the reply is still arriving. */
  done: boolean;
  onError: (text: string) => void;
}

function Message({ message, question, done, onError }: MessageProps) {
  if (message.role === 'user') {
    return (
      <div class="chat-msg user">
        {message.selection && (
          <blockquote class="chat-quote" title={message.selection.title}>
            {message.selection.text}
          </blockquote>
        )}
        <div class="chat-bubble">{message.content}</div>
      </div>
    );
  }
  return (
    <div class="chat-msg assistant">
      {message.content ? (
        <div
          class="chat-bubble note-content"
          // Rendered with raw HTML disabled; see ai/markdown.ts.
          dangerouslySetInnerHTML={{ __html: renderReply(message.content) }}
        />
      ) : (
        <div class="chat-bubble chat-typing" aria-label={t('ai.typing')}>
          <span />
          <span />
          <span />
        </div>
      )}
      {message.stopped && <div class="chat-stopped">{t('ai.stopped')}</div>}
      {done && message.content && (
        <ReplyActions question={question} answer={message.content} onError={onError} />
      )}
    </div>
  );
}

export function ChatPanel() {
  const [open, setOpen] = useState(() => localStorage.getItem(OPEN_KEY) !== 'false');
  const [settings, setSettings] = useState<AiSettings | null>(null);
  const [editing, setEditing] = useState(false);
  const [messages, setMessages] = useState<ChatMessage[]>([]);
  const [reply, setReply] = useState<ChatMessage | null>(null);
  const [draft, setDraft] = useState('');
  const [error, setError] = useState<string | null>(null);
  /** A selection the user chose not to send; it stays off until the selection changes. */
  const [skipped, setSkipped] = useState<string | null>(null);
  const controller = useRef<AbortController | null>(null);
  /** Changes when the conversation is cleared, so a reply still arriving is dropped. */
  const session = useRef(0);
  const list = useRef<HTMLDivElement>(null);
  const input = useRef<HTMLTextAreaElement>(null);
  const section = useRef<HTMLElement>(null);
  const { selection, refresh } = usePageSelection();
  const { height, splitter } = useSplitHeight(section, HEIGHT);

  useEffect(() => {
    loadAiSettings().then(setSettings, (e) => setError(errorText(e)));
    loadHistory().then(setMessages, (e) => setError(errorText(e)));
    // Another window's panel shares the conversation.
    return onHistoryChanged((next) => {
      if (!controller.current) setMessages(next);
    });
  }, []);

  useEffect(() => () => controller.current?.abort(), []);

  useLayoutEffect(() => {
    if (list.current) list.current.scrollTop = list.current.scrollHeight;
  }, [messages, reply, open]);

  // The input grows with its text, up to a few lines.
  useLayoutEffect(() => {
    const el = input.current;
    if (!el) return;
    const fit = () => {
      el.style.height = '';
      // Empty, it keeps its one row: Chrome would also measure a wrapped placeholder.
      if (!el.value) return;
      el.style.height = `${Math.min(el.scrollHeight, MAX_INPUT_HEIGHT)}px`;
    };
    fit();
    // The panel may still be narrow when it opens, and the text wraps differently once wider.
    let width = el.clientWidth;
    const observer = new ResizeObserver(() => {
      if (el.clientWidth === width) return;
      width = el.clientWidth;
      fit();
    });
    observer.observe(el);
    return () => observer.disconnect();
  }, [draft, open]);

  const toggle = () => {
    localStorage.setItem(OPEN_KEY, String(!open));
    setOpen(!open);
  };

  const configured = !!settings && !!activeSettings(settings).apiKey;
  const busy = reply !== null;
  const attached = selection && selection.text !== skipped ? selection : null;

  const commit = (next: ChatMessage[]) => {
    setMessages(next);
    saveHistory(next).catch((e) => setError(errorText(e)));
  };

  const send = async () => {
    const question = draft.trim();
    if (!question || busy || !settings || !configured) return;
    setError(null);

    // Read once more: the user may have selected something since the panel last looked.
    const latest = await refresh();
    const context = latest && latest.text !== skipped ? latest : undefined;
    const asked: ChatMessage = {
      id: crypto.randomUUID(),
      role: 'user',
      content: question,
      ...(context && { selection: context }),
    };
    const before = messages;
    const withQuestion = [...before, asked];
    const answer: ChatMessage = { id: crypto.randomUUID(), role: 'assistant', content: '' };
    setMessages(withQuestion);
    setDraft('');
    setReply(answer);

    const abort = new AbortController();
    const current = session.current;
    controller.current = abort;
    let content = '';
    try {
      for await (const chunk of streamReply(settings, withQuestion, abort.signal)) {
        content += chunk;
        setReply({ ...answer, content });
      }
      if (!content) throw new Error(t('ai.emptyReply'));
      if (session.current !== current) return;
      commit([...withQuestion, { ...answer, content }]);
      setSkipped(null);
    } catch (e) {
      if (session.current !== current) return;
      if (abort.signal.aborted && content) {
        commit([...withQuestion, { ...answer, content, stopped: true }]);
      } else {
        // Nothing was answered: take the question back so it can be sent again.
        setMessages(before);
        setDraft(question);
        if (!abort.signal.aborted) setError(errorText(e));
      }
    } finally {
      controller.current = null;
      setReply(null);
    }
  };

  const clear = () => {
    session.current++;
    controller.current?.abort();
    setError(null);
    commit([]);
  };

  const saveSettings = (next: AiSettings) => {
    setEditing(false);
    setSettings(toAiSettings(next));
    setError(null);
    saveAiSettings(next).catch((e) => setError(errorText(e)));
  };

  const shown = reply ? [...messages, reply] : messages;
  const model = settings && configured ? activeSettings(settings).model : null;

  return (
    <section
      ref={section}
      class={open ? 'chat open' : 'chat'}
      style={open ? { height: `${height}px` } : undefined}
      aria-label={t('ai.title')}
      onMouseEnter={() => void refresh()}
    >
      <div class="chat-header">
        <button type="button" class="chat-toggle" aria-expanded={open} onClick={toggle}>
          <Icon name="sparkle" />
          <span class="chat-title">{t('ai.title')}</span>
          {model && settings && (
            <span class="chat-model" title={`${PROVIDER_NAMES[settings.provider]} · ${model}`}>
              {model}
            </span>
          )}
        </button>
        {open && (
          <>
            <button
              type="button"
              class="chat-tool"
              aria-label={t('ai.clear')}
              title={t('ai.clear')}
              disabled={!messages.length && !busy}
              onClick={clear}
            >
              <Icon name="trash" />
            </button>
            <button
              type="button"
              class="chat-tool"
              aria-label={t('ai.settings')}
              title={t('ai.settings')}
              disabled={!settings}
              onClick={() => setEditing(true)}
            >
              <Icon name="settings" />
            </button>
          </>
        )}
        <button
          type="button"
          class="chat-tool chat-collapse"
          aria-label={open ? t('ai.collapse') : t('ai.expand')}
          aria-expanded={open}
          onClick={toggle}
        >
          <Icon name="chevron" />
        </button>
      </div>

      {open && (
        <div class="chat-body">
          <div class="chat-list" ref={list}>
            {settings && !configured ? (
              <div class="chat-empty">
                <span>{t('ai.setupHint')}</span>
                <button type="button" class="chat-setup" onClick={() => setEditing(true)}>
                  {t('ai.setup')}
                </button>
              </div>
            ) : shown.length === 0 ? (
              <p class="chat-empty">
                {t('ai.emptyHint', { limit: CONTEXT_LIMIT })}
              </p>
            ) : (
              shown.map((message, index) => (
                <Message
                  key={message.id}
                  message={message}
                  question={questionBefore(shown, index)}
                  done={message.id !== reply?.id}
                  onError={setError}
                />
              ))
            )}
          </div>

          {error && (
            <div class="chat-error" role="alert">
              <span>{error}</span>
              <button type="button" aria-label={t('common.dismiss')} onClick={() => setError(null)}>
                <Icon name="close" />
              </button>
            </div>
          )}

          {attached && configured && (
            <div class="chat-attached" title={attached.text}>
              <Icon name="quote" />
              <span>{attached.text}</span>
              <button
                type="button"
                aria-label={t('ai.skipSelection')}
                title={t('ai.skipSelection')}
                onClick={() => setSkipped(attached.text)}
              >
                <Icon name="close" />
              </button>
            </div>
          )}

          <form
            class="chat-input"
            onSubmit={(event) => {
              event.preventDefault();
              void send();
            }}
          >
            <textarea
              ref={input}
              rows={1}
              value={draft}
              disabled={!configured}
              placeholder={attached ? t('ai.askSelection') : t('ai.placeholder')}
              aria-label={t('ai.input')}
              onInput={(event) => setDraft(event.currentTarget.value)}
              onKeyDown={(event) => {
                // Enter also confirms a word in Chinese input methods.
                if (event.key !== 'Enter' || event.shiftKey || event.isComposing || event.keyCode === 229) return;
                event.preventDefault();
                void send();
              }}
            />
            {busy ? (
              <button
                type="button"
                class="chat-send stop"
                aria-label={t('ai.stop')}
                title={t('ai.stop')}
                onClick={() => controller.current?.abort()}
              >
                <Icon name="stop" />
              </button>
            ) : (
              <button
                type="submit"
                class="chat-send"
                aria-label={t('ai.send')}
                title={t('ai.send')}
                disabled={!configured || !draft.trim()}
              >
                <Icon name="send" />
              </button>
            )}
          </form>
        </div>
      )}
      {open && splitter}

      {editing && settings && (
        <AiSettingsDialog settings={settings} onSave={saveSettings} onCancel={() => setEditing(false)} />
      )}
    </section>
  );
}
