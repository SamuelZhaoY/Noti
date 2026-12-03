import { DOMParser as PMDOMParser } from '@tiptap/pm/model';
import { expect, test } from 'vitest';
import {
  escapeMarkdown, markdownToHtml, noteToMarkdown, shouldParseAsMarkdown,
} from '../../src/note/markdown';
import { noteSchema, renderNote } from '../../src/note/schema';

/** Does what the editor does when Markdown is pasted. */
function parse(markdown: string) {
  const dom = new DOMParser().parseFromString(markdownToHtml(markdown), 'text/html');
  return PMDOMParser.fromSchema(noteSchema).parse(dom.body).toJSON();
}
function html(markdown: string): string {
  const container = document.createElement('div');
  container.append(renderNote(parse(markdown)));
  return container.innerHTML;
}

test('parses every supported format', () => {
  expect(html('**b** *i* ~~s~~ `c`')).toBe(
    '<p><strong>b</strong> <em>i</em> <s>s</s> <code>c</code></p>',
  );
  expect(html('++under++ and <u>html</u>')).toBe('<p><u>under</u> and <u>html</u></p>');
  expect(html('==marked==')).toBe('<p><mark>marked</mark></p>');
  expect(html('# Title')).toBe('<h1>Title</h1>');
  expect(html('- a\n- b\n  - c')).toBe(
    '<ul><li><p>a</p></li><li><p>b</p><ul><li><p>c</p></li></ul></li></ul>',
  );
  expect(html('1. a\n2. b')).toContain('<ol><li><p>a</p></li>');
  expect(html('> quote')).toBe('<blockquote><p>quote</p></blockquote>');
  expect(html('```js\nlet a\n```')).toBe(
    '<pre data-language="JavaScript"><code class="language-js">' +
      '<span class="hljs-keyword">let</span> a</code></pre>',
  );
  expect(html('[x](https://a.com)')).toContain('href="https://a.com"');
});

test('keeps the content of unsupported formats', () => {
  expect(html('| a | b |\n|---|---|\n| 1 | 2 |')).toContain('| 1 | 2 |');
  expect(html('![alt](https://a.com/i.png)')).toContain('href="https://a.com/i.png"');
  expect(html('- [ ] todo\n- [x] done')).toContain('☐ todo');
});

test('drops dangerous HTML', () => {
  const result = html(
    '<img src=x onerror=alert(1)><script>alert(1)</script><a href="javascript:alert(1)">x</a> ' +
      '[y](javascript:alert(2)) <p onclick="alert(3)">z</p>',
  );
  expect(result).not.toMatch(/<img|<script|onerror|onclick|href="javascript/i);
});

test('rendering an imported note drops a javascript: link', () => {
  const container = document.createElement('div');
  container.append(
    renderNote({
      type: 'doc',
      content: [{
        type: 'paragraph',
        content: [{
          type: 'text', text: 'x', marks: [{ type: 'link', attrs: { href: 'javascript:alert(1)' } }],
        }],
      }],
    }),
  );
  expect(container.innerHTML).not.toContain('javascript:');
});

test.each([
  ['- item', ''],
  ['1. item', ''],
  ['some **bold** text', ''],
  ['# Title', '<meta charset="utf-8"><div style="color:#000"><span># Title</span></div>'],
  ['++under++', ''],
])('treats %j as Markdown', (text, clipboardHtml) => {
  expect(shouldParseAsMarkdown(text, clipboardHtml)).toBe(true);
});

test.each([
  ['plain text', ''],
  ['def __init__(self): pass', ''],
  ['2 * 3 * 4 = 24', ''],
  ['i++ and j++', ''],
  ['a == b or c == d', ''],
  ['- item', '<ul><li>item</li></ul>'],
])('does not treat %j as Markdown', (text, clipboardHtml) => {
  expect(shouldParseAsMarkdown(text, clipboardHtml)).toBe(false);
});

test('exported Markdown can be pasted back without losing formatting', () => {
  const source = [
    '**bold** *italic* ~~strike~~ ++under++ ==mark== `code` [link](https://a.com)',
    '- one\n- two\n  - nested **bold**',
    '9. nine\n10. ten',
    '> quote',
    '```js\nconst a = "```";\n```',
    'literal 1 < 2, \\*stars\\*, snake\\_case',
  ].join('\n\n');
  const note = parse(source);
  expect(parse(noteToMarkdown(note))).toEqual(note);
});

test('headings in notes rank below the headings of the exported file', () => {
  expect(noteToMarkdown(parse('# A\n\n## B'))).toBe('#### A\n\n##### B');
});

test('escapes plain text so that Markdown shows it literally', () => {
  for (const text of ['# not a title', '- not a list', '1. not a list', '__init__', '<b>x</b>', '> x']) {
    const dom = new DOMParser().parseFromString(markdownToHtml(escapeMarkdown(text)), 'text/html');
    expect(dom.body.querySelector('h1, ul, ol, strong, b, blockquote')).toBeNull();
    expect(dom.body.textContent!.trim()).toBe(text);
  }
});
