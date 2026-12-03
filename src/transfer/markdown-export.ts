import type { Snapshot } from '../db/store';
import { t } from '../i18n';
import { escapeMarkdown, noteToMarkdown } from '../note/markdown';
import type { Highlight } from '../shared/types';
import { formatDateTime } from '../shared/format';
import { groupByPage, groupBySite } from '../shared/group';

const oneLine = (text: string) => escapeMarkdown(text.replace(/\s+/g, ' ').trim());

/** Angle brackets keep URLs that contain parentheses intact. */
const link = (label: string, url: string) =>
  `[${label}](<${url.replace(/[<>]/g, (c) => encodeURIComponent(c))}>)`;

function renderHighlight(highlight: Highlight, url: string): string {
  const quote = escapeMarkdown(highlight.text)
    .split('\n')
    .map((line) => `> ${line}`.trimEnd())
    .join('\n');
  const parts = [quote];
  if (highlight.note) parts.push(noteToMarkdown(highlight.note));
  if (highlight.tags.length) parts.push(t('export.tags', { tags: highlight.tags.map(oneLine).join(t('export.tagSeparator')) }));
  parts.push(`${formatDateTime(highlight.createdAt)} · ${link(t('export.viewSource'), url)}`);
  return parts.join('\n\n');
}

export function toMarkdown({ pages, highlights }: Snapshot, now = Date.now()): string {
  const sites = groupBySite(groupByPage(pages, highlights));
  const blocks = [
    `# ${t('export.title')}`,
    t('export.summary', { time: formatDateTime(now), count: highlights.length }),
  ];
  for (const site of sites) {
    const suffix = site.name === site.host ? '' : t('export.siteHost', { host: site.host });
    blocks.push(`## ${oneLine(site.name)}${suffix}`);
    for (const { page, highlights: items } of site.pages) {
      blocks.push(`### ${link(oneLine(page.title || page.url), page.url)}`);
      blocks.push(items.map((item) => renderHighlight(item, page.url)).join('\n\n---\n\n'));
    }
  }
  return `${blocks.join('\n\n')}\n`;
}
