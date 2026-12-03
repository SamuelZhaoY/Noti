import MarkdownIt from 'markdown-it';
import ins from 'markdown-it-ins';
import mark from 'markdown-it-mark';
import { defaultMarkdownSerializer, MarkdownSerializer } from 'prosemirror-markdown';
import type { NoteDoc } from '../shared/types';
import { parseNote } from './schema';

// ---- Markdown -> HTML (for pasting) ----

// Raw HTML is allowed for tags such as <u>. The result is never inserted into a live page:
// ProseMirror parses it in an inert document and keeps only what the note schema allows.
const md = new MarkdownIt({ html: true, linkify: true, breaks: true }).use(ins).use(mark);

// The note schema has no tables or images. Keep a table's source as code, and link images.
md.core.ruler.push('adapt-blocks', (state) => {
  const lines = state.src.split('\n');
  const tokens: typeof state.tokens = [];
  let inTable = false;
  for (const token of state.tokens) {
    if (token.type === 'table_open') {
      inTable = true;
      const code = new state.Token('fence', 'code', 0);
      const [first, last] = token.map ?? [0, 0];
      code.content = lines.slice(first, last).join('\n').trimEnd();
      tokens.push(code);
    }
    // The newline before the closing fence is not part of the code.
    if (token.type === 'fence' || token.type === 'code_block') {
      token.content = token.content.replace(/\n$/, '');
    }
    if (!inTable) tokens.push(token);
    if (token.type === 'table_close') inTable = false;
  }
  state.tokens = tokens;
});
// The note schema reads underline from <u>, not from the plugin's <ins>.
md.renderer.rules.ins_open = () => '<u>';
md.renderer.rules.ins_close = () => '</u>';
md.renderer.rules.image = (tokens, index) => {
  const { escapeHtml } = md.utils;
  const src = String(tokens[index].attrGet('src') ?? '');
  return `<a href="${escapeHtml(src)}">${escapeHtml(tokens[index].content || src)}</a>`;
};

export function markdownToHtml(markdown: string): string {
  // Task lists become ordinary bullets with a visible checkbox character.
  const source = markdown
    .replace(/^(\s*[-*+]\s+)\[ \]\s/gm, '$1☐ ')
    .replace(/^(\s*[-*+]\s+)\[[xX]\]\s/gm, '$1☑ ');
  return md.render(source);
}

// `__bold__` is deliberately missing: it would turn Python names like `__init__` bold.
const MARKDOWN_PATTERNS = [
  /^ {0,3}#{1,6}\s+\S/m,
  /^\s*[-*+]\s+\S/m,
  /^\s*\d{1,9}[.)]\s+\S/m,
  /^ {0,3}>\s?\S/m,
  /^ {0,3}(```|~~~)/m,
  /^ {0,3}\|?.+\|.+\n {0,3}\|?\s*:?-{3,}/m,
  /\*\*[^\s*][^\n]*?\*\*/,
  /(^|\s)\*[^\s*][^*\n]*\*(?=\s|$|[.,;:!?，。；：！？])/m,
  /`[^`\n]+`/,
  /~~[^~\n]+~~/,
  /\+\+[^\s+][^\n]*?\+\+/,
  /==[^\s=][^\n]*?==/,
  /!?\[[^\]\n]+\]\([^)\s]+\)/,
  /<u>[^<]+<\/u>/i,
];

const RICH_HTML =
  /<(strong|b|em|i|u|s|del|mark|a|ul|ol|li|h[1-6]|blockquote|table|img)(\s[^>]*)?>/i;

/**
 * Decides whether a paste should be parsed as Markdown. Real rich text is left alone, but
 * code editors also put styled HTML on the clipboard, and that does not count as rich text.
 */
export function shouldParseAsMarkdown(text: string, html: string): boolean {
  if (RICH_HTML.test(html)) return false;
  return MARKDOWN_PATTERNS.some((pattern) => pattern.test(text));
}

// ---- Note -> Markdown (for exporting) ----

const base = defaultMarkdownSerializer;

const serializer = new MarkdownSerializer(
  {
    text: base.nodes.text,
    paragraph: base.nodes.paragraph,
    blockquote: base.nodes.blockquote,
    horizontalRule: base.nodes.horizontal_rule,
    listItem: base.nodes.list_item,
    hardBreak: base.nodes.hard_break,
    // Notes sit below the site (h2) and page (h3) headings of the exported file.
    heading(state, node) {
      state.write(`${'#'.repeat(Math.min(6, node.attrs.level + 3))} `);
      state.renderInline(node, false);
      state.closeBlock(node);
    },
    bulletList(state, node) {
      state.renderList(node, '  ', () => '- ');
    },
    orderedList(state, node) {
      const start: number = node.attrs.start ?? 1;
      const width = String(start + node.childCount - 1).length + 2;
      state.renderList(node, ' '.repeat(width), (i) => `${start + i}. `.padEnd(width));
    },
    codeBlock(state, node) {
      const longest = Math.max(2, ...(node.textContent.match(/`{3,}/g) ?? []).map((s) => s.length));
      const fence = '`'.repeat(longest + 1);
      state.write(`${fence}${node.attrs.language ?? ''}\n`);
      state.text(node.textContent, false);
      state.write('\n');
      state.write(fence);
      state.closeBlock(node);
    },
  },
  {
    bold: base.marks.strong,
    italic: base.marks.em,
    code: base.marks.code,
    link: base.marks.link,
    strike: { open: '~~', close: '~~', mixable: true, expelEnclosingWhitespace: true },
    // Markdown has no underline or highlight syntax; these HTML tags work in most viewers.
    underline: { open: '<u>', close: '</u>', mixable: true },
    highlight: { open: '<mark>', close: '</mark>', mixable: true },
    question: { open: '<span data-note="question">', close: '</span>', mixable: true },
  },
  { escapeExtraCharacters: /[<>]/g },
);

export function noteToMarkdown(note: NoteDoc): string {
  return serializer.serialize(parseNote(note), { tightLists: true }).trim();
}

/** Escapes plain text so that Markdown shows it literally. */
export function escapeMarkdown(text: string): string {
  return text
    .replace(/[\\`*_~[\]<>|]/g, '\\$&')
    .replace(/^(\s*)(#{1,6}(?=\s)|[-+](?=\s)|={3,}|-{3,})/gm, '$1\\$2')
    .replace(/^(\s*\d{1,9})([.)])(?=\s)/gm, '$1\\$2');
}
