import Dexie, { type EntityTable } from 'dexie';
import type { Highlight, Page, Tombstone } from '../shared/types';

/**
 * The extension's single database. Import this only from the service worker or extension
 * pages: in a content script it would open a database that belongs to the website.
 */
export const db = new Dexie('gz-web-highlighter') as Dexie & {
  pages: EntityTable<Page, 'pageKey'>;
  highlights: EntityTable<Highlight, 'id'>;
  tombstones: EntityTable<Tombstone, 'id'>;
};

db.version(1).stores({
  pages: 'pageKey',
  highlights: 'id, pageKey',
  tombstones: 'id',
});
