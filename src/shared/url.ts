const TRACKING_PARAM =
  /^(utm_.*|gclid|gbraid|wbraid|dclid|fbclid|msclkid|yclid|igshid|mc_cid|mc_eid|_hsenc|_hsmi|spm)$/i;

export function isWebUrl(value: unknown): value is string {
  if (typeof value !== 'string') return false;
  try {
    return /^https?:$/.test(new URL(value).protocol);
  } catch {
    return false;
  }
}

/**
 * Returns the key that identifies a page. Tracking parameters and in-page anchors are
 * dropped; other query parameters (`?id=1`) and SPA hash routes (`#/route`) are kept.
 */
export function toPageKey(rawUrl: string): string {
  const url = new URL(rawUrl);
  url.username = '';
  url.password = '';
  // Filter the raw string: URLSearchParams would also re-encode the parameters we keep.
  url.search = url.search
    .slice(1)
    .split('&')
    .filter((part) => part && !TRACKING_PARAM.test(part.split('=')[0]))
    .join('&');
  if (!/^#!?\//.test(url.hash)) url.hash = '';
  return url.href;
}
