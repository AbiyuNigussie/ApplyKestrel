import { afterEach, describe, expect, it, vi } from 'vitest';
import { EthiojobsPageTransport } from './transport.js';

const options = { userAgent: 'ApplyKestrel tests', timeoutMs: 5000, minDelayMs: 0, maxRetries: 1 };

describe('Ethiojobs transport', () => {
  afterEach(() => vi.unstubAllGlobals());

  it('retries retryable server responses', async () => {
    const fetchMock = vi.fn()
      .mockResolvedValueOnce(new Response('temporary', { status: 503 }))
      .mockResolvedValueOnce(new Response('<html>ok</html>', { status: 200 }));
    vi.stubGlobal('fetch', fetchMock);
    const transport = new EthiojobsPageTransport(options);
    await expect(transport.load('https://ethiojobs.net/jobs/it')).resolves.toContain('ok');
    expect(fetchMock).toHaveBeenCalledTimes(2);
  });

  it('does not retry access denials or CAPTCHA challenges', async () => {
    const fetchMock = vi.fn().mockResolvedValue(new Response('Verify you are human CAPTCHA', { status: 403 }));
    vi.stubGlobal('fetch', fetchMock);
    const transport = new EthiojobsPageTransport(options);
    await expect(transport.load('https://ethiojobs.net/jobs/it')).rejects.toMatchObject({ code: 'SOURCE_ACCESS_DENIED', retryable: false });
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });
});
