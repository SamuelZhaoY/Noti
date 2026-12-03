import { getSchema, Mark, type Extensions } from '@tiptap/core';
import Highlight from '@tiptap/extension-highlight';
import { DOMSerializer, Node } from '@tiptap/pm/model';
import StarterKit from '@tiptap/starter-kit';
import type { NoteDoc } from '../shared/types';
import { highlightCode, resolveLanguage } from './languages';

/** A question asked of the AI chat, inserted with its answer; shown in its own color. */
const Question = Mark.create({
  name: 'question',
  // Typing right after the question is the user's own text again.
  inclusive: false,
  parseHTML: () => [{ tag: 'span[data-note="question"]' }],
  renderHTML: () => ['span', { 'data-note': 'question' }, 0],
});

/** The formats a note supports. The editor, the panel, import and export all share this. */
export const noteExtensions: Extensions = [
  StarterKit.configure({
    link: {
      openOnClick: false,
      protocols: ['http', 'https', 'mailto'],
      HTMLAttributes: { target: '_blank', rel: 'noopener noreferrer' },
    },
  }),
  Highlight,
  Question,
];

export const noteSchema = getSchema(noteExtensions);

/** Throws if `note` is not a valid note document. */
export function parseNote(note: NoteDoc): Node {
  const doc = Node.fromJSON(noteSchema, note);
  doc.check();
  if (doc.type !== noteSchema.topNodeType) throw new Error('note is not a document');
  return doc;
}

/** Builds DOM through the schema, so nothing outside the supported formats can appear. */
export function renderNote(note: NoteDoc): DocumentFragment {
  const fragment = DOMSerializer.fromSchema(noteSchema).serializeFragment(
    parseNote(note).content,
  ) as DocumentFragment;
  for (const code of fragment.querySelectorAll<HTMLElement>('pre > code')) colorCode(code);
  return fragment;
}

function colorCode(code: HTMLElement): void {
  const prefix = 'language-';
  const language = [...code.classList].find((name) => name.startsWith(prefix))?.slice(prefix.length);
  const { label } = resolveLanguage(language);
  if (label) code.parentElement!.dataset.language = label;
  const parts = highlightCode(code.textContent ?? '', language).map(({ text, className }) => {
    if (!className) return text;
    const span = document.createElement('span');
    span.className = className;
    span.textContent = text;
    return span;
  });
  code.replaceChildren(...parts);
}

export function noteToText(note: NoteDoc | null): string {
  if (!note) return '';
  if (note.type === 'text') return note.text ?? '';
  return (note.content ?? []).map(noteToText).join(note.type === 'paragraph' ? '' : ' ');
}
