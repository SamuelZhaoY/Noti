import type { Snapshot } from '../db/store';
import { t } from '../i18n';
import { parseNote } from '../note/schema';
import { COLORS, type Highlight, type Page, type Tombstone } from '../shared/types';
import { isWebUrl } from '../shared/url';
import { isAnchor, isCount, isObject, isString } from '../shared/validate';

const FORMAT = 'gz-web-highlighter';
const VERSION = 1;

/** Serializes every IndexedDB table, including deletion records. */
export function toBackup(snapshot: Snapshot, now = Date.now()): string {
  return JSON.stringify(
    { format: FORMAT, version: VERSION, exportedAt: new Date(now).toISOString(), ...snapshot },
    null,
    2,
  );
}

function check(condition: boolean, where: string): asserts condition {
  if (!condition) throw new Error(t('backup.invalid', { where }));
}

// Also keeps timestamps within the range that Date can represent.
const isTime = (v: unknown): v is number => isCount(v) && v <= 8.64e15;

function readPage(raw: unknown, where: string): Page {
  check(isObject(raw), where);
  const { pageKey, url, title, siteName, updatedAt } = raw;
  check(isWebUrl(pageKey), `${where}.pageKey`);
  check(isWebUrl(url) && new URL(url).origin === new URL(pageKey).origin, `${where}.url`);
  check(isString(title), `${where}.title`);
  check(isString(siteName), `${where}.siteName`);
  check(isTime(updatedAt), `${where}.updatedAt`);
  return { pageKey, url, host: new URL(pageKey).host, title, siteName, updatedAt };
}

function readHighlight(raw: unknown, pageKeys: Set<string>, where: string): Highlight {
  check(isObject(raw), where);
  const { id, pageKey, text, anchor, color, note, tags, createdAt, updatedAt } = raw;
  check(isString(id) && id.length > 0, `${where}.id`);
  check(isString(pageKey) && pageKeys.has(pageKey), `${where}.pageKey`);
  check(isString(text), `${where}.text`);
  check(isAnchor(anchor), `${where}.anchor`);
  check((COLORS as readonly unknown[]).includes(color), `${where}.color`);
  check(Array.isArray(tags) && tags.every(isString), `${where}.tags`);
  check(isTime(createdAt), `${where}.createdAt`);
  check(isTime(updatedAt), `${where}.updatedAt`);
  if (note !== null) {
    check(isObject(note), `${where}.note`);
    try {
      parseNote(note);
    } catch {
      check(false, `${where}.note`);
    }
  }
  const { exact, prefix, suffix, start, end } = anchor;
  return {
    id,
    pageKey,
    text,
    anchor: { exact, prefix, suffix, start, end },
    color: color as Highlight['color'],
    note: note as Highlight['note'],
    tags,
    createdAt,
    updatedAt,
  };
}

function readTombstone(raw: unknown, where: string): Tombstone {
  check(isObject(raw), where);
  const { id, deletedAt } = raw;
  check(isString(id) && id.length > 0, `${where}.id`);
  check(isTime(deletedAt), `${where}.deletedAt`);
  return { id, deletedAt };
}

/**
 * Parses a backup file. Any invalid record rejects the whole file, so a damaged file can
 * never be half imported or replace good data.
 */
export function parseBackup(content: string): Snapshot {
  let raw: unknown;
  try {
    raw = JSON.parse(content);
  } catch {
    throw new Error(t('backup.notJson'));
  }
  if (!isObject(raw) || raw.format !== FORMAT) {
    throw new Error(t('backup.notOurs'));
  }
  if (raw.version !== VERSION) {
    throw new Error(t('backup.version', { version: String(raw.version) }));
  }
  const { pages, highlights, tombstones } = raw;
  check(Array.isArray(pages), 'pages');
  check(Array.isArray(highlights), 'highlights');
  check(Array.isArray(tombstones), 'tombstones');

  const parsedPages = pages.map((page, i) => readPage(page, `pages[${i}]`));
  const pageKeys = new Set(parsedPages.map((page) => page.pageKey));
  return {
    pages: parsedPages,
    highlights: highlights.map((h, i) => readHighlight(h, pageKeys, `highlights[${i}]`)),
    tombstones: tombstones.map((t, i) => readTombstone(t, `tombstones[${i}]`)),
  };
}
