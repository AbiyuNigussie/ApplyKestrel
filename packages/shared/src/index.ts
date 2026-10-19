import { createHash } from 'node:crypto';
import { z } from 'zod';

export const sha256 = (value: string): string => createHash('sha256').update(value).digest('hex');

export function canonicalizeUrl(value: string): string {
  const url = new URL(value);
  url.hash = '';
  url.hostname = url.hostname.toLowerCase();
  for (const key of [...url.searchParams.keys()]) {
    if (/^(utm_|fbclid$|gclid$|trk$)/i.test(key)) url.searchParams.delete(key);
  }
  url.searchParams.sort();
  if (url.pathname !== '/') url.pathname = url.pathname.replace(/\/+$/, '');
  return url.toString();
}

export const paginationSchema = z.object({
  page: z.coerce.number().int().min(1).default(1),
  pageSize: z.coerce.number().int().min(1).max(100).default(20),
});

export const apiSuccess = <T>(data: T, meta?: Record<string, unknown>) =>
  meta === undefined ? { data } : { data, meta };

export const errorMessage = (error: unknown): string =>
  error instanceof Error ? error.message : 'Unknown error';

export function redisConnectionFromUrl(value: string): { host: string; port: number; password?: string; db?: number } {
  const url = new URL(value);
  const pathDb = url.pathname.length > 1 ? Number(url.pathname.slice(1)) : undefined;
  return {
    host: url.hostname,
    port: Number(url.port || 6379),
    ...(url.password ? { password: decodeURIComponent(url.password) } : {}),
    ...(pathDb !== undefined && Number.isInteger(pathDb) ? { db: pathDb } : {}),
  };
}
