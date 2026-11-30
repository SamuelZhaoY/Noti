import { getSchema, type Extensions } from '@tiptap/core';
import Highlight from '@tiptap/extension-highlight';
import { DOMSerializer, Node } from '@tiptap/pm/model';
import StarterKit from '@tiptap/starter-kit';
import type { NoteDoc } from '../shared/types';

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
  return DOMSerializer.fromSchema(noteSchema).serializeFragment(
    parseNote(note).content,
  ) as DocumentFragment;
}

export function noteToText(note: NoteDoc | null): string {
  if (!note) return '';
  if (note.type === 'text') return note.text ?? '';
  return (note.content ?? []).map(noteToText).join(note.type === 'paragraph' ? '' : ' ');
}
