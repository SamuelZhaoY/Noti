import type { JSONContent } from '@tiptap/core';

export const COLORS = ['yellow', 'green', 'blue', 'pink', 'purple'] as const;
export type Color = (typeof COLORS)[number];

export const COLOR_HEX: Record<Color, string> = {
  yellow: '#fff59d',
  green: '#b9f6ca',
  blue: '#b3e5fc',
  pink: '#ffcdd2',
  purple: '#e1bee7',
};

export const COLOR_LABEL: Record<Color, string> = {
  yellow: '黄色',
  green: '绿色',
  blue: '蓝色',
  pink: '粉色',
  purple: '紫色',
};

/** A note body: a Tiptap document. `null` means there is no note. */
export type NoteDoc = JSONContent;

/**
 * Where a highlight sits in the page. Every string and offset here refers to the page text
 * with ALL whitespace removed (see content/anchor.ts), so layout changes do not break it.
 */
export interface Anchor {
  exact: string;
  prefix: string;
  suffix: string;
  start: number;
  end: number;
}

export interface PageMeta {
  url: string;
  title: string;
  /** Site name declared by the page itself; empty when it declares none. */
  siteName: string;
}

export interface Page extends PageMeta {
  /** Normalized URL, see shared/url.ts. */
  pageKey: string;
  host: string;
  updatedAt: number;
}

export interface Highlight {
  id: string;
  pageKey: string;
  /** The selected text as the user saw it, including line breaks. */
  text: string;
  anchor: Anchor;
  color: Color;
  note: NoteDoc | null;
  tags: string[];
  createdAt: number;
  updatedAt: number;
}

/** Records a deletion so that merging another device's file does not bring the note back. */
export interface Tombstone {
  id: string;
  deletedAt: number;
}

export interface HighlightDraft {
  page: PageMeta;
  text: string;
  anchor: Anchor;
}

/** What content scripts receive: note bodies and tags never enter the web page's process. */
export type PageHighlight = Pick<Highlight, 'id' | 'pageKey' | 'text' | 'anchor' | 'color'>;
