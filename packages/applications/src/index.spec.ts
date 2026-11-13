import { describe, expect, it } from 'vitest';
import { renderTailoredCv, renderTextPdfBase64, selectBaseCv, submissionPreviewSchema, validateGeneratedApplication, type GeneratedApplication, type PreparationCandidate } from './index.js';

const candidate: PreparationCandidate = {
  professionalSummary: 'Backend engineer with 5 years of experience.',
  cvReferences: [{ id: 'default', label: 'Default', uri: 'cv.md', isDefault: true, tags: [] }, { id: 'backend', label: 'Backend', uri: 'backend.md', isDefault: false, tags: ['backend'] }],
  skills: [{ id: '11111111-1111-4111-8111-111111111111', name: 'TypeScript' }],
  experience: [{ id: '22222222-2222-4222-8222-222222222222', company: 'Acme', title: 'Backend Engineer', description: 'Built APIs for 5 years.', startedAt: new Date('2020-01-01'), endedAt: null, skills: ['TypeScript'] }],
  education: [{ id: '33333333-3333-4333-8333-333333333333', institution: 'University', degree: 'BSc', field: 'Computer Science', startedAt: null, endedAt: null }],
};
const skillId = '11111111-1111-4111-8111-111111111111';
const experienceId = '22222222-2222-4222-8222-222222222222';
const generated: GeneratedApplication = {
  professionalSummary: 'Backend engineer with 5 years of experience.',
  skills: [{ skillId, name: 'TypeScript' }],
  experience: [{ experienceId, company: 'Acme', title: 'Backend Engineer', tailoredBullets: [{ text: 'Built TypeScript APIs for 5 years.', evidenceIds: [experienceId] }] }],
  coverLetter: { body: 'I am applying for this backend role because my TypeScript API experience closely matches your requirements and I would welcome the opportunity to contribute to the team.', evidenceIds: [experienceId] },
};

describe('application preparation', () => {
  it('selects a tagged CV before the default', () => { expect(selectBaseCv(candidate.cvReferences, { title: 'Backend Developer', company: null, categories: [], description: '', requirements: null })?.id).toBe('backend'); });
  it('validates evidence-backed content and renders a CV', () => { expect(validateGeneratedApplication(candidate, generated)).toEqual({ valid: true, errors: [] }); expect(renderTailoredCv(candidate, generated)).toContain('Built TypeScript APIs'); });
  it('rejects fabricated numbers and altered experience identities', () => {
    const invalid = structuredClone(generated); invalid.professionalSummary = 'Backend engineer with 12 years of experience.'; const first = invalid.experience[0]; if (!first) throw new Error('Missing fixture experience'); first.company = 'Invented';
    expect(validateGeneratedApplication(candidate, invalid)).toEqual({ valid: false, errors: ['ALTERED_EXPERIENCE_IDENTITY:22222222-2222-4222-8222-222222222222', 'UNSUPPORTED_NUMBER:12'] });
  });
});

describe('submission artifacts', () => {
  it('validates method-specific previews', () => {
    expect(submissionPreviewSchema.parse({ method: 'EMAIL', summary: 'Ready', email: { to: 'jobs@example.com', subject: 'Application', body: 'Attached', attachmentArtifactIds: ['00000000-0000-4000-8000-000000000001'] } }).method).toBe('EMAIL');
    expect(() => submissionPreviewSchema.parse({ method: 'EMAIL', summary: 'Missing email' })).toThrow();
  });
  it('renders a deterministic PDF envelope', () => {
    const pdf = Buffer.from(renderTextPdfBase64('Hello ApplyKestrel'), 'base64');
    expect(pdf.subarray(0, 8).toString('ascii')).toBe('%PDF-1.4');
    expect(pdf.toString('ascii')).toContain('Hello ApplyKestrel');
  });
});
