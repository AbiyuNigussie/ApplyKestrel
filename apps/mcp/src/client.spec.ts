import { describe, expect, it, vi } from 'vitest';
import { ApplyKestrelClient } from './client.js';

const config = { APPLYKESTREL_API_URL: 'http://localhost:3000', APPLYKESTREL_API_KEY: 'a'.repeat(32), APPLYKESTREL_MCP_TIMEOUT_MS: 1000 };

describe('ApplyKestrelClient', () => {
  it('authenticates and unwraps API responses', async () => {
    const fetcher = vi.fn<typeof fetch>().mockResolvedValue(new Response(JSON.stringify({ data: { status: 'ok' } }), { status: 200, headers: { 'content-type': 'application/json' } }));
    const client = new ApplyKestrelClient(config, fetcher);
    await expect(client.health()).resolves.toEqual({ status: 'ok' });
    const request = fetcher.mock.calls[0];
    const url = request?.[0];
    expect(url).toBeInstanceOf(URL);
    if (!(url instanceof URL)) throw new Error('Expected a URL request');
    expect(url.href).toBe('http://localhost:3000/api/health');
    expect(request?.[1]?.headers).toMatchObject({ authorization: `Bearer ${'a'.repeat(32)}` });
  });

  it('sends a single cycle request with bounds', async () => {
    const fetcher = vi.fn<typeof fetch>().mockResolvedValue(new Response(JSON.stringify({ data: { id: 'cycle-id' } }), { status: 202, headers: { 'content-type': 'application/json' } }));
    const client = new ApplyKestrelClient(config, fetcher);
    await client.startCycle({ maxPages: 2, maxJobs: 50 });
    const request = fetcher.mock.calls[0];
    const url = request?.[0];
    expect(url).toBeInstanceOf(URL);
    if (!(url instanceof URL)) throw new Error('Expected a URL request');
    expect(url.href).toBe('http://localhost:3000/api/cycles');
    expect(request?.[1]?.method).toBe('POST');
    expect(request?.[1]?.body).toBe('{"maxPages":2,"maxJobs":50}');
  });

  it('does not expose the API error body when it lacks the safe error envelope', async () => {
    const fetcher = vi.fn<typeof fetch>().mockResolvedValue(new Response('secret upstream response', { status: 500 }));
    const client = new ApplyKestrelClient(config, fetcher);
    await expect(client.health()).rejects.toThrow('ApplyKestrel API returned HTTP 500');
  });
});
