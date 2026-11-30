import { expect, test } from 'vitest';
import { searchSites } from '../../src/panel/search';
import { groupByPage, groupBySite } from '../../src/shared/group';
import { parseBackup, toBackup } from '../../src/transfer/backup';
import { toMarkdown } from '../../src/transfer/markdown-export';
import { makeHighlight, makePage, noteOf } from './fixtures';

const wiki = {
  pageKey: 'https://wiki.org/%E4%B8%AD', url: 'https://wiki.org/%E4%B8%AD', host: 'wiki.org',
  title: 'Article', siteName: 'My Wiki',
};
const snapshot = {
  pages: [makePage(), makePage({ pageKey: 'https://a.com/2', url: 'https://a.com/2', title: 'Page 2' }),
    makePage(wiki)],
  highlights: [
    makeHighlight('a', { note: noteOf('remember this'), tags: ['todo'] }),
    makeHighlight('b', { pageKey: 'https://a.com/2', updatedAt: 300 }),
    makeHighlight('c', { pageKey: wiki.pageKey, updatedAt: 200, text: 'line 1\nline *2*' }),
  ],
  tombstones: [{ id: 'gone', deletedAt: 5 }],
};
const sites = groupBySite(groupByPage(snapshot.pages, snapshot.highlights));

test('groups by site and page, and prefers the name a site gives itself', () => {
  expect(sites.map((s) => [s.name, s.count])).toEqual([['a.com', 2], ['My Wiki', 1]]);
  expect(sites[0].pages.map((g) => g.page.title)).toEqual(['Page 2', 'Page 1']);
});

test('searches sites, pages and notes', () => {
  const ids = (query: string) =>
    searchSites(sites, query).flatMap((s) => s.pages.flatMap((p) => p.highlights.map((h) => h.id)));
  expect(ids('A.COM')).toEqual(['b', 'a']);
  expect(ids('my wiki')).toEqual(['c']);
  expect(ids('page 2')).toEqual(['b']);
  expect(ids('中')).toEqual(['c']);
  expect(ids('remember')).toEqual(['a']);
  expect(ids('todo')).toEqual(['a']);
  expect(ids('nothing')).toEqual([]);
  expect(ids(' ')).toHaveLength(3);
});

test('a backup restores exactly what was exported', () => {
  expect(parseBackup(toBackup(snapshot))).toEqual(snapshot);
});

test('rejects files that are not valid backups', () => {
  const backup = () => JSON.parse(toBackup(snapshot));
  const broken = (change: (data: any) => void) => {
    const data = backup();
    change(data);
    return () => parseBackup(JSON.stringify(data));
  };
  expect(() => parseBackup('nope')).toThrow('JSON');
  expect(() => parseBackup('{}')).toThrow('不是本插件');
  expect(broken((d) => (d.version = 2))).toThrow('版本');
  expect(broken((d) => delete d.tombstones)).toThrow('tombstones');
  expect(broken((d) => (d.pages[0].url = 'javascript:alert(1)'))).toThrow('pages[0].url');
  expect(broken((d) => (d.pages[0].url = 'https://evil.com/'))).toThrow('pages[0].url');
  expect(broken((d) => (d.highlights[1].color = 'red'))).toThrow('highlights[1].color');
  expect(broken((d) => (d.highlights[0].pageKey = 'https://x.com/'))).toThrow('highlights[0].pageKey');
  expect(broken((d) => (d.highlights[0].note = { type: 'script' }))).toThrow('highlights[0].note');
  expect(broken((d) => (d.highlights[0].note = { type: 'text', text: 'x' }))).toThrow('note');
  expect(broken((d) => (d.highlights[0].updatedAt = 1e300))).toThrow('updatedAt');
});

test('exports Markdown organized by site and page', () => {
  const markdown = toMarkdown(snapshot, 0);
  expect(markdown).toContain('## My Wiki（wiki.org）');
  expect(markdown).toContain('## a.com\n');
  expect(markdown).toContain('### [Page 1](<https://a.com/1>)');
  expect(markdown).toContain('> text of a\n\nremember this\n\n标签：todo');
  expect(markdown).toContain('> line 1\n> line \\*2\\*');
  expect(markdown).toContain('[查看原文](<https://a.com/1>)');
});
