import { describe, expect, it } from 'vitest';
import { classifyApplicationMethod, externalIdFromUrl, parseJobDetail, parseListingPage } from './parser.js';

describe('Ethiojobs parser', () => {
  it('extracts unique jobs and follows an explicit next link', () => {
    const result = parseListingPage(`
      <main><a href="/job/AbC123-backend-engineer">Backend Engineer</a>
      <a href="/job/AbC123-backend-engineer">duplicate</a></main>
      <a rel="next" href="?page=2">Next</a>`, 'https://ethiojobs.net/jobs/it');
    expect(result.jobs).toHaveLength(1);
    expect(result.jobs[0]?.externalId).toBe('AbC123');
    expect(result.nextUrl).toBe('https://ethiojobs.net/jobs/it?page=2');
  });

  it('normalizes a detail page and classifies email applications', () => {
    const result = parseJobDetail(`
      <main><h1>Senior Backend Engineer</h1><div class="company-name">Kestrel Labs</div>
      <div class="job-location">Addis Ababa</div><div class="job-category">IT</div>
      <section class="job-description">Build reliable TypeScript services.</section>
      <section class="requirements">NestJS and PostgreSQL</section>
      <p>Application Deadline: December 30, 2026</p><a href="mailto:jobs@example.com">Apply</a></main>`,
      'https://ethiojobs.net/job/XyZ987-senior-backend-engineer');
    expect(result.title).toBe('Senior Backend Engineer');
    expect(result.applicationMethod).toBe('EMAIL');
    expect(result.externalId).toBe('XyZ987');
    expect(result.description).toContain('TypeScript');
  });

  it('classifies platform and external URLs deterministically', () => {
    const base = { canonicalUrl: 'https://ethiojobs.net/job/A1-job' };
    expect(classifyApplicationMethod({ ...base, applicationUrl: 'https://ethiojobs.net/apply/A1' })).toBe('PLATFORM');
    expect(classifyApplicationMethod({ ...base, applicationUrl: 'https://company.example/careers/1' })).toBe('EXTERNAL_URL');
    expect(classifyApplicationMethod({ ...base, applicationEmail: 'jobs@example.com' })).toBe('EMAIL');
    expect(externalIdFromUrl(base.canonicalUrl)).toBe('A1');
  });

  it('normalizes the current rendered Ethiojobs detail structure without merging adjacent metadata', () => {
    const result = parseJobDetail(`
      <main>
        <div class="job-detail-header-title"><h1>Backend Engineer</h1></div>
        <div class="job-detail-header-location"><label>Addis Ababa</label></div>
        <div class="job-detail-header-logo"><img alt="Kestrel Labs"></div>
        <div class="job-detail-header-apply-now">Apply Now</div>
        <ul>
          <li class="job-detail-header-apply-now-list"><div>Location Type : Hybrid</div></li>
          <li class="job-detail-header-apply-now-list"><div>Deadline : October 26th, 2026</div></li>
          <li class="job-detail-header-apply-now-list"><div>Employment Type : Full time</div></li>
          <li class="job-detail-header-apply-now-list"><div>Number of people required : 1</div></li>
        </ul>
        <div class="job-detail-description-details">Build reliable TypeScript services.</div>
        <div class="job-detail-description-title">How To Apply</div>
        <p>" https://forms.gle/example-application "</p>
      </main>`, 'https://ethiojobs.net/job/AbC123-backend-engineer');

    expect(result.company).toBe('Kestrel Labs');
    expect(result.location).toBe('Addis Ababa');
    expect(result.workplaceType).toBe('Hybrid');
    expect(result.employmentType).toBe('Full time');
    expect(result.expiresAt?.toISOString()).toBe('2026-10-26T00:00:00.000Z');
    expect(result.description).toBe('Build reliable TypeScript services.');
    expect(result.applicationMethod).toBe('EXTERNAL_URL');
    expect(result.applicationUrl).toBe('https://forms.gle/example-application');
  });

  it('handles malformed listing pages without inventing jobs', () => {
    const result = parseListingPage('<html><main>temporarily empty</main></html>', 'https://ethiojobs.net/jobs/it');
    expect(result.jobs).toEqual([]);
    expect(result.nextUrl).toBeUndefined();
  });
});
