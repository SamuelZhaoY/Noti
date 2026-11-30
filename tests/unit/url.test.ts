import { expect, test } from 'vitest';
import { isWebUrl, toPageKey } from '../../src/shared/url';

test.each([
  ['https://a.com/p?utm_source=x&id=1&fbclid=y', 'https://a.com/p?id=1'],
  ['https://a.com/p?utm_source=x', 'https://a.com/p'],
  ['https://a.com/p?q=a%20b+c&flag', 'https://a.com/p?q=a%20b+c&flag'],
  ['https://a.com/p#section', 'https://a.com/p'],
  ['https://a.com/#/route', 'https://a.com/#/route'],
  ['https://a.com/#!/route', 'https://a.com/#!/route'],
  ['https://user:pw@a.com/p', 'https://a.com/p'],
])('normalizes %s', (url, expected) => {
  expect(toPageKey(url)).toBe(expected);
  expect(toPageKey(expected)).toBe(expected);
});

test('accepts only http and https URLs', () => {
  expect(isWebUrl('https://a.com')).toBe(true);
  for (const url of ['javascript:alert(1)', 'chrome://settings', 'file:///x', 'nope', 1, null]) {
    expect(isWebUrl(url)).toBe(false);
  }
});
