import type { Anchor } from './types';

export type Json = Record<string, unknown>;

export const isObject = (v: unknown): v is Json =>
  typeof v === 'object' && v !== null && !Array.isArray(v);
export const isString = (v: unknown): v is string => typeof v === 'string';
export const isCount = (v: unknown): v is number =>
  Number.isSafeInteger(v) && (v as number) >= 0;

export function isAnchor(v: unknown): v is Anchor {
  return (
    isObject(v) &&
    isString(v.exact) &&
    v.exact.length > 0 &&
    isString(v.prefix) &&
    isString(v.suffix) &&
    isCount(v.start) &&
    isCount(v.end)
  );
}
