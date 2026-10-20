import { describe, expect, it } from 'vitest';
import { candidateCreateSchema, evaluateDeterministically, type MatchingCandidate, type MatchingJob } from './index.js';

const candidate: MatchingCandidate = {
  preferredRoles: ['Backend Engineer'], preferredLocations: ['Addis Ababa'], remotePreference: 'HYBRID', minimumSalary: null, salaryCurrency: null,
  applicationPreferences: { excludedCompanies: [], excludedCategories: [], allowedEmploymentTypes: ['Full time'], locationMode: 'REQUIRE', employmentTypeMode: 'REQUIRE', strictMinimumSalary: false, workAuthorizationCountries: ['Ethiopia'] },
  skills: [{ name: 'TypeScript' }, { name: 'PostgreSQL' }], experience: [{ startedAt: new Date('2020-01-01T00:00:00.000Z'), endedAt: new Date('2026-01-01T00:00:00.000Z') }],
};
const job: MatchingJob = { title: 'Backend Engineer', company: 'Kestrel', location: 'Addis Ababa', employmentType: 'Full time', workplaceType: 'Hybrid', categories: ['IT'], description: 'TypeScript and PostgreSQL. Minimum 3 years required.', requirements: null, salaryText: null, expiresAt: null, status: 'ACTIVE' };

describe('deterministic matching', () => {
  it('marks a compatible job eligible and reports fit signals', () => {
    const result = evaluateDeterministically(candidate, job);
    expect(result.outcome).toBe('ELIGIBLE');
    expect(result.fitSignals).toContain('PREFERRED_ROLE');
    expect(result.matchedSkills).toContain('typescript');
  });
  it('applies explicit blockers but lets unknown source fields pass', () => {
    expect(evaluateDeterministically(candidate, { ...job, location: 'Nairobi' }).rejectionReasons).toContain('LOCATION_NOT_ALLOWED');
    expect(evaluateDeterministically(candidate, { ...job, location: null, employmentType: null, workplaceType: null }).outcome).toBe('ELIGIBLE');
  });
  it('rejects clearly missing mandatory skills', () => {
    expect(evaluateDeterministically(candidate, { ...job, description: 'AWS is required.' }).rejectionReasons).toContain('MISSING_REQUIRED_SKILL');
  });
  it('does not mistake substrings for required skills', () => {
    expect(evaluateDeterministically(candidate, { ...job, description: 'Digital literacy is required.' }).rejectionReasons).not.toContain('MISSING_REQUIRED_SKILL');
  });
  it('requires currency with a salary minimum', () => {
    expect(() => candidateCreateSchema.parse({ displayName: 'Candidate', minimumSalary: 1000 })).toThrow();
  });
  it('enforces explicit company and salary exclusions', () => {
    const strict = { ...candidate, minimumSalary: 5000, salaryCurrency: 'ETB', applicationPreferences: { ...candidate.applicationPreferences as object, excludedCompanies: ['Blocked Co'], strictMinimumSalary: true } };
    const result = evaluateDeterministically(strict, { ...job, company: 'Blocked Co PLC', salaryText: 'ETB 4,000' });
    expect(result.rejectionReasons).toContain('EXCLUDED_COMPANY');
    expect(result.rejectionReasons).toContain('SALARY_BELOW_MINIMUM');
  });
  it('enforces explicit employment, experience, authorization, and category blockers', () => {
    const strict: MatchingCandidate = { ...candidate, applicationPreferences: { excludedCompanies: [], excludedCategories: ['Sales'], allowedEmploymentTypes: ['Full time'], locationMode: 'REQUIRE', employmentTypeMode: 'REQUIRE', strictMinimumSalary: false, workAuthorizationCountries: ['Ethiopia'] } };
    const result = evaluateDeterministically(strict, { ...job, employmentType: 'Contract', categories: ['Sales'], description: 'At least 10 years required. Applicants must be authorized to work in Kenya.' });
    expect(result.rejectionReasons).toEqual(expect.arrayContaining(['EXCLUDED_CATEGORY', 'EMPLOYMENT_TYPE_NOT_ALLOWED', 'INSUFFICIENT_EXPERIENCE', 'WORK_AUTHORIZATION_CONFLICT']));
  });
});
