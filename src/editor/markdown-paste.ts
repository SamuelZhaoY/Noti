import { Extension } from '@tiptap/core';
import { Plugin } from '@tiptap/pm/state';
import { markdownToHtml, shouldParseAsMarkdown } from '../note/markdown';

const VSCODE_TEXT_MODES = new Set(['markdown', 'plaintext']);

/** The language of text copied from VS Code, or null if it came from somewhere else. */
function readVSCodeMode(data: DataTransfer): string | null {
  try {
    const { mode } = JSON.parse(data.getData('vscode-editor-data'));
    return typeof mode === 'string' ? mode : null;
  } catch {
    return null;
  }
}

/** Parses pasted Markdown. Inside code blocks, and with Cmd/Ctrl+Shift+V, text stays as it is. */
export const MarkdownPaste = Extension.create({
  name: 'markdownPaste',
  priority: 1000,
  addProseMirrorPlugins() {
    let pasting = false;
    let shiftPressed = false;
    return [
      new Plugin({
        props: {
          handleDOMEvents: {
            keydown: (_view, event) => {
              shiftPressed = event.shiftKey;
              return false;
            },
            keyup: (_view, event) => {
              shiftPressed = event.shiftKey;
              return false;
            },
          },
          handlePaste(view, event) {
            // pasteHTML() and pasteText() below call this handler again.
            if (pasting || shiftPressed || !event.clipboardData) return false;
            if (view.state.selection.$from.parent.type.spec.code) return false;

            const text = event.clipboardData.getData('text/plain');
            const mode = readVSCodeMode(event.clipboardData);
            const isCode = mode !== null && !VSCODE_TEXT_MODES.has(mode);
            // Tiptap turns this into a code block in the right language. It must not be read
            // as Markdown, where a comment such as `# note` would become a heading.
            if (isCode && text.trim().includes('\n')) return false;

            // VS Code's HTML only contains colors, so it says nothing about the formatting.
            const html = mode === null ? event.clipboardData.getData('text/html') : '';
            const isMarkdown = !isCode && shouldParseAsMarkdown(text, html);
            if (!isMarkdown && mode === null) return false;

            pasting = true;
            try {
              // Do not pass on the original event: if Tiptap sees VS Code's data in it, it
              // turns everything into a code block, even Markdown or a single word.
              return isMarkdown ? view.pasteHTML(markdownToHtml(text)) : view.pasteText(text);
            } finally {
              pasting = false;
            }
          },
        },
      }),
    ];
  },
});
