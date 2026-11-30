import type { Highlight, Page } from '../../src/shared/types';

export const makePage = (overrides: Partial<Page> = {}): Page => ({
  pageKey: 'https://a.com/1',
  url: 'https://a.com/1',
  host: 'a.com',
  title: 'Page 1',
  siteName: '',
  updatedAt: 100,
  ...overrides,
});

export const makeHighlight = (id: string, overrides: Partial<Highlight> = {}): Highlight => ({
  id,
  pageKey: 'https://a.com/1',
  text: `text of ${id}`,
  anchor: { exact: `textof${id}`, prefix: '', suffix: '', start: 0, end: 7 },
  color: 'yellow',
  note: null,
  tags: [],
  createdAt: 100,
  updatedAt: 100,
  ...overrides,
});

export const noteOf = (text: string) => ({
  type: 'doc',
  content: [{ type: 'paragraph', content: [{ type: 'text', text }] }],
});
