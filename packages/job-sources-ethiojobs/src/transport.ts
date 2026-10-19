import { chromium, type Browser } from 'playwright';
import { SourceAccessDeniedError, SourceTransientError } from '@applykestrel/core';

export interface PageTransport {
  load(url: string, signal?: AbortSignal): Promise<string>;
  loadRendered(url: string, signal?: AbortSignal): Promise<string>;
  close(): Promise<void>;
}

export interface TransportOptions {
  userAgent: string;
  timeoutMs: number;
  minDelayMs: number;
  maxRetries: number;
}

const sleep = async (milliseconds: number, signal?: AbortSignal): Promise<void> => {
  await new Promise<void>((resolve, reject) => {
    const timer = setTimeout(resolve, milliseconds);
    signal?.addEventListener('abort', () => {
      clearTimeout(timer);
      reject(signal.reason instanceof Error ? signal.reason : new Error('Operation aborted'));
    }, { once: true });
  });
};

function assertNoBlock(status: number, html: string): void {
  if (status === 401 || status === 403 || /captcha|verify you are human|access denied|unusual traffic/i.test(html)) {
    throw new SourceAccessDeniedError(`Ethiojobs denied automated access (HTTP ${String(status)})`);
  }
}

export class EthiojobsPageTransport implements PageTransport {
  private lastRequestAt = 0;
  private browser?: Browser;
  public constructor(private readonly options: TransportOptions) {}

  async load(url: string, signal?: AbortSignal): Promise<string> {
    let lastError: unknown;
    for (let attempt = 0; attempt <= this.options.maxRetries; attempt += 1) {
      try {
        await this.throttle(signal);
        const response = await fetch(url, {
          headers: { 'user-agent': this.options.userAgent, accept: 'text/html,application/xhtml+xml' },
          redirect: 'follow',
          signal: AbortSignal.any([AbortSignal.timeout(this.options.timeoutMs), ...(signal ? [signal] : [])]),
        });
        const html = await response.text();
        assertNoBlock(response.status, html);
        if (response.status === 429 || response.status >= 500) throw new SourceTransientError(`HTTP ${String(response.status)} loading ${url}`);
        if (!response.ok) throw new Error(`HTTP ${String(response.status)} loading ${url}`);
        return html;
      } catch (error) {
        if (error instanceof SourceAccessDeniedError) throw error;
        lastError = error;
        if (attempt < this.options.maxRetries) await sleep(500 * 2 ** attempt, signal);
      }
    }
    throw lastError instanceof Error ? lastError : new SourceTransientError(`Unable to load ${url}`);
  }

  async loadRendered(url: string, signal?: AbortSignal): Promise<string> {
    await this.throttle(signal);
    this.browser ??= await chromium.launch({ headless: true });
    const page = await this.browser.newPage({ userAgent: this.options.userAgent });
    try {
      const response = await page.goto(url, { waitUntil: 'domcontentloaded', timeout: this.options.timeoutMs });
      await page
        .locator('a[href*="/job/"]:visible, h1:visible')
        .first()
        .waitFor({ state: 'visible', timeout: Math.min(this.options.timeoutMs, 10_000) });
      const html = await page.content();
      assertNoBlock(response?.status() ?? 200, html);
      return html;
    } finally {
      await page.close();
    }
  }

  async close(): Promise<void> { await this.browser?.close(); }

  private async throttle(signal?: AbortSignal): Promise<void> {
    const remaining = this.options.minDelayMs - (Date.now() - this.lastRequestAt);
    if (remaining > 0) await sleep(remaining + Math.floor(Math.random() * 250), signal);
    this.lastRequestAt = Date.now();
  }
}
