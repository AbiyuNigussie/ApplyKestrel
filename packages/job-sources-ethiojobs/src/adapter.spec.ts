import { describe, expect, it, vi } from 'vitest';
import { EthiojobsAdapter } from './adapter.js';
import type { PageTransport } from './transport.js';

const config = {
  enabled: true,
  baseUrl: 'https://ethiojobs.net',
  categoryPath: '/jobs/it',
  userAgent: 'ApplyKestrel tests',
  timeoutMs: 5000,
  minDelayMs: 1000,
  maxRetries: 0,
};

describe('EthiojobsAdapter', () => {
  it('handles pagination and never invents endpoint URLs', async () => {
    const load = vi.fn((url: string) => {
      if (url.endsWith('/robots.txt')) return Promise.resolve('User-agent: *\nDisallow: /api/*\nAllow: /');
      if (url.endsWith('page=2')) return Promise.resolve('<a href="/job/B2-second">Second</a>');
      return Promise.resolve('<a href="/job/A1-first">First</a><a rel="next" href="?page=2">Next</a>');
    });
    const transport: PageTransport = { load, loadRendered: vi.fn(), close: vi.fn() };
    const adapter = new EthiojobsAdapter(config, transport);
    const jobs = [];
    for await (const job of adapter.discoverJobs({ maxPages: 5 })) jobs.push(job);
    expect(jobs.map((job) => job.externalId)).toEqual(['A1', 'B2']);
    expect(load).toHaveBeenCalledWith('https://ethiojobs.net/jobs/it?page=2', undefined);
  });

  it('fails closed when robots disallows the category', async () => {
    const transport: PageTransport = {
      load: vi.fn(() => Promise.resolve('User-agent: *\nDisallow: /jobs/')),
      loadRendered: vi.fn(),
      close: vi.fn(),
    };
    const adapter = new EthiojobsAdapter(config, transport);
    await expect(async () => {
      for await (const job of adapter.discoverJobs({ maxPages: 1 })) { expect(job).toBeDefined(); }
    }).rejects.toMatchObject({ code: 'SOURCE_ACCESS_DENIED', retryable: false });
  });
});
