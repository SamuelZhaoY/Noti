import type { Color, Highlight, HighlightDraft, NoteDoc, Page, Tombstone } from '../shared/types';
import { toPageKey } from '../shared/url';
import { db } from './db';

export interface Snapshot {
  pages: Page[];
  highlights: Highlight[];
  tombstones: Tombstone[];
}

/** Later than `previous` even if this device's clock is behind the one that wrote it. */
const nextTimestamp = (previous = 0) => Math.max(Date.now(), previous + 1);

export function listByPage(pageKey: string): Promise<Highlight[]> {
  return db.highlights.where('pageKey').equals(pageKey).toArray();
}

export async function createHighlight(draft: HighlightDraft, color: Color): Promise<Highlight> {
  const pageKey = toPageKey(draft.page.url);
  const now = Date.now();
  const highlight: Highlight = {
    id: crypto.randomUUID(),
    pageKey,
    text: draft.text,
    anchor: draft.anchor,
    color,
    note: null,
    tags: [],
    createdAt: now,
    updatedAt: now,
  };
  await db.transaction('rw', db.pages, db.highlights, async () => {
    const existing = await db.pages.get(pageKey);
    await db.pages.put({
      pageKey,
      url: draft.page.url,
      host: new URL(pageKey).host,
      title: draft.page.title || existing?.title || '',
      siteName: draft.page.siteName || existing?.siteName || '',
      updatedAt: nextTimestamp(existing?.updatedAt),
    });
    await db.highlights.add(highlight);
  });
  return highlight;
}

/** Returns the updated highlight, or undefined if it no longer exists. */
export function updateHighlight(
  id: string,
  changes: { color?: Color; note?: NoteDoc | null; tags?: string[] },
): Promise<Highlight | undefined> {
  return db.transaction('rw', db.highlights, async () => {
    const current = await db.highlights.get(id);
    if (!current) return undefined;
    const updated = { ...current, ...changes, updatedAt: nextTimestamp(current.updatedAt) };
    await db.highlights.put(updated);
    return updated;
  });
}

/** Returns the deleted highlight, or undefined if it did not exist. */
export function deleteHighlight(id: string): Promise<Highlight | undefined> {
  return db.transaction('rw', db.pages, db.highlights, db.tombstones, async () => {
    const current = await db.highlights.get(id);
    if (!current) return undefined;
    await db.highlights.delete(id);
    await db.tombstones.put({ id, deletedAt: nextTimestamp(current.updatedAt) });
    await removeEmptyPages();
    return current;
  });
}

export function readSnapshot(): Promise<Snapshot> {
  return db.transaction('r', db.pages, db.highlights, db.tombstones, async () => ({
    pages: await db.pages.toArray(),
    highlights: await db.highlights.toArray(),
    tombstones: await db.tombstones.toArray(),
  }));
}

/** Replaces everything on this device with `incoming`. */
export function replaceAll(incoming: Snapshot): Promise<void> {
  return db.transaction('rw', db.pages, db.highlights, db.tombstones, async () => {
    await Promise.all([db.pages.clear(), db.highlights.clear(), db.tombstones.clear()]);
    await db.pages.bulkPut(incoming.pages);
    await db.highlights.bulkPut(incoming.highlights);
    await db.tombstones.bulkPut(incoming.tombstones);
    await removeEmptyPages();
  });
}

export interface MergeResult {
  added: number;
  updated: number;
  deleted: number;
}

/**
 * Merges another device's data. For each highlight the most recent change wins, whether
 * that is an edit or a deletion; on a tie, the deletion wins.
 */
export function mergeAll(incoming: Snapshot): Promise<MergeResult> {
  return db.transaction('rw', db.pages, db.highlights, db.tombstones, async () => {
    const result: MergeResult = { added: 0, updated: 0, deleted: 0 };
    const local = {
      pages: new Map((await db.pages.toArray()).map((p) => [p.pageKey, p])),
      highlights: new Map((await db.highlights.toArray()).map((h) => [h.id, h])),
      tombstones: new Map((await db.tombstones.toArray()).map((t) => [t.id, t])),
    };

    const newerTombstones = incoming.tombstones.filter(
      (t) => t.deletedAt > (local.tombstones.get(t.id)?.deletedAt ?? -1),
    );
    for (const tombstone of newerTombstones) local.tombstones.set(tombstone.id, tombstone);

    const toPut: Highlight[] = [];
    for (const highlight of incoming.highlights) {
      const current = local.highlights.get(highlight.id);
      if (current && current.updatedAt >= highlight.updatedAt) continue;
      if ((local.tombstones.get(highlight.id)?.deletedAt ?? -1) >= highlight.updatedAt) continue;
      toPut.push(highlight);
      if (current) result.updated++;
      else result.added++;
      local.highlights.set(highlight.id, highlight);
    }

    const toDelete: string[] = [];
    const obsoleteTombstones: string[] = [];
    for (const { id, deletedAt } of local.tombstones.values()) {
      const current = local.highlights.get(id);
      if (!current) continue;
      if (deletedAt >= current.updatedAt) toDelete.push(id);
      else obsoleteTombstones.push(id);
    }
    result.deleted = toDelete.length;

    await db.pages.bulkPut(
      incoming.pages.filter((p) => p.updatedAt > (local.pages.get(p.pageKey)?.updatedAt ?? -1)),
    );
    await db.highlights.bulkPut(toPut);
    await db.highlights.bulkDelete(toDelete);
    await db.tombstones.bulkPut(newerTombstones);
    await db.tombstones.bulkDelete(obsoleteTombstones);
    await removeEmptyPages();
    return result;
  });
}

/** Must run inside a transaction that covers `pages` and `highlights`. */
async function removeEmptyPages(): Promise<void> {
  const used = new Set(await db.highlights.orderBy('pageKey').uniqueKeys());
  const all = await db.pages.toCollection().primaryKeys();
  await db.pages.bulkDelete(all.filter((key) => !used.has(key)));
}
