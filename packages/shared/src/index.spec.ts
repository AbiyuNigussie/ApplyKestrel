import { describe, expect, it } from 'vitest';
import { canonicalizeUrl, sha256 } from './index.js';

describe('shared normalization', () => {
  it('removes tracking parameters and trailing slashes', () => {
    expect(canonicalizeUrl('https://ETHIOJOBS.net/job/a/?utm_source=x&z=2')).toBe('https://ethiojobs.net/job/a?z=2');
  });
  it('hashes deterministically', () => { expect(sha256('job')).toBe(sha256('job')); });
});
