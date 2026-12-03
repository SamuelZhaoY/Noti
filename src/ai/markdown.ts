import MarkdownIt from 'markdown-it';
import { highlightCode, resolveLanguage } from '../note/languages';

/** Colors code the same way as code blocks in notes, labeled with the language's name. */
function highlight(code: string, language: string): string {
  const { escapeHtml } = md.utils;
  const { label } = resolveLanguage(language);
  // The newline before the closing fence is not part of the code.
  const body = highlightCode(code.replace(/\n$/, ''), language)
    .map(({ text, className }) =>
      className ? `<span class="${escapeHtml(className)}">${escapeHtml(text)}</span>` : escapeHtml(text),
    )
    .join('');
  const attribute = label ? ` data-language="${escapeHtml(label)}"` : '';
  // A complete <pre> is used as it is, instead of being wrapped again.
  return `<pre${attribute}><code>${body}</code></pre>`;
}

// Replies come from a remote service and are shown in an extension page, so raw HTML is
// escaped, and markdown-it's link check drops `javascript:` and similar URLs.
const md = new MarkdownIt({ html: false, linkify: true, breaks: true, highlight });

const defaultLinkOpen =
  md.renderer.rules.link_open ?? ((tokens, index, options, _env, self) => self.renderToken(tokens, index, options));
md.renderer.rules.link_open = (tokens, index, options, env, self) => {
  tokens[index].attrSet('target', '_blank');
  tokens[index].attrSet('rel', 'noopener noreferrer');
  return defaultLinkOpen(tokens, index, options, env, self);
};

export function renderReply(markdown: string): string {
  return md.render(markdown);
}
