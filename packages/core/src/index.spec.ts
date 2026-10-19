import { describe, expect, it } from 'vitest';
import { aiMatchResultSchema, jobDedupeKey } from './index.js';

describe('AI contract', () => {
  it('accepts bounded structured matching output', () => {
    expect(aiMatchResultSchema.parse({
      score: 85,
      matchedSkills: ['TypeScript'],
      missingSkills: ['AWS'],
      reasoning: 'Strong backend match',
      recommendation: 'apply',
    }).score).toBe(85);
  });

  it('rejects invalid scores and recommendations', () => {
    expect(() => aiMatchResultSchema.parse({ score: 101, matchedSkills: [], missingSkills: [], reasoning: 'x', recommendation: 'yes' })).toThrow();
  });
});

describe('job deduplication', () => {
  it('prefers the source external ID', () => {
    expect(jobDedupeKey('abc', 'https://example.com/1')).toBe('id:abc');
  });
  it('uses canonical URL hashing as fallback', () => {
    expect(jobDedupeKey(undefined, 'https://example.com/job/1/?utm_source=x')).toBe(jobDedupeKey(undefined, 'https://EXAMPLE.com/job/1'));
  });
});
