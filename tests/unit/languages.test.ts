import { expect, test } from 'vitest';
import { highlightCode, LANGUAGES, resolveLanguage } from '../../src/note/languages';
import { renderNote } from '../../src/note/schema';

const codeNote = (language: unknown, text: string) => ({
  type: 'doc',
  content: [{ type: 'codeBlock', attrs: { language }, content: [{ type: 'text', text }] }],
});

test('every language has its own label and can be used', () => {
  expect(LANGUAGES).toHaveLength(39); // Mentioned in the README.
  expect(new Set(LANGUAGES.map(({ label }) => label)).size).toBe(LANGUAGES.length);
  for (const { id, label } of LANGUAGES) {
    expect(label).not.toBe(id);
    expect(resolveLanguage(id)).toEqual({ id, label });
    expect(highlightCode('a = 1', id).map((t) => t.text).join('')).toBe('a = 1');
  }
});

test.each([
  ['js', 'javascript'], ['TS', 'typescript'], ['py', 'python'], ['c++', 'cpp'], ['html', 'xml'],
  ['sh', 'bash'], ['yml', 'yaml'], ['toml', 'ini'], ['docker', 'dockerfile'],
  ['typescriptreact', 'typescript'], ['shellscript', 'bash'], ['jsonc', 'json'],
])('recognizes %s as %s', (name, id) => {
  expect(resolveLanguage(name).id).toBe(id);
});

test('handles plain text, unknown languages and invalid values', () => {
  for (const value of [null, undefined, '', ' ', 'plaintext', 'text', 'txt', 42, {}, ['js']]) {
    expect(resolveLanguage(value)).toEqual({ id: null, label: '' });
  }
  expect(resolveLanguage('mermaid')).toEqual({ id: null, label: 'mermaid' });
  expect(resolveLanguage('constructor')).toEqual({ id: null, label: 'constructor' });
});

test('colors known languages only, and never guesses', () => {
  const code = 'const a = "<b>"; // x';
  expect(highlightCode(code, 'js')).toContainEqual({ text: 'const', className: 'hljs-keyword' });
  expect(highlightCode(code, 'js').map((t) => t.text).join('')).toBe(code);
  for (const language of [null, 'plaintext', 'mermaid']) {
    expect(highlightCode(code, language)).toEqual([{ text: code, className: '' }]);
  }
  expect(highlightCode('a'.repeat(50_001), 'js')).toHaveLength(1);
});

test('rendered notes have colors, a language label, and no live HTML from the code', () => {
  const container = document.createElement('div');
  container.append(renderNote(codeNote('js', 'const a = "<img src=x onerror=alert(1)>";')));
  expect(container.querySelector('.hljs-keyword')!.textContent).toBe('const');
  expect(container.querySelector('pre')!.dataset.language).toBe('JavaScript');
  expect(container.querySelector('img')).toBeNull();
  expect(container.textContent).toBe('const a = "<img src=x onerror=alert(1)>";');

  container.replaceChildren(renderNote(codeNote(null, 'const a')));
  expect(container.querySelector('pre')!.dataset.language).toBeUndefined();
  expect(container.querySelector('span')).toBeNull();
});
