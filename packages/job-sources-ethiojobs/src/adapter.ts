import {
  SourceAccessDeniedError,
  SourceLayoutChangedError,
  type ApplicationMethod,
  type DiscoveredJobReference,
  type DiscoveryOptions,
  type JobSourceAdapter,
  type NormalizedJob,
} from '@applykestrel/core';
import { canonicalizeUrl } from '@applykestrel/shared';
import { classifyApplicationMethod, parseJobDetail, parseListingPage } from './parser.js';
import { EthiojobsPageTransport, type PageTransport } from './transport.js';

export interface EthiojobsConfig {
  enabled: boolean;
  baseUrl: string;
  categoryPath: string;
  userAgent: string;
  timeoutMs: number;
  minDelayMs: number;
  maxRetries: number;
}

export class EthiojobsAdapter implements JobSourceAdapter {
  readonly key = 'ethiojobs' as const;
  private readonly transport: PageTransport;

  public constructor(private readonly config: EthiojobsConfig, transport?: PageTransport) {
    this.transport = transport ?? new EthiojobsPageTransport(config);
  }

  async *discoverJobs(options: DiscoveryOptions): AsyncIterable<DiscoveredJobReference> {
    if (!this.config.enabled) throw new SourceAccessDeniedError('Live Ethiojobs discovery is disabled by configuration');
    await this.assertRobotsAllowed();
    let url: string | undefined = canonicalizeUrl(new URL(this.config.categoryPath, this.config.baseUrl).toString());
    const pageFingerprints = new Set<string>();
    const yielded = new Set<string>();
    for (let pageNumber = 0; url && pageNumber < options.maxPages; pageNumber += 1) {
      let html = await this.transport.load(url, options.signal);
      let parsed = parseListingPage(html, url);
      if (parsed.jobs.length === 0) {
        html = await this.transport.loadRendered(url, options.signal);
        parsed = parseListingPage(html, url);
      }
      if (parsed.jobs.length === 0) throw new SourceLayoutChangedError(`No job links found on ${url}`);
      if (pageFingerprints.has(parsed.fingerprint)) break;
      pageFingerprints.add(parsed.fingerprint);
      for (const reference of parsed.jobs) {
        if (!yielded.has(reference.url)) { yielded.add(reference.url); yield reference; }
      }
      url = parsed.nextUrl;
    }
  }

  async getJobDetails(reference: DiscoveredJobReference, signal?: AbortSignal): Promise<NormalizedJob> {
    let html = await this.transport.load(reference.url, signal);
    try {
      return parseJobDetail(html, reference.url);
    } catch {
      html = await this.transport.loadRendered(reference.url, signal);
      try { return parseJobDetail(html, reference.url); }
      catch { throw new SourceLayoutChangedError(`Unable to parse job details at ${reference.url}`); }
    }
  }

  getApplicationMethod(job: Pick<NormalizedJob, 'applicationEmail' | 'applicationUrl' | 'canonicalUrl'>): ApplicationMethod {
    return classifyApplicationMethod(job);
  }

  async close(): Promise<void> { await this.transport.close(); }

  private async assertRobotsAllowed(): Promise<void> {
    const robotsUrl = new URL('/robots.txt', this.config.baseUrl).toString();
    const robots = await this.transport.load(robotsUrl);
    const target = new URL(this.config.categoryPath, this.config.baseUrl).pathname;
    const disallowed = robots.split(/\r?\n/)
      .map((line) => line.trim())
      .filter((line) => /^disallow:/i.test(line))
      .map((line) => line.slice(line.indexOf(':') + 1).trim().replace(/\*.*$/, ''))
      .filter(Boolean);
    if (disallowed.some((path) => target.startsWith(path))) {
      throw new SourceAccessDeniedError(`robots.txt disallows ${target}`);
    }
  }
}
