import { describe, expect, it } from 'vitest';
import { jobDedupeKey } from './index.js';

describe('job deduplication', () => {
  it('prefers the source external ID', () => {
    expect(jobDedupeKey('abc', 'https://example.com/1')).toBe('id:abc');
  });
  it('uses canonical URL hashing as fallback', () => {
    expect(jobDedupeKey(undefined, 'https://example.com/job/1/?utm_source=x')).toBe(jobDedupeKey(undefined, 'https://EXAMPLE.com/job/1'));
  });
});
