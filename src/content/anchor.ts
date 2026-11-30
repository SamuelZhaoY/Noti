import type { Anchor } from '../shared/types';

/**
 * Anchoring works on the page text with all whitespace removed. Line breaks and indentation
 * often differ between visits, but the remaining characters rarely do.
 */
export interface TextModel {
  text: string;
  /** Non-blank text nodes in document order; `start` is the node's offset in `text`. */
  nodes: { node: Text; start: number }[];
}

const CONTEXT_LENGTH = 32;
/** Shorter quotes are ambiguous, so they also need some matching context around them. */
const MIN_UNIQUE_LENGTH = 24;
const MIN_CONTEXT_MATCH = 8;

// Whitespace plus invisible characters: soft hyphen, zero-width characters, word joiner.
const IGNORED = /[\s­​-‍⁠]+/g;
const IGNORED_CHAR = /[\s­​-‍⁠]/;

const SKIPPED_ELEMENTS = new Set([
  'SCRIPT', 'STYLE', 'NOSCRIPT', 'TEMPLATE', 'TEXTAREA', 'SELECT', 'DATALIST', 'IFRAME',
]);

const strip = (text: string) => text.replace(IGNORED, '');

export function buildTextModel(root: Element): TextModel {
  const walker = document.createTreeWalker(
    root,
    NodeFilter.SHOW_ELEMENT | NodeFilter.SHOW_TEXT,
    (node) => {
      if (node.nodeType === Node.TEXT_NODE) return NodeFilter.FILTER_ACCEPT;
      return SKIPPED_ELEMENTS.has(node.nodeName)
        ? NodeFilter.FILTER_REJECT // Skips the whole subtree.
        : NodeFilter.FILTER_SKIP;
    },
  );
  const nodes: TextModel['nodes'] = [];
  const parts: string[] = [];
  let length = 0;
  while (walker.nextNode()) {
    const node = walker.currentNode as Text;
    const text = strip(node.data);
    if (!text) continue;
    nodes.push({ node, start: length });
    parts.push(text);
    length += text.length;
  }
  return { text: parts.join(''), nodes };
}

/** Describes `range` so it can be found again later. Returns null if it contains no text. */
export function describeRange(model: TextModel, range: Range): Anchor | null {
  let start = -1;
  let end = -1;
  for (const { node, start: nodeStart } of model.nodes) {
    if (!range.intersectsNode(node)) {
      if (start >= 0) break; // Past the end of the range.
      continue;
    }
    if (start < 0) {
      const offset = node === range.startContainer ? range.startOffset : 0;
      start = nodeStart + strip(node.data.slice(0, offset)).length;
    }
    const offset = node === range.endContainer ? range.endOffset : node.length;
    end = nodeStart + strip(node.data.slice(0, offset)).length;
  }
  if (start < 0 || end <= start) return null;
  return {
    exact: model.text.slice(start, end),
    prefix: model.text.slice(Math.max(0, start - CONTEXT_LENGTH), start),
    suffix: model.text.slice(end, end + CONTEXT_LENGTH),
    start,
    end,
  };
}

/**
 * Finds an anchor in the current page. Returns one range per text node, so nothing is painted
 * in the gaps between paragraphs. Returns null if the text cannot be found reliably.
 */
export function resolveAnchor(model: TextModel, anchor: Anchor): Range[] | null {
  const start = findStart(model.text, anchor);
  return start === null ? null : toRanges(model, start, start + anchor.exact.length);
}

/** True if the ranges still cover the anchored text after the page has changed. */
export function isIntact(ranges: Range[], anchor: Anchor): boolean {
  return strip(ranges.map(String).join('')) === anchor.exact
    && ranges.every((range) => range.startContainer.isConnected);
}

function findStart(text: string, anchor: Anchor): number | null {
  const { exact, prefix, suffix } = anchor;
  if (!exact) return null;

  const before = anchor.start - prefix.length;
  if (before >= 0 && text.startsWith(prefix + exact + suffix, before)) return anchor.start;

  // The page has changed: pick the occurrence whose surroundings match best, and among
  // equals the one closest to the original position.
  const available = prefix.length + suffix.length;
  const required = exact.length >= MIN_UNIQUE_LENGTH ? 0 : Math.min(MIN_CONTEXT_MATCH, available);
  let best: { index: number; score: number; distance: number } | null = null;
  for (let index = text.indexOf(exact); index >= 0; index = text.indexOf(exact, index + 1)) {
    const score =
      countMatchingBackward(text, index, prefix) +
      countMatchingForward(text, index + exact.length, suffix);
    if (score < required) continue;
    const distance = Math.abs(index - anchor.start);
    if (!best || score > best.score || (score === best.score && distance < best.distance)) {
      best = { index, score, distance };
    }
  }
  return best?.index ?? null;
}

function countMatchingBackward(text: string, end: number, prefix: string): number {
  let n = 0;
  while (n < prefix.length && n < end && text[end - 1 - n] === prefix[prefix.length - 1 - n]) n++;
  return n;
}

function countMatchingForward(text: string, start: number, suffix: string): number {
  let n = 0;
  while (n < suffix.length && text[start + n] === suffix[n]) n++;
  return n;
}

function toRanges(model: TextModel, start: number, end: number): Range[] {
  const { nodes } = model;
  // Binary search for the last node that begins at or before `start`.
  let low = 0;
  let high = nodes.length - 1;
  while (low < high) {
    const middle = Math.ceil((low + high) / 2);
    if (nodes[middle].start <= start) low = middle;
    else high = middle - 1;
  }
  const ranges: Range[] = [];
  for (let i = low; i < nodes.length && nodes[i].start < end; i++) {
    const { node, start: nodeStart } = nodes[i];
    const nodeEnd = nodes[i + 1]?.start ?? model.text.length;
    const range = document.createRange();
    range.setStart(node, rawIndex(node.data, Math.max(start, nodeStart) - nodeStart));
    range.setEnd(node, rawIndex(node.data, Math.min(end, nodeEnd) - nodeStart - 1) + 1);
    ranges.push(range);
  }
  return ranges;
}

/** Index in `data` of its n-th character (from 0) that is not ignored. */
function rawIndex(data: string, n: number): number {
  let remaining = n;
  for (let i = 0; i < data.length; i++) {
    if (IGNORED_CHAR.test(data[i])) continue;
    if (remaining-- === 0) return i;
  }
  return data.length;
}
