import { t } from '../i18n';
import { escapeMarkdown } from '../note/markdown';

/** A highlighted, bold label, so each question and answer stands out in the note. */
const label = (text: string) => `==**${text}**==`;

/** The question's text, in the note's question color. */
function question(text: string): string {
  // `==` and `++` would turn into highlight and underline marks in the note.
  const escaped = escapeMarkdown(text.trim()).replace(/[=+]/g, '\\$&');
  // The color is an inline mark, so each paragraph of the question gets its own.
  return escaped
    .split(/\n\s*\n/)
    .map((paragraph) => `<span data-note="question">${paragraph.trim()}</span>`)
    .join('\n\n');
}

/**
 * A question and its answer, ready to append to a note. Each starts with a highlighted
 * label on its own line ("Q:", "A:"); the question is colored, and the answer keeps its
 * own Markdown.
 */
export function toNoteMarkdown(questionText: string, answer: string): string {
  return [label(t('ai.noteQuestion')), question(questionText), label(t('ai.noteAnswer')), answer.trim()].join(
    '\n\n',
  );
}
