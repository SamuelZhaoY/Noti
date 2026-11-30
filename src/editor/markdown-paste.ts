import { Extension } from '@tiptap/core';
import { Plugin } from '@tiptap/pm/state';
import { markdownToHtml, shouldParseAsMarkdown } from '../note/markdown';

/** Parses pasted Markdown. Inside code blocks, and with Cmd/Ctrl+Shift+V, text stays as it is. */
export const MarkdownPaste = Extension.create({
  name: 'markdownPaste',
  priority: 1000,
  addProseMirrorPlugins() {
    let pastingHtml = false;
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
            // pasteHTML() below calls this handler again.
            if (pastingHtml || shiftPressed || !event.clipboardData) return false;
            if (view.state.selection.$from.parent.type.spec.code) return false;

            const text = event.clipboardData.getData('text/plain');
            const html = event.clipboardData.getData('text/html');
            const fromCodeEditor = event.clipboardData.types.includes('vscode-editor-data');
            if (!shouldParseAsMarkdown(text, html, fromCodeEditor)) return false;

            pastingHtml = true;
            try {
              return view.pasteHTML(markdownToHtml(text), event);
            } finally {
              pastingHtml = false;
            }
          },
        },
      }),
    ];
  },
});
