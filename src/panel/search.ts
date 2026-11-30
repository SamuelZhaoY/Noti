import { noteToText } from '../note/schema';
import type { PageGroup, SiteGroup } from '../shared/group';

export function decodeUrl(url: string): string {
  try {
    return decodeURI(url);
  } catch {
    return url; // Not valid percent-encoded UTF-8.
  }
}

/**
 * A match on the site or page keeps all of that page's notes. Otherwise only the notes
 * whose quote, note or tags match are kept.
 */
export function searchSites(sites: SiteGroup[], query: string): SiteGroup[] {
  const needle = query.trim().toLowerCase();
  if (!needle) return sites;
  const matches = (...values: string[]) =>
    values.some((value) => value.toLowerCase().includes(needle));

  return sites.flatMap((site) => {
    if (matches(site.name, site.host)) return [site];
    const pages = site.pages.flatMap((group): PageGroup[] => {
      const { page, highlights } = group;
      if (matches(page.title, page.url, decodeUrl(page.url))) return [group];
      const found = highlights.filter((h) => matches(h.text, noteToText(h.note), ...h.tags));
      return found.length ? [{ ...group, highlights: found }] : [];
    });
    const count = pages.reduce((sum, group) => sum + group.highlights.length, 0);
    return count ? [{ ...site, pages, count }] : [];
  });
}
