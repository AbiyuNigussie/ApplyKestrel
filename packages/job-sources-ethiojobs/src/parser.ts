import * as cheerio from 'cheerio';
import type { ApplicationMethod, DiscoveredJobReference, NormalizedJob } from '@applykestrel/core';
import { canonicalizeUrl } from '@applykestrel/shared';

const compact = (value: string): string => value.replace(/\s+/g, ' ').trim();

export function externalIdFromUrl(value: string): string | undefined {
  const match = new URL(value).pathname.match(/^\/job\/([A-Za-z0-9]+)(?:-|$)/);
  return match?.[1];
}

export interface ListingPageResult {
  jobs: DiscoveredJobReference[];
  nextUrl?: string;
  fingerprint: string;
}

export function parseListingPage(html: string, pageUrl: string): ListingPageResult {
  const $ = cheerio.load(html);
  const seen = new Set<string>();
  const jobs: DiscoveredJobReference[] = [];
  $('a[href*="/job/"]').each((_index, element) => {
    const href = $(element).attr('href');
    if (!href) return;
    const url = canonicalizeUrl(new URL(href, pageUrl).toString());
    if (seen.has(url)) return;
    seen.add(url);
    const externalId = externalIdFromUrl(url);
    jobs.push({
      ...(externalId ? { externalId } : {}),
      url,
      raw: { anchorText: compact($(element).text()), href },
    });
  });

  const nextHref = $('a[rel="next"], a[aria-label*="next" i], a:contains("Next")')
    .filter((_index, element) => !$(element).is('[aria-disabled="true"], .disabled'))
    .first()
    .attr('href');
  const nextUrl = nextHref ? canonicalizeUrl(new URL(nextHref, pageUrl).toString()) : undefined;
  const fingerprint = jobs.map((job) => job.url).sort().join('|');
  return nextUrl === undefined ? { jobs, fingerprint } : { jobs, nextUrl, fingerprint };
}

const textFrom = ($: cheerio.CheerioAPI, selectors: string): string | undefined => {
  for (const selector of selectors.split(',').map((value) => value.trim())) {
    const value = compact($(selector).first().text());
    if (value.length > 0) return value;
  }
  return undefined;
};

function valueForLabels($: cheerio.CheerioAPI, labels: string[]): string | undefined {
  const patterns = labels.map((label) => {
    const escaped = label.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    return new RegExp(`^${escaped}\\s*:\\s*(.+)$`, 'i');
  });
  let result: string | undefined;
  $('li, p, dt, dd, [data-testid*="job-meta"], [class*="job-detail-header-apply-now-list"]').each((_index, element) => {
    if (result) return;
    const value = compact($(element).text());
    for (const pattern of patterns) {
      const match = value.match(pattern);
      if (match?.[1] && match[1].length <= 160) {
        result = compact(match[1]);
        return;
      }
    }
  });
  return result;
}

function parseDate(value: string | undefined): Date | undefined {
  if (!value) return undefined;
  const normalized = value.replace(/(\d)(?:st|nd|rd|th)\b/gi, '$1');
  const englishDate = normalized.match(/^([A-Za-z]+)\s+(\d{1,2}),?\s+(\d{4})$/);
  const monthNames = ['january', 'february', 'march', 'april', 'may', 'june', 'july', 'august', 'september', 'october', 'november', 'december'];
  const month = englishDate?.[1] ? monthNames.indexOf(englishDate[1].toLowerCase()) : -1;
  const date = englishDate && month >= 0
    ? new Date(Date.UTC(Number(englishDate[3]), month, Number(englishDate[2])))
    : new Date(normalized);
  return Number.isNaN(date.getTime()) ? undefined : date;
}

function firstExternalLink($: cheerio.CheerioAPI, pageUrl: string): string | undefined {
  const pageHost = new URL(pageUrl).hostname;
  let result: string | undefined;
  const direct = $('[data-testid="how-to-apply"] a[href^="http"], .how-to-apply a[href^="http"], #how-to-apply a[href^="http"], a[href^="http"]:contains("Apply")');
  const heading = $('h2, h3, h4, .job-detail-description-title').filter((_index, element) => /how\s+to\s+apply/i.test($(element).text())).first();
  const candidates = direct.add(heading.parent().find('a[href^="http"]')).add(heading.nextUntil('h2, h3, h4').find('a[href^="http"]'));
  candidates.each((_index, element) => {
    if (result) return;
    const href = $(element).attr('href');
    if (!href) return;
    const url = new URL(href);
    if (url.hostname !== pageHost && !/(facebook|linkedin|twitter|youtube|instagram)\.com$/i.test(url.hostname)) {
      result = canonicalizeUrl(url.toString());
    }
  });
  if (!result && heading.length > 0) {
    const instructionText = heading.nextUntil('h2, h3, h4, .job-detail-description-title').text();
    for (const match of instructionText.matchAll(/https?:\/\/[^\s"'<>]+/gi)) {
      const url = new URL(match[0]);
      if (url.hostname !== pageHost && !/(facebook|linkedin|twitter|youtube|instagram)\.com$/i.test(url.hostname)) {
        result = canonicalizeUrl(url.toString());
        break;
      }
    }
  }
  return result;
}

export function classifyApplicationMethod(job: Pick<NormalizedJob, 'applicationEmail' | 'applicationUrl' | 'canonicalUrl'>): ApplicationMethod {
  if (job.applicationEmail) return 'EMAIL';
  if (!job.applicationUrl) return 'UNKNOWN';
  return new URL(job.applicationUrl).hostname === new URL(job.canonicalUrl).hostname ? 'PLATFORM' : 'EXTERNAL_URL';
}

export function parseJobDetail(html: string, pageUrl: string): NormalizedJob {
  const $ = cheerio.load(html);
  $('script, style, nav, footer, header').remove();
  const bodyText = compact($('body').text());
  const title = textFrom($, '.job-detail-header-title h1, [data-testid="job-title"], .job-title, h1');
  if (!title) throw new Error('Job detail did not contain a title');

  const description = textFrom($, '[data-testid="job-description"], .job-description, #job-description, .job-detail-description-details, main') ?? bodyText;
  const company = textFrom($, '[data-testid="company-name"], .company-name, .employer-name') ??
    $('.job-detail-header-logo img[alt]').first().attr('alt') ??
    textFrom($, '.job-detail-more-jobs')?.replace(/^More Jobs by\s+/i, '');
  const location = textFrom($, '[data-testid="job-location"], .job-location, .job-detail-header-location label');
  const employmentType = valueForLabels($, ['Employment Type']);
  const workplaceType = valueForLabels($, ['Workplace', 'Location Type']);
  const salaryText = valueForLabels($, ['Salary']);
  const deadline = valueForLabels($, ['Deadline', 'Application Deadline']);
  const published = valueForLabels($, ['Posted', 'Published']);
  const requirements = textFrom($, '[data-testid="requirements"], .requirements, #requirements');
  const categories = $('[data-testid="job-category"], .job-category, a[href*="/jobs/"]')
    .map((_index, element) => compact($(element).text()))
    .get()
    .filter((value, index, all) => value.length > 0 && all.indexOf(value) === index);
  const emailHref = $('a[href^="mailto:"]').first().attr('href');
  const emailTextMatch = bodyText.match(/[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}/i);
  const applicationEmail = emailHref?.slice('mailto:'.length).split('?')[0] ?? emailTextMatch?.[0];
  const canonicalUrl = canonicalizeUrl(pageUrl);
  const platformApply = $('a[href*="/apply"], form[action*="/apply"]').first().attr('href') ??
    $('form[action*="/apply"]').first().attr('action');
  const hasPlatformApplyControl = $('.job-detail-header-apply-now, button:contains("Apply Now"), a:contains("Apply Now")').length > 0;
  const externalApplication = firstExternalLink($, pageUrl);
  const applicationUrl = externalApplication ??
    (platformApply ? canonicalizeUrl(new URL(platformApply, pageUrl).toString()) : hasPlatformApplyControl ? canonicalUrl : undefined);
  const explicitlyExpired = /(?:job|vacancy|application)\s+(?:has\s+)?expired|applications?\s+closed/i.test(bodyText);
  const publishedAt = parseDate(published);
  const expiresAt = parseDate(deadline);
  const externalId = externalIdFromUrl(canonicalUrl);
  const base = {
    ...(externalId ? { externalId } : {}),
    canonicalUrl,
    title,
    categories,
    description,
    explicitlyExpired,
    raw: { html, extractedText: bodyText },
  };
  const optional = {
    ...(company ? { company } : {}),
    ...(location ? { location } : {}),
    ...(employmentType ? { employmentType } : {}),
    ...(workplaceType ? { workplaceType } : {}),
    ...(salaryText ? { salaryText } : {}),
    ...(requirements ? { requirements } : {}),
    ...(applicationEmail ? { applicationEmail } : {}),
    ...(applicationUrl ? { applicationUrl } : {}),
    ...(publishedAt ? { publishedAt } : {}),
    ...(expiresAt ? { expiresAt } : {}),
  };
  const method = classifyApplicationMethod({ canonicalUrl, ...optional });
  return { ...base, ...optional, applicationMethod: method };
}
