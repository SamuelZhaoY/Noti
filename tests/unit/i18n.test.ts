import { afterEach, expect, test } from 'vitest';
import { applyLocale, locale, onLocaleChange, resolveLocale, t, toLocaleSetting } from '../../src/i18n';
import { en } from '../../src/i18n/en';
import { zh } from '../../src/i18n/zh';
import { toMarkdown } from '../../src/transfer/markdown-export';

afterEach(() => applyLocale('zh'));

test('every language has every text, with the same placeholders', () => {
  const placeholders = (text: string) => [...text.matchAll(/\{(\w+)\}/g)].map((m) => m[1]).sort();
  expect(Object.keys(en).sort()).toEqual(Object.keys(zh).sort());
  for (const key of Object.keys(zh) as (keyof typeof zh)[]) {
    expect(en[key].trim(), key).not.toBe('');
    expect(placeholders(en[key]), key).toEqual(placeholders(zh[key]));
  }
});

test('fills in parameters and switches language', () => {
  expect(t('panel.restored', { count: 3 })).toBe('已恢复备份：共 3 条笔记');
  let calls = 0;
  const stop = onLocaleChange(() => calls++);
  applyLocale('en');
  expect(locale()).toBe('en');
  expect(t('panel.merged', { added: 1, updated: 2, deleted: 0 })).toBe(
    'Merged: 1 added, 2 updated, 0 deleted',
  );
  expect(t('editor.removeTag')).toBe('Remove tag {tag}'); // Missing parameters stay visible.
  applyLocale('en');
  expect(calls).toBe(1);
  stop();
});

test('reads the setting', () => {
  expect(toLocaleSetting('en')).toBe('en');
  expect(toLocaleSetting('fr')).toBe('auto');
  expect(toLocaleSetting(undefined)).toBe('auto');
  expect(['zh', 'en']).toContain(resolveLocale('auto'));
});

test('exports Markdown in the current language', () => {
  applyLocale('en');
  const markdown = toMarkdown({ pages: [], highlights: [], tombstones: [] }, 0);
  expect(markdown).toMatch(/^# Web Notes\n\nExported .* · Notes: 0\n$/);
});
