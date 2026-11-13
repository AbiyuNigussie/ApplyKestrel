import { cvReferenceSchema } from '@applykestrel/matching';
import { z } from 'zod';

const evidenceId = z.uuid();
const conciseText = z.string().trim().min(1).max(500);

export const generatedBulletSchema = z.object({
  text: z.string().trim().min(1).max(1000),
  evidenceIds: z.array(evidenceId).min(1).max(20),
}).strict();

export const generatedApplicationSchema = z.object({
  professionalSummary: z.string().trim().min(1).max(2000),
  skills: z.array(z.object({ skillId: evidenceId, name: conciseText }).strict()).min(1).max(100),
  experience: z.array(z.object({
    experienceId: evidenceId,
    company: conciseText,
    title: conciseText,
    tailoredBullets: z.array(generatedBulletSchema).min(1).max(20),
  }).strict()).min(1).max(50),
  coverLetter: z.object({
    body: z.string().trim().min(100).max(10_000),
    evidenceIds: z.array(evidenceId).min(1).max(100),
  }).strict(),
  model: z.object({
    provider: z.string().trim().min(1).max(100),
    modelId: z.string().trim().min(1).max(200),
    inputTokens: z.number().int().nonnegative().optional(),
    outputTokens: z.number().int().nonnegative().optional(),
    estimatedCost: z.number().nonnegative().optional(),
    durationMs: z.number().int().nonnegative().optional(),
  }).strict().optional(),
}).strict();

export type GeneratedApplication = z.infer<typeof generatedApplicationSchema>;

export const submissionPreviewSchema = z.object({
  method: z.enum(['EMAIL', 'EXTERNAL_URL', 'PLATFORM']),
  summary: z.string().trim().min(1).max(4000),
  email: z.object({
    to: z.email(),
    subject: z.string().trim().min(1).max(500),
    body: z.string().trim().min(1).max(20_000),
    attachmentArtifactIds: z.array(z.uuid()).min(1).max(10),
  }).strict().optional(),
  form: z.object({
    url: z.url(),
    fields: z.array(z.object({ name: z.string().trim().min(1).max(300), label: z.string().trim().min(1).max(500), value: z.string().max(10_000), evidenceIds: z.array(z.uuid()).max(50).default([]) }).strict()).max(200),
    unresolvedQuestions: z.array(z.string().trim().min(1).max(2000)).max(50).default([]),
  }).strict().optional(),
}).strict().superRefine((value, context) => {
  if (value.method === 'EMAIL' && !value.email) context.addIssue({ code: 'custom', path: ['email'], message: 'Email preview is required for EMAIL submissions' });
  if (value.method !== 'EMAIL' && !value.form) context.addIssue({ code: 'custom', path: ['form'], message: 'Form preview is required for browser submissions' });
});

export const submissionCompletionSchema = z.object({ externalReference: z.string().trim().min(1).max(1000), confirmation: z.string().trim().min(1).max(10_000), confirmationUrl: z.url().optional() }).strict();
export type SubmissionPreview = z.infer<typeof submissionPreviewSchema>;
export type SubmissionCompletion = z.infer<typeof submissionCompletionSchema>;

export interface PreparationCandidate {
  professionalSummary: string | null;
  cvReferences: unknown;
  skills: Array<{ id: string; name: string }>;
  experience: Array<{ id: string; company: string; title: string; description: string | null; startedAt: Date | null; endedAt: Date | null; skills: string[] }>;
  education: Array<{ id: string; institution: string; degree: string | null; field: string | null; startedAt: Date | null; endedAt: Date | null }>;
}

export interface PreparationJob { title: string; company: string | null; categories: string[]; description: string; requirements: string | null }

export interface ValidationResult { valid: boolean; errors: string[] }

const normalized = (value: string): string => value.trim().toLocaleLowerCase();
const numbers = (value: string): Set<string> => new Set(value.match(/\b\d+(?:[.,]\d+)?\b/g) ?? []);
const dateText = (value: Date | null): string => value ? value.toISOString().slice(0, 10) : '';

export function selectBaseCv(cvReferences: unknown, job: PreparationJob): z.infer<typeof cvReferenceSchema> | null {
  const parsed = z.array(cvReferenceSchema).safeParse(cvReferences ?? []);
  if (!parsed.success || parsed.data.length === 0) return null;
  const terms = normalized(`${job.title} ${job.categories.join(' ')}`).split(/\s+/).filter((term) => term.length > 2);
  const scored = parsed.data.map((cv, index) => ({ cv, index, score: cv.tags.reduce((sum, tag) => sum + (terms.some((term) => normalized(tag).includes(term) || term.includes(normalized(tag))) ? 1 : 0), 0) }));
  scored.sort((left, right) => right.score - left.score || Number(right.cv.isDefault) - Number(left.cv.isDefault) || left.index - right.index);
  return scored[0]?.cv ?? null;
}

export function validateGeneratedApplication(candidate: PreparationCandidate, generated: GeneratedApplication): ValidationResult {
  const errors: string[] = [];
  const skills = new Map(candidate.skills.map((skill) => [skill.id, skill]));
  const experiences = new Map(candidate.experience.map((experience) => [experience.id, experience]));
  const evidenceIds = new Set([...candidate.skills, ...candidate.experience, ...candidate.education].map((item) => item.id));
  for (const skill of generated.skills) {
    const source = skills.get(skill.skillId);
    if (!source) errors.push(`UNKNOWN_SKILL:${skill.skillId}`);
    else if (normalized(source.name) !== normalized(skill.name)) errors.push(`ALTERED_SKILL:${skill.skillId}`);
  }
  for (const experience of generated.experience) {
    const source = experiences.get(experience.experienceId);
    if (!source) errors.push(`UNKNOWN_EXPERIENCE:${experience.experienceId}`);
    else if (normalized(source.company) !== normalized(experience.company) || normalized(source.title) !== normalized(experience.title)) errors.push(`ALTERED_EXPERIENCE_IDENTITY:${experience.experienceId}`);
    for (const bullet of experience.tailoredBullets) for (const id of bullet.evidenceIds) if (!evidenceIds.has(id)) errors.push(`UNKNOWN_EVIDENCE:${id}`);
  }
  for (const id of generated.coverLetter.evidenceIds) if (!evidenceIds.has(id)) errors.push(`UNKNOWN_EVIDENCE:${id}`);
  const sourceText = [candidate.professionalSummary ?? '', ...candidate.skills.map((item) => item.name), ...candidate.experience.flatMap((item) => [item.company, item.title, item.description ?? '', ...item.skills, dateText(item.startedAt), dateText(item.endedAt)]), ...candidate.education.flatMap((item) => [item.institution, item.degree ?? '', item.field ?? '', dateText(item.startedAt), dateText(item.endedAt)])].join(' ');
  const allowedNumbers = numbers(sourceText);
  const generatedText = [generated.professionalSummary, generated.coverLetter.body, ...generated.experience.flatMap((item) => item.tailoredBullets.map((bullet) => bullet.text))].join(' ');
  for (const value of numbers(generatedText)) if (!allowedNumbers.has(value)) errors.push(`UNSUPPORTED_NUMBER:${value}`);
  return { valid: errors.length === 0, errors: [...new Set(errors)] };
}

const formatDate = (value: Date | null): string => value ? value.toISOString().slice(0, 7) : '';

export function renderTailoredCv(candidate: PreparationCandidate, generated: GeneratedApplication): string {
  const experiences = new Map(candidate.experience.map((item) => [item.id, item]));
  const education = candidate.education.map((item) => {
    const qualification = [item.degree, item.field].filter(Boolean).join(' — ');
    const dates = [formatDate(item.startedAt), formatDate(item.endedAt)].filter(Boolean).join(' – ');
    return `- **${qualification || 'Education'}**, ${item.institution}${dates ? ` (${dates})` : ''}`;
  }).join('\n');
  const experience = generated.experience.map((item) => {
    const source = experiences.get(item.experienceId);
    const dates = source ? [formatDate(source.startedAt), formatDate(source.endedAt)].filter(Boolean).join(' – ') : '';
    return `### ${item.title} — ${item.company}${dates ? `\n${dates}` : ''}\n${item.tailoredBullets.map((bullet) => `- ${bullet.text}`).join('\n')}`;
  }).join('\n\n');
  return `## Professional Summary\n\n${generated.professionalSummary}\n\n## Skills\n\n${generated.skills.map((skill) => skill.name).join(', ')}\n\n## Experience\n\n${experience}\n\n## Education\n\n${education || 'Not provided'}\n`;
}

export function renderCoverLetter(generated: GeneratedApplication): string { return `${generated.coverLetter.body.trim()}\n`; }

const pdfEscape = (value: string): string => value.normalize('NFKD').replace(/[^\x20-\x7E\n]/g, '').replace(/\\/g, '\\\\').replace(/\(/g, '\\(').replace(/\)/g, '\\)');

/** Deterministic, dependency-free PDF rendering for text application artifacts. */
export function renderTextPdfBase64(text: string): string {
  const words = pdfEscape(text.replace(/[#*_`]/g, '')).split(/\s+/).filter(Boolean);
  const lines: string[] = []; let line = '';
  for (const word of words) {
    if (`${line} ${word}`.trim().length > 88) { if (line) lines.push(line); line = word; }
    else line = `${line} ${word}`.trim();
  }
  if (line) lines.push(line);
  const pages: string[][] = [];
  for (let offset = 0; offset < lines.length || offset === 0; offset += 52) pages.push(lines.slice(offset, offset + 52));
  const objects: string[] = [];
  const add = (body: string): number => { objects.push(body); return objects.length; };
  const catalog = add(''); const pagesId = add(''); const font = add('<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>'); const pageIds: number[] = [];
  for (const pageLines of pages) {
    const stream = `BT /F1 10 Tf 50 780 Td 13 TL ${pageLines.map((entry, index) => `${index ? 'T* ' : ''}(${entry}) Tj`).join(' ')} ET`;
    const content = add(`<< /Length ${String(Buffer.byteLength(stream, 'ascii'))} >>\nstream\n${stream}\nendstream`);
    pageIds.push(add(`<< /Type /Page /Parent ${String(pagesId)} 0 R /MediaBox [0 0 612 792] /Resources << /Font << /F1 ${String(font)} 0 R >> >> /Contents ${String(content)} 0 R >>`));
  }
  objects[catalog - 1] = `<< /Type /Catalog /Pages ${String(pagesId)} 0 R >>`;
  objects[pagesId - 1] = `<< /Type /Pages /Kids [${pageIds.map((id) => `${String(id)} 0 R`).join(' ')}] /Count ${String(pageIds.length)} >>`;
  let pdf = '%PDF-1.4\n'; const offsets: number[] = [0];
  objects.forEach((body, index) => { offsets.push(Buffer.byteLength(pdf, 'ascii')); pdf += `${String(index + 1)} 0 obj\n${body}\nendobj\n`; });
  const xref = Buffer.byteLength(pdf, 'ascii');
  pdf += `xref\n0 ${String(objects.length + 1)}\n0000000000 65535 f \n${offsets.slice(1).map((offset) => `${String(offset).padStart(10, '0')} 00000 n `).join('\n')}\ntrailer << /Size ${String(objects.length + 1)} /Root ${String(catalog)} 0 R >>\nstartxref\n${String(xref)}\n%%EOF\n`;
  return Buffer.from(pdf, 'ascii').toString('base64');
}
