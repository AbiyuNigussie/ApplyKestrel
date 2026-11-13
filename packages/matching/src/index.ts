import { z } from 'zod';

const shortText = z.string().trim().min(1).max(300);
const optionalDate = z.iso.datetime().nullable().optional();

export const personalInfoSchema = z.object({
  fullName: shortText,
  email: z.email().optional(),
  phone: z.string().trim().min(5).max(40).optional(),
  city: shortText.optional(),
  country: shortText.optional(),
  address: z.string().trim().min(1).max(500).optional(),
}).strict();

export const candidateSkillSchema = z.object({
  name: shortText,
  proficiency: z.string().trim().min(1).max(50).optional(),
  years: z.number().min(0).max(80).optional(),
}).strict();

export const candidateExperienceSchema = z.object({
  company: shortText,
  title: shortText,
  description: z.string().trim().min(1).max(10_000).optional(),
  skills: z.array(shortText).max(100).default([]),
  startedAt: optionalDate,
  endedAt: optionalDate,
}).strict().refine((value) => !value.startedAt || !value.endedAt || value.endedAt >= value.startedAt, { message: 'endedAt must not precede startedAt' });

export const candidateEducationSchema = z.object({
  institution: shortText,
  degree: shortText.optional(),
  field: shortText.optional(),
  description: z.string().trim().min(1).max(5000).optional(),
  startedAt: optionalDate,
  endedAt: optionalDate,
}).strict().refine((value) => !value.startedAt || !value.endedAt || value.endedAt >= value.startedAt, { message: 'endedAt must not precede startedAt' });

export const cvReferenceSchema = z.object({
  id: z.string().trim().min(1).max(100),
  label: shortText,
  uri: z.string().trim().min(1).max(2000),
  isDefault: z.boolean().default(false),
  tags: z.array(shortText).max(50).default([]),
}).strict();

export const applicationPreferencesSchema = z.object({
  excludedCompanies: z.array(shortText).max(200).default([]),
  excludedCategories: z.array(shortText).max(200).default([]),
  allowedCategories: z.array(shortText).max(200).default([]),
  allowedEmploymentTypes: z.array(shortText).max(30).default([]),
  categoryMode: z.enum(['PREFER', 'REQUIRE']).default('PREFER'),
  locationMode: z.enum(['PREFER', 'REQUIRE']).default('PREFER'),
  employmentTypeMode: z.enum(['PREFER', 'REQUIRE']).default('PREFER'),
  strictMinimumSalary: z.boolean().default(false),
  workAuthorizationCountries: z.array(shortText).max(100).default([]),
}).strict();

const candidateFieldsSchema = z.object({
  displayName: shortText,
  personalInfo: personalInfoSchema.optional(),
  professionalSummary: z.string().trim().min(1).max(10_000).optional(),
  preferredRoles: z.array(shortText).max(100).default([]),
  preferredLocations: z.array(shortText).max(100).default([]),
  remotePreference: z.enum(['ANY', 'REMOTE', 'HYBRID', 'ONSITE']).default('ANY'),
  minimumSalary: z.number().nonnegative().optional(),
  salaryCurrency: z.string().trim().length(3).transform((value) => value.toUpperCase()).optional(),
  cvReferences: z.array(cvReferenceSchema).max(30).default([]),
  applicationPreferences: applicationPreferencesSchema.default({ excludedCompanies: [], excludedCategories: [], allowedCategories: [], allowedEmploymentTypes: [], categoryMode: 'PREFER', locationMode: 'PREFER', employmentTypeMode: 'PREFER', strictMinimumSalary: false, workAuthorizationCountries: [] }),
  skills: z.array(candidateSkillSchema).max(300).default([]),
  experience: z.array(candidateExperienceSchema).max(100).default([]),
  education: z.array(candidateEducationSchema).max(50).default([]),
  active: z.boolean().default(true),
  notificationsEnabled: z.boolean().default(true),
  telegramTarget: z.string().trim().min(1).max(200).optional(),
}).strict();

const uniqueSkillNames = (skills: Array<{ name: string }> | undefined): boolean => !skills || new Set(skills.map((skill) => normalize(skill.name))).size === skills.length;
export const candidateCreateSchema = candidateFieldsSchema
  .refine((value) => value.minimumSalary === undefined || value.salaryCurrency !== undefined, { message: 'salaryCurrency is required with minimumSalary' })
  .refine((value) => uniqueSkillNames(value.skills), { message: 'skill names must be unique', path: ['skills'] });
export const candidateUpdateSchema = candidateFieldsSchema.partial().extend({
  personalInfo: personalInfoSchema.nullable().optional(),
  telegramTarget: z.string().trim().min(1).max(200).nullable().optional(),
  minimumSalary: z.number().nonnegative().nullable().optional(),
  salaryCurrency: z.string().trim().length(3).transform((value) => value.toUpperCase()).nullable().optional(),
}).refine((value) => uniqueSkillNames(value.skills), { message: 'skill names must be unique', path: ['skills'] });
export type CandidateCreateInput = z.infer<typeof candidateCreateSchema>;
export type CandidateUpdateInput = z.infer<typeof candidateUpdateSchema>;
export const DETERMINISTIC_RULES_VERSION = 'deterministic-v1';

export interface MatchingCandidate {
  preferredRoles: string[];
  preferredLocations: string[];
  remotePreference: string | null;
  minimumSalary: number | null;
  salaryCurrency: string | null;
  applicationPreferences: unknown;
  skills: Array<{ name: string }>;
  experience: Array<{ startedAt: Date | null; endedAt: Date | null }>;
}

export interface MatchingJob {
  title: string;
  company: string | null;
  location: string | null;
  employmentType: string | null;
  workplaceType: string | null;
  categories: string[];
  description: string;
  requirements: string | null;
  salaryText: string | null;
  expiresAt: Date | null;
  status: string;
}

export interface DeterministicEvaluation {
  outcome: 'ELIGIBLE' | 'SKIPPED';
  fitSignals: string[];
  matchedSkills: string[];
  rejectionReasons: string[];
  details: Record<string, unknown>;
}

const aliases: Record<string, string[]> = {
  typescript: ['typescript'], javascript: ['javascript'], nodejs: ['node.js', 'nodejs', 'node js'], nestjs: ['nestjs', 'nest.js'],
  react: ['react', 'reactjs', 'react.js'], angular: ['angular'], vue: ['vue', 'vue.js', 'vuejs'], python: ['python'], java: ['java'],
  dotnet: ['.net', 'dotnet', 'c#'], php: ['php'], laravel: ['laravel'], golang: ['golang', 'go language'], rust: ['rust'],
  postgresql: ['postgresql', 'postgres'], mysql: ['mysql'], mongodb: ['mongodb', 'mongo'], redis: ['redis'], aws: ['aws', 'amazon web services'],
  azure: ['azure'], gcp: ['gcp', 'google cloud'], docker: ['docker'], kubernetes: ['kubernetes', 'k8s'], terraform: ['terraform'], linux: ['linux'], git: ['git'],
};

const normalize = (value: string): string => value.toLowerCase().replace(/[^a-z0-9+#.]+/g, ' ').trim();
const includesNormalized = (haystack: string, needle: string): boolean => normalize(haystack).includes(normalize(needle));
const containsTerm = (haystack: string, needle: string): boolean => ` ${normalize(haystack)} `.includes(` ${normalize(needle)} `);
const unique = (values: string[]): string[] => [...new Set(values)];

function totalExperienceYears(experience: MatchingCandidate['experience'], now: Date): number {
  const ranges = experience.flatMap((item) => item.startedAt === null ? [] : [[item.startedAt.getTime(), (item.endedAt ?? now).getTime()] as const])
    .filter(([start, end]) => end >= start).sort((a, b) => a[0] - b[0]);
  let milliseconds = 0;
  let currentStart: number | undefined;
  let currentEnd: number | undefined;
  for (const [start, end] of ranges) {
    if (currentStart === undefined || currentEnd === undefined) { currentStart = start; currentEnd = end; continue; }
    if (start <= currentEnd) currentEnd = Math.max(currentEnd, end);
    else { milliseconds += currentEnd - currentStart; currentStart = start; currentEnd = end; }
  }
  if (currentStart !== undefined && currentEnd !== undefined) milliseconds += currentEnd - currentStart;
  return milliseconds / (365.25 * 24 * 60 * 60 * 1000);
}

const explicitMinimumYears = (text: string): number | undefined => {
  const values = [
    ...[...text.matchAll(/(?:minimum|at least)\s+(\d{1,2})(?:\+)?\s+years?/gi)].map((match) => Number(match[1])),
    ...[...text.matchAll(/(\d{1,2})\+\s+years?\s+(?:of\s+)?(?:professional\s+)?experience/gi)].map((match) => Number(match[1])),
  ];
  return values.length > 0 ? Math.max(...values) : undefined;
};

function requiredSkills(text: string): string[] {
  const sentences = text.split(/\n|[!?;]+|\.(?=\s+[A-Z])/).filter((sentence) => /\b(required|must|mandatory|minimum)\b/i.test(sentence));
  return unique(sentences.flatMap((sentence) => Object.entries(aliases)
    .filter(([, names]) => names.some((name) => containsTerm(sentence, name))).map(([canonical]) => canonical)));
}

const allRecognizedSkills = (text: string): string[] => Object.entries(aliases)
  .filter(([, names]) => names.some((name) => containsTerm(text, name))).map(([canonical]) => canonical);

function parseSalary(value: string | null): { amount: number; currency: string } | undefined {
  if (!value) return undefined;
  const currency = value.match(/\b(ETB|USD|EUR|GBP)\b/i)?.[1]?.toUpperCase();
  const amounts = [...value.matchAll(/\d[\d,]*(?:\.\d+)?/g)].map((match) => Number(match[0].replaceAll(',', ''))).filter(Number.isFinite);
  if (!currency || amounts.length === 0) return undefined;
  return { amount: Math.max(...amounts), currency };
}

export function evaluateDeterministically(candidate: MatchingCandidate, job: MatchingJob, now = new Date()): DeterministicEvaluation {
  const preferences = applicationPreferencesSchema.parse(candidate.applicationPreferences ?? {});
  const rejectionReasons: string[] = [];
  const fitSignals: string[] = [];
  const text = `${job.title}\n${job.description}\n${job.requirements ?? ''}`;
  const normalizedCandidateSkills = unique(candidate.skills.map((skill) => {
    const normalized = normalize(skill.name);
    return Object.entries(aliases).find(([, names]) => names.some((name) => normalize(name) === normalized))?.[0] ?? normalized;
  }));
  const matchedSkills = unique([
    ...allRecognizedSkills(text).filter((skill) => normalizedCandidateSkills.includes(skill)),
    ...normalizedCandidateSkills.filter((skill) => containsTerm(text, skill)),
  ]);
  const missingRequired = requiredSkills(text).filter((skill) => !normalizedCandidateSkills.includes(skill));
  const company = job.company;
  const location = job.location;
  const employmentType = job.employmentType;

  if (job.status !== 'ACTIVE' || (job.expiresAt !== null && job.expiresAt.getTime() < now.getTime())) rejectionReasons.push('JOB_INACTIVE_OR_EXPIRED');
  if (company !== null && preferences.excludedCompanies.some((value) => includesNormalized(company, value))) rejectionReasons.push('EXCLUDED_COMPANY');
  if (job.categories.some((category) => preferences.excludedCategories.some((value) => includesNormalized(category, value)))) rejectionReasons.push('EXCLUDED_CATEGORY');
  if (preferences.categoryMode === 'REQUIRE' && preferences.allowedCategories.length > 0 && job.categories.length > 0 && !job.categories.some((category) => preferences.allowedCategories.some((value) => includesNormalized(category, value)))) rejectionReasons.push('CATEGORY_NOT_ALLOWED');
  if (preferences.locationMode === 'REQUIRE' && candidate.preferredLocations.length > 0 && location !== null && !candidate.preferredLocations.some((value) => includesNormalized(location, value))) rejectionReasons.push('LOCATION_NOT_ALLOWED');
  if (preferences.employmentTypeMode === 'REQUIRE' && preferences.allowedEmploymentTypes.length > 0 && employmentType !== null && !preferences.allowedEmploymentTypes.some((value) => includesNormalized(employmentType, value))) rejectionReasons.push('EMPLOYMENT_TYPE_NOT_ALLOWED');
  if (candidate.remotePreference && candidate.remotePreference !== 'ANY' && job.workplaceType && !includesNormalized(job.workplaceType, candidate.remotePreference)) rejectionReasons.push('WORKPLACE_TYPE_CONFLICT');
  const yearsRequired = explicitMinimumYears(text);
  const yearsAvailable = totalExperienceYears(candidate.experience, now);
  if (yearsRequired !== undefined && yearsAvailable + 0.01 < yearsRequired) rejectionReasons.push('INSUFFICIENT_EXPERIENCE');
  if (missingRequired.length > 0) rejectionReasons.push('MISSING_REQUIRED_SKILL');
  const authorization = text.match(/(?:authorized|authorised)\s+to\s+work\s+in\s+([A-Za-z ]{2,50})/i)?.[1]?.trim();
  if (authorization && preferences.workAuthorizationCountries.length > 0 && !preferences.workAuthorizationCountries.some((country) => includesNormalized(authorization, country))) rejectionReasons.push('WORK_AUTHORIZATION_CONFLICT');
  const salary = parseSalary(job.salaryText);
  if (preferences.strictMinimumSalary && salary && candidate.minimumSalary !== null && candidate.salaryCurrency === salary.currency && salary.amount < candidate.minimumSalary) rejectionReasons.push('SALARY_BELOW_MINIMUM');

  if (candidate.preferredRoles.some((role) => includesNormalized(job.title, role) || includesNormalized(role, job.title))) fitSignals.push('PREFERRED_ROLE');
  if (location !== null && candidate.preferredLocations.some((preferredLocation) => includesNormalized(location, preferredLocation))) fitSignals.push('PREFERRED_LOCATION');
  if (employmentType !== null && preferences.allowedEmploymentTypes.some((type) => includesNormalized(employmentType, type))) fitSignals.push('PREFERRED_EMPLOYMENT_TYPE');
  if (job.categories.some((category) => preferences.allowedCategories.some((value) => includesNormalized(category, value)))) fitSignals.push('PREFERRED_CATEGORY');
  if (job.workplaceType && candidate.remotePreference && candidate.remotePreference !== 'ANY' && includesNormalized(job.workplaceType, candidate.remotePreference)) fitSignals.push('PREFERRED_WORKPLACE_TYPE');
  fitSignals.push(...matchedSkills.map((skill) => `SKILL:${skill}`));

  return { outcome: rejectionReasons.length > 0 ? 'SKIPPED' : 'ELIGIBLE', fitSignals: unique(fitSignals), matchedSkills, rejectionReasons: unique(rejectionReasons), details: { requiredExperienceYears: yearsRequired ?? null, candidateExperienceYears: Math.floor(yearsAvailable * 10) / 10, missingRequiredSkills: missingRequired } };
}
