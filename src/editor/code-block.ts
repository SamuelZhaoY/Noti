import { Extension } from '@tiptap/core';
import type { Node } from '@tiptap/pm/model';
import { Plugin, PluginKey } from '@tiptap/pm/state';
import { Decoration, DecorationSet, type EditorView, type NodeView } from '@tiptap/pm/view';
import { t } from '../i18n';
import { highlightCode, LANGUAGES, resolveLanguage, type CodeToken } from '../note/languages';

const CODE_BLOCK = 'codeBlock';

/** Adds a language menu to the code block. */
class CodeBlockView implements NodeView {
  readonly dom = document.createElement('div');
  readonly contentDOM = document.createElement('code');
  private readonly select = document.createElement('select');

  constructor(
    private node: Node,
    view: EditorView,
    getPos: () => number | undefined,
  ) {
    const pre = document.createElement('pre');
    pre.append(this.contentDOM);
    this.dom.className = 'code-block';
    this.select.contentEditable = 'false';
    this.select.title = t('editor.language');
    this.select.setAttribute('aria-label', t('editor.language'));
    this.select.append(
      new Option(t('editor.plainText'), ''),
      ...LANGUAGES.map(({ id, label }) => new Option(label, id)),
    );
    this.select.addEventListener('change', () => {
      const pos = getPos();
      if (pos === undefined) return;
      const language = this.select.value || null;
      view.dispatch(view.state.tr.setNodeAttribute(pos, 'language', language));
      view.focus();
    });
    this.dom.append(this.select, pre);
    this.showLanguage();
  }

  update(node: Node): boolean {
    if (node.type !== this.node.type) return false;
    this.node = node;
    this.showLanguage();
    return true;
  }

  /** The menu handles its own events; the editor must not react to them. */
  stopEvent(event: Event): boolean {
    return event.target === this.select;
  }

  ignoreMutation(mutation: { target: globalThis.Node }): boolean {
    return !this.contentDOM.contains(mutation.target);
  }

  private showLanguage(): void {
    const { id, label } = resolveLanguage(this.node.attrs.language);
    this.select.querySelector('[data-unknown]')?.remove();
    if (!id && label) {
      // Pasted code can use a language we do not know. Show it instead of losing it.
      const option = new Option(label, this.node.attrs.language);
      option.dataset.unknown = '';
      this.select.append(option);
      option.selected = true;
    } else {
      this.select.value = id ?? '';
    }
  }
}

/** Nodes never change, so a code block is highlighted again only after it is edited. */
const tokenCache = new WeakMap<Node, CodeToken[]>();

function tokensOf(node: Node): CodeToken[] {
  let tokens = tokenCache.get(node);
  if (!tokens) {
    tokens = highlightCode(node.textContent, node.attrs.language);
    tokenCache.set(node, tokens);
  }
  return tokens;
}

function highlightDocument(doc: Node): DecorationSet {
  const decorations: Decoration[] = [];
  doc.descendants((node, pos) => {
    if (node.type.name !== CODE_BLOCK) return true;
    let from = pos + 1;
    for (const { text, className } of tokensOf(node)) {
      const to = from + text.length;
      if (className) decorations.push(Decoration.inline(from, to, { class: className }));
      from = to;
    }
    return false;
  });
  return DecorationSet.create(doc, decorations);
}

/** Language menus and syntax colors. The note format itself does not change. */
export const CodeBlockTools = Extension.create({
  name: 'codeBlockTools',
  addProseMirrorPlugins() {
    const key = new PluginKey<DecorationSet>('codeBlockTools');
    return [
      new Plugin<DecorationSet>({
        key,
        state: {
          init: (_config, { doc }) => highlightDocument(doc),
          apply: (tr, current) => (tr.docChanged ? highlightDocument(tr.doc) : current),
        },
        props: {
          decorations: (state) => key.getState(state),
          nodeViews: {
            [CODE_BLOCK]: (node, view, getPos) => new CodeBlockView(node, view, getPos),
          },
        },
      }),
    ];
  },
});
