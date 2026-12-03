import { Editor } from '@tiptap/core';
import { Placeholder } from '@tiptap/extensions';
import { TextSelection } from '@tiptap/pm/state';
import type { EditorView } from '@tiptap/pm/view';
import { liveQuery } from 'dexie';
import { db } from '../db/db';
import { initLocale, t } from '../i18n';
import { noteExtensions, parseNote } from '../note/schema';
import { createIcon, type IconName } from '../shared/icons';
import { markdownToHtml } from '../note/markdown';
import {
  request,
  type EditorMessage,
  type HostMessage,
  type PanelMessage,
} from '../shared/messages';
import type { Highlight } from '../shared/types';
import { CodeBlockTools } from './code-block';
import { MarkdownPaste } from './markdown-paste';
import { TagInput } from './tags';

const element = (id: string) => document.getElementById(id)!;
const hostOrigin = location.ancestorOrigins[0];

function postToHost(message: EditorMessage): void {
  window.parent.postMessage(message, hostOrigin);
}

function showError(message: string): void {
  element('status').textContent = message;
  element('status').hidden = false;
}

function createFormatBar(editor: Editor): void {
  const bar = element('format');
  const updates: (() => void)[] = [];

  const add = (
    label: string,
    content: string | { icon: IconName },
    run: () => void,
    isActive: () => boolean,
    style = '',
  ) => {
    const button = document.createElement('button');
    button.type = 'button';
    button.title = label;
    button.setAttribute('aria-label', label);
    button.style.cssText = style;
    button.append(typeof content === 'string' ? content : createIcon(content.icon));
    button.addEventListener('mousedown', (event) => event.preventDefault()); // Keep the selection.
    button.addEventListener('click', run);
    updates.push(() => button.setAttribute('aria-pressed', String(isActive())));
    bar.append(button);
  };
  const separate = () => {
    const line = document.createElement('span');
    line.className = 'separator';
    bar.append(line);
  };
  const chain = () => editor.chain().focus();

  add(t('editor.bold'), 'B', () => chain().toggleBold().run(), () => editor.isActive('bold'), 'font-weight:700');
  add(t('editor.italic'), 'I', () => chain().toggleItalic().run(), () => editor.isActive('italic'), 'font-style:italic');
  add(t('editor.underline'), 'U', () => chain().toggleUnderline().run(), () => editor.isActive('underline'), 'text-decoration:underline');
  add(t('editor.strike'), 'S', () => chain().toggleStrike().run(), () => editor.isActive('strike'), 'text-decoration:line-through');
  add(t('editor.highlight'), { icon: 'pen' }, () => chain().toggleHighlight().run(), () => editor.isActive('highlight'));
  separate();
  add(t('editor.bulletList'), { icon: 'bulletList' }, () => chain().toggleBulletList().run(), () => editor.isActive('bulletList'));
  add(t('editor.orderedList'), { icon: 'orderedList' }, () => chain().toggleOrderedList().run(), () => editor.isActive('orderedList'));
  add(t('editor.codeBlock'), { icon: 'code' }, () => chain().toggleCodeBlock().run(), () => editor.isActive('codeBlock'));
  separate();
  add(t('editor.heading1'), 'H1', () => chain().toggleHeading({ level: 1 }).run(), () => editor.isActive('heading', { level: 1 }));
  add(t('editor.heading2'), 'H2', () => chain().toggleHeading({ level: 2 }).run(), () => editor.isActive('heading', { level: 2 }));

  const updateAll = () => updates.forEach((update) => update());
  editor.on('transaction', updateAll);
  updateAll();
}

/**
 * Home and End go to the start and end of the line, and Shift selects up to there. On macOS
 * they would scroll instead, and editor.css keeps that scrolling away from the web page.
 */
function moveToLineEdge(view: EditorView, event: KeyboardEvent): boolean {
  if (event.key !== 'Home' && event.key !== 'End') return false;
  if (event.ctrlKey || event.metaKey || event.altKey || event.isComposing) return false;
  const selection = getSelection();
  if (!selection?.focusNode) return false;
  // Only the browser knows where the lines wrap.
  selection.modify(
    event.shiftKey ? 'extend' : 'move',
    event.key === 'Home' ? 'backward' : 'forward',
    'lineboundary',
  );
  // ProseMirror would notice the change a little later, and until then it would insert
  // typed text at the old position.
  const { doc, tr, selection: current } = view.state;
  const head = view.posAtDOM(selection.focusNode, selection.focusOffset);
  const anchor = event.shiftKey ? current.anchor : head;
  view.dispatch(
    tr.setSelection(TextSelection.between(doc.resolve(anchor), doc.resolve(head))).scrollIntoView(),
  );
  return true; // Also prevents the browser's own action.
}

function startEditor(initial: Highlight, tabId: number | undefined): void {
  const { id } = initial;
  let dirty = false;
  let saving = 0;

  const markDirty = () => {
    dirty = true;
    void save();
  };

  const tags = new TagInput(element('tags'), markDirty);
  tags.set(initial.tags);

  const editor = new Editor({
    element: element('note'),
    extensions: [
      ...noteExtensions,
      Placeholder.configure({ placeholder: t('editor.placeholder') }),
      MarkdownPaste,
      CodeBlockTools,
    ],
    content: initial.note,
    // MarkdownPaste already handles Markdown; these rules would process it a second time.
    enablePasteRules: false,
    editorProps: {
      attributes: { class: 'note-content', 'aria-label': t('editor.content') },
      handleKeyDown: moveToLineEdge,
    },
    onUpdate: markDirty,
  });
  createFormatBar(editor);
  editor.commands.focus('end');
  // In a tall window, there is empty space below the text.
  element('note').addEventListener('mousedown', (event) => {
    if (event.target !== event.currentTarget) return;
    event.preventDefault();
    editor.commands.focus('end');
  });

  /**
   * Every edit is sent right away, without delaying or combining saves: a message sent while
   * the tab is closing never arrives, so anything held back would be lost.
   *
   * The service worker does the writing, so a save finishes even if this frame is removed
   * right after the message has been sent. Messages arrive, and are written, in order.
   */
  async function save(): Promise<void> {
    if (!dirty) return;
    dirty = false;
    saving++;
    try {
      const note = editor.isEmpty ? null : editor.getJSON();
      await request('note:save', { id, note, tags: tags.value });
      element('status').hidden = true;
    } catch (error) {
      dirty = true; // The next edit, or closing the editor, tries again.
      showError(t('editor.saveFailed', { error: error instanceof Error ? error.message : String(error) }));
    } finally {
      saving--;
    }
  }

  /** Shows changes made elsewhere, unless there are unsaved changes here. */
  function syncFromDatabase(latest: Highlight | undefined): void {
    if (!latest || dirty || saving) return;
    if (latest.tags.join('\n') !== tags.value.join('\n')) tags.set(latest.tags);
    const isSame = latest.note
      ? parseNote(latest.note).eq(parseNote(editor.getJSON()))
      : editor.isEmpty;
    if (!isSame) editor.commands.setContent(latest.note, { emitUpdate: false });
  }

  function saveNow(): void {
    tags.commit();
    void save();
  }

  window.addEventListener('blur', saveNow);
  window.addEventListener('pagehide', saveNow);
  document.addEventListener('visibilitychange', () => {
    if (document.hidden) saveNow();
  });
  document.addEventListener('keydown', (event) => {
    if (event.key !== 'Escape' || event.isComposing) return;
    saveNow();
    postToHost({ type: 'editor:close' });
  });
  window.addEventListener('message', (event: MessageEvent<HostMessage>) => {
    if (event.source !== window.parent || event.origin !== hostOrigin) return;
    // Focusing alone would not restore the cursor; the page can only ask for this.
    if (event.data?.type === 'host:focus') editor.commands.focus();
  });
  liveQuery(() => db.highlights.get(id)).subscribe({ next: syncFromDatabase, error: console.error });

  /**
   * Adds Markdown, such as an AI answer, after the note, with a divider between them.
   * Saved like any other edit.
   */
  function append(markdown: string): void {
    const html = markdownToHtml(markdown);
    if (editor.isEmpty) editor.commands.setContent(html, { emitUpdate: true });
    else editor.commands.insertContentAt(editor.state.doc.content.size, `<hr>${html}`);
    editor.view.dom.lastElementChild?.scrollIntoView({ block: 'end' });
  }

  const panelUrl = chrome.runtime.getURL('panel.html');
  chrome.runtime.onMessage.addListener((message: PanelMessage, sender, sendResponse) => {
    if (sender.id !== chrome.runtime.id || !sender.url?.startsWith(panelUrl)) return false;
    if (message?.type !== 'editor:insert' || message.tabId !== tabId) return false;
    if (typeof message.markdown !== 'string' || !message.markdown.trim()) return false;
    append(message.markdown);
    sendResponse(true);
    return false;
  });
}

function reportHeight(): void {
  // Measures the content itself: the note area may currently be scrolled or squeezed.
  const note = element('note');
  const content = note.firstElementChild?.getBoundingClientRect().height ?? 0;
  const others = element('app').getBoundingClientRect().height - note.getBoundingClientRect().height;
  postToHost({ type: 'editor:resize', height: Math.ceil(content + others + 1) });
}

async function main(): Promise<void> {
  await initLocale();
  document.title = t('overlay.note');
  element('format').setAttribute('aria-label', t('editor.format'));
  const highlight = await db.highlights.get(decodeURIComponent(location.hash.slice(1)));
  if (!highlight) {
    showError(t('error.noteDeleted'));
    return;
  }
  // Any site can embed this page, so a note only opens on the site it belongs to.
  if (location.ancestorOrigins.length !== 1 || hostOrigin !== new URL(highlight.pageKey).origin) {
    return;
  }
  startEditor(highlight, (await chrome.tabs.getCurrent())?.id);

  const resizeObserver = new ResizeObserver(reportHeight);
  for (const target of [element('note').firstElementChild!, element('tags'), element('status')]) {
    resizeObserver.observe(target);
  }
}

main().catch((error: unknown) => showError(t('editor.openFailed', { error: String(error) })));
