import type { LanguageFn } from 'highlight.js';
import hljs from 'highlight.js/lib/core';
import dart from 'highlight.js/lib/languages/dart';
import dockerfile from 'highlight.js/lib/languages/dockerfile';
import powershell from 'highlight.js/lib/languages/powershell';
import { common, createLowlight } from 'lowlight';

const PLAIN_TEXT = 'plaintext';
/** Highlighting runs again on every edit, so very long code stays plain. */
const MAX_HIGHLIGHT_LENGTH = 50_000;

const grammars: Record<string, LanguageFn> = { ...common, dart, dockerfile, powershell };
const lowlight = createLowlight(grammars);

const LABELS: Record<string, string> = {
  arduino: 'Arduino', bash: 'Bash', c: 'C', cpp: 'C++', csharp: 'C#', css: 'CSS', dart: 'Dart',
  diff: 'Diff', dockerfile: 'Dockerfile', go: 'Go', graphql: 'GraphQL', ini: 'INI / TOML',
  java: 'Java', javascript: 'JavaScript', json: 'JSON', kotlin: 'Kotlin', less: 'Less', lua: 'Lua',
  makefile: 'Makefile', markdown: 'Markdown', objectivec: 'Objective-C', perl: 'Perl', php: 'PHP',
  'php-template': 'PHP Template', powershell: 'PowerShell', python: 'Python', 'python-repl': 'Python REPL',
  r: 'R', ruby: 'Ruby', rust: 'Rust', scss: 'SCSS', shell: 'Shell Session', sql: 'SQL', swift: 'Swift',
  typescript: 'TypeScript', vbnet: 'VB.NET', wasm: 'WebAssembly', xml: 'HTML / XML', yaml: 'YAML',
};

/** The languages to choose from. Plain text is not included: it means "no language". */
export const LANGUAGES = Object.keys(grammars)
  .filter((id) => id !== PLAIN_TEXT)
  .map((id) => ({ id, label: LABELS[id] ?? id }))
  .sort((a, b) => a.label.localeCompare(b.label, 'en'));

/** Other names for languages: the common short ones, plus the names VS Code uses. */
const aliases = new Map<string, string>([
  ['typescriptreact', 'typescript'],
  ['javascriptreact', 'javascript'],
  ['shellscript', 'bash'],
  ['objective-c', 'objectivec'],
  ['vue', 'xml'],
  ['svelte', 'xml'],
]);
for (const [id, grammar] of Object.entries(grammars)) {
  for (const alias of grammar(hljs).aliases ?? []) aliases.set(alias.toLowerCase(), id);
}

export interface Language {
  /** A language we can highlight, or null for plain text and languages we do not know. */
  id: string | null;
  /** Empty for plain text. Unknown languages, such as `mermaid`, keep their own name. */
  label: string;
}

export function resolveLanguage(value: unknown): Language {
  const name = typeof value === 'string' ? value.trim() : '';
  const lower = name.toLowerCase();
  const id = Object.hasOwn(grammars, lower) ? lower : aliases.get(lower);
  if (!name || id === PLAIN_TEXT) return { id: null, label: '' };
  return id ? { id, label: LABELS[id] ?? id } : { id: null, label: name };
}

export interface CodeToken {
  text: string;
  /** Empty for text without any color. */
  className: string;
}

/** Splits code into colored parts. Never guesses the language. */
export function highlightCode(code: string, language: unknown): CodeToken[] {
  const { id } = resolveLanguage(language);
  if (!id || code.length > MAX_HIGHLIGHT_LENGTH) return [{ text: code, className: '' }];

  const tokens: CodeToken[] = [];
  const visit = (nodes: ReturnType<typeof lowlight.highlight>['children'], classes: string[]) => {
    for (const node of nodes) {
      if (node.type === 'text') {
        tokens.push({ text: node.value, className: classes.join(' ') });
      } else if (node.type === 'element') {
        visit(node.children, [...classes, ...((node.properties.className ?? []) as string[])]);
      }
    }
  };
  visit(lowlight.highlight(id, code).children, []);
  return tokens;
}
