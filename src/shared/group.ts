import type { Highlight, Page } from './types';

export interface PageGroup {
  page: Page;
  /** In reading order. */
  highlights: Highlight[];
  latest: number;
}

export interface SiteGroup {
  host: string;
  /** The site's own name, or its host when it declares none. */
  name: string;
  pages: PageGroup[];
  count: number;
}

/** Groups highlights by page, most recently changed page first. */
export function groupByPage(pages: Page[], highlights: Highlight[]): PageGroup[] {
  const groups = new Map<string, PageGroup>(
    pages.map((page) => [page.pageKey, { page, highlights: [], latest: 0 }]),
  );
  for (const highlight of highlights) {
    const group = groups.get(highlight.pageKey);
    if (!group) continue;
    group.highlights.push(highlight);
    group.latest = Math.max(group.latest, highlight.updatedAt);
  }
  const result = [...groups.values()].filter((group) => group.highlights.length > 0);
  for (const group of result) {
    group.highlights.sort((a, b) => a.anchor.start - b.anchor.start || a.createdAt - b.createdAt);
  }
  return result.sort((a, b) => b.latest - a.latest);
}

/** Groups pages by host, keeping the order in which each host first appears. */
export function groupBySite(pageGroups: PageGroup[]): SiteGroup[] {
  const sites = new Map<string, SiteGroup>();
  for (const group of pageGroups) {
    const { host, siteName } = group.page;
    const site = sites.get(host) ?? { host, name: '', pages: [], count: 0 };
    site.name ||= siteName;
    site.pages.push(group);
    site.count += group.highlights.length;
    sites.set(host, site);
  }
  return [...sites.values()].map((site) => ({ ...site, name: site.name || site.host }));
}
