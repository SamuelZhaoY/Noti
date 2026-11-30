import 'fake-indexeddb/auto';
import { beforeEach, expect, test } from 'vitest';
import { db } from '../../src/db/db';
import {
  createHighlight, deleteHighlight, mergeAll, readSnapshot, replaceAll, updateHighlight,
} from '../../src/db/store';
import { makeHighlight, makePage, noteOf } from './fixtures';

const empty = { pages: [], highlights: [], tombstones: [] };
const draft = {
  page: { url: 'https://a.com/1?utm_source=x', title: 'T', siteName: 'Site A' },
  text: 'quote',
  anchor: { exact: 'quote', prefix: '', suffix: '', start: 0, end: 5 },
};

beforeEach(() => replaceAll(empty));

test('creating and deleting a highlight keeps its page in step', async () => {
  const { id } = await createHighlight(draft, 'green');
  expect(await db.pages.get('https://a.com/1')).toMatchObject({ host: 'a.com', siteName: 'Site A' });
  await deleteHighlight(id);
  const snapshot = await readSnapshot();
  expect(snapshot.pages).toEqual([]);
  expect(snapshot.highlights).toEqual([]);
  expect(snapshot.tombstones).toMatchObject([{ id }]);
});

test('edits count as newer even if the clock is behind', async () => {
  const future = Date.now() + 1e9;
  await replaceAll({
    ...empty, pages: [makePage()], highlights: [makeHighlight('a', { updatedAt: future })],
  });
  expect((await updateHighlight('a', { note: noteOf('x') }))!.updatedAt).toBeGreaterThan(future);
  await deleteHighlight('a');
  expect((await db.tombstones.get('a'))!.deletedAt).toBeGreaterThan(future);
});

test('updating a deleted highlight does not bring it back', async () => {
  expect(await updateHighlight('gone', { note: noteOf('x') })).toBeUndefined();
  expect(await db.highlights.count()).toBe(0);
});

test('merge: the newest edit wins, in either direction', async () => {
  await replaceAll({
    ...empty,
    pages: [makePage()],
    highlights: [
      makeHighlight('localNewer', { updatedAt: 200, tags: ['local'] }),
      makeHighlight('remoteNewer', { updatedAt: 100, tags: ['local'] }),
    ],
  });
  const result = await mergeAll({
    ...empty,
    pages: [makePage()],
    highlights: [
      makeHighlight('localNewer', { updatedAt: 100, tags: ['remote'] }),
      makeHighlight('remoteNewer', { updatedAt: 200, tags: ['remote'] }),
      makeHighlight('new'),
    ],
  });
  expect(result).toEqual({ added: 1, updated: 1, deleted: 0 });
  expect((await db.highlights.get('localNewer'))!.tags).toEqual(['local']);
  expect((await db.highlights.get('remoteNewer'))!.tags).toEqual(['remote']);
});

test('merge: an old file does not bring back a deleted highlight', async () => {
  await replaceAll({ ...empty, tombstones: [{ id: 'a', deletedAt: 200 }] });
  const result = await mergeAll({
    ...empty, pages: [makePage()], highlights: [makeHighlight('a', { updatedAt: 150 })],
  });
  expect(result).toEqual({ added: 0, updated: 0, deleted: 0 });
  expect(await db.highlights.count()).toBe(0);
  expect(await db.pages.count()).toBe(0);
});

test('merge: deletions made on the other device are applied', async () => {
  await replaceAll({ ...empty, pages: [makePage()], highlights: [makeHighlight('a')] });
  const result = await mergeAll({ ...empty, tombstones: [{ id: 'a', deletedAt: 100 }] });
  expect(result.deleted).toBe(1);
  expect(await db.pages.count()).toBe(0);
});

test('merge: an edit made after the deletion wins', async () => {
  await replaceAll({
    ...empty, pages: [makePage()], highlights: [makeHighlight('a', { updatedAt: 300 })],
  });
  await mergeAll({ ...empty, tombstones: [{ id: 'a', deletedAt: 200 }] });
  expect(await db.highlights.count()).toBe(1);
  expect(await db.tombstones.count()).toBe(0);
});

test('merge: both devices end up with the same data', async () => {
  const deviceA = {
    pages: [makePage({ title: 'A', updatedAt: 1 })],
    highlights: [makeHighlight('x', { updatedAt: 5 }), makeHighlight('y', { updatedAt: 9 })],
    tombstones: [{ id: 'z', deletedAt: 7 }],
  };
  const deviceB = {
    pages: [makePage({ title: 'B', updatedAt: 2 })],
    highlights: [makeHighlight('y', { updatedAt: 3 }), makeHighlight('z', { updatedAt: 6 })],
    tombstones: [{ id: 'x', deletedAt: 8 }],
  };
  await replaceAll(deviceA);
  await mergeAll(deviceB);
  const first = await readSnapshot();
  await replaceAll(deviceB);
  await mergeAll(deviceA);
  expect(await readSnapshot()).toEqual(first);
  expect(first.highlights.map((h) => h.id)).toEqual(['y']);
  expect(first.pages[0].title).toBe('B');

  expect(await mergeAll(first)).toEqual({ added: 0, updated: 0, deleted: 0 });
});

test('replacing restores a highlight that was deleted here', async () => {
  const backup = { ...empty, pages: [makePage()], highlights: [makeHighlight('a')] };
  await replaceAll(backup);
  await deleteHighlight('a');
  await replaceAll(backup);
  expect(await readSnapshot()).toEqual(backup);
});
